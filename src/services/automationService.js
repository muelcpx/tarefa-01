'use strict';

const { randomUUID } = require('crypto');
const { getPool } = require('../config/database');
const { sendDiscordNotification } = require('./integrationService');
const { getPaginationOptions } = require('./paginationContext');

const pool = getPool();
function addPagination(options, values) {
  options = getPaginationOptions(options);
  if (!options || (options.page === undefined && options.limit === undefined)) return '';
  const page = options.page === undefined ? 1 : Number(options.page);
  const requestedLimit = options.limit === undefined ? 50 : Number(options.limit);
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

const triggerTypes = new Set([
  'task_overdue',
  'task_completed',
  'task_due_soon',
  'task_stale',
  'daily_summary'
]);
const actionTypes = new Set(['set_priority_urgent', 'notify_discord', 'notify_alert']);
const schedulerIntervalMs = 30000;
let schedulerTimer = null;
let eventClient = null;
let listenerStarting = false;
let listenerRetryTimer = null;
let engineQueue = Promise.resolve();

function createServiceError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defaultTriggerConfig(triggerType) {
  if (triggerType === 'task_due_soon') return { hours_before: 24 };
  if (triggerType === 'task_stale') return { hours: 24 };
  if (triggerType === 'daily_summary') return { time: '09:00' };
  return {};
}

function buildAutomationInput(payload, existing) {
  const data = payload || {};
  const triggerType = data.trigger_type !== undefined ? data.trigger_type : existing && existing.trigger_type;
  const actionType = data.action_type !== undefined ? data.action_type : existing && existing.action_type;
  if (!triggerTypes.has(triggerType)) throw createServiceError('Condição inválida.');
  if (!actionTypes.has(actionType)) throw createServiceError('Ação inválida.');
  if (triggerType === 'task_completed' && actionType !== 'notify_discord') {
    throw createServiceError('A condição de tarefa concluída deve enviar uma notificação ao Discord.');
  }
  if (triggerType === 'daily_summary' && actionType === 'set_priority_urgent') {
    throw createServiceError('O resumo diário precisa registrar ou enviar uma notificação.');
  }

  const triggerConfig = data.trigger_config !== undefined
    ? data.trigger_config
    : existing && existing.trigger_config !== undefined
      ? existing.trigger_config
      : defaultTriggerConfig(triggerType);
  const actionConfig = data.action_config !== undefined
    ? data.action_config
    : existing && existing.action_config !== undefined
      ? existing.action_config
      : {};
  if (!isObject(triggerConfig) || !isObject(actionConfig)) {
    throw createServiceError('As configurações de condição e ação devem ser objetos.');
  }

  if (triggerType === 'task_due_soon') {
    const hoursBefore = Number(triggerConfig.hours_before === undefined ? 24 : triggerConfig.hours_before);
    if (!Number.isFinite(hoursBefore) || hoursBefore < 1 || hoursBefore > 720) {
      throw createServiceError('O prazo de antecedência deve estar entre 1 e 720 horas.');
    }
    triggerConfig.hours_before = hoursBefore;
  } else if (triggerType === 'task_stale') {
    const hours = Number(triggerConfig.hours === undefined ? 24 : triggerConfig.hours);
    if (!Number.isFinite(hours) || hours < 1 || hours > 8760) {
      throw createServiceError('O período sem atualização deve estar entre 1 e 8760 horas.');
    }
    triggerConfig.hours = hours;
  } else if (triggerType === 'daily_summary') {
    const time = triggerConfig.time === undefined ? '09:00' : triggerConfig.time;
    if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw createServiceError('Informe um horário válido no formato HH:MM (UTC).');
    }
    triggerConfig.time = time;
  }

  const name = data.name !== undefined ? data.name : existing && existing.name;
  const description = data.description !== undefined ? data.description : existing && existing.description;
  const frequency = data.frequency_minutes !== undefined
    ? Number(data.frequency_minutes)
    : existing
      ? Number(existing.frequency_minutes)
      : triggerType === 'daily_summary' ? 1440 : 15;
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 120) {
    throw createServiceError('O nome deve conter entre 1 e 120 caracteres.');
  }
  if (description !== null && description !== undefined && typeof description !== 'string') {
    throw createServiceError('A descrição deve ser um texto.');
  }
  if (typeof description === 'string' && description.length > 2000) {
    throw createServiceError('A descrição não pode exceder 2000 caracteres.');
  }
  if (!Number.isInteger(frequency) || frequency < 1 || frequency > 10080) {
    throw createServiceError('A frequência deve estar entre 1 e 10080 minutos.');
  }

  return {
    name: name.trim(),
    description: typeof description === 'string' ? description.trim() || null : null,
    trigger_type: triggerType,
    trigger_config: triggerConfig,
    action_type: actionType,
    action_config: actionConfig,
    frequency_minutes: frequency
  };
}

function calculateNextRun(automation, from = new Date()) {
  if (automation.trigger_type === 'daily_summary') {
    const time = automation.trigger_config && automation.trigger_config.time || '09:00';
    const parts = time.split(':').map(Number);
    const next = new Date(from);
    next.setUTCHours(parts[0], parts[1], 0, 0);
    if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  return new Date(from.getTime() + Number(automation.frequency_minutes) * 60000);
}

function timeBucket(automation, now = new Date()) {
  if (automation.trigger_type === 'task_completed' || automation.trigger_type === 'daily_summary') {
    return now.toISOString().slice(0, 10);
  }
  const interval = Math.max(1, Number(automation.frequency_minutes) || 15) * 60000;
  return String(Math.floor(now.getTime() / interval));
}

function taskMessage(automation, task) {
  const title = task && task.titulo ? task.titulo : 'Sem título';
  if (automation.trigger_type === 'task_completed') return `Tarefa concluída: ${title}.`;
  if (automation.trigger_type === 'task_overdue') return `Tarefa atrasada: ${title}. Prazo: ${task.prazo}.`;
  if (automation.trigger_type === 'task_due_soon') return `Tarefa vence em breve: ${title}. Prazo: ${task.prazo}.`;
  if (automation.trigger_type === 'task_stale') {
    const hours = Number(automation.trigger_config.hours) || 24;
    return `Tarefa sem atualização há pelo menos ${hours}h: ${title}.`;
  }
  return '';
}

async function listAutomations(userId) {
  const result = await pool.query(
    `SELECT * FROM automations
     WHERE user_id = $1
     ORDER BY created_at DESC, id DESC`,
    [userId]
  );
  return result.rows;
}

async function getAutomation(id, userId) {
  if (!Number.isInteger(Number(id)) || Number(id) < 1) return null;
  const result = await pool.query(
    'SELECT * FROM automations WHERE id = $1 AND user_id = $2',
    [Number(id), userId]
  );
  return result.rows[0] || null;
}

async function createAutomation(userId, payload) {
  const automation = buildAutomationInput(payload);
  const nextRun = calculateNextRun(automation);
  const result = await pool.query(
    `INSERT INTO automations
      (user_id, name, description, trigger_type, trigger_config, action_type, action_config, frequency_minutes, next_run_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, $9)
     RETURNING *`,
    [
      userId,
      automation.name,
      automation.description,
      automation.trigger_type,
      JSON.stringify(automation.trigger_config),
      automation.action_type,
      JSON.stringify(automation.action_config),
      automation.frequency_minutes,
      nextRun
    ]
  );
  return result.rows[0];
}

async function updateAutomation(id, userId, payload) {
  const existing = await getAutomation(id, userId);
  if (!existing) return null;
  const automation = buildAutomationInput(payload, existing);
  const result = await pool.query(
    `UPDATE automations
     SET name = $1, description = $2, trigger_type = $3, trigger_config = $4::jsonb,
         action_type = $5, action_config = $6::jsonb, frequency_minutes = $7,
         next_run_at = CASE WHEN is_active THEN $8 ELSE NULL END, updated_at = NOW()
     WHERE id = $9 AND user_id = $10
     RETURNING *`,
    [
      automation.name,
      automation.description,
      automation.trigger_type,
      JSON.stringify(automation.trigger_config),
      automation.action_type,
      JSON.stringify(automation.action_config),
      automation.frequency_minutes,
      calculateNextRun(automation),
      Number(id),
      userId
    ]
  );
  return result.rows[0] || null;
}

async function toggleAutomation(id, userId) {
  const existing = await getAutomation(id, userId);
  if (!existing) return null;
  const isActive = !existing.is_active;
  const nextRun = isActive ? calculateNextRun(existing) : null;
  const result = await pool.query(
    `UPDATE automations
     SET is_active = $1, next_run_at = $2, updated_at = NOW()
     WHERE id = $3 AND user_id = $4
     RETURNING *`,
    [isActive, nextRun, Number(id), userId]
  );
  return result.rows[0] || null;
}

async function deleteAutomation(id, userId) {
  if (!Number.isInteger(Number(id)) || Number(id) < 1) return null;
  const result = await pool.query(
    'DELETE FROM automations WHERE id = $1 AND user_id = $2 RETURNING id',
    [Number(id), userId]
  );
  return result.rows[0] || null;
}

async function getAutomationExecutions(id, userId, options = {}) {
  const automation = await getAutomation(id, userId);
  if (!automation) return null;
  const values = [Number(id), userId];
  let query = `SELECT id, automation_id, user_id, task_id, status, details, executed_at
     FROM automation_executions
     WHERE automation_id = $1 AND user_id = $2
     ORDER BY executed_at DESC
     `;
  query += addPagination(options, values) || ' LIMIT 100';
  const result = await pool.query(query, values);
  return result.rows;
}

async function findMatchingTasks(automation, event) {
  const userId = automation.user_id;
  if (automation.trigger_type === 'task_completed') {
    if (event && event.taskId) {
      const result = await pool.query(
        `SELECT id, titulo, prazo, prioridade, categoria, status
         FROM tarefas WHERE id = $1 AND usuario_id = $2 AND status = 'concluido'`,
        [event.taskId, userId]
      );
      return result.rows;
    }
    const result = await pool.query(
      `SELECT id, titulo, prazo, prioridade, categoria, status
       FROM tarefas WHERE usuario_id = $1 AND status = 'concluido'
       ORDER BY id DESC LIMIT 100`,
      [userId]
    );
    return result.rows;
  }
  if (automation.trigger_type === 'task_overdue') {
    const result = await pool.query(
      `SELECT id, titulo, prazo, prioridade, categoria, status
       FROM tarefas
       WHERE usuario_id = $1 AND status <> 'concluido' AND prazo < CURRENT_DATE
       ORDER BY prazo ASC, id ASC LIMIT 500`,
      [userId]
    );
    return result.rows;
  }
  if (automation.trigger_type === 'task_due_soon') {
    const daysAhead = Math.max(1, Math.ceil(Number(automation.trigger_config.hours_before || 24) / 24));
    const result = await pool.query(
      `SELECT id, titulo, prazo, prioridade, categoria, status
       FROM tarefas
       WHERE usuario_id = $1 AND status <> 'concluido'
         AND prazo >= CURRENT_DATE AND prazo <= CURRENT_DATE + $2::integer
       ORDER BY prazo ASC, id ASC LIMIT 500`,
      [userId, daysAhead]
    );
    return result.rows;
  }
  if (automation.trigger_type === 'task_stale') {
    const hours = Number(automation.trigger_config.hours || 24);
    const result = await pool.query(
      `SELECT t.id, t.titulo, t.prazo, t.prioridade, t.categoria, t.status
       FROM tarefas t
       WHERE t.usuario_id = $1 AND t.status <> 'concluido'
         AND COALESCE(
           (SELECT MAX(h.created_at) FROM task_history h
            WHERE h.task_id = t.id AND h.user_id = t.usuario_id),
           t.data_criacao
         ) <= NOW() - ($2::double precision * INTERVAL '1 hour')
       ORDER BY t.id ASC LIMIT 500`,
      [userId, hours]
    );
    return result.rows;
  }
  return [];
}

async function dailySummary(userId) {
  const result = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status <> 'concluido')::integer AS pending,
       COUNT(*) FILTER (WHERE status <> 'concluido' AND prazo < CURRENT_DATE)::integer AS overdue
     FROM tarefas WHERE usuario_id = $1`,
    [userId]
  );
  const row = result.rows[0] || { pending: 0, overdue: 0 };
  return `Resumo diário: ${row.pending || 0} tarefas pendentes, ${row.overdue || 0} atrasadas.`;
}

async function performAction(automation, task) {
  if (automation.action_type === 'set_priority_urgent') {
    const result = await pool.query(
      `UPDATE tarefas SET prioridade = 'urgente'
       WHERE id = $1 AND usuario_id = $2 AND prioridade <> 'urgente'
       RETURNING id`,
      [task.id, automation.user_id]
    );
    return result.rowCount
      ? 'Prioridade alterada para urgente.'
      : 'A tarefa já estava com prioridade urgente.';
  }
  if (automation.action_type === 'notify_discord') {
    const message = automation.trigger_type === 'daily_summary'
      ? await dailySummary(automation.user_id)
      : taskMessage(automation, task);
    const result = await sendDiscordNotification(automation.user_id, message);
    if (!result.ok) throw new Error(result.erro || 'Não foi possível enviar a notificação ao Discord.');
    return 'Notificação enviada ao Discord.';
  }
  return automation.trigger_type === 'daily_summary'
    ? await dailySummary(automation.user_id)
    : taskMessage(automation, task) || 'Alerta registrado no histórico de execuções.';
}

async function claimExecution(automation, taskId, key) {
  const result = await pool.query(
    `INSERT INTO automation_executions
      (automation_id, user_id, task_id, dedup_key, status, details)
     VALUES ($1, $2, $3, $4, 'skipped', 'Execução em andamento')
     ON CONFLICT (dedup_key) DO NOTHING
     RETURNING id`,
    [automation.id, automation.user_id, taskId, key]
  );
  return result.rows[0] || null;
}

async function executeOne(automation, task, options = {}) {
  const now = new Date();
  const suffix = options.manual ? `manual_${randomUUID()}` : timeBucket(automation, now);
  const key = task
    ? `auto_${automation.id}_task_${task.id}_${suffix}`
    : `auto_${automation.id}_${automation.trigger_type}_${suffix}`;
  const claim = await claimExecution(automation, task ? task.id : null, key);
  if (!claim) return { status: 'skipped', task_id: task ? task.id : null, details: 'Execução duplicada ignorada.' };

  try {
    const details = await performAction(automation, task);
    await pool.query(
      `UPDATE automation_executions SET status = 'success', details = $1
       WHERE id = $2`,
      [details, claim.id]
    );
    return { status: 'success', task_id: task ? task.id : null, details };
  } catch (error) {
    const details = String(error && error.message || 'Falha ao executar automação').slice(0, 2000);
    await pool.query(
      `UPDATE automation_executions SET status = 'error', details = $1
       WHERE id = $2`,
      [details, claim.id]
    );
    return { status: 'error', task_id: task ? task.id : null, details };
  }
}

async function recordNoMatch(automation, options = {}) {
  const suffix = options.manual ? `manual_${randomUUID()}` : timeBucket(automation);
  const key = `auto_${automation.id}_empty_${suffix}`;
  const claim = await claimExecution(automation, null, key);
  if (!claim) {
    return { status: 'skipped', task_id: null, details: 'Execução duplicada ignorada.' };
  }
  const details = 'Nenhuma tarefa corresponde à condição.';
  await pool.query(
    `UPDATE automation_executions SET status = 'skipped', details = $1 WHERE id = $2`,
    [details, claim.id]
  );
  return { status: 'skipped', task_id: null, details };
}

async function updateSchedule(automation) {
  const nextRun = automation.is_active ? calculateNextRun(automation) : null;
  await pool.query(
    `UPDATE automations
     SET last_run_at = NOW(), next_run_at = $1, updated_at = NOW()
     WHERE id = $2 AND user_id = $3`,
    [nextRun, automation.id, automation.user_id]
  );
}

async function executeAutomation(automation, options = {}) {
  let executions = [];
  try {
    if (automation.trigger_type === 'daily_summary') {
      executions.push(await executeOne(automation, null, options));
    } else {
      const tasks = await findMatchingTasks(automation, options.event);
      for (const task of tasks) executions.push(await executeOne(automation, task, options));
      if (!tasks.length) executions.push(await recordNoMatch(automation, options));
    }
    return {
      automation_id: automation.id,
      status: executions.some(item => item.status === 'error')
        ? 'error'
        : executions.some(item => item.status === 'success')
          ? 'success'
          : 'skipped',
      executions
    };
  } finally {
    await updateSchedule(automation);
  }
}

async function runAutomationNow(id, userId) {
  const automation = await getAutomation(id, userId);
  if (!automation) return null;
  return executeAutomation(automation, { manual: true });
}

async function executeEngine(options = {}) {
  if (options.eventType) {
    if (!triggerTypes.has(options.eventType) || !Number.isInteger(Number(options.userId)) || Number(options.userId) < 1) return [];
    const result = await pool.query(
      `SELECT * FROM automations
       WHERE is_active = true AND trigger_type = $1 AND user_id = $2
       ORDER BY id`,
      [options.eventType, Number(options.userId)]
    );
    const runs = [];
    for (const automation of result.rows) {
      runs.push(await executeAutomation(automation, {
        event: { taskId: Number(options.taskId) || null }
      }));
    }
    return runs;
  }

  const result = await pool.query(
    `SELECT * FROM automations
     WHERE is_active = true AND next_run_at <= NOW()
     ORDER BY next_run_at, id
     LIMIT 100`
  );
  const runs = [];
  for (const automation of result.rows) runs.push(await executeAutomation(automation));
  return runs;
}

function runAutomationEngine(options = {}) {
  const run = engineQueue.then(() => executeEngine(options));
  engineQueue = run.catch(error => {
    console.error('Falha no motor de automações:', error);
  });
  return run;
}

function handleTaskNotification(notification) {
  let event;
  try {
    event = JSON.parse(notification.payload);
  } catch (error) {
    console.error('Notificação de automação inválida:', error);
    return;
  }
  runAutomationEngine(event).catch(error => {
    console.error('Falha ao processar evento de automação:', error);
  });
}

function scheduleListenerRetry() {
  if (process.env.NODE_ENV === 'test' || listenerRetryTimer) return;
  listenerRetryTimer = setTimeout(() => {
    listenerRetryTimer = null;
    startAutomationEventListener();
  }, 5000);
  if (typeof listenerRetryTimer.unref === 'function') listenerRetryTimer.unref();
}

async function startAutomationEventListener() {
  if (process.env.NODE_ENV === 'test' || eventClient || listenerStarting) return;
  listenerStarting = true;
  let client;
  try {
    client = await pool.connect();
    await client.query('LISTEN automation_task_events');
    eventClient = client;
    client.on('notification', handleTaskNotification);
    client.on('error', error => {
      if (eventClient !== client) return;
      console.error('Conexão de eventos de automação encerrada:', error);
      eventClient = null;
      client.release(true);
      scheduleListenerRetry();
    });
  } catch (error) {
    if (client && eventClient !== client) client.release(true);
    console.error('Não foi possível iniciar o listener de automações:', error);
    scheduleListenerRetry();
  } finally {
    listenerStarting = false;
  }
}

function startAutomationScheduler() {
  if (process.env.NODE_ENV === 'test' || schedulerTimer) return schedulerTimer;
  schedulerTimer = setInterval(() => {
    runAutomationEngine().catch(error => {
      console.error('Falha no ciclo agendado de automações:', error);
    });
  }, schedulerIntervalMs);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  return schedulerTimer;
}

function stopAutomationScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = null;
  if (listenerRetryTimer) clearTimeout(listenerRetryTimer);
  listenerRetryTimer = null;
  if (eventClient) {
    eventClient.release();
    eventClient = null;
  }
}

module.exports = {
  createAutomation,
  deleteAutomation,
  getAutomation,
  getAutomationExecutions,
  listAutomations,
  runAutomationEngine,
  runAutomationNow,
  startAutomationEventListener,
  startAutomationScheduler,
  stopAutomationScheduler,
  toggleAutomation,
  updateAutomation
};
