'use strict';

const fs = require('fs');
const path = require('path');

function databaseUrl(env) {
  return env.NODE_ENV === 'test' ? env.DATABASE_URL_TEST : env.DATABASE_URL;
}

function databaseName(connectionString) {
  if (!connectionString) return '';
  const url = new URL(connectionString);
  return decodeURIComponent(url.pathname.replace(/^\//, ''));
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
  const connectionString = databaseUrl(env);
  if (!connectionString) {
    const variable = env.NODE_ENV === 'test' ? 'DATABASE_URL_TEST' : 'DATABASE_URL';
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

module.exports = { databaseConfig, databaseName, databaseUrl, sslConfig };
