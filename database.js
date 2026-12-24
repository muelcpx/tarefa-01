'use strict';

const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { ensureTestSchema, sslConfig, validateEnvironment } = require('./src/config');

function getDatabaseConfig() {
  const environment = validateEnvironment();
  const useTestSchema = environment === 'test';
  const connectionString = environment === 'test'
    ? process.env.TEST_DATABASE_URL || process.env.DATABASE_URL_TEST
    : process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(process.env.NODE_ENV === 'test'
      ? 'TEST_DATABASE_URL deve ser configurada.'
      : 'DATABASE_URL deve ser configurada.');
  }

  const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const ssl = isLocal && environment !== 'production'
    ? false
    : sslConfig();

  return {
    connectionString,
    ssl,
    ...(useTestSchema ? { options: '-c search_path=test' } : {})
  };
}

let pool = null;
function getPool() {
  if (!pool) {
    pool = new Pool(getDatabaseConfig());
  }
  return pool;
}

async function initializeDatabase() {
  const databasePool = getPool();
  await ensureTestSchema(databasePool);
  await databasePool.query(`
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
  await databasePool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS sessions_invalidated_at TIMESTAMPTZ');
  await databasePool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0');
  await databasePool.query(`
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
  await databasePool.query('ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE');
  await databasePool.query(`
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
  await databasePool.query(`
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti UUID PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      motivo TEXT NOT NULL CHECK (motivo IN ('logout', 'troca_senha'))
    )
  `);
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON revoked_tokens (expires_at)');
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_logs_sistema_criado_em ON logs_sistema (criado_em DESC)');
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_logs_sistema_tipo ON logs_sistema (tipo)');
  await databasePool.query(`CREATE TABLE IF NOT EXISTS task_history (
    id SERIAL PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tarefas(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    field TEXT,
    old_value TEXT,
    new_value TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await databasePool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_task_id ON task_history (task_id)`);
  await databasePool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_created_at ON task_history (created_at DESC)`);
  await databasePool.query('DELETE FROM revoked_tokens WHERE expires_at <= NOW()');
  await initializeAutomationDatabase(databasePool);
}

async function initializeAutomationDatabase(databasePool = getPool()) {
  await ensureTestSchema(databasePool);
  await databasePool.query(`
    CREATE TABLE IF NOT EXISTS automations (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      description TEXT,
      trigger_type TEXT NOT NULL CHECK (trigger_type IN ('task_overdue', 'task_completed', 'task_due_soon', 'task_stale', 'daily_summary')),
      trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
      action_type TEXT NOT NULL CHECK (action_type IN ('set_priority_urgent', 'notify_discord', 'notify_alert')),
      action_config JSONB NOT NULL DEFAULT '{}'::jsonb,
      frequency_minutes INTEGER NOT NULL DEFAULT 15 CHECK (frequency_minutes BETWEEN 1 AND 10080),
      is_active BOOLEAN NOT NULL DEFAULT true,
      last_run_at TIMESTAMPTZ,
      next_run_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await databasePool.query(`
    CREATE TABLE IF NOT EXISTS automation_executions (
      id SERIAL PRIMARY KEY,
      automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      task_id INTEGER REFERENCES tarefas(id) ON DELETE SET NULL,
      dedup_key VARCHAR(255) NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('success', 'skipped', 'error')),
      details TEXT,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_automations_due ON automations (next_run_at) WHERE is_active = true');
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_automations_user ON automations (user_id, created_at DESC)');
  await databasePool.query('CREATE INDEX IF NOT EXISTS idx_automation_executions_history ON automation_executions (automation_id, user_id, executed_at DESC)');
  await databasePool.query(`
    DO $$
    BEGIN
      IF to_regclass('tarefas') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_tarefas_usuario_status ON tarefas (usuario_id, status)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_tarefas_usuario_criacao ON tarefas (usuario_id, data_criacao DESC)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_tarefas_usuario_prazo ON tarefas (usuario_id, prazo)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_tarefas_prioridade ON tarefas (prioridade)';
      END IF;
      IF to_regclass('task_history') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_task_history_user_created ON task_history (user_id, created_at DESC)';
      END IF;
      IF to_regclass('processing_jobs') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_processing_jobs_user_status ON processing_jobs (user_id, status)';
      END IF;
      IF to_regclass('processing_job_items') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_processing_job_items_job_status ON processing_job_items (job_id, status)';
      END IF;
      IF to_regclass('integration_logs') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_integration_logs_user_created ON integration_logs (user_id, criado_em DESC)';
      END IF;
      IF to_regclass('automation_executions') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_automation_executions_user_executed ON automation_executions (user_id, executed_at DESC)';
      END IF;
    END;
    $$;
  `);
  await databasePool.query(`
    CREATE OR REPLACE FUNCTION notify_automation_task_completed() RETURNS trigger AS $$
    BEGIN
      IF NEW.status = 'concluido' AND
         (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
        PERFORM pg_notify(
          'automation_task_events',
          json_build_object(
            'eventType', 'task_completed',
            'userId', NEW.usuario_id,
            'taskId', NEW.id
          )::text
        );
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await databasePool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'trg_automation_task_completed'
      ) THEN
        EXECUTE 'CREATE TRIGGER trg_automation_task_completed
          AFTER INSERT OR UPDATE OF status ON tarefas
          FOR EACH ROW EXECUTE FUNCTION notify_automation_task_completed()';
      END IF;
    END;
    $$
  `);
  await databasePool.query(`
    DO $$
    BEGIN
      IF to_regclass('processing_jobs') IS NOT NULL THEN
        ALTER TABLE processing_jobs
          ADD COLUMN IF NOT EXISTS worker_heartbeat_at TIMESTAMPTZ;
        ALTER TABLE processing_jobs
          ADD COLUMN IF NOT EXISTS worker_token UUID;
      END IF;
      IF to_regclass('processing_job_items') IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = to_regclass('processing_job_items')
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%external_sent%'
      ) THEN
        ALTER TABLE processing_job_items
          DROP CONSTRAINT IF EXISTS processing_job_items_status_check;
        ALTER TABLE processing_job_items
          ADD CONSTRAINT processing_job_items_status_check
          CHECK (status IN ('pendente', 'processando', 'external_sent', 'concluido', 'falhou'));
      END IF;
    END;
    $$
  `);
}

async function seedAdmin() {
  const databasePool = getPool();
  const existing = await databasePool.query("SELECT id FROM usuarios WHERE papel = 'admin' LIMIT 1");
  if (existing.rowCount > 0) return;

  const password = process.env.ADMIN_INITIAL_PASSWORD;
  if (
    typeof password !== 'string' ||
    password.length < 12 ||
    password.length > 128 ||
    password.includes('\u0000') ||
    !/[A-Za-z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    throw new Error('ADMIN_INITIAL_PASSWORD deve ter entre 12 e 128 caracteres e conter letras e números.');
  }

  const email = (process.env.ADMIN_INITIAL_EMAIL || 'admin@sistema.com').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('ADMIN_INITIAL_EMAIL deve ser um e-mail válido de até 254 caracteres.');
  }

  const hash = await bcrypt.hash(password, 12);
  const result = await databasePool.query(
    `INSERT INTO usuarios (nome, email, senha_hash, papel, ativo)
     VALUES ($1, $2, $3, 'admin', true)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    ['Administrador', email, hash]
  );
  if (result.rowCount === 0) {
    throw new Error('Já existe um usuário com o e-mail do administrador inicial. Crie um admin ou ajuste ADMIN_INITIAL_EMAIL.');
  }
}

async function revokeToken(client, token, reason) {
  await client.query(
    `INSERT INTO revoked_tokens (jti, usuario_id, expires_at, motivo)
     VALUES ($1, $2, TO_TIMESTAMP($3), $4)
     ON CONFLICT (jti) DO NOTHING`,
    [token.jti, token.id, token.exp, reason]
  );
}

async function closeDatabase() {
  if (pool) await pool.end();
}

module.exports = { closeDatabase, initializeAutomationDatabase, initializeDatabase, pool, revokeToken, seedAdmin };
