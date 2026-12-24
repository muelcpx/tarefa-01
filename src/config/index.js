'use strict';

const fs = require('fs');
const path = require('path');

function databaseUrl(env) {
  return env.NODE_ENV === 'test'
    ? env.TEST_DATABASE_URL || env.DATABASE_URL_TEST
    : env.DATABASE_URL;
}

function databaseName(connectionString) {
  if (!connectionString) return '';
  const url = new URL(connectionString);
  return decodeURIComponent(url.pathname.replace(/^\//, ''));
}

function databaseIdentity(connectionString) {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('A conexão do banco deve usar o protocolo PostgreSQL.');
  }
  const name = databaseName(connectionString);
  if (!url.hostname || !name) {
    throw new Error('A URL do PostgreSQL deve informar o host e o nome do banco.');
  }
  return `${databaseServerIdentity(connectionString)}/${name}`;
}

function databaseServerIdentity(connectionString) {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) {
    throw new Error('A URL do PostgreSQL deve informar um host válido.');
  }
  return `${url.hostname.toLowerCase()}:${url.port || '5432'}`;
}

function assertTestDatabaseSafety(env = process.env) {
  if (env.NODE_ENV !== 'test') return false;

  const testUrl = env.TEST_DATABASE_URL || env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL deve ser configurada antes de executar testes.');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL deve ser configurada para validar o isolamento do banco de testes.');
  }

  let testServer;
  let productionServer;
  try {
    databaseIdentity(testUrl);
    databaseIdentity(env.DATABASE_URL);
    testServer = databaseServerIdentity(testUrl);
    productionServer = databaseServerIdentity(env.DATABASE_URL);
  } catch (error) {
    throw new Error(`Configuração insegura do banco de testes: ${error.message}`);
  }
  if (testServer === productionServer && env.TEST_DATABASE_SCHEMA && env.TEST_DATABASE_SCHEMA !== 'test') {
    throw new Error('Quando o banco de testes usa o servidor de produção, TEST_DATABASE_SCHEMA deve ser "test".');
  }
  return testServer === productionServer;
}

async function ensureTestSchema(databasePool, env = process.env) {
  if (!assertTestDatabaseSafety(env)) return;

  const client = await databasePool.connect();
  let transactionStarted = false;
  try {
    const active = await client.query(
      "SELECT current_setting('search_path') AS search_path"
    );
    const activePath = String(active.rows[0] && active.rows[0].search_path || '')
      .split(',')
      .map((schema) => schema.trim().replace(/^\"|\"$/g, '').toLowerCase())
      .filter(Boolean);
    if (activePath.length !== 1 || activePath[0] !== 'test') {
      throw new Error('Isolamento de testes inválido: o search_path ativo deve conter somente o schema "test".');
    }

    await client.query('BEGIN');
    transactionStarted = true;
    await client.query("SELECT pg_advisory_xact_lock(0, hashtext('challenge005_test_schema_bootstrap'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS test');
    const result = await client.query(
      "SELECT current_schema() AS schema, current_setting('search_path') AS search_path"
    );
    const row = result.rows[0] || {};
    const verifiedPath = String(row.search_path || '')
      .split(',')
      .map((schema) => schema.trim().replace(/^\"|\"$/g, '').toLowerCase())
      .filter(Boolean);

    if (row.schema !== 'test' || verifiedPath.length !== 1 || verifiedPath[0] !== 'test') {
      throw new Error('Isolamento de testes inválido: o schema e o search_path ativos devem ser exatamente "test".');
    }

    await client.query('COMMIT');
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function sslConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const local = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const disable = env.DB_SSL_DISABLE === 'true';

  if (production && disable) {
    throw new Error('DB_SSL_DISABLE não pode ser habilitado em produção.');
  }
  if (disable) {
    if (!local) throw new Error('SSL só pode ser desabilitado em desenvolvimento ou testes locais.');
    return false;
  }

  const config = { rejectUnauthorized: true };
  if (env.DB_SSL_CA) config.ca = env.DB_SSL_CA;
  if (env.DB_SSL_CA_FILE) {
    const filename = path.resolve(env.DB_SSL_CA_FILE);
    config.ca = fs.readFileSync(filename, 'utf8');
  }
  if (env.DB_SSL_SERVERNAME) config.servername = env.DB_SSL_SERVERNAME;
  return config;
}

function databaseConfig(env = process.env) {
  const useTestSchema = assertTestDatabaseSafety(env);
  const connectionString = databaseUrl(env);
  if (!connectionString) {
    const variable = env.NODE_ENV === 'test' ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
    throw new Error(`${variable} deve ser configurada.`);
  }

  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('A conexão do banco deve usar o protocolo PostgreSQL.');
  }
  if (!databaseName(connectionString)) {
    throw new Error('A URL do PostgreSQL deve informar o nome do banco.');
  }

  return {
    connectionString,
    ssl: sslConfig(env),
    ...(useTestSchema ? { options: '-c search_path=test' } : {}),
    max: Number(env.DB_POOL_MAX) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: Number(env.DB_CONNECT_TIMEOUT_MS) || 10000
  };
}

module.exports = {
  assertTestDatabaseSafety,
  databaseConfig,
  databaseName,
  databaseUrl,
  ensureTestSchema,
  sslConfig
};
