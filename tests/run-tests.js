'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const dotenv = require('dotenv');

const inheritedDatabaseUrl = process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env.test'), override: true, quiet: true });
const productionEnvPath = path.join(root, '.env');
const productionEnv = fs.existsSync(productionEnvPath)
  ? dotenv.parse(fs.readFileSync(productionEnvPath))
  : {};
dotenv.config({ path: productionEnvPath, override: false, quiet: true });
const productionDatabaseUrl = inheritedDatabaseUrl || productionEnv.DATABASE_URL;

try {
  if (!productionDatabaseUrl) {
    throw new Error('Testes abortados: DATABASE_URL de produção deve estar configurada para validar o isolamento.');
  }
  process.env.DATABASE_URL = productionDatabaseUrl;
  const testDatabaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL_TEST;
  if (!testDatabaseUrl) {
    throw new Error('Testes abortados: configure TEST_DATABASE_URL em .env.test.');
  }
  process.env.TEST_DATABASE_URL = testDatabaseUrl;
  if (!process.env.ADMIN_INITIAL_PASSWORD) {
    process.env.ADMIN_INITIAL_PASSWORD = `Test-${crypto.randomBytes(32).toString('hex')}9A`;
  }

  const { validateTestEnvironment } = require('./test-database');
  validateTestEnvironment(process.env);
  process.env.PORT = '0';

  const files = fs.readdirSync(__dirname)
    .filter((file) => file.endsWith('.test.js'))
    .map((file) => path.join(__dirname, file));
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], {
    cwd: root,
    env: process.env,
    stdio: 'inherit'
  });
  process.exitCode = result.status === null ? 1 : result.status;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
