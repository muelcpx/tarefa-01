'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const dotenv = require('dotenv');

process.env.NODE_ENV = 'test';
const root = path.resolve(__dirname, '..');
const testEnvPath = path.join(root, '.env.test');
const testEnv = fs.existsSync(testEnvPath)
  ? dotenv.parse(fs.readFileSync(testEnvPath))
  : {};
dotenv.config({ path: testEnvPath, override: true, quiet: true });

try {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL
    || process.env.DATABASE_URL_TEST
    || testEnv.DATABASE_URL;
  if (!testDatabaseUrl) {
    throw new Error('Testes abortados: configure TEST_DATABASE_URL em .env.test.');
  }
  process.env.TEST_DATABASE_URL = testDatabaseUrl;
  process.env.DATABASE_URL_TEST = testDatabaseUrl;
  delete process.env.DATABASE_URL;
  process.env.ADMIN_INITIAL_PASSWORD = testEnv.ADMIN_INITIAL_PASSWORD
    || `Test-${crypto.randomBytes(32).toString('hex')}9A`;
  process.env.INTEGRATION_ENCRYPTION_KEY = testEnv.INTEGRATION_ENCRYPTION_KEY
    || crypto.randomBytes(32).toString('base64');
  process.env.JWT_SECRET = testEnv.JWT_SECRET
    || crypto.randomBytes(32).toString('hex');
  if (testEnv.ADMIN_INITIAL_EMAIL) process.env.ADMIN_INITIAL_EMAIL = testEnv.ADMIN_INITIAL_EMAIL;
  else delete process.env.ADMIN_INITIAL_EMAIL;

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
