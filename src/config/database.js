'use strict';

const { randomBytes } = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

function getDatabaseConfig() {
  const env = process.env.NODE_ENV === 'test' ? { ...process.env, DATABASE_URL: process.env.DATABASE_URL_TEST } : process.env;
  const connectionString = env.NODE_ENV === 'test' ? env.DATABASE_URL_TEST : env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL' + (env.NODE_ENV === 'test' ? '_TEST' : '') + ' deve ser configurada.');
  }

  const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const ssl = isLocal
    ? false
    : { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' };

  return { connectionString, ssl };
}

let pool = null;
function getPool() {
  if (!pool) {
    pool = new Pool(getDatabaseConfig());
  }
  return pool;
}

async function initializeDatabase() {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      senha_hash TEXT NOT NULL,
      papel TEXT DEFAULT 'usuario' CHECK (papel IN ('admin', 'usuario')),
      ativo BOOLEAN DEFAULT true,
      sessions_invalidated_at TIMESTAMPTZ,
      criado_em TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS sessions_invalidated_at TIMESTAMPTZ');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tarefas (
      id SERIAL PRIMARY KEY,
      titulo TEXT NOT NULL,
      descricao TEXT,
      prazo DATE,
      prioridade TEXT NOT NULL CHECK (prioridade IN ('baixa', 'media', 'alta', 'urgente')),
      categoria TEXT,
      status TEXT NOT NULL DEFAULT 'a_fazer' CHECK (status IN ('a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido')),
      data_criacao TIMESTAMP DEFAULT NOW(),
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE
    )
  `);
  await pool.query('ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS logs_sistema (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER,
      usuario_nome TEXT,
      usuario_email TEXT,
      tipo TEXT,
      descricao TEXT,
      detalhes TEXT,
      criado_em TIMESTAMP DEFAULT NOW()
    )
  `);
  
  // Create revoked_tokens table with safe UUID type handling
  await pool.query(`
    DO $$ BEGIN
      CREATE TABLE revoked_tokens (
        jti UUID PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        motivo TEXT NOT NULL CHECK (motivo IN ('logout', 'troca_senha'))
      );
    EXCEPTION WHEN duplicate_table THEN
      -- Table already exists, ignore
    END $$;
  `);
  
  await pool.query('CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON revoked_tokens (expires_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_logs_sistema_criado_em ON logs_sistema (criado_em DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_logs_sistema_tipo ON logs_sistema (tipo)');
  
  await pool.query(`
    DO $$ BEGIN
      CREATE TABLE task_history (
        id SERIAL PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tarefas(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        field TEXT,
        old_value TEXT,
        new_value TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    EXCEPTION WHEN duplicate_table THEN
      -- Table already exists, ignore
    END $$;
  `);
  
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_task_id ON task_history (task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_created_at ON task_history (created_at DESC)`);
  await pool.query('DELETE FROM revoked_tokens WHERE expires_at <= NOW()');

  await createIntegrationsTable();
  await createProcessingJobsTables();
}

// New tables for integrations tracking
async function createIntegrationsTable() {
  await pool.query(`
    DO $$
    DECLARE
      integration_schema_is_legacy BOOLEAN := false;
      logs_schema_is_legacy BOOLEAN := false;
      table_to_archive TEXT;
      archive_table TEXT;
      should_archive BOOLEAN;
      index_record RECORD;
      sequence_name TEXT;
      renamed_name TEXT;
    BEGIN
      IF to_regclass(format('%I.%I', current_schema(), 'integrations')) IS NOT NULL THEN
        SELECT NOT (
          EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integrations'
              AND column_name = 'id' AND data_type = 'integer'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integrations'
              AND column_name = 'user_id' AND data_type = 'integer'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integrations'
              AND column_name IN ('tipo', 'nome', 'webhook_url', 'api_url', 'api_key', 'is_active')
            GROUP BY table_name
            HAVING COUNT(DISTINCT column_name) = 6
          )
        ) INTO integration_schema_is_legacy;
      END IF;

      IF to_regclass(format('%I.%I', current_schema(), 'integration_logs')) IS NOT NULL THEN
        SELECT integration_schema_is_legacy OR NOT (
          EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integration_logs'
              AND column_name = 'integration_id' AND data_type = 'integer'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integration_logs'
              AND column_name IN ('user_id', 'usuario_id') AND data_type = 'integer'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'integration_logs'
              AND column_name IN ('resultado', 'status_http', 'payload', 'erro', 'is_test', 'criado_em')
            GROUP BY table_name
            HAVING COUNT(DISTINCT column_name) = 6
          )
        ) INTO logs_schema_is_legacy;
      END IF;

      FOREACH table_to_archive IN ARRAY ARRAY['integration_logs', 'integrations'] LOOP
        should_archive := CASE
          WHEN table_to_archive = 'integration_logs' THEN logs_schema_is_legacy
          ELSE integration_schema_is_legacy
        END;
        IF NOT should_archive
          OR to_regclass(format('%I.%I', current_schema(), table_to_archive)) IS NULL THEN
          CONTINUE;
        END IF;

        archive_table := table_to_archive || '_legacy';
        IF to_regclass(format('%I.%I', current_schema(), archive_table)) IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot archive incompatible table %: % already exists',
            table_to_archive, archive_table;
        END IF;

        sequence_name := pg_get_serial_sequence(
          format('%I.%I', current_schema(), table_to_archive), 'id'
        );
        IF sequence_name IS NOT NULL THEN
          renamed_name := left(archive_table || '_id_seq', 63);
          IF to_regclass(format('%I.%I', current_schema(), renamed_name)) IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot archive sequence for table %: % already exists',
              table_to_archive, renamed_name;
          END IF;
          EXECUTE format('ALTER SEQUENCE %s RENAME TO %I', sequence_name, renamed_name);
        END IF;

        FOR index_record IN
          SELECT indexname FROM pg_indexes
          WHERE schemaname = current_schema() AND tablename = table_to_archive
        LOOP
          renamed_name := left(index_record.indexname, 54) || '_legacy';
          IF to_regclass(format('%I.%I', current_schema(), renamed_name)) IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot archive index for table %: % already exists',
              table_to_archive, renamed_name;
          END IF;
          EXECUTE format(
            'ALTER INDEX %I.%I RENAME TO %I',
            current_schema(), index_record.indexname, renamed_name
          );
        END LOOP;

        EXECUTE format(
          'ALTER TABLE %I.%I RENAME TO %I',
          current_schema(), table_to_archive, archive_table
        );
      END LOOP;
    END $$;
  `);

  await pool.query(`CREATE TABLE IF NOT EXISTS integrations (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL CHECK (tipo IN ('discord', 'externa')),
    nome TEXT NOT NULL,
    webhook_url TEXT,
    api_url TEXT,
    api_key TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL DEFAULT 'pendente',
    last_success_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
  )`);

  await pool.query("ALTER TABLE integrations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pendente'");
  await pool.query('ALTER TABLE integrations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS integration_logs (
      id SERIAL PRIMARY KEY,
      integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      tipo TEXT,
      mensagem TEXT,
      resultado TEXT NOT NULL CHECK (resultado IN ('sucesso', 'falha')),
      status_http INTEGER,
      payload TEXT,
      erro TEXT,
      is_test BOOLEAN DEFAULT false,
      criado_em TIMESTAMP DEFAULT NOW()
    )`);

  await pool.query(
    'ALTER TABLE integration_logs ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE'
  );
  await pool.query(`
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'integration_logs' AND column_name = 'usuario_id'
      ) THEN
        UPDATE integration_logs SET user_id = usuario_id WHERE user_id IS NULL;
        ALTER TABLE integration_logs ALTER COLUMN usuario_id DROP NOT NULL;
      END IF;
    END $$;
  `);
  await pool.query('ALTER TABLE integration_logs ALTER COLUMN user_id SET NOT NULL');
  await pool.query('ALTER TABLE integration_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()');
}

async function createProcessingJobsTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processing_jobs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aguardando'
        CHECK (status IN ('aguardando', 'processando', 'concluido', 'concluido_parcialmente', 'falhou', 'cancelado')),
      total_items INTEGER NOT NULL DEFAULT 0,
      processed_items INTEGER NOT NULL DEFAULT 0,
      success_items INTEGER NOT NULL DEFAULT 0,
      failed_items INTEGER NOT NULL DEFAULT 0,
      progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
      execution_time_ms INTEGER NOT NULL DEFAULT 0,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      attempt_history JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processing_job_items (
      id SERIAL PRIMARY KEY,
      job_id INTEGER NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
      item_index INTEGER NOT NULL,
      item_data JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'processando', 'concluido', 'falhou')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      idempotency_key VARCHAR(255) UNIQUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (job_id, item_index)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_processing_jobs_user_created ON processing_jobs (user_id, created_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_processing_jobs_status_created ON processing_jobs (status, created_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_processing_job_items_job_status ON processing_job_items (job_id, status, item_index)');
}

function temporaryAdminPassword() {
  return `${randomBytes(32).toString('base64url')}aA1`;
}

async function seedAdmin() {
  const pool = getPool();
  const existing = await pool.query("SELECT id FROM usuarios WHERE papel = 'admin' LIMIT 1");
  if (existing.rowCount > 0) return;

  const generated = !process.env.ADMIN_INITIAL_PASSWORD;
  const password = generated ? temporaryAdminPassword() : process.env.ADMIN_INITIAL_PASSWORD;
  if (password.length < 8 || password.length > 128 || password.includes('\u0000')) {
    throw new Error('ADMIN_INITIAL_PASSWORD deve ter entre 8 e 128 caracteres e não conter NUL.');
  }

  const email = (process.env.ADMIN_INITIAL_EMAIL || 'admin@sistema.com').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('ADMIN_INITIAL_EMAIL deve ser um e-mail válido de até 254 caracteres.');
  }

  const hash = await bcrypt.hash(password, 12);
  const result = await pool.query(
    `INSERT INTO usuarios (nome, email, senha_hash, papel, ativo)
     VALUES ($1, $2, $3, 'admin', true)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    ['Administrador', email, hash]
  );
  if (result.rowCount === 0) {
    throw new Error('Já existe um usuário com o e-mail do administrador inicial. Crie um admin ou ajuste ADMIN_INITIAL_EMAIL.');
  }
  if (generated) {
    console.log(`Senha temporária do administrador (${email}): ${password}`);
    console.log('Ela será exibida apenas nesta inicialização. Armazene-a em um gerenciador de senhas e troque-a no primeiro acesso.');
  }
}

async function revokeToken(client, token, reason) {
  const pool = getPool();
  await client.query(
    `INSERT INTO revoked_tokens (jti, usuario_id, expires_at, motivo)
     VALUES ($1, $2, TO_TIMESTAMP($3), $4)
     ON CONFLICT (jti) DO NOTHING`,
    [token.jti, token.id, token.exp, reason]
  );
}

async function closeDatabase() {
  const pool = getPool();
  await pool.end();
}

module.exports = { closeDatabase, initializeDatabase, getPool, revokeToken, seedAdmin };
