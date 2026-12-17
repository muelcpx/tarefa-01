'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const dotenv = require('dotenv');

process.env.NODE_ENV = 'test';
const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env.test'), override: true, quiet: true });
dotenv.config({ path: path.join(root, '.env'), override: false, quiet: true });

try {
  const { validateTestEnvironment } = require('./test-database');
  validateTestEnvironment(process.env);
  process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
  process.env.PORT = '0';

  const files = fs.readdirSync(__dirname)
    .filter((file) => file.endsWith('.test.js'))
    .map((file) => path.join(__dirname, file));
  const result = spawnSync(process.execPath, ['--test', ...files], {
    cwd: root,
    env: process.env,
    stdio: 'inherit'
  });
  process.exitCode = result.status === null ? 1 : result.status;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
