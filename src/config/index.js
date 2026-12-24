'use strict';

const fs = require('fs');
const path = require('path');

const supportedEnvironments = new Set(['development', 'test', 'production']);

function environmentName(env = process.env) {
  const environment = env.NODE_ENV || 'development';
  if (!supportedEnvironments.has(environment)) {
    throw new Error('NODE_ENV deve ser development, test ou production.');
  }
  return environment;
}

function databaseUrl(env) {
  return environmentName(env) === 'test'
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
  if (environmentName(env) !== 'test') return false;

  const testUrl = env.TEST_DATABASE_URL || env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL deve ser configurada antes de executar testes.');
  }
  try {
    databaseIdentity(testUrl);
  } catch (error) {
    throw new Error(`Configuração insegura do banco de testes: ${error.message}`);
  }
  if (env.TEST_DATABASE_SCHEMA && env.TEST_DATABASE_SCHEMA !== 'test') {
    throw new Error('TEST_DATABASE_SCHEMA deve ser exatamente "test".');
  }
  return true;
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
  const environment = environmentName(env);
  const production = environment === 'production';
  const local = environment === 'development' || environment === 'test';
  const disable = env.DB_SSL_DISABLE === 'true';
  const rejectUnauthorized = env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';

  if (production && (disable || !rejectUnauthorized)) {
    throw new Error('DB_SSL_DISABLE e DB_SSL_REJECT_UNAUTHORIZED=false são proibidos em produção.');
  }
  if (disable) {
    if (!local) throw new Error('SSL só pode ser desabilitado em desenvolvimento ou testes locais.');
    return false;
  }

  const config = { rejectUnauthorized };
  if (env.DB_SSL_CA) config.ca = env.DB_SSL_CA.replace(/\\n/g, '\n');
  if (env.DB_SSL_CA_FILE) {
    const filename = path.resolve(env.DB_SSL_CA_FILE);
    config.ca = fs.readFileSync(filename, 'utf8');
  }
  if (env.DB_SSL_SERVERNAME) config.servername = env.DB_SSL_SERVERNAME;
  return config;
}

function validateEnvironment(env = process.env) {
  const environment = environmentName(env);
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (environment !== 'test' && port === 0)) {
    throw new Error('PORT deve ser um inteiro entre 1 e 65535 (ou 0 somente em testes).');
  }
  const connectionString = databaseUrl(env);
  if (!connectionString) {
    const variable = environment === 'test' ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
    throw new Error(`${variable} deve ser configurada.`);
  }
  try {
    databaseIdentity(connectionString);
  } catch (error) {
    throw new Error(`Configuração inválida para ${environment}: ${error.message}`);
  }
  if (environment === 'test') assertTestDatabaseSafety(env);
  if (environment === 'production' && !env.INTEGRATION_ENCRYPTION_KEY) {
    throw new Error('INTEGRATION_ENCRYPTION_KEY deve ser configurada em produção.');
  }
  return environment;
}

function databaseConfig(env = process.env) {
  const environment = validateEnvironment(env);
  const useTestSchema = environment === 'test';
  const connectionString = databaseUrl(env);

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
  environmentName,
  ensureTestSchema,
  sslConfig,
  validateEnvironment
};
