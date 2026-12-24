'use strict';

const { assertTestDatabaseSafety, databaseName } = require('../src/config');

function validateTestEnvironment(env = process.env) {
  if (env.NODE_ENV !== 'test') {
    throw new Error('Testes abortados: NODE_ENV deve ser exatamente "test".');
  }
  const testUrl = env.TEST_DATABASE_URL || env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('Testes abortados: configure TEST_DATABASE_URL em .env.test.');
  }

  assertTestDatabaseSafety({ ...env, TEST_DATABASE_URL: testUrl });
  return databaseName(testUrl);
}

module.exports = { validateTestEnvironment };
