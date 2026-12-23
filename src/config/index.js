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
  return `${url.hostname.toLowerCase()}:${url.port || '5432'}/${name}`;
}

function assertTestDatabaseSafety(env = process.env) {
  if (env.NODE_ENV !== 'test') return;

  const testUrl = env.TEST_DATABASE_URL || env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL deve ser configurada antes de executar testes.');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL deve ser configurada para validar o isolamento do banco de testes.');
  }

  let testIdentity;
  let productionIdentity;
  try {
    testIdentity = databaseIdentity(testUrl);
    productionIdentity = databaseIdentity(env.DATABASE_URL);
  } catch (error) {
    throw new Error(`Configuração insegura do banco de testes: ${error.message}`);
  }
  if (testIdentity === productionIdentity) {
    throw new Error('Banco de testes e banco de produção apontam para o mesmo banco. Execução bloqueada.');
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
  assertTestDatabaseSafety(env);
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
  sslConfig
};
