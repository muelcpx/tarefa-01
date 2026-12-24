'use strict';

const { randomUUID } = require('crypto');
const { getPool } = require('../config/database');
const { executeWithRetry, runWithConcurrency } = require('../utils/resilience');
const { logError } = require('../utils/logger');
const { getPaginationOptions } = require('./paginationContext');

const pool = getPool();
const handlers = new Map();
const runningJobs = new Map();
const jobAbortControllers = new Map();
const JOB_STATUSES = [
  'aguardando',
  'processando',
  'concluido',
  'concluido_parcialmente',
  'falhou',
  'cancelado'
];
const DEFAULT_CONCURRENCY = 5;
const MAX_CONCURRENCY = 20;
let recoveryFinished = false;
let recoveryTimer = null;
const RECOVERY_INTERVAL_MS = 30000;
const WORKER_HEARTBEAT_TIMEOUT_SECONDS = 60;

function idValido(id) {
  return Number.isInteger(Number(id)) && Number(id) > 0;
}

function erroService(mensagem, status) {
  return { erro: mensagem, status };
}

function addPagination(filters, values) {
  filters = getPaginationOptions(filters);
  if (!filters || (filters.page === undefined && filters.limit === undefined)) return '';
  const page = filters.page === undefined ? 1 : Number(filters.page);
  const requestedLimit = filters.limit === undefined ? 50 : Number(filters.limit);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
    throw new RangeError('page e limit devem ser inteiros positivos.');
  }
  const limit = Math.min(requestedLimit, 100);
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || offset > 2147483647) {
    throw new RangeError('page excede o limite suportado.');
  }
  values.push(limit, offset);
  return ` LIMIT $${values.length - 1} OFFSET $${values.length}`;
}

function validarData(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const date = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === valor;
}

function mensagemErro(error) {
  const mensagem = error && error.message ? error.message : String(error || 'Falha ao processar o item.');
  return mensagem.slice(0, 4000);
}

function registrarFalha(error, contexto) {
  try {
    logError(contexto, error instanceof Error ? error : new Error(String(error)));
  } catch (erroLog) {
    console.error(contexto, error, erroLog);
  }
}

function scheduleJob(jobId) {
  const key = String(jobId);
  if (runningJobs.has(key)) return runningJobs.get(key);

  const task = Promise.resolve()
    .then(() => processJob(jobId))
    .catch(async (error) => {
      registrarFalha(error, `Erro fatal no job ${jobId}:`);
      try {
        await markJobFatal(jobId, error);
      } catch (updateError) {
        registrarFalha(updateError, `Não foi possível registrar a falha fatal do job ${jobId}:`);
      }
    })
    .finally(() => runningJobs.delete(key));
  runningJobs.set(key, task);
  return task;
}

async function resumeRegisteredJobs(type) {
  const result = await pool.query(
    `SELECT id FROM processing_jobs
     WHERE type = $1 AND status = 'aguardando'
     ORDER BY created_at`,
    [type]
  );
  result.rows.forEach((job) => scheduleJob(job.id));
}

function registerHandler(type, handler, options = {}) {
  if (typeof type !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(type)) {
    throw new TypeError('type deve ser um identificador válido.');
  }
  if (typeof handler !== 'function') throw new TypeError('handler deve ser uma função.');

  const concurrency = options.concurrency === undefined
    ? DEFAULT_CONCURRENCY
    : Number(options.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency deve ser um inteiro maior que zero.');
  }
  const retry = options.retry || {};
  handlers.set(type, {
    handler,
    concurrency: Math.min(concurrency, MAX_CONCURRENCY),
    retry
  });

  if (recoveryFinished) {
    resumeRegisteredJobs(type).catch((error) => registrarFalha(error, `Erro ao retomar jobs do tipo ${type}:`));
  }
}

async function createJob(userId, type, items, payload = {}, options = {}) {
  if (!Number.isInteger(Number(userId)) || Number(userId) < 1) {
    return erroService('Usuário inválido.', 400);
  }
  if (typeof type !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(type)) {
    return erroService('Tipo de job inválido.', 400);
  }
  if (!Array.isArray(items)) return erroService('items deve ser uma lista.', 400);

  const client = await pool.connect();
  let job;
  try {
    await client.query('BEGIN');
    const total = items.length;
    const status = total === 0 ? 'concluido' : 'aguardando';
    const result = await client.query(
      `INSERT INTO processing_jobs
        (user_id, type, status, total_items, processed_items, success_items,
         failed_items, progress, payload, finished_at)
       VALUES ($1, $2, $3, $4, 0, 0, 0, $5, $6::jsonb, $7)
       RETURNING id, user_id, type, status, total_items, processed_items,
                 success_items, failed_items, progress, execution_time_ms,
                 payload, attempt_history, created_at, started_at, finished_at`,
      [
        Number(userId),
        type,
        status,
        total,
        total === 0 ? 100 : 0,
        JSON.stringify(payload === undefined ? {} : payload),
        total === 0 ? new Date() : null
      ]
    );
    job = result.rows[0];

    for (let index = 0; index < items.length; index += 1) {
      const input = items[index];
      const itemData = input && typeof input === 'object' &&
        Object.prototype.hasOwnProperty.call(input, 'item_data')
        ? input.item_data
        : input;
      const idempotencyKey = input && typeof input === 'object' && input.idempotency_key
        ? String(input.idempotency_key)
        : `job-${job.id}-item-${index}`;
      if (idempotencyKey.length > 255) {
        throw new RangeError('idempotency_key deve ter no máximo 255 caracteres.');
      }
      await client.query(
        `INSERT INTO processing_job_items (job_id, item_index, item_data, idempotency_key)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [job.id, index, JSON.stringify(itemData === undefined ? null : itemData), idempotencyKey]
      );
    }

    await updateJobProgress(job.id, client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error && error.code === '23505') {
      return erroService('Uma chave idempotente já foi utilizada.', 409);
    }
    throw error;
  } finally {
    client.release();
  }

  if (job.total_items > 0 && handlers.has(type)) scheduleJob(job.id);
  return { job, status: 202 };
}

async function appendAttemptHistory(jobId, event, database = pool) {
  await database.query(
    `UPDATE processing_jobs
     SET attempt_history = COALESCE(attempt_history, '[]'::jsonb) || $2::jsonb
     WHERE id = $1`,
    [jobId, JSON.stringify([event])]
  );
}

async function claimNextItem(jobId, workerToken) {
  const result = await pool.query(
    `WITH active_job AS (
       SELECT id FROM processing_jobs
       WHERE id = $1 AND status = 'processando' AND worker_token = $2
       FOR SHARE
     ),
     candidate AS (
       SELECT item.id
       FROM processing_job_items AS item
       JOIN active_job AS job ON job.id = item.job_id
       WHERE item.job_id = $1
         AND item.status = 'pendente'
       ORDER BY item.item_index
       LIMIT 1
       FOR UPDATE OF item SKIP LOCKED
     )
     UPDATE processing_job_items AS item
     SET status = 'processando', attempts = attempts + 1, updated_at = NOW()
     FROM candidate
     WHERE item.id = candidate.id
     RETURNING item.*`,
    [jobId, workerToken]
  );
  return result.rows[0] || null;
}

async function updateJobProgress(jobId, database = pool, workerToken = null) {
  await database.query(
    `WITH counts AS (
       SELECT
         COUNT(*) FILTER (WHERE status = 'concluido')::INTEGER AS successes,
         COUNT(*) FILTER (WHERE status = 'falhou')::INTEGER AS failures,
         COUNT(*)::INTEGER AS total
       FROM processing_job_items
       WHERE job_id = $1
     )
     UPDATE processing_jobs AS job
     SET success_items = counts.successes,
         failed_items = counts.failures,
         total_items = counts.total,
         processed_items = counts.successes + counts.failures,
         progress = CASE
           WHEN counts.total = 0 THEN 100
           ELSE FLOOR(((counts.successes + counts.failures)::NUMERIC / counts.total) * 100)::INTEGER
         END,
         execution_time_ms = CASE
           WHEN job.started_at IS NULL THEN 0
           ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - job.started_at)) * 1000))::INTEGER
         END,
         worker_heartbeat_at = CASE
           WHEN job.status = 'processando'
             AND ($2::UUID IS NULL OR job.worker_token = $2::UUID) THEN NOW()
           ELSE NULL
         END
     FROM counts
     WHERE job.id = $1
       AND ($2::UUID IS NULL OR job.worker_token = $2::UUID)`,
    [jobId, workerToken]
  );
}

async function processOneItem(job, handlerInfo, item) {
  const controller = jobAbortControllers.get(String(job.id));
  const context = {
    jobId: job.id,
    userId: job.user_id,
    workerToken: job.worker_token,
    itemId: item.id,
    itemIndex: item.item_index,
    idempotencyKey: item.idempotency_key,
    signal: controller && controller.signal
  };

  try {
    await executeWithRetry(
      async ({ attempt }) => {
        const client = await pool.connect();
        let transactionOpen = false;
        let releaseError;
        const externalState = { sent: false, idempotent: false };
        try {
          await client.query('BEGIN');
          transactionOpen = true;

          const jobStatus = await client.query(
            'SELECT status, worker_token FROM processing_jobs WHERE id = $1 FOR SHARE',
            [job.id]
          );
          if (!jobStatus.rows[0] ||
              jobStatus.rows[0].status !== 'processando' ||
              jobStatus.rows[0].worker_token !== context.workerToken) {
            throw new Error('O job foi recuperado ou cancelado; o item não será executado.');
          }

          const itemState = await client.query(
            'SELECT status FROM processing_job_items WHERE id = $1 FOR UPDATE',
            [item.id]
          );
          const currentItemStatus = itemState.rows[0] && itemState.rows[0].status;
          if (currentItemStatus === 'concluido' || currentItemStatus === 'falhou') {
            await client.query('COMMIT');
            transactionOpen = false;
            return { alreadySettled: true };
          }
          if (!['processando', 'external_sent'].includes(currentItemStatus)) {
            throw new Error('O item não está reservado para processamento.');
          }

          if (context.signal && context.signal.aborted) {
            throw context.signal.reason || new Error('O job foi cancelado.');
          }

          const attemptContext = {
            ...context,
            attempt,
            client,
            markExternalSent: async ({ idempotencySupported = false } = {}) => {
              if (typeof idempotencySupported !== 'boolean') {
                throw new TypeError('idempotencySupported deve ser um valor booleano.');
              }
              const activeJob = await client.query(
                'SELECT status, worker_token FROM processing_jobs WHERE id = $1 FOR SHARE',
                [job.id]
              );
              if (!activeJob.rows[0] ||
                  activeJob.rows[0].status !== 'processando' ||
                  activeJob.rows[0].worker_token !== context.workerToken) {
                throw new Error('O job foi cancelado antes da chamada externa.');
              }
              const transition = await client.query(
                `UPDATE processing_job_items
                 SET status = 'external_sent', updated_at = NOW()
                 WHERE id = $1 AND status IN ('processando', 'external_sent')
                 RETURNING id`,
                [item.id]
              );
              if (!transition.rows[0]) {
                throw new Error('Não foi possível registrar o início da chamada externa.');
              }

              await appendAttemptHistory(job.id, {
                item_id: item.id,
                item_index: item.item_index,
                attempt,
                status: 'external_sent',
                idempotency_supported: idempotencySupported,
                at: new Date().toISOString()
              }, client);
              await updateJobProgress(job.id, client, context.workerToken);
              // Persist the uncertainty marker before the handler sends the external request.
              await client.query('COMMIT');
              transactionOpen = false;
              const alreadySent = externalState.sent;
              externalState.sent = true;
              externalState.idempotent = alreadySent
                ? externalState.idempotent && idempotencySupported
                : idempotencySupported;

              await client.query('BEGIN');
              transactionOpen = true;
              const afterCommitStatus = await client.query(
                'SELECT status, worker_token FROM processing_jobs WHERE id = $1',
                [job.id]
              );
              if (!afterCommitStatus.rows[0] ||
                  afterCommitStatus.rows[0].status !== 'processando' ||
                  afterCommitStatus.rows[0].worker_token !== context.workerToken) {
                throw new Error('O job foi cancelado antes da chamada externa.');
              }
            }
          };

          const handlerResult = await handlerInfo.handler(item.item_data, attemptContext);
          const status = Number(handlerResult && handlerResult.status);
          if ((handlerResult && handlerResult.ok === false) ||
              (Number.isInteger(status) && status >= 300)) {
            const error = new Error(
              `O handler retornou HTTP ${Number.isInteger(status) ? status : 'inválido'}.`
            );
            if (Number.isInteger(status)) error.status = status;
            if (externalState.sent && !externalState.idempotent) {
              error.externalOutcomeUnknown = true;
            }
            throw error;
          }

          const activeJob = await client.query(
            'SELECT status, worker_token FROM processing_jobs WHERE id = $1 FOR SHARE',
            [job.id]
          );
          if (!activeJob.rows[0] ||
              activeJob.rows[0].status !== 'processando' ||
              activeJob.rows[0].worker_token !== context.workerToken) {
            throw new Error('O job foi cancelado; as alterações do item foram revertidas.');
          }
          const completion = await client.query(
            `UPDATE processing_job_items
             SET status = 'concluido', last_error = NULL, updated_at = NOW()
             WHERE id = $1 AND status IN ('processando', 'external_sent')
             RETURNING id`,
            [item.id]
          );
          if (!completion.rows[0]) {
            throw new Error('Não foi possível concluir o item reservado.');
          }
          // The handler's database changes and the completed state commit or roll back together.
          await appendAttemptHistory(job.id, {
            item_id: item.id,
            item_index: item.item_index,
            attempt,
            status: 'concluido',
            at: new Date().toISOString()
          }, client);
          await updateJobProgress(job.id, client, context.workerToken);
          await client.query('COMMIT');
          transactionOpen = false;
          return handlerResult;
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(String(error));
          if (externalState.sent && !externalState.idempotent) {
            failure.externalOutcomeUnknown = true;
          }
          if (transactionOpen) {
            try {
              await client.query('ROLLBACK');
              transactionOpen = false;
            } catch (rollbackError) {
              releaseError = rollbackError;
              failure.rollbackError = rollbackError.message;
            }
          }
          throw failure;
        } finally {
          client.release(releaseError);
        }
      },
      {
        ...handlerInfo.retry,
        onRetry: async (retryInfo) => {
          const jobStatus = await pool.query(
            'SELECT status, worker_token FROM processing_jobs WHERE id = $1',
            [job.id]
          );
          if (!jobStatus.rows[0] ||
              jobStatus.rows[0].status !== 'processando' ||
              jobStatus.rows[0].worker_token !== context.workerToken) {
            throw new Error('O job foi cancelado; novas tentativas foram interrompidas.');
          }
          await pool.query(
            `UPDATE processing_job_items
             SET attempts = attempts + 1, updated_at = NOW()
             WHERE id = $1 AND status IN ('processando', 'external_sent')
               AND EXISTS (
                 SELECT 1 FROM processing_jobs
                 WHERE id = $2 AND worker_token = $3
               )`,
            [item.id, job.id, context.workerToken]
          );
          await appendAttemptHistory(job.id, {
            item_id: item.id,
            item_index: item.item_index,
            attempt: retryInfo.attempt,
            status: 'retry',
            delay_ms: retryInfo.delayMs,
            error: mensagemErro(retryInfo.error),
            at: new Date().toISOString()
          });
          if (typeof handlerInfo.retry.onRetry === 'function') {
            await handlerInfo.retry.onRetry(retryInfo, context);
          }
        }
      }
    );
  } catch (error) {
    const message = error && error.externalOutcomeUnknown
      ? `Resultado da chamada externa incerto; item não reenviado automaticamente. ${mensagemErro(error)}`
      : mensagemErro(error);
    const failed = await pool.query(
      `UPDATE processing_job_items AS item
       SET status = 'falhou', last_error = $2, updated_at = NOW()
       WHERE item.id = $1 AND item.status IN ('processando', 'external_sent')
         AND EXISTS (
           SELECT 1 FROM processing_jobs AS job
           WHERE job.id = item.job_id AND job.worker_token = $3::UUID
         )
       RETURNING id`,
      [item.id, message, context.workerToken]
    );
    if (failed.rows[0]) {
      await appendAttemptHistory(job.id, {
        item_id: item.id,
        item_index: item.item_index,
        attempt: error && error.attempts ? error.attempts : item.attempts + 1,
        status: 'falhou',
        error: message,
        at: new Date().toISOString()
      });
    }
  }
  await updateJobProgress(job.id, pool, context.workerToken);
}

async function processPendingItems(job, handlerInfo) {
  await runWithConcurrency(
    Array.from({ length: handlerInfo.concurrency }, (_, index) => index),
    async () => {
      while (true) {
        const item = await claimNextItem(job.id, job.worker_token);
        if (!item) return;
        await processOneItem(job, handlerInfo, item);
      }
    },
    handlerInfo.concurrency
  );
}

async function finalizeJob(jobId, workerToken) {
  const result = await pool.query(
    `WITH counts AS (
       SELECT
         COUNT(*) FILTER (WHERE status = 'concluido')::INTEGER AS successes,
         COUNT(*) FILTER (WHERE status = 'falhou')::INTEGER AS failures,
         COUNT(*) FILTER (WHERE status = 'pendente')::INTEGER AS pending,
         COUNT(*) FILTER (WHERE status = 'processando')::INTEGER AS processing,
         COUNT(*) FILTER (WHERE status = 'external_sent')::INTEGER AS external_sent,
         COUNT(*)::INTEGER AS total
       FROM processing_job_items
       WHERE job_id = $1
     )
     UPDATE processing_jobs AS job
     SET success_items = counts.successes,
         failed_items = counts.failures,
         total_items = counts.total,
         processed_items = counts.successes + counts.failures,
         progress = CASE
           WHEN counts.total = 0 THEN 100
           ELSE FLOOR(((counts.successes + counts.failures)::NUMERIC / counts.total) * 100)::INTEGER
         END,
         status = CASE
           WHEN counts.failures = 0 THEN 'concluido'
           WHEN counts.successes = 0 THEN 'falhou'
           ELSE 'concluido_parcialmente'
         END,
         finished_at = NOW(),
         worker_heartbeat_at = NULL,
         worker_token = NULL,
         execution_time_ms = CASE
           WHEN job.started_at IS NULL THEN 0
           ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - job.started_at)) * 1000))::INTEGER
         END
     FROM counts
     WHERE job.id = $1
       AND job.status = 'processando'
       AND job.worker_token = $2::UUID
       AND counts.pending = 0
       AND counts.processing = 0
       AND counts.external_sent = 0
     RETURNING job.*`,
    [jobId, workerToken]
  );
  return result.rows[0] || null;
}

async function processJob(jobId) {
  const existing = await pool.query(
    `SELECT type FROM processing_jobs
     WHERE id = $1 AND status = 'aguardando'`,
    [jobId]
  );
  const handlerInfo = existing.rows[0] && handlers.get(existing.rows[0].type);
  if (!handlerInfo) return;

  const workerToken = randomUUID();
  const jobResult = await pool.query(
    `UPDATE processing_jobs
     SET status = 'processando',
         started_at = COALESCE(started_at, NOW()),
         worker_heartbeat_at = NOW(),
         worker_token = $2::UUID,
         finished_at = NULL
     WHERE id = $1 AND status = 'aguardando'
     RETURNING *`,
    [jobId, workerToken]
  );
  const job = jobResult.rows[0];
  if (!job) return;

  const abortController = new AbortController();
  jobAbortControllers.set(String(job.id), abortController);
  const heartbeat = setInterval(() => {
    updateJobProgress(job.id, pool, workerToken).catch((error) => {
      registrarFalha(error, `Erro ao atualizar o progresso do job ${job.id}:`);
    });
  }, 1000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  try {
    await processPendingItems(job, handlerInfo);
    await finalizeJob(job.id, workerToken);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.workerToken = workerToken;
    throw failure;
  } finally {
    clearInterval(heartbeat);
    jobAbortControllers.delete(String(job.id));
  }
}

async function markJobFatal(jobId, error) {
  const message = error && error.externalOutcomeUnknown
    ? `Resultado da chamada externa incerto; item não reenviado automaticamente. ${mensagemErro(error)}`
    : mensagemErro(error);
  const workerToken = error && error.workerToken;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activeJob = await client.query(
      'SELECT status, worker_token FROM processing_jobs WHERE id = $1 FOR UPDATE',
      [jobId]
    );
    if (!activeJob.rows[0] ||
        activeJob.rows[0].status !== 'processando' ||
    activeJob.rows[0].worker_token !== workerToken) {
      await client.query('ROLLBACK');
      return;
    }
    await client.query(
      `UPDATE processing_job_items
       SET status = 'falhou', last_error = $2, updated_at = NOW()
       WHERE job_id = $1 AND status IN ('pendente', 'processando', 'external_sent')`,
      [jobId, message]
    );
    await client.query(
      `UPDATE processing_jobs
       SET status = 'falhou',
           failed_items = (SELECT COUNT(*)::INTEGER FROM processing_job_items WHERE job_id = $1 AND status = 'falhou'),
           success_items = (SELECT COUNT(*)::INTEGER FROM processing_job_items WHERE job_id = $1 AND status = 'concluido'),
           total_items = (SELECT COUNT(*)::INTEGER FROM processing_job_items WHERE job_id = $1),
           processed_items = (SELECT COUNT(*)::INTEGER FROM processing_job_items WHERE job_id = $1 AND status IN ('concluido', 'falhou')),
           progress = CASE WHEN (
             SELECT COUNT(*)::INTEGER FROM processing_job_items WHERE job_id = $1
           ) = 0 THEN 100 ELSE FLOOR((
             (SELECT COUNT(*)::NUMERIC FROM processing_job_items WHERE job_id = $1 AND status IN ('concluido', 'falhou')) /
             (SELECT COUNT(*)::NUMERIC FROM processing_job_items WHERE job_id = $1)
           ) * 100)::INTEGER END,
           attempt_history = COALESCE(attempt_history, '[]'::jsonb) || $2::jsonb,
           finished_at = NOW(),
           worker_heartbeat_at = NULL,
           worker_token = NULL,
           execution_time_ms = CASE
             WHEN started_at IS NULL THEN 0
             ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000))::INTEGER
           END
       WHERE id = $1 AND status = 'processando' AND worker_token = $3::UUID`,
      [
        jobId,
        JSON.stringify([{ status: 'falha_worker', error: message, at: new Date().toISOString() }]),
        workerToken
      ]
    );
    await client.query('COMMIT');
  } catch (updateError) {
    await client.query('ROLLBACK');
    throw updateError;
  } finally {
    client.release();
  }
}

async function recoverInterruptedJobs() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const interruptedJobs = await client.query(
      `SELECT id FROM processing_jobs
       WHERE status = 'processando'
         AND COALESCE(worker_heartbeat_at, started_at) <
           NOW() - ($1::INTEGER * INTERVAL '1 second')
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED`,
      [WORKER_HEARTBEAT_TIMEOUT_SECONDS]
    );
    for (const job of interruptedJobs.rows) {
      await client.query(
        `UPDATE processing_job_items
         SET status = 'pendente', updated_at = NOW()
         WHERE job_id = $1 AND status = 'processando'`,
        [job.id]
      );
      const uncertainExternalItems = await client.query(
        `UPDATE processing_job_items
         SET status = 'falhou',
             last_error = 'Worker interrompido após iniciar uma chamada externa; o resultado é incerto e não foi reenviado automaticamente.',
             updated_at = NOW()
         WHERE job_id = $1 AND status = 'external_sent'
         RETURNING id, item_index`,
        [job.id]
      );
      for (const item of uncertainExternalItems.rows) {
        await appendAttemptHistory(job.id, {
          item_id: item.id,
          item_index: item.item_index,
          status: 'external_outcome_unknown',
          at: new Date().toISOString()
        }, client);
      }
      await client.query(
        `UPDATE processing_jobs
         SET status = 'aguardando',
             finished_at = NULL,
             worker_token = NULL,
             attempt_history = COALESCE(attempt_history, '[]'::jsonb) ||
               jsonb_build_array(jsonb_build_object('status', 'recuperado', 'at', NOW()))
         WHERE id = $1 AND status = 'processando'`,
        [job.id]
      );
      await updateJobProgress(job.id, client);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const result = await pool.query(
    `SELECT id, type FROM processing_jobs
     WHERE status = 'aguardando'
     ORDER BY created_at`
  );
  recoveryFinished = true;
  result.rows.forEach((job) => {
    if (handlers.has(job.type)) scheduleJob(job.id);
  });
  if (!recoveryTimer) {
    recoveryTimer = setInterval(() => {
      recoverInterruptedJobs().catch((error) => {
        registrarFalha(error, 'Erro ao recuperar jobs interrompidos:');
      });
    }, RECOVERY_INTERVAL_MS);
    if (typeof recoveryTimer.unref === 'function') recoveryTimer.unref();
  }
  return result.rows.length;
}

async function listJobs(userId, isAdmin, filters = {}) {
  const where = [];
  const values = [];
  if (!isAdmin) {
    values.push(userId);
    where.push(`user_id = $${values.length}`);
  }
  if (filters.status) {
    values.push(filters.status);
    where.push(`status = $${values.length}`);
  }
  if (filters.type) {
    values.push(filters.type);
    where.push(`type = $${values.length}`);
  }
  if (filters.startDate) {
    values.push(filters.startDate);
    where.push(`created_at >= $${values.length}::date`);
  }
  if (filters.endDate) {
    values.push(filters.endDate);
    where.push(`created_at < ($${values.length}::date + INTERVAL '1 day')`);
  }

  let query = `SELECT id, user_id, type, status, total_items, processed_items,
            success_items, failed_items, progress, execution_time_ms,
            payload, attempt_history, created_at, started_at, finished_at
     FROM processing_jobs
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC`;
  query += addPagination(filters, values);
  const result = await pool.query(query, values);
  if (!isAdmin) return { jobs: result.rows };

  const indicators = await pool.query(`
    SELECT
      COUNT(*)::INTEGER AS total_jobs,
      COUNT(*) FILTER (WHERE status = 'aguardando')::INTEGER AS aguardando,
      COUNT(*) FILTER (WHERE status = 'processando')::INTEGER AS processando,
      COUNT(*) FILTER (WHERE status = 'concluido')::INTEGER AS concluidos,
      COUNT(*) FILTER (WHERE status = 'concluido_parcialmente')::INTEGER AS concluidos_parcialmente,
      COUNT(*) FILTER (WHERE status = 'falhou')::INTEGER AS falhos,
      COUNT(*) FILTER (WHERE status = 'cancelado')::INTEGER AS cancelados,
      COALESCE(SUM(total_items), 0)::INTEGER AS total_itens,
      COALESCE(SUM(success_items), 0)::INTEGER AS itens_com_sucesso,
      COALESCE(SUM(failed_items), 0)::INTEGER AS itens_com_falha
    FROM processing_jobs
  `);
  return { jobs: result.rows, indicadores: indicators.rows[0] };
}

async function getJobDetails(id, userId, isAdmin = false) {
  if (!idValido(id)) return erroService('Job não encontrado.', 404);
  const values = [id];
  const ownership = isAdmin ? '' : ' AND user_id = $2';
  if (!isAdmin) values.push(userId);
  const jobResult = await pool.query(
    `SELECT id, user_id, type, status, total_items, processed_items,
            success_items, failed_items, progress, execution_time_ms,
            payload, attempt_history, created_at, started_at, finished_at
     FROM processing_jobs WHERE id = $1${ownership}`,
    values
  );
  const job = jobResult.rows[0];
  if (!job) return erroService('Job não encontrado.', 404);

  const items = await pool.query(
    `SELECT id, job_id, item_index, item_data, status, attempts,
            last_error, idempotency_key, updated_at
     FROM processing_job_items
     WHERE job_id = $1
     ORDER BY item_index`,
    [job.id]
  );
  return { job, items: items.rows, status: 200 };
}

async function cancelJob(id, userId, isAdmin = false) {
  if (!idValido(id)) return erroService('Job não encontrado.', 404);
  const client = await pool.connect();
  let job;
  try {
    await client.query('BEGIN');
    const values = [id];
    let ownership = '';
    if (!isAdmin) {
      values.push(userId);
      ownership = ` AND user_id = $${values.length}`;
    }
    const existing = await client.query(
      `SELECT * FROM processing_jobs WHERE id = $1${ownership} FOR UPDATE`,
      values
    );
    if (!existing.rows[0]) {
      await client.query('ROLLBACK');
      return erroService('Job não encontrado.', 404);
    }
    if (!['aguardando', 'processando'].includes(existing.rows[0].status)) {
      await client.query('ROLLBACK');
      return erroService(`O job não pode ser cancelado no status ${existing.rows[0].status}.`, 409);
    }

    await client.query(
      `UPDATE processing_job_items
       SET status = 'falhou',
           last_error = CASE
             WHEN status = 'external_sent' THEN
               'Job cancelado após iniciar chamada externa; o resultado é incerto.'
             ELSE 'Job cancelado antes de concluir o item.'
           END,
           updated_at = NOW()
       WHERE job_id = $1 AND status IN ('processando', 'external_sent')`,
      [id]
    );
    await client.query(
      `UPDATE processing_jobs
       SET status = 'cancelado',
           finished_at = NOW(),
           worker_heartbeat_at = NULL,
           worker_token = NULL,
           execution_time_ms = CASE
             WHEN started_at IS NULL THEN 0
             ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000))::INTEGER
           END,
           attempt_history = COALESCE(attempt_history, '[]'::jsonb) || $2::jsonb
       WHERE id = $1`,
      [id, JSON.stringify([{ status: 'cancelado', at: new Date().toISOString() }])]
    );
    await updateJobProgress(id, client);
    const result = await client.query(
      `SELECT id, user_id, type, status, total_items, processed_items,
              success_items, failed_items, progress, execution_time_ms,
              payload, attempt_history, created_at, started_at, finished_at
       FROM processing_jobs WHERE id = $1`,
      [id]
    );
    job = result.rows[0];
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const abortController = jobAbortControllers.get(String(id));
  if (abortController) abortController.abort(new Error('Job cancelado pelo usuário.'));
  return { job, status: 200 };
}

async function reprocessFailedItems(id, userId, isAdmin = false) {
  if (!idValido(id)) return erroService('Job não encontrado.', 404);
  const client = await pool.connect();
  let job;
  try {
    await client.query('BEGIN');
    const values = [id];
    let ownership = '';
    if (!isAdmin) {
      values.push(userId);
      ownership = ` AND user_id = $${values.length}`;
    }
    const jobResult = await client.query(
      `SELECT * FROM processing_jobs WHERE id = $1${ownership} FOR UPDATE`,
      values
    );
    job = jobResult.rows[0];
    if (!job) {
      await client.query('ROLLBACK');
      return erroService('Job não encontrado.', 404);
    }
    if (['aguardando', 'processando'].includes(job.status)) {
      await client.query('ROLLBACK');
      return erroService('Não é possível reprocessar enquanto o job está ativo.', 409);
    }

    const countsResult = await client.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'falhou')::INTEGER AS failures,
         COUNT(*) FILTER (WHERE status = 'concluido')::INTEGER AS successes,
         COUNT(*) FILTER (WHERE status IN ('pendente', 'processando', 'external_sent'))::INTEGER AS active
       FROM processing_job_items WHERE job_id = $1`,
      [job.id]
    );
    const counts = countsResult.rows[0];
    if (Number(counts.failures) === 0) {
      await client.query('ROLLBACK');
      return erroService('O job não possui itens com falha para reprocessar.', 409);
    }
    if (Number(counts.active) > 0) {
      await client.query('ROLLBACK');
      return erroService('O job ainda possui itens pendentes e não pode ser reprocessado parcialmente.', 409);
    }

    await client.query(
      `UPDATE processing_job_items
       SET status = 'pendente', last_error = NULL, updated_at = NOW()
       WHERE job_id = $1 AND status = 'falhou'`,
      [job.id]
    );
    const historyEvent = JSON.stringify([{
      status: 'reprocessamento_manual',
      itens: Number(counts.failures),
      at: new Date().toISOString()
    }]);
    await client.query(
      `UPDATE processing_jobs
       SET status = 'aguardando',
           execution_time_ms = 0,
           started_at = NULL,
           finished_at = NULL,
           worker_heartbeat_at = NULL,
           worker_token = NULL,
           attempt_history = COALESCE(attempt_history, '[]'::jsonb) || $2::jsonb
       WHERE id = $1
       RETURNING id`,
      [job.id, historyEvent]
    );
    await updateJobProgress(job.id, client);
    const updateResult = await client.query(
      `SELECT id, user_id, type, status, total_items, processed_items,
              success_items, failed_items, progress, execution_time_ms,
              payload, attempt_history, created_at, started_at, finished_at
       FROM processing_jobs WHERE id = $1`,
      [job.id]
    );
    job = updateResult.rows[0];
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  if (handlers.has(job.type)) scheduleJob(job.id);
  return { job, status: 202 };
}

module.exports = {
  createJob,
  enqueueJob: createJob,
  registerHandler,
  recoverInterruptedJobs,
  listJobs,
  getJobDetails,
  cancelJob,
  reprocessFailedItems,
  JOB_STATUSES
};
