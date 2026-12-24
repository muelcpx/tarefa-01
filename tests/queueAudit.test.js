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
const { iniciarServidor } = require('../server');
const { getPool } = require('../src/config/database');
const queueService = require('../src/services/queueService');

const pool = getPool();
const timestamp = Date.now();
const emailA = `queue-audit-a-${timestamp}@example.test`;
const emailB = `queue-audit-b-${timestamp}@example.test`;
const password = 'QueueAuditPassword123';
let server;
let baseUrl;
let userA;
let userB;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function request(method, route, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${route}`, {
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

async function createUser(name, userEmail) {
  const result = await request('POST', '/api/auth/cadastro', {
    nome: name,
    email: userEmail,
    senha: password
  });
  assert.equal(result.status, 201);
  return { id: result.body.usuario.id, token: result.body.token };
}

async function waitForJob(jobId, userId, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await queueService.getJobDetails(jobId, userId);
    if (result.erro) throw new Error(result.erro);
    if (['concluido', 'concluido_parcialmente', 'falhou', 'cancelado'].includes(result.job.status)) {
      return result;
    }
    await sleep(30);
  }
  throw new Error(`Timed out waiting for job ${jobId}.`);
}

before(async () => {
  server = await iniciarServidor();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  userA = await createUser('Queue audit A', emailA);
  userB = await createUser('Queue audit B', emailB);
});

after(async () => {
  try {
    await pool.query(
      'DELETE FROM logs_sistema WHERE usuario_email = ANY($1)',
      [[emailA, emailB]]
    );
    await pool.query('DELETE FROM usuarios WHERE id = ANY($1)', [[userA.id, userB.id]]);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
});

test('external failures before, during, and after dispatch reuse idempotency keys', async () => {
  const effects = new Map();
  const externalCalls = new Map();

  for (const stage of ['before', 'during', 'after']) {
    const type = `audit-${stage}-${timestamp}`;
    queueService.registerHandler(type, async (item, context) => {
      if (stage === 'before' && context.attempt === 1) {
        const error = new Error('failure before external dispatch');
        error.code = 'ECONNRESET';
        throw error;
      }

      await context.markExternalSent({ idempotencySupported: true });
      externalCalls.set(stage, (externalCalls.get(stage) || 0) + 1);
      if (!effects.has(context.idempotencyKey)) {
        effects.set(context.idempotencyKey, { item: item.stage, count: 1 });
      }

      if (stage === 'during' && context.attempt === 1) {
        const error = new Error('response lost during external dispatch');
        error.code = 'ECONNRESET';
        throw error;
      }
      if (stage === 'after' && context.attempt === 1) {
        const error = new Error('failure after external response');
        error.code = 'ECONNRESET';
        throw error;
      }
      return { ok: true };
    }, {
      concurrency: 1,
      retry: {
        maxAttempts: 2,
        maxRetries: 1,
        retries: 1,
        baseDelayMs: 1,
        initialDelayMs: 1,
        maxDelayMs: 5,
        jitter: false
      }
    });

    const created = await queueService.createJob(
      userA.id,
      type,
      [{ stage }],
      { audit: 'idempotency' }
    );
    assert.equal(created.status, 202);
    const completed = await waitForJob(created.job.id, userA.id);
    assert.equal(completed.job.status, 'concluido');
    assert.equal(completed.job.success_items, 1);
    assert.equal(completed.job.failed_items, 0);
    assert.equal(completed.job.progress, 100);
    assert.equal(effects.get(completed.items[0].idempotency_key).count, 1);
    assert.equal(completed.items[0].attempts, 2);
    assert.equal(externalCalls.get(stage), stage === 'before' ? 1 : 2);
  }
  assert.equal(effects.size, 3);
});

test('recovery resumes pending items and concurrent workers keep counters consistent', async () => {
  const recoveryType = `audit-recovery-${timestamp}`;
  const interrupted = await queueService.createJob(
    userA.id,
    recoveryType,
    [{ index: 0 }, { index: 1 }, { index: 2 }]
  );
  assert.equal(interrupted.status, 202);

  await pool.query(
    `UPDATE processing_jobs
     SET status = 'processando', started_at = NOW(), worker_heartbeat_at = NULL,
         worker_token = NULL, finished_at = NULL
     WHERE id = $1`,
    [interrupted.job.id]
  );
  await pool.query(
    `UPDATE processing_job_items SET status = 'concluido', attempts = 1
     WHERE job_id = $1 AND item_index = 0`,
    [interrupted.job.id]
  );
  await pool.query(
    `UPDATE processing_job_items SET status = 'processando', attempts = 1
     WHERE job_id = $1 AND item_index = 1`,
    [interrupted.job.id]
  );

  await queueService.recoverInterruptedJobs();
  queueService.registerHandler(recoveryType, async item => ({ index: item.index }));
  const recovered = await waitForJob(interrupted.job.id, userA.id);
  assert.equal(recovered.job.status, 'concluido');
  assert.deepEqual(recovered.items.map(item => item.status), ['concluido', 'concluido', 'concluido']);
  assert.equal(recovered.job.success_items, 3);
  assert.equal(recovered.job.processed_items, 3);
  assert.equal(recovered.job.failed_items, 0);

  let active = 0;
  let peak = 0;
  const handled = new Map();
  const concurrencyType = `audit-concurrency-${timestamp}`;
  queueService.registerHandler(concurrencyType, async item => {
    active += 1;
    peak = Math.max(peak, active);
    handled.set(item.index, (handled.get(item.index) || 0) + 1);
    await sleep(20);
    active -= 1;
    return { ok: true };
  }, { concurrency: 3 });
  const concurrent = await queueService.createJob(
    userA.id,
    concurrencyType,
    Array.from({ length: 12 }, (_, index) => ({ index }))
  );
  const completed = await waitForJob(concurrent.job.id, userA.id);
  const itemSuccesses = completed.items.filter(item => item.status === 'concluido').length;
  const itemFailures = completed.items.filter(item => item.status === 'falhou').length;
  assert.ok(peak > 1 && peak <= 3);
  assert.equal(handled.size, 12);
  assert.ok([...handled.values()].every(count => count === 1));
  assert.equal(completed.job.status, 'concluido');
  assert.equal(completed.job.success_items, itemSuccesses);
  assert.equal(completed.job.failed_items, itemFailures);
  assert.equal(completed.job.processed_items, itemSuccesses + itemFailures);
  assert.equal(completed.job.progress, 100);
});

test('JWT login, task movement, and cross-user isolation still work', async () => {
  const login = await request('POST', '/api/auth/login', {
    email: emailA,
    senha: password
  });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);
  const me = await request('GET', '/api/auth/me', undefined, login.body.token);
  assert.equal(me.status, 200);
  assert.equal(me.body.usuario.id, userA.id);

  const created = await request('POST', '/api/tarefas', {
    titulo: 'Queue regression task',
    descricao: 'Stage 7',
    prioridade: 'media',
    categoria: 'Stage 7',
    status: 'a_fazer'
  }, login.body.token);
  assert.equal(created.status, 201);

  const moved = await request('PUT', `/api/tarefas/${created.body.id}`, {
    titulo: 'Queue regression task',
    descricao: 'Stage 7',
    prioridade: 'media',
    categoria: 'Stage 7',
    status: 'em_desenvolvimento'
  }, login.body.token);
  assert.equal(moved.status, 200);
  assert.equal(moved.body.status, 'em_desenvolvimento');

  const isolated = await request('GET', `/api/tarefas/${created.body.id}`, undefined, userB.token);
  assert.equal(isolated.status, 404);
});
