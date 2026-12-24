'use strict';

const { getPool } = require('../config/database');
const { validateTarefa } = require('../validators');
const { registerHandler } = require('./queueService');

const pool = getPool();
const CSV_HEADERS = ['titulo', 'descricao', 'status', 'prioridade', 'categoria', 'prazo'];
const ALLOWED_STATUSES = ['a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido'];
const ALLOWED_PRIORITIES = ['baixa', 'media', 'alta', 'urgente'];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTask(task, defaults = false) {
  const normalized = {};
  const fields = [
    ['titulo', 'title'],
    ['descricao', 'description'],
    ['prazo', 'dueDate'],
    ['prioridade', 'priority'],
    ['categoria', 'category'],
    ['status', 'status']
  ];
  for (const [field, alias] of fields) {
    if (Object.prototype.hasOwnProperty.call(task, field)) normalized[field] = task[field];
    else if (alias !== field && Object.prototype.hasOwnProperty.call(task, alias)) normalized[field] = task[alias];
  }
  if (defaults) {
    if (normalized.prioridade === undefined || normalized.prioridade === '') normalized.prioridade = 'media';
    if (normalized.status === undefined || normalized.status === '') normalized.status = 'a_fazer';
  }
  return normalized;
}

function validateTask(task, { requirePriority = false } = {}) {
  if (!isRecord(task)) throw new Error('Cada tarefa deve ser um objeto.');
  const normalized = normalizeTask(task, !requirePriority);
  if (typeof normalized.titulo !== 'string' || normalized.titulo.trim().length === 0) {
    throw new Error('titulo é obrigatório.');
  }
  if (requirePriority && !normalized.prioridade) {
    throw new Error('prioridade é obrigatória.');
  }
  if (normalized.status !== undefined && !ALLOWED_STATUSES.includes(normalized.status)) {
    throw new Error('status inválido.');
  }
  if (normalized.prioridade !== undefined && !ALLOWED_PRIORITIES.includes(normalized.prioridade)) {
    throw new Error('prioridade inválida.');
  }

  const resultado = validateTarefa(normalized);
  if (resultado.errors && resultado.errors.length) {
    throw new Error(resultado.errors.map((item) => typeof item === 'string' ? item : item.message).join(' '));
  }
  return normalized;
}

async function createOneTask(task, context, options = {}) {
  const normalized = validateTask(task, options);
  const result = await context.client.query(
    `INSERT INTO tarefas
       (titulo, descricao, prazo, prioridade, categoria, status, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      normalized.titulo,
      normalized.descricao === undefined ? null : normalized.descricao,
      normalized.prazo === undefined ? null : normalized.prazo,
      normalized.prioridade,
      normalized.categoria === undefined ? null : normalized.categoria,
      normalized.status,
      context.userId
    ]
  );
  return { taskId: result.rows[0].id };
}

async function createTaskHandler(task, context) {
  return createOneTask(task, context);
}

async function deleteTaskHandler(item, context) {
  const result = await context.client.query(
    'DELETE FROM tarefas WHERE id = $1 AND usuario_id = $2 RETURNING id',
    [item.taskId, context.userId]
  );
  if (!result.rows[0]) {
    throw new Error(`Não foi possível excluir a tarefa ${item.taskId}: tarefa não encontrada.`);
  }
  return { taskId: Number(result.rows[0].id) };
}

function normalizeUpdates(fields) {
  const updates = {};
  if (Object.prototype.hasOwnProperty.call(fields, 'status')) updates.status = fields.status;
  if (Object.prototype.hasOwnProperty.call(fields, 'priority')) updates.prioridade = fields.priority;
  if (Object.prototype.hasOwnProperty.call(fields, 'prioridade')) updates.prioridade = fields.prioridade;
  if (Object.prototype.hasOwnProperty.call(fields, 'category')) updates.categoria = fields.category;
  if (Object.prototype.hasOwnProperty.call(fields, 'categoria')) updates.categoria = fields.categoria;
  if (Object.prototype.hasOwnProperty.call(fields, 'dueDate')) updates.prazo = fields.dueDate;
  if (Object.prototype.hasOwnProperty.call(fields, 'prazo')) updates.prazo = fields.prazo;
  return updates;
}

async function updateTaskHandler(item, context) {
  const updates = normalizeUpdates(item.fields || {});
  const columns = {
    status: 'status',
    prioridade: 'prioridade',
    categoria: 'categoria',
    prazo: 'prazo'
  };
  const assignments = [];
  const values = [];
  for (const [field, value] of Object.entries(updates)) {
    if (field === 'status' && !ALLOWED_STATUSES.includes(value)) {
      throw new Error('status inválido.');
    }
    if (field === 'prioridade' && !ALLOWED_PRIORITIES.includes(value)) {
      throw new Error('prioridade inválida.');
    }
    if (field === 'categoria') {
      if (value !== null && value !== '' && (typeof value !== 'string' || value.length > 100)) {
        throw new Error('categoria deve ser um texto de até 100 caracteres.');
      }
      values.push(value || null);
    } else if (field === 'prazo') {
      if (value !== null && value !== '' && !validDate(value)) {
        throw new Error('prazo deve ser uma data válida no formato YYYY-MM-DD.');
      }
      values.push(value || null);
    } else {
      values.push(value);
    }
    assignments.push(`${columns[field]} = $${values.length}`);
  }

  if (assignments.length === 0) {
    throw new Error('Informe ao menos um campo válido para atualizar.');
  }
  values.push(item.taskId, context.userId);
  const result = await context.client.query(
    `UPDATE tarefas
     SET ${assignments.join(', ')}
     WHERE id = $${values.length - 1} AND usuario_id = $${values.length}
     RETURNING id`,
    values
  );
  if (!result.rows[0]) {
    throw new Error(`Não foi possível atualizar a tarefa ${item.taskId}: tarefa não encontrada.`);
  }
  return { taskId: Number(result.rows[0].id) };
}

async function importCsvRowHandler(item, context) {
  if (item.rowError) throw new Error(`Linha ${item.lineNumber}: ${item.rowError}`);
  try {
    return await createOneTask(item.task, context, { requirePriority: true });
  } catch (error) {
    throw new Error(`Linha ${item.lineNumber}: ${error.message}`);
  }
}

function parseCsvRecords(csv) {
  if (typeof csv !== 'string' || csv.trim().length === 0) {
    throw new Error('O conteúdo CSV está vazio.');
  }
  const text = csv.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (quoted) {
        quoted = false;
      } else if (field.length === 0) {
        quoted = true;
      } else {
        throw new Error(`Aspas inesperadas na linha ${line}.`);
      }
      continue;
    }

    if (!quoted && character === ',') {
      row.push(field);
      field = '';
      continue;
    }

    if (character === '\r' || character === '\n') {
      if (quoted) {
        field += character;
        if (character === '\r' && text[index + 1] === '\n') {
          field += '\n';
          index += 1;
        }
        line += 1;
        continue;
      }
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push({ line: rowLine, values: row });
      row = [];
      field = '';
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      rowLine = line;
      continue;
    }

    field += character;
  }

  if (quoted) throw new Error(`Campo CSV sem aspas de fechamento na linha ${rowLine}.`);
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push({ line: rowLine, values: row });
  if (rows.length < 2) throw new Error('O CSV deve conter cabeçalho e ao menos uma linha de dados.');

  const headers = rows[0].values.map((header) => header.trim().toLowerCase());
  const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
  if (duplicateHeaders.length) throw new Error(`Cabeçalho duplicado: ${duplicateHeaders[0]}.`);
  for (const required of ['titulo', 'prioridade']) {
    if (!headers.includes(required)) throw new Error(`O cabeçalho CSV deve incluir "${required}".`);
  }

  return rows.slice(1).map((record) => {
    if (record.values.length !== headers.length) {
      return {
        lineNumber: record.line,
        rowError: `esperados ${headers.length} campos, encontrados ${record.values.length}.`
      };
    }
    const raw = {};
    headers.forEach((header, index) => {
      raw[header] = record.values[index].trim();
    });
    const task = normalizeTask(raw);
    if (task.status === '') delete task.status;
    if (task.descricao === '') task.descricao = null;
    if (task.categoria === '') task.categoria = null;
    if (task.prazo === '') task.prazo = null;
    return { lineNumber: record.line, task };
  });
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function exportTasksToCsv(userId, filters = {}) {
  const conditions = ['usuario_id = $1'];
  const values = [userId];
  const addCondition = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };

  if (filters.status) addCondition('status = ?', filters.status);
  if (filters.prioridade || filters.priority) addCondition('prioridade = ?', filters.prioridade || filters.priority);
  if (filters.categoria || filters.category) addCondition('categoria = ?', filters.categoria || filters.category);
  const startDate = filters.data_inicio || filters.startDate;
  const endDate = filters.data_fim || filters.endDate;
  if (startDate) {
    if (!validDate(startDate)) throw new Error('data_inicio deve usar uma data válida no formato YYYY-MM-DD.');
    addCondition('prazo >= ?::date', startDate);
  }
  if (endDate) {
    if (!validDate(endDate)) throw new Error('data_fim deve usar uma data válida no formato YYYY-MM-DD.');
    addCondition('prazo <= ?::date', endDate);
  }
  if (filters.busca || filters.search) {
    values.push(`%${String(filters.busca || filters.search).replace(/[%_]/g, '\\$&')}%`);
    const placeholder = `$${values.length}`;
    conditions.push(`(titulo ILIKE ${placeholder} ESCAPE '\\' OR descricao ILIKE ${placeholder} ESCAPE '\\' OR categoria ILIKE ${placeholder} ESCAPE '\\')`);
  }

  const result = await pool.query(
    `SELECT titulo, descricao, status, prioridade, categoria, prazo
     FROM tarefas
     WHERE ${conditions.join(' AND ')}
     ORDER BY data_criacao DESC`,
    values
  );
  const header = CSV_HEADERS.join(',');
  const records = result.rows.map((task) => [
    task.titulo,
    task.descricao,
    task.status,
    task.prioridade,
    task.categoria,
    task.prazo instanceof Date ? task.prazo.toISOString().slice(0, 10) : task.prazo
  ].map(csvCell).join(','));
  return [header, ...records].join('\r\n');
}

registerHandler('bulk_create', createTaskHandler, { concurrency: 5 });
registerHandler('bulk_delete', deleteTaskHandler, { concurrency: 5 });
registerHandler('bulk_update', updateTaskHandler, { concurrency: 5 });
registerHandler('csv_import', importCsvRowHandler, { concurrency: 5 });

module.exports = {
  exportTasksToCsv,
  parseCsvRecords,
  normalizeTask,
  validateTask,
  ALLOWED_STATUSES,
  ALLOWED_PRIORITIES
};
