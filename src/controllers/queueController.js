'use strict';

const {
  JOB_STATUSES,
  listJobs,
  getJobDetails,
  cancelJob,
  reprocessFailedItems
} = require('../services/queueService');
const { logError } = require('../utils/logger');

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getJobs(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.jobs)) return result.jobs;
  if (result && Array.isArray(result.data)) return result.data;
  if (result && result.data && Array.isArray(result.data.jobs)) return result.data.jobs;
  if (result && Array.isArray(result.items)) return result.items;
  return [];
}

function jobDurationMs(job) {
  const explicitDuration = Number(job.duration_ms);
  if (job.duration_ms !== null && job.duration_ms !== undefined && Number.isFinite(explicitDuration) && explicitDuration >= 0) {
    return explicitDuration;
  }
  const startValue = job.started_at || job.created_at || job.createdAt;
  const start = startValue ? new Date(startValue).getTime() : null;
  const endValue = job.completed_at || job.finished_at || job.updated_at;
  const end = endValue ? new Date(endValue).getTime() : null;
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return end - start;
  return null;
}

function summarizeJobs(jobs) {
  const summary = {
    total_processing: 0,
    total_waiting: 0,
    total_completed: 0,
    total_failed: 0,
    average_success_rate: 0,
    average_execution_time_ms: 0
  };
  const successRates = [];
  const durations = [];
  jobs.forEach((job) => {
    const status = job.status;
    if (status === 'processando') summary.total_processing++;
    if (status === 'aguardando') summary.total_waiting++;
    if (status === 'concluido' || status === 'concluido_parcialmente') summary.total_completed++;
    if (status === 'falhou' || status === 'concluido_parcialmente') summary.total_failed++;

    const total = Number(job.total_items);
    const successes = job.success_items === null || job.success_items === undefined ? NaN : Number(job.success_items);
    if (Number.isFinite(total) && total > 0) {
      const failures = Number(job.failed_items) || 0;
      const processed = job.processed_items === null || job.processed_items === undefined ? NaN : Number(job.processed_items);
      const successfulItems = Number.isFinite(successes)
        ? successes
        : status === 'concluido'
          ? total
          : Number.isFinite(processed)
            ? Math.max(0, processed - failures)
            : 0;
      successRates.push(Math.max(0, Math.min(100, successfulItems / total * 100)));
    } else if (status === 'concluido') {
      successRates.push(100);
    } else if (status === 'falhou') {
      successRates.push(0);
    }

    const duration = jobDurationMs(job);
    if (duration !== null) durations.push(duration);
  });
  if (successRates.length) {
    summary.average_success_rate = Math.round(successRates.reduce((sum, rate) => sum + rate, 0) / successRates.length * 100) / 100;
  }
  if (durations.length) {
    summary.average_execution_time_ms = Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
  }
  return summary;
}

function summaryValue(source, keys, fallback) {
  for (const key of keys) {
    const value = Number(source && source[key]);
    if (source && source[key] !== null && source[key] !== undefined && Number.isFinite(value)) return value;
  }
  return fallback;
}

async function getQueues(req, res) {
  const filters = {};
  const query = req.query || {};
  if (query.status !== undefined) {
    if (!JOB_STATUSES.includes(query.status)) {
      return res.status(400).json({ erro: 'Filtro status inválido.' });
    }
    filters.status = query.status;
  }
  if (query.type !== undefined) {
    if (typeof query.type !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(query.type)) {
      return res.status(400).json({ erro: 'Filtro type inválido.' });
    }
    filters.type = query.type;
  }
  if (query.startDate !== undefined) {
    if (!isValidDate(query.startDate)) {
      return res.status(400).json({ erro: 'startDate deve usar o formato YYYY-MM-DD.' });
    }
    filters.startDate = query.startDate;
  }
  if (query.endDate !== undefined) {
    if (!isValidDate(query.endDate)) {
      return res.status(400).json({ erro: 'endDate deve usar o formato YYYY-MM-DD.' });
    }
    filters.endDate = query.endDate;
  }
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
    return res.status(400).json({ erro: 'startDate não pode ser posterior a endDate.' });
  }

  try {
    const isAdmin = req.usuario.papel === 'admin';
    const resultado = await listJobs(
      req.usuario.id,
      isAdmin,
      filters
    );
    const jobs = getJobs(resultado);
    const calculated = summarizeJobs(jobs);
    const supplied = resultado && !Array.isArray(resultado)
      ? resultado.summary || resultado.data && resultado.data.summary || {}
      : {};
    const payload = resultado && !Array.isArray(resultado) ? resultado : {};
    return res.json({
      ...payload,
      jobs,
      summary: {
        ...supplied,
        total_processing: summaryValue(supplied, ['total_processing', 'processing', 'processando'], calculated.total_processing),
        total_waiting: summaryValue(supplied, ['total_waiting', 'waiting', 'aguardando'], calculated.total_waiting),
        total_completed: summaryValue(supplied, ['total_completed', 'completed', 'concluidas'], calculated.total_completed),
        total_failed: summaryValue(supplied, ['total_failed', 'failed', 'falhas'], calculated.total_failed),
        average_success_rate: summaryValue(supplied, ['average_success_rate', 'success_rate', 'taxa_sucesso'], calculated.average_success_rate),
        average_execution_time_ms: summaryValue(supplied, ['average_execution_time_ms', 'average_duration_ms', 'tempo_medio_ms'], calculated.average_execution_time_ms),
        scope: isAdmin ? 'global' : 'user'
      }
    });
  } catch (error) {
    logError('Erro ao listar jobs de processamento:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getQueue(req, res) {
  try {
    const resultado = await getJobDetails(
      req.params.id,
      req.usuario.id,
      req.usuario.papel === 'admin'
    );
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    const { status, ...detalhes } = resultado;
    return res.status(status).json(detalhes);
  } catch (error) {
    logError('Erro ao buscar job de processamento:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postCancelQueue(req, res) {
  try {
    const resultado = await cancelJob(
      req.params.id,
      req.usuario.id,
      req.usuario.papel === 'admin'
    );
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.status(resultado.status).json({ job: resultado.job });
  } catch (error) {
    logError('Erro ao cancelar job de processamento:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postRetryQueue(req, res) {
  try {
    const resultado = await reprocessFailedItems(
      req.params.id,
      req.usuario.id,
      req.usuario.papel === 'admin'
    );
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.status(resultado.status).json({ job: resultado.job });
  } catch (error) {
    logError('Erro ao reprocessar itens de job:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = {
  getQueues,
  getQueue,
  postCancelQueue,
  postRetryQueue
};
