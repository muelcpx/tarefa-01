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
    const resultado = await listJobs(
      req.usuario.id,
      req.usuario.papel === 'admin',
      filters
    );
    return res.json(resultado);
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
