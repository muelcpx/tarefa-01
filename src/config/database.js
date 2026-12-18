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
