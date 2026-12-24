'use strict';

process.env.NODE_ENV = 'test';

const path = require('node:path');
const dotenv = require('dotenv');
const testEnv = dotenv.config({
  path: path.resolve(__dirname, '..', '.env.test'),
  override: false
});
if (testEnv.error && testEnv.error.code !== 'ENOENT') throw testEnv.error;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { decrypt, encrypt, isEncrypted } = require('../src/utils/crypto');
const { validateExternalUrl } = require('../src/utils/urlSecurity');
const { sanitizeForLogs } = require('../src/utils/logSanitizer');
const { iniciarServidor } = require('../server');
const { getPool } = require('../src/config/database');
const integrationService = require('../src/services/integrationService');
const automationService = require('../src/services/automationService');

const pool = getPool();
const password = 'StrongTestPassword123';
const email = `security-${Date.now()}@example.test`;
const originalFetch = global.fetch;
let server;
let baseUrl;
let userId;

async function request(method, route, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await originalFetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let result = null;
  try {
    result = await response.json();
  } catch {}
  return { status: response.status, body: result };
}

before(async () => {
  server = await iniciarServidor();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const result = await request('POST', '/api/auth/cadastro', {
    nome: 'Security test',
    email,
    senha: password
  });
  assert.equal(result.status, 201);
  userId = result.body.usuario.id;
});

after(async () => {
  try {
    if (userId) {
      await pool.query('DELETE FROM logs_sistema WHERE usuario_email = $1', [email]);
      await pool.query('DELETE FROM usuarios WHERE id = $1', [userId]);
    }
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    global.fetch = originalFetch;
  }
});

test('test database connection is isolated from the production public schema', async () => {
  const result = await pool.query(
    `SELECT current_schema() AS schema, current_setting('search_path') AS search_path`
  );
  assert.equal(result.rows[0].schema, 'test');
  assert.equal(result.rows[0].search_path, 'test');
});

test('URL validation blocks localhost, private IPs, and unsupported protocols', async () => {
  for (const url of [
    'http://localhost',
    'http://127.0.0.1',
    'http://192.168.1.1',
    'http://169.254.169.254',
    'file:///etc/passwd'
  ]) {
    await assert.rejects(validateExternalUrl(url), /URL externa/i, url);
  }
});

test('AES-256-GCM encrypts credentials and detects tampering', () => {
  const previousKey = process.env.INTEGRATION_ENCRYPTION_KEY;
  process.env.INTEGRATION_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  try {
    const encrypted = encrypt('sensitive-token');
    assert.ok(isEncrypted(encrypted));
    assert.notEqual(encrypted, 'sensitive-token');
    assert.equal(decrypt(encrypted), 'sensitive-token');

    const parts = encrypted.slice('enc:v1:'.length).split(':');
    const tag = Buffer.from(parts[1], 'base64');
    tag[0] ^= 1;
    parts[1] = tag.toString('base64');
    assert.throws(() => decrypt(`enc:v1:${parts.join(':')}`));
  } finally {
    if (previousKey === undefined) delete process.env.INTEGRATION_ENCRYPTION_KEY;
    else process.env.INTEGRATION_ENCRYPTION_KEY = previousKey;
  }
});

test('log sanitizer redacts password, token, api_key, and webhook_url', () => {
  const sanitized = sanitizeForLogs({
    password: 'pass-value',
    token: 'token-value',
    api_key: 'key-value',
    webhook_url: 'https://discord.example/webhook-secret'
  });
  assert.deepEqual(sanitized, {
    password: '[REDACTED]',
    token: '[REDACTED]',
    api_key: '[REDACTED]',
    webhook_url: '[REDACTED]'
  });
});

test('admin bootstrap password is strong and API rejects oversized input', async () => {
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || '';
  assert.ok(adminPassword.length >= 12);
  assert.match(adminPassword, /[A-Za-z]/);
  assert.match(adminPassword, /\d/);

  const tokenResult = await request('POST', '/api/auth/login', { email, senha: password });
  assert.equal(tokenResult.status, 200);
  const oversizedTitle = await request('POST', '/api/tarefas', {
    titulo: 'x'.repeat(201),
    descricao: '',
    status: 'a_fazer'
  }, tokenResult.body.token);
  assert.equal(oversizedTitle.status, 400);

  const oversizedDescription = await request('POST', '/api/tarefas', {
    titulo: 'Valid title',
    descricao: 'x'.repeat(5001),
    status: 'a_fazer'
  }, tokenResult.body.token);
  assert.equal(oversizedDescription.status, 400);
});

test('webhook 302 response is not followed automatically', async () => {
  const integration = await integrationService.criarIntegracao(userId, {
    tipo: 'discord',
    nome: 'Redirect security test',
    webhook_url: 'https://discord.com/api/webhooks/123/fake-token'
  });
  assert.equal(integration.status, 201);

  const automation = await automationService.createAutomation(userId, {
    name: 'Redirect security test',
    trigger_type: 'daily_summary',
    trigger_config: { time: '23:59' },
    action_type: 'notify_discord',
    frequency_minutes: 1440
  });

  let outboundRequest;
  global.fetch = async (input, options = {}) => {
    const rawUrl = typeof input === 'string' ? input : input.url;
    const url = new URL(rawUrl);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      return originalFetch(input, options);
    }
    outboundRequest = { url: rawUrl, redirect: options.redirect };
    return new Response(null, {
      status: 302,
      headers: { location: 'https://redirect.invalid/target' }
    });
  };

  try {
    const result = await automationService.runAutomationNow(automation.id, userId);
    assert.equal(outboundRequest.redirect, 'manual');
    assert.match(outboundRequest.url, /discord\.com\/api\/webhooks/);
    assert.notEqual(result.status, 'success');
  } finally {
    global.fetch = originalFetch;
  }
});
