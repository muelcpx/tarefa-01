'use strict';

const { databaseName } = require('../config');

function validateTestEnvironment(env = process.env) {
  if (env.NODE_ENV !== 'test') {
    throw new Error('Testes abortados: NODE_ENV deve ser exatamente "test".');
  }
  if (!env.DATABASE_URL_TEST) {
    throw new Error('Testes abortados: configure DATABASE_URL_TEST em .env.test.');
  }

  const testName = databaseName(env.DATABASE_URL_TEST);
  if (env.DATABASE_URL && testName === databaseName(env.DATABASE_URL)) {
    return testName;
  }
  if (!testName.endsWith('_test')) {
    throw new Error('Testes abortados: o banco em DATABASE_URL_TEST deve terminar em "_test".');
  }

  return testName;
}

module.exports = { validateTestEnvironment };
