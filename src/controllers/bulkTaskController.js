'use strict';

const queueService = require('../services/queueService');
const {
  exportTasksToCsv,
  parseCsvRecords,
  ALLOWED_STATUSES,
  ALLOWED_PRIORITIES
} = require('../services/bulkTaskService');
const { logError } = require('../utils/logger');

const MAX_BULK_ITEMS = 5000;
const MAX_CSV_BYTES = 5 * 1024 * 1024;

function sendJobResponse(res, result) {
  if (result.erro) return res.status(result.status || 400).json({ erro: result.erro });
  return res.status(202).json({ jobId: result.job.id });
}

function validTaskIds(taskIds) {
  if (!Array.isArray(taskIds) || taskIds.length === 0 || taskIds.length > MAX_BULK_ITEMS) return false;
  const parsed = taskIds.map(Number);
  return parsed.every((id) => Number.isInteger(id) && id > 0) &&
    new Set(parsed).size === parsed.length;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function postBulkCreate(req, res) {
  try {
    const tasks = req.body && req.body.tasks;
    if (!Array.isArray(tasks) || tasks.length === 0 || tasks.length > MAX_BULK_ITEMS ||
        tasks.some((task) => task === null || typeof task !== 'object' || Array.isArray(task))) {
      return res.status(400).json({ erro: `tasks deve ser uma lista de 1 a ${MAX_BULK_ITEMS} objetos.` });
    }
    const result = await queueService.createJob(req.usuario.id, 'bulk_create', tasks);
    return sendJobResponse(res, result);
  } catch (error) {
    logError('Erro ao enfileirar criação em massa:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postBulkDelete(req, res) {
  try {
    const taskIds = req.body && req.body.taskIds;
    if (!validTaskIds(taskIds)) {
      return res.status(400).json({ erro: `taskIds deve conter de 1 a ${MAX_BULK_ITEMS} IDs únicos e válidos.` });
    }
    const items = taskIds.map((taskId) => ({ taskId: Number(taskId) }));
    const result = await queueService.createJob(req.usuario.id, 'bulk_delete', items);
    return sendJobResponse(res, result);
  } catch (error) {
    logError('Erro ao enfileirar exclusão em massa:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function patchBulkUpdate(req, res) {
  try {
    const body = req.body || {};
    if (!validTaskIds(body.taskIds)) {
      return res.status(400).json({ erro: `taskIds deve conter de 1 a ${MAX_BULK_ITEMS} IDs únicos e válidos.` });
    }

    const allowedKeys = new Set(['taskIds', 'status', 'priority', 'category', 'dueDate']);
    if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
      return res.status(400).json({ erro: 'A solicitação contém campos não suportados.' });
    }
    const fields = {};
    if (Object.prototype.hasOwnProperty.call(body, 'status')) fields.status = body.status;
    if (Object.prototype.hasOwnProperty.call(body, 'priority')) fields.priority = body.priority;
    if (Object.prototype.hasOwnProperty.call(body, 'category')) fields.category = body.category;
    if (Object.prototype.hasOwnProperty.call(body, 'dueDate')) fields.dueDate = body.dueDate;
    if (Object.keys(fields).length === 0) {
      return res.status(400).json({ erro: 'Informe ao menos um campo para atualizar.' });
    }
    if (fields.status !== undefined && !ALLOWED_STATUSES.includes(fields.status)) {
      return res.status(400).json({ erro: 'status inválido.' });
    }
    if (fields.priority !== undefined && !ALLOWED_PRIORITIES.includes(fields.priority)) {
      return res.status(400).json({ erro: 'priority inválida.' });
    }
    if (fields.category !== undefined && fields.category !== null && typeof fields.category !== 'string') {
      return res.status(400).json({ erro: 'category deve ser um texto ou null.' });
    }
    if (fields.dueDate !== undefined && fields.dueDate !== null && !validDate(fields.dueDate)) {
      return res.status(400).json({ erro: 'dueDate deve ser uma data válida no formato YYYY-MM-DD ou null.' });
    }

    const items = body.taskIds.map((taskId) => ({ taskId: Number(taskId), fields }));
    const result = await queueService.createJob(req.usuario.id, 'bulk_update', items, { fields });
    return sendJobResponse(res, result);
  } catch (error) {
    logError('Erro ao enfileirar atualização em massa:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_CSV_BYTES) {
        tooLarge = true;
        const error = new Error('O arquivo CSV excede o limite de 5 MB.');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function parseMultipartCsv(buffer, contentType) {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundaryValue = boundaryMatch && (boundaryMatch[1] || boundaryMatch[2]).trim();
  if (!boundaryValue || boundaryValue.length > 70) throw new Error('Boundary multipart inválido.');

  const boundary = Buffer.from(`--${boundaryValue}`);
  const separator = Buffer.concat([Buffer.from('\r\n'), boundary]);
  const headerSeparator = Buffer.from('\r\n\r\n');
  let cursor = buffer.indexOf(boundary);
  if (cursor < 0) throw new Error('Conteúdo multipart inválido.');
  cursor += boundary.length;
  let csv = null;

  while (cursor < buffer.length) {
    if (buffer.slice(cursor, cursor + 2).toString() === '--') break;
    if (buffer.slice(cursor, cursor + 2).toString() === '\r\n') cursor += 2;
    const headersEnd = buffer.indexOf(headerSeparator, cursor);
    if (headersEnd < 0) throw new Error('Cabeçalho multipart inválido.');
    const headers = buffer.slice(cursor, headersEnd).toString('utf8');
    const dataStart = headersEnd + headerSeparator.length;
    const nextBoundary = buffer.indexOf(separator, dataStart);
    if (nextBoundary < 0) throw new Error('Parte multipart sem boundary final.');
    const disposition = /content-disposition:\s*form-data;[^\r\n]*/i.exec(headers);
    const nameMatch = disposition && /\bname="([^"]*)"/i.exec(disposition[0]);
    const fileMatch = disposition && /\bfilename="([^"]*)"/i.exec(disposition[0]);
    const fieldName = nameMatch && nameMatch[1].toLowerCase();
    if (fileMatch || fieldName === 'csv' || fieldName === 'content' || fieldName === 'file') {
      csv = buffer.slice(dataStart, nextBoundary).toString('utf8');
      break;
    }
    cursor = nextBoundary + 2 + boundary.length;
  }
  if (csv === null) throw new Error('Envie o CSV em um campo chamado csv ou file.');
  return csv;
}

async function getCsvContent(req) {
  if (req.body && typeof req.body.csv === 'string') return req.body.csv;
  if (req.body && typeof req.body.content === 'string') return req.body.content;
  const contentType = String(req.get('content-type') || '');
  if (contentType.toLowerCase().startsWith('multipart/form-data')) {
    const buffer = await readRequestBody(req);
    return parseMultipartCsv(buffer, contentType);
  }
  if (contentType.toLowerCase().includes('text/csv') || contentType.toLowerCase().includes('text/plain') ||
      contentType.toLowerCase().includes('application/octet-stream')) {
    const buffer = await readRequestBody(req);
    return buffer.toString('utf8');
  }
  return null;
}

async function postCsvImport(req, res) {
  let items;
  try {
    const csv = await getCsvContent(req);
    if (csv === null) return res.status(400).json({ erro: 'Envie o conteúdo CSV no campo csv ou como arquivo.' });
    items = parseCsvRecords(csv);
  } catch (error) {
    return res.status(error.statusCode || 400).json({ erro: error.message });
  }
  if (items.length > MAX_BULK_ITEMS) {
    return res.status(400).json({ erro: `O CSV excede o limite de ${MAX_BULK_ITEMS} linhas.` });
  }
  try {
    const result = await queueService.createJob(req.usuario.id, 'csv_import', items);
    return sendJobResponse(res, result);
  } catch (error) {
    logError('Erro ao importar CSV em massa:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getCsvExport(req, res) {
  try {
    const filters = req.query || {};
    if (filters.status && !ALLOWED_STATUSES.includes(filters.status)) {
      return res.status(400).json({ erro: 'Filtro status inválido.' });
    }
    const priority = filters.priority || filters.prioridade;
    if (priority && !ALLOWED_PRIORITIES.includes(priority)) {
      return res.status(400).json({ erro: 'Filtro priority inválido.' });
    }
    const category = filters.category || filters.categoria;
    if (category !== undefined && typeof category !== 'string') {
      return res.status(400).json({ erro: 'Filtro category inválido.' });
    }
    const search = filters.search || filters.busca;
    if (search !== undefined && typeof search !== 'string') {
      return res.status(400).json({ erro: 'Filtro search inválido.' });
    }
    const startDate = filters.startDate || filters.data_inicio;
    const endDate = filters.endDate || filters.data_fim;
    if ((startDate && !validDate(startDate)) || (endDate && !validDate(endDate))) {
      return res.status(400).json({ erro: 'Filtros de data devem usar o formato YYYY-MM-DD.' });
    }

    const csv = await exportTasksToCsv(req.usuario.id, filters);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="tarefas.csv"');
    return res.status(200).send(csv);
  } catch (error) {
    logError('Erro ao exportar tarefas CSV:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = {
  postBulkCreate,
  postBulkDelete,
  patchBulkUpdate,
  postCsvImport,
  getCsvExport
};
