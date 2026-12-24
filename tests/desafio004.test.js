'use strict';

process.env.NODE_ENV = 'test';

const path = require('node:path');
const dotenv = require('dotenv');
const testEnv = dotenv.config({
  path: path.resolve(__dirname, '..', '.env.test'),
  override: false
});

if (testEnv.error && testEnv.error.code !== 'ENOENT') throw testEnv.error;
const testConfig = testEnv.parsed || {};
const testDatabaseUrl = process.env.TEST_DATABASE_URL
  || process.env.DATABASE_URL_TEST
  || testConfig.TEST_DATABASE_URL
  || testConfig.DATABASE_URL_TEST
  || testConfig.DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('.env.test precisa definir DATABASE_URL_TEST ou DATABASE_URL.');
}
process.env.TEST_DATABASE_URL = testDatabaseUrl;
process.env.DATABASE_URL_TEST = testDatabaseUrl;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { iniciarServidor } = require('../server');
const { getPool } = require('../src/config/database');
const pool = getPool();
const queueService = require('../src/services/queueService');
const automationService = require('../src/services/automationService');
const integrationService = require('../src/services/integrationService');
require('../src/services/bulkTaskService');

const originalFetch = global.fetch;
const timestamp = Date.now();
const emailA = `desafio004-a-${timestamp}@exemplo.com`;
const emailB = `desafio004-b-${timestamp}@exemplo.com`;
const senha = 'SenhaTeste@123';
const mockDiscordCalls = [];
let server;
let baseUrl;
let tokenA;
let tokenB;
let userAId;
let userBId;
let mockExternalMode = 'success';
let mockExternalCalls = 0;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function dueDateInDays(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function mockResponse(body, status, headers) {
  return new Response(body, { status, headers });
}

global.fetch = async (input, options = {}) => {
  const rawUrl = typeof input === 'string' ? input : input.url;
  const url = new URL(rawUrl);

  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
    return originalFetch(input, options);
  }

  if (url.hostname === 'discord.com' && url.pathname.startsWith('/api/webhooks/')) {
    mockDiscordCalls.push({
      url: rawUrl,
      body: options.body ? JSON.parse(options.body) : null
    });
    return new Response(null, { status: 204 });
  }

  if (url.hostname === 'queue-mock.invalid') {
    mockExternalCalls += 1;
    if (mockExternalMode === 'refused') {
      const error = new Error('connect ECONNREFUSED');
      error.code = 'ECONNREFUSED';
      throw error;
    }
    if (mockExternalMode === 'timeout') {
      const signal = options.signal;
      if (!signal) throw new Error('O teste de timeout precisa de um AbortSignal.');
      if (signal.aborted) throw signal.reason;
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    if (mockExternalMode === '429-once') {
      return mockExternalCalls === 1
        ? mockResponse('rate limited', 429, { 'Retry-After': '1' })
        : mockResponse('ok', 200);
    }
    if (mockExternalMode === '500') return mockResponse('server error', 500);
    return mockResponse('ok', 200);
  }

  throw new Error(`Chamada externa bloqueada no teste: ${url.hostname}`);
};

async function request(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  let body = null;
  try {
    body = await response.json();
  } catch (error) {
    body = null;
  }
  return { status: response.status, body };
}

async function createUser(name, email) {
  const result = await request('POST', '/api/auth/cadastro', {
    body: { nome: name, email, senha }
  });
  assert.equal(result.status, 201);
  return { id: result.body.usuario.id, token: result.body.token };
}

async function waitForJob(jobId, userId, timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await queueService.getJobDetails(jobId, userId);
    if (result.erro) throw new Error(result.erro);
    if (['concluido', 'concluido_parcialmente', 'falhou', 'cancelado'].includes(result.job.status)) {
      return result;
    }
    await sleep(50);
  }
  throw new Error(`Tempo esgotado aguardando job ${jobId}.`);
}

function makeRetryOptions(overrides = {}) {
  return {
    maxAttempts: 3,
    maxRetries: 2,
    retries: 2,
    baseDelayMs: 20,
    initialDelayMs: 20,
    maxDelayMs: 2000,
    jitter: false,
    ...overrides
  };
}

async function createWorkerJob(type, handler, options = {}) {
  queueService.registerHandler(type, handler, {
    concurrency: 1,
    retry: makeRetryOptions(options.retry)
  });
  const created = await queueService.createJob(
    userAId,
    type,
    [{ probe: type }],
    { test_suite: 'desafio004' }
  );
  assert.equal(created.status, 202);
  return { created, completed: await waitForJob(created.job.id, userAId) };
}

async function fetchMockApi(pathname, options = {}) {
  const response = await fetch(`https://queue-mock.invalid/${pathname}`, options);
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    error.headers = response.headers;
    error.response = response;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  return { status: response.status };
}

before(async () => {
  await pool.query(
    "DELETE FROM logs_sistema WHERE usuario_email LIKE 'desafio004-a-%' OR usuario_email LIKE 'desafio004-b-%'"
  );
  await pool.query(
    "DELETE FROM usuarios WHERE email LIKE 'desafio004-a-%' OR email LIKE 'desafio004-b-%'"
  );
  server = await iniciarServidor();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const userA = await createUser('Desafio 004 A', emailA);
  const userB = await createUser('Desafio 004 B', emailB);
  userAId = userA.id;
  tokenA = userA.token;
  userBId = userB.id;
  tokenB = userB.token;
});

after(async () => {
  try {
    await pool.query('DELETE FROM logs_sistema WHERE usuario_email = ANY($1)', [[emailA, emailB]]);
    await pool.query('DELETE FROM usuarios WHERE email = ANY($1)', [[emailA, emailB]]);
  } finally {
    if (server) {
      await new Promise(resolve => server.close(() => resolve()));
    }
    try {
      await pool.end();
    } finally {
      global.fetch = originalFetch;
    }
  }
});

test('Desafio 004: carga, resiliência, recuperação, automações e isolamento', {
  timeout: 600000
}, async t => {
  await t.test('bulk_create processa 100 e 1.000 tarefas pela fila persistente', {
    timeout: 360000
  }, async () => {
    const measured = [];
    for (const amount of [100, 1000]) {
      const marker = `desafio004-${timestamp}-${amount}`;
      const tasks = Array.from({ length: amount }, (_, index) => ({
        titulo: `${marker}-${index + 1}`,
        descricao: 'Carga de teste automatizada',
        prioridade: 'media',
        categoria: 'Desafio 004',
        prazo: dueDateInDays(10)
      }));
      const startedAt = performance.now();
      const created = await queueService.createJob(
        userAId,
        'bulk_create',
        tasks,
        { test_suite: 'desafio004', marker, amount }
      );
      assert.equal(created.status, 202);
      const result = await waitForJob(created.job.id, userAId, 300000);
      const elapsed = Math.round(performance.now() - startedAt);
      measured.push({ amount, elapsed });
      assert.equal(result.job.status, 'concluido');
      assert.equal(result.job.total_items, amount);
      assert.equal(result.job.processed_items, amount);
      assert.equal(result.job.success_items, amount);
      assert.equal(result.job.failed_items, 0);

      const taskCount = await pool.query(
        'SELECT COUNT(*)::INTEGER AS count FROM tarefas WHERE usuario_id = $1 AND titulo LIKE $2',
        [userAId, `${marker}-%`]
      );
      assert.equal(taskCount.rows[0].count, amount);
      console.log(`[Desafio 004] bulk_create ${amount} tarefas: ${elapsed} ms`);
    }
    assert.deepEqual(measured.map(item => item.amount), [100, 1000]);
  });

  await t.test('falha de conexão ECONNREFUSED tenta novamente e termina sem loop', async () => {
    mockExternalMode = 'refused';
    mockExternalCalls = 0;
    const result = await createWorkerJob(
      'desafio004-refused',
      () => fetchMockApi('refused')
    );
    assert.equal(result.completed.job.status, 'falhou');
    assert.equal(mockExternalCalls, 3);
    assert.equal(result.completed.items[0].attempts, 3);
    assert.match(result.completed.items[0].last_error, /ECONNREFUSED/);
  });

  await t.test('HTTP 429 respeita Retry-After antes da próxima tentativa', async () => {
    mockExternalMode = '429-once';
    mockExternalCalls = 0;
    const attemptTimes = [];
    const result = await createWorkerJob(
      'desafio004-rate-limit',
      async () => {
        attemptTimes.push(Date.now());
        return fetchMockApi('rate-limit');
      }
    );
    assert.equal(result.completed.job.status, 'concluido');
    assert.equal(mockExternalCalls, 2);
    assert.ok(attemptTimes[1] - attemptTimes[0] >= 850);
    const retries = result.completed.job.attempt_history
      .filter(event => event.status === 'retry' && event.item_index === 0);
    assert.equal(retries.length, 1);
    assert.ok(retries[0].delay_ms >= 900);
  });

  await t.test('HTTP 500 usa backoff exponencial com limite de tentativas', async () => {
    mockExternalMode = '500';
    mockExternalCalls = 0;
    const result = await createWorkerJob(
      'desafio004-http-500',
      () => fetchMockApi('server-error')
    );
    assert.equal(result.completed.job.status, 'falhou');
    assert.equal(mockExternalCalls, 3);
    assert.equal(result.completed.items[0].attempts, 3);
    const delays = result.completed.job.attempt_history
      .filter(event => event.status === 'retry' && event.item_index === 0)
      .map(event => event.delay_ms);
    assert.equal(delays.length, 2);
    assert.ok(delays[1] > delays[0], `backoff não cresceu: ${delays.join(', ')}`);
  });

  await t.test('timeout é tentado novamente e encerra no máximo configurado', async () => {
    mockExternalMode = 'timeout';
    mockExternalCalls = 0;
    const result = await createWorkerJob(
      'desafio004-timeout',
      async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => {
          const error = new Error('request timeout');
          error.name = 'TimeoutError';
          error.code = 'ETIMEDOUT';
          controller.abort(error);
        }, 10);
        try {
          return await fetchMockApi('timeout', { signal: controller.signal });
        } finally {
          clearTimeout(timeout);
        }
      }
    );
    assert.equal(result.completed.job.status, 'falhou');
    assert.equal(mockExternalCalls, 3);
    assert.equal(result.completed.items[0].attempts, 3);
    assert.match(result.completed.items[0].last_error, /timeout/i);
  });

  await t.test('limite de concorrência é respeitado e idempotency_key duplicada não executa', async () => {
    let active = 0;
    let peak = 0;
    let duplicateHandlerCalls = 0;
    const type = 'desafio004-concurrency';
    queueService.registerHandler(type, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await sleep(15);
      active -= 1;
      return { ok: true };
    }, { concurrency: 3 });
    const created = await queueService.createJob(
      userAId,
      type,
      Array.from({ length: 18 }, (_, index) => ({ index })),
      { test_suite: 'desafio004' }
    );
    assert.equal(created.status, 202);
    const completed = await waitForJob(created.job.id, userAId);
    assert.equal(completed.job.status, 'concluido');
    assert.ok(peak > 0 && peak <= 3);

    const duplicateType = 'desafio004-duplicate-key';
    queueService.registerHandler(duplicateType, async () => {
      duplicateHandlerCalls += 1;
      return { ok: true };
    });
    const duplicate = await queueService.createJob(userAId, duplicateType, [
      { item_data: { index: 0 }, idempotency_key: 'desafio004-shared-key' },
      { item_data: { index: 1 }, idempotency_key: 'desafio004-shared-key' }
    ]);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicateHandlerCalls, 0);
  });

  await t.test('recoverInterruptedJobs retoma itens pendentes sem repetir item concluído', async () => {
    const type = 'desafio004-recovery';
    const created = await queueService.createJob(
      userAId,
      type,
      Array.from({ length: 4 }, (_, index) => ({ index })),
      { test_suite: 'desafio004' }
    );
    assert.equal(created.status, 202);
    await pool.query(
      `UPDATE processing_jobs
       SET status = 'processando', started_at = NOW(), finished_at = NULL
       WHERE id = $1`,
      [created.job.id]
    );
    await pool.query(
      `UPDATE processing_job_items
       SET status = 'concluido', attempts = 1
       WHERE job_id = $1 AND item_index = 0`,
      [created.job.id]
    );
    await pool.query(
      `UPDATE processing_job_items
       SET status = 'processando', attempts = 1
       WHERE job_id = $1 AND item_index = 1`,
      [created.job.id]
    );

    await queueService.recoverInterruptedJobs();
    const recovered = await queueService.getJobDetails(created.job.id, userAId);
    assert.equal(recovered.job.status, 'aguardando');
    assert.equal(recovered.items[0].status, 'concluido');

    const handledIndexes = [];
    queueService.registerHandler(type, async item => {
      handledIndexes.push(item.index);
      return { ok: true };
    }, { concurrency: 2 });
    const completed = await waitForJob(created.job.id, userAId);
    assert.equal(completed.job.status, 'concluido');
    assert.deepEqual(handledIndexes.sort(), [1, 2, 3]);
    assert.equal(completed.job.success_items, 4);
    assert.equal(completed.items[0].status, 'concluido');
  });

  await t.test('automações de atraso, conclusão e resumo diário deduplicam e usam Discord mockado', async () => {
    const integration = await integrationService.criarIntegracao(userAId, {
      tipo: 'discord',
      nome: 'Webhook mock Desafio 004',
      webhook_url: `https://discord.com/api/webhooks/${timestamp}/fake-token`
    });
    assert.equal(integration.status, 201);

    const overdueTask = await request('POST', '/api/tarefas', {
      token: tokenA,
      body: {
        titulo: 'Tarefa atrasada Desafio 004',
        descricao: 'Teste de automação atrasada',
        prazo: '2000-01-01',
        prioridade: 'baixa',
        categoria: 'Desafio 004',
        status: 'a_fazer'
      }
    });
    assert.equal(overdueTask.status, 201);
    const overdueAutomation = await automationService.createAutomation(userAId, {
      name: 'Urgência para tarefa atrasada',
      trigger_type: 'task_overdue',
      action_type: 'set_priority_urgent',
      frequency_minutes: 15
    });
    const overdueRun = await automationService.runAutomationNow(overdueAutomation.id, userAId);
    assert.equal(overdueRun.status, 'success');
    const priority = await pool.query('SELECT prioridade FROM tarefas WHERE id = $1', [overdueTask.body.id]);
    assert.equal(priority.rows[0].prioridade, 'urgente');

    const completedTask = await request('POST', '/api/tarefas', {
      token: tokenA,
      body: {
        titulo: 'Tarefa concluída Desafio 004',
        descricao: 'Teste de notificação de conclusão',
        prazo: dueDateInDays(5),
        prioridade: 'media',
        categoria: 'Desafio 004',
        status: 'a_fazer'
      }
    });
    assert.equal(completedTask.status, 201);
    const completedUpdate = await request('PUT', `/api/tarefas/${completedTask.body.id}`, {
      token: tokenA,
      body: {
        titulo: 'Tarefa concluída Desafio 004',
        descricao: 'Teste de notificação de conclusão',
        prazo: dueDateInDays(5),
        prioridade: 'media',
        categoria: 'Desafio 004',
        status: 'concluido'
      }
    });
    assert.equal(completedUpdate.status, 200);
    const completedAutomation = await automationService.createAutomation(userAId, {
      name: 'Avisar tarefa concluída',
      trigger_type: 'task_completed',
      action_type: 'notify_discord',
      frequency_minutes: 15
    });

    const discordBeforeCompletion = mockDiscordCalls.length;
    const completionRuns = await automationService.runAutomationEngine({
      eventType: 'task_completed',
      userId: userAId,
      taskId: completedTask.body.id
    });
    const duplicateCompletionRuns = await automationService.runAutomationEngine({
      eventType: 'task_completed',
      userId: userAId,
      taskId: completedTask.body.id
    });
    assert.equal(completionRuns[0].executions[0].status, 'success');
    assert.equal(duplicateCompletionRuns[0].executions[0].status, 'skipped');
    assert.equal(mockDiscordCalls.length, discordBeforeCompletion + 1);
    assert.match(mockDiscordCalls.at(-1).body.content, /Tarefa concluída/);

    const overdueEventRuns = await automationService.runAutomationEngine({
      eventType: 'task_overdue',
      userId: userAId,
      taskId: overdueTask.body.id
    });
    const duplicateOverdueRuns = await automationService.runAutomationEngine({
      eventType: 'task_overdue',
      userId: userAId,
      taskId: overdueTask.body.id
    });
    assert.equal(overdueEventRuns[0].executions[0].status, 'success');
    assert.equal(duplicateOverdueRuns[0].executions[0].status, 'skipped');

    const summaryAutomation = await automationService.createAutomation(userAId, {
      name: 'Resumo diário Desafio 004',
      trigger_type: 'daily_summary',
      trigger_config: { time: '23:59' },
      action_type: 'notify_discord',
      frequency_minutes: 1440
    });
    const discordBeforeSummary = mockDiscordCalls.length;
    const summaryRuns = await automationService.runAutomationNow(summaryAutomation.id, userAId);
    assert.equal(summaryRuns.status, 'success');
    assert.match(mockDiscordCalls.at(-1).body.content, /Resumo diário: .* tarefas pendentes/);

    const dailyEventRuns = await automationService.runAutomationEngine({
      eventType: 'daily_summary',
      userId: userAId
    });
    const duplicateDailyRuns = await automationService.runAutomationEngine({
      eventType: 'daily_summary',
      userId: userAId
    });
    assert.equal(dailyEventRuns[0].executions[0].status, 'success');
    assert.equal(duplicateDailyRuns[0].executions[0].status, 'skipped');
    assert.equal(mockDiscordCalls.length, discordBeforeSummary + 2);

    const dedupRows = await pool.query(
      `SELECT COUNT(*)::INTEGER AS count, COUNT(DISTINCT dedup_key)::INTEGER AS unique_count
       FROM automation_executions
       WHERE automation_id = $1 AND task_id = $2 AND dedup_key NOT LIKE '%manual_%'`,
      [completedAutomation.id, completedTask.body.id]
    );
    assert.equal(dedupRows.rows[0].count, 1);
    assert.equal(dedupRows.rows[0].unique_count, 1);
  });

  await t.test('isolamento de filas, integrações e automações entre usuários; indicadores globais admin', async () => {
    const privateJob = await queueService.createJob(
      userBId,
      `desafio004-private-${timestamp}`.slice(0, 64),
      [{ secret: 'private' }],
      { test_suite: 'desafio004' }
    );
    assert.equal(privateJob.status, 202);

    const userAJobs = await queueService.listJobs(userAId, false);
    assert.equal(userAJobs.jobs.some(job => job.id === privateJob.job.id), false);
    assert.equal((await queueService.getJobDetails(privateJob.job.id, userAId)).status, 404);
    assert.equal((await queueService.cancelJob(privateJob.job.id, userAId)).status, 404);
    assert.equal((await queueService.reprocessFailedItems(privateJob.job.id, userAId)).status, 404);
    assert.equal((await queueService.getJobDetails(privateJob.job.id, userBId)).status, 200);

    const globalJobs = await queueService.listJobs(userAId, true);
    assert.ok(globalJobs.jobs.some(job => job.id === privateJob.job.id));
    assert.ok(globalJobs.indicadores.total_jobs >= 1);
    assert.ok(globalJobs.indicadores.total_itens >= 1);

    const privateIntegration = await integrationService.criarIntegracao(userBId, {
      tipo: 'discord',
      nome: 'Integração privada B',
      webhook_url: `https://discord.com/api/webhooks/${timestamp + 1}/private-token`
    });
    assert.equal(privateIntegration.status, 201);
    const integrationId = privateIntegration.integracao.id;
    assert.equal((await integrationService.buscarIntegracao(integrationId, userAId)).status, 404);
    assert.equal((await integrationService.buscarLogs(integrationId, userAId)).status, 404);
    const integrationsA = await integrationService.listarIntegracoes(userAId);
    assert.equal(integrationsA.some(item => item.id === integrationId), false);

    const privateAutomation = await automationService.createAutomation(userBId, {
      name: 'Automação privada B',
      trigger_type: 'task_overdue',
      action_type: 'notify_alert',
      frequency_minutes: 60
    });
    assert.equal(await automationService.getAutomation(privateAutomation.id, userAId), null);
    assert.equal(await automationService.getAutomationExecutions(privateAutomation.id, userAId), null);
    assert.equal(await automationService.toggleAutomation(privateAutomation.id, userAId), null);
    assert.equal(await automationService.deleteAutomation(privateAutomation.id, userAId), null);
    const automationsA = await automationService.listAutomations(userAId);
    assert.equal(automationsA.some(item => item.id === privateAutomation.id), false);
    assert.equal((await automationService.listAutomations(userBId)).some(item => item.id === privateAutomation.id), true);
  });
});
