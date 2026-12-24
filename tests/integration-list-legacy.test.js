'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
const crypto = require('../src/utils/crypto');

test('GET /api/integrations lists plaintext and unreadable legacy credentials without a dev key', async () => {
  const previousEnvironment = {
    nodeEnv: process.env.NODE_ENV,
    encryptionKey: process.env.INTEGRATION_ENCRYPTION_KEY
  };
  const originalLoad = Module._load;
  const previousKey = 'ab'.repeat(32);
  process.env.NODE_ENV = 'development';
  process.env.INTEGRATION_ENCRYPTION_KEY = previousKey;
  const encryptedWithOldKey = crypto.encrypt('https://discord.com/api/webhooks/legacy/secret');
  delete process.env.INTEGRATION_ENCRYPTION_KEY;

  const rows = [
    {
      id: 11,
      user_id: 7,
      tipo: 'discord',
      nome: 'Webhook legado em texto',
      webhook_url: 'https://discord.com/api/webhooks/plain/secret',
      api_url: null,
      api_key: 'legacy-api-token',
      is_active: true,
      created_at: new Date('2026-01-01T00:00:00.000Z')
    },
    {
      id: 12,
      user_id: 7,
      tipo: 'discord',
      nome: 'Webhook com chave anterior',
      webhook_url: encryptedWithOldKey,
      api_url: null,
      api_key: null,
      is_active: true,
      created_at: new Date('2026-01-02T00:00:00.000Z')
    }
  ];
  const pool = {
    async query(sql) {
      if (sql.includes('SELECT * FROM integrations')) return { rows };
      return { rows: [], rowCount: 1 };
    }
  };

  try {
    Module._load = function(request, parent, isMain) {
      if (request === '../config/database' && /integrationService\.js$/.test(parent.filename)) {
        return { getPool: () => pool };
      }
      if (request === '../utils/logSanitizer' && /integrationService\.js$/.test(parent.filename)) {
        return { sanitizeForLogs: (value) => value };
      }
      if (request === '../utils/urlSecurity' && /integrationService\.js$/.test(parent.filename)) {
        return { validateExternalUrl: async () => {} };
      }
      if (request === './paginationContext' && /integrationService\.js$/.test(parent.filename)) {
        return { getPaginationOptions: (options) => options || {} };
      }
      if (request === '../utils/logger' && /integrationController\.js$/.test(parent.filename)) {
        return { logError() {} };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    const servicePath = require.resolve('../src/services/integrationService');
    const controllerPath = require.resolve('../src/controllers/integrationController');
    delete require.cache[servicePath];
    delete require.cache[controllerPath];
    const controller = require(controllerPath);
    let responseStatus = 200;
    let responseBody;
    const response = {
      status(status) {
        responseStatus = status;
        return this;
      },
      json(body) {
        responseBody = body;
        return body;
      }
    };

    await controller.getIntegracoes({ usuario: { id: 7 } }, response);

    assert.equal(responseStatus, 200);
    assert.equal(responseBody.length, 2);
    assert.equal(responseBody[0].nome, 'Webhook legado em texto');
    assert.match(responseBody[0].webhook_url, /^\*\*\*\*/);
    assert.match(responseBody[0].api_key, /^\*\*\*\*/);
    assert.equal(responseBody[1].nome, 'Webhook com chave anterior');
    assert.match(responseBody[1].webhook_url, /^\*\*\*\*/);
    assert.equal(responseBody[1].api_key, null);
    assert.equal(JSON.stringify(responseBody).includes('legacy-api-token'), false);
    assert.equal(JSON.stringify(responseBody).includes('plain/secret'), false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../src/services/integrationService')];
    delete require.cache[require.resolve('../src/controllers/integrationController')];
    if (previousEnvironment.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment.nodeEnv;
    if (previousEnvironment.encryptionKey === undefined) {
      delete process.env.INTEGRATION_ENCRYPTION_KEY;
    } else {
      process.env.INTEGRATION_ENCRYPTION_KEY = previousEnvironment.encryptionKey;
    }
  }
});
