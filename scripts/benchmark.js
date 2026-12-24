'use strict';

require('dotenv').config();
if (process.env.NODE_ENV === 'test') {
  require('dotenv').config({ path: '.env.test' });
}

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Benchmark bloqueado: NODE_ENV=test é obrigatório.');
}

const { assertTestDatabaseSafety } = require('../src/config');
assertTestDatabaseSafety();

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { initializeDatabase, getPool } = require('../src/config/database');
const { initializeAutomationDatabase } = require('../database');

const USER_COUNT = 100;
const TASK_COUNT = 50000;
const HISTORY_COUNT = 100000;
const JOB_COUNT = 10000;
const BATCH_SIZE = 400;
const USER_PREFIX = 'benchmark-005-';
const RUN_PREFIX = `b005-${Date.now()}`;

function placeholders(rowCount, columnCount) {
  let parameter = 1;
  return Array.from({ length: rowCount }, () => {
    const row = Array.from({ length: columnCount }, () => `$${parameter++}`);
    return `(${row.join(', ')})`;
  }).join(', ');
}

function batches(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function pagination(options = {}) {
  const page = options.page === undefined ? 1 : Number(options.page);
  const limit = options.limit === undefined ? 50 : Math.min(Number(options.limit), 100);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Benchmark page/limit inválidos.');
  }
  return { page, limit, offset: (page - 1) * limit };
}

async function measure(operation) {
  const started = performance.now();
  const result = await operation();
  return { elapsed_ms: Number((performance.now() - started).toFixed(2)), result };
}

async function deleteIfExists(pool, relation, sql, values) {
  const check = await pool.query('SELECT to_regclass($1) IS NOT NULL AS exists', [relation]);
  if (check.rows[0].exists) await pool.query(sql, values);
}

async function clearPreviousBenchmarkData(pool) {
  const users = await pool.query(
    'SELECT id FROM usuarios WHERE email LIKE $1',
    [`${USER_PREFIX}%@example.test`]
  );
  const ids = users.rows.map((row) => row.id);
  if (ids.length === 0) return;

  await deleteIfExists(
    pool,
    'processing_job_items',
    `DELETE FROM processing_job_items
     WHERE job_id IN (SELECT id FROM processing_jobs WHERE user_id = ANY($1::INTEGER[]))`,
    [ids]
  );
  await deleteIfExists(
    pool,
    'processing_jobs',
    'DELETE FROM processing_jobs WHERE user_id = ANY($1::INTEGER[])',
    [ids]
  );
  await deleteIfExists(
    pool,
    'integration_logs',
    'DELETE FROM integration_logs WHERE user_id = ANY($1::INTEGER[])',
    [ids]
  );
  await deleteIfExists(
    pool,
    'automation_executions',
    'DELETE FROM automation_executions WHERE user_id = ANY($1::INTEGER[])',
    [ids]
  );
  await deleteIfExists(
    pool,
    'logs_sistema',
    'DELETE FROM logs_sistema WHERE usuario_id = ANY($1::INTEGER[])',
    [ids]
  );
  await pool.query(
    `DELETE FROM task_history
     WHERE user_id = ANY($1::INTEGER[])
        OR task_id IN (SELECT id FROM tarefas WHERE usuario_id = ANY($1::INTEGER[]))`,
    [ids]
  );
  await pool.query('DELETE FROM tarefas WHERE usuario_id = ANY($1::INTEGER[])', [ids]);
  await pool.query('DELETE FROM usuarios WHERE id = ANY($1::INTEGER[])', [ids]);
}

async function createUsers(pool) {
  const values = [];
  for (let index = 0; index < USER_COUNT; index += 1) {
    values.push(`${USER_PREFIX}${index + 1}@example.test`, `Benchmark ${index + 1}`, 'benchmark-only');
  }
  const result = await pool.query(
    `INSERT INTO usuarios (email, nome, senha_hash)
     VALUES ${placeholders(USER_COUNT, 3)}
     ON CONFLICT (email) DO UPDATE SET nome = EXCLUDED.nome
     RETURNING id`,
    values
  );
  return result.rows.map((row) => row.id);
}

async function createTasks(pool, userIds) {
  const storedTasks = [];
  const startTime = Date.now() - 90 * 86400000;
  for (const [batchIndex, group] of batches(
    Array.from({ length: TASK_COUNT }, (_, index) => index),
    BATCH_SIZE
  ).entries()) {
    const rows = group.map((index) => {
      const state = ['a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido'][index % 4];
      const createdAt = new Date(startTime + ((index * 17) % (90 * 86400000))).toISOString();
      const dueDate = new Date(Date.now() + ((index % 120) - 30) * 86400000)
        .toISOString().slice(0, 10);
      return [
        `Tarefa de benchmark ${RUN_PREFIX} ${index}`,
        `Descrição gerada para a medição de carga ${index}.`,
        dueDate,
        ['baixa', 'media', 'alta', 'urgente'][index % 4],
        `Categoria ${index % 12}`,
        state,
        userIds[index % userIds.length],
        createdAt
      ];
    });
    const values = rows.flat();
    const result = await pool.query(
      `INSERT INTO tarefas
         (titulo, descricao, prazo, prioridade, categoria, status, usuario_id, data_criacao)
       VALUES ${placeholders(rows.length, 8)}
       RETURNING id, usuario_id, status, prazo, data_criacao`,
      values
    );
    storedTasks.push(...result.rows);
    if (batchIndex % 25 === 0) {
      console.log(`Tarefas inseridas: ${storedTasks.length}/${TASK_COUNT}`);
    }
  }
  return storedTasks;
}

async function createHistory(pool, tasks) {
  let inserted = 0;
  const historyRows = [];
  for (const task of tasks) {
    const createdAt = new Date(task.data_criacao);
    const changedAt = new Date(createdAt.getTime() + 2 * 86400000);
    historyRows.push([
      task.id, task.usuario_id, 'criacao', null, null,
      'Tarefa de benchmark criada.', createdAt.toISOString()
    ]);
    historyRows.push([
      task.id,
      task.usuario_id,
      task.status === 'concluido' ? 'mudanca_status' : 'mudanca_prioridade',
      task.status === 'concluido' ? 'status' : 'prioridade',
      task.status === 'concluido' ? 'em_desenvolvimento' : 'media',
      task.status === 'concluido' ? 'concluido' : 'alta',
      changedAt.toISOString()
    ]);
  }

  for (const group of batches(historyRows, BATCH_SIZE)) {
    await pool.query(
      `INSERT INTO task_history
         (task_id, user_id, action, field, old_value, new_value, created_at)
       VALUES ${placeholders(group.length, 7)}`,
      group.flat()
    );
    inserted += group.length;
  }
  return inserted;
}

async function createProcessingOperations(pool, userIds) {
  let insertedJobs = 0;
  let insertedItems = 0;
  let sequence = 0;
  for (const group of batches(
    Array.from({ length: JOB_COUNT }, (_, index) => index),
    250
  )) {
    const jobValues = [];
    for (const index of group) {
      jobValues.push(
        userIds[index % userIds.length],
        'benchmark005',
        'concluido',
        1,
        1,
        1,
        0,
        100,
        JSON.stringify({ benchmark: RUN_PREFIX, index }),
        new Date()
      );
    }
    const jobs = await pool.query(
      `INSERT INTO processing_jobs
         (user_id, type, status, total_items, processed_items, success_items,
          failed_items, progress, payload, finished_at)
       VALUES ${placeholders(group.length, 10)}
       RETURNING id`,
      jobValues
    );
    insertedJobs += jobs.rows.length;

    const itemValues = [];
    for (const job of jobs.rows) {
      itemValues.push(
        job.id,
        0,
        JSON.stringify({ benchmark: RUN_PREFIX, sequence }),
        `${RUN_PREFIX}-job-item-${sequence++}`,
        'concluido',
        1,
        new Date()
      );
    }
    await pool.query(
      `INSERT INTO processing_job_items
         (job_id, item_index, item_data, idempotency_key, status, attempts, updated_at)
       VALUES ${placeholders(jobs.rows.length, 7)}`,
      itemValues
    );
    insertedItems += jobs.rows.length;
  }
  return { jobs: insertedJobs, items: insertedItems };
}

function collectPlanIndexes(node, names = []) {
  if (node['Index Name']) names.push(node['Index Name']);
  for (const child of node.Plans || []) collectPlanIndexes(child, names);
  return names;
}

async function explainIndexUse(pool, userId) {
  const query = `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT id FROM tarefas
    WHERE usuario_id = $1 AND status = 'concluido'
    ORDER BY data_criacao DESC
    LIMIT 50`;
  const natural = await pool.query(query, [userId]);
  const naturalPlan = natural.rows[0]['QUERY PLAN'][0];
  const naturalIndexes = collectPlanIndexes(naturalPlan.Plan);

  if (naturalIndexes.length > 0) {
    return { natural_plan: naturalPlan, natural_indexes: naturalIndexes, confirmed: true };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    const forced = await client.query(query, [userId]);
    const forcedPlan = forced.rows[0]['QUERY PLAN'][0];
    const forcedIndexes = collectPlanIndexes(forcedPlan.Plan);
    return {
      natural_plan: naturalPlan,
      natural_indexes: naturalIndexes,
      index_eligibility_plan: forcedPlan,
      index_eligibility_indexes: forcedIndexes,
      confirmed: forcedIndexes.length > 0
    };
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function main() {
  const testUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL_TEST;
  if (!testUrl) throw new Error('Configure TEST_DATABASE_URL para o benchmark.');
  if (process.env.DATABASE_URL && testUrl === process.env.DATABASE_URL) {
    throw new Error('Benchmark bloqueado: o banco de testes é igual ao de produção.');
  }

  const pool = getPool();
  try {
    await initializeDatabase();
    await initializeAutomationDatabase(pool);
    await clearPreviousBenchmarkData(pool);

    const benchmarkStarted = performance.now();
    const userIds = await createUsers(pool);
    if (userIds.length !== USER_COUNT) throw new Error('Não foram criados os 100 usuários do benchmark.');
    const tasks = await createTasks(pool, userIds);
    if (tasks.length !== TASK_COUNT) throw new Error('Não foram criadas as 50.000 tarefas do benchmark.');
    const historyCount = await createHistory(pool, tasks);
    if (historyCount !== HISTORY_COUNT) {
      throw new Error('Não foram criados os 100.000 registros de histórico do benchmark.');
    }
    const bulkProcessing = await measure(() => createProcessingOperations(pool, userIds));
    if (bulkProcessing.result.jobs !== JOB_COUNT || bulkProcessing.result.items !== JOB_COUNT) {
      throw new Error('Não foram criados os 10.000 jobs e itens do benchmark.');
    }
    await pool.query('ANALYZE tarefas');
    await pool.query('ANALYZE task_history');

    const page = pagination({ page: 1, limit: 50 });
    const pagedTasks = await measure(() => pool.query(
      `SELECT id, titulo, status, prioridade, prazo, data_criacao
       FROM tarefas
       WHERE usuario_id = $1
       ORDER BY data_criacao DESC
       LIMIT $2 OFFSET $3`,
      [userIds[0], page.limit, page.offset]
    ));
    const dashboard = require('../src/services/dashboard.service');
    const dashboardLoad = await measure(() => dashboard.gerarDashboard(userIds[0], { period: '30d' }));
    const explain = await explainIndexUse(pool, userIds[0]);
    if (!explain.confirmed) {
      throw new Error('EXPLAIN ANALYZE não encontrou índice utilizável para a consulta paginada.');
    }

    const memory = process.memoryUsage();
    const summary = {
      generated_at: new Date().toISOString(),
      environment: 'test',
      dataset: {
        users: userIds.length,
        tasks: tasks.length,
        task_history: historyCount,
        processing_jobs: bulkProcessing.result.jobs,
        processing_job_items: bulkProcessing.result.items
      },
      timings_ms: {
        task_page: pagedTasks.elapsed_ms,
        dashboard_30d: dashboardLoad.elapsed_ms,
        bulk_processing_insert: bulkProcessing.elapsed_ms,
        total_setup_and_measurement: Number((performance.now() - benchmarkStarted).toFixed(2))
      },
      memory_bytes: {
        rss: memory.rss,
        heap_used: memory.heapUsed,
        external: memory.external,
        array_buffers: memory.arrayBuffers
      },
      explain_analyze: explain
    };

    const outputPath = path.join(__dirname, '..', 'docs', 'BENCHMARK_RESULTADOS.json');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Benchmark falhou:', error.message);
  process.exitCode = 1;
});
