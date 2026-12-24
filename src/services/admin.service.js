'use strict';

const { getPool } = require('../config/database');
const pool = getPool();
const { logError } = require('../utils/logger');
const { getPaginationOptions } = require('./paginationContext');

function addPagination(filters, params) {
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
  params.push(limit, offset);
  return ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
}

async function listarUsuarios() {
  const result = await pool.query(
    'SELECT id, nome, email, papel, ativo, criado_em FROM usuarios ORDER BY id ASC'
  );
  return result.rows;
}

async function atualizarStatusUsuario(id, ativo, usuarioLogado) {
  const alvo = await pool.query('SELECT id, nome, email, papel, ativo FROM usuarios WHERE id = $1', [id]);
  if (!alvo.rows[0]) {
    return { erro: 'Usuário não encontrado', status: 404 };
  }
  
  const usuario = alvo.rows[0];
  
  if (ativo === false && Number(id) === Number(usuarioLogado.id)) {
    return { erro: 'Você não pode desativar sua própria conta.', status: 400 };
  }
  
  if (ativo === false && usuario.papel === 'admin') {
    const outrosAdmins = await pool.query("SELECT COUNT(*)::int AS total FROM usuarios WHERE papel = 'admin' AND ativo = true AND id <> $1", [id]);
    if (outrosAdmins.rows[0].total === 0) {
      return { erro: 'Não é possível desativar o último administrador ativo do sistema.', status: 400 };
    }
  }

  const result = await pool.query(
    `UPDATE usuarios SET ativo = $1 WHERE id = $2
     RETURNING id, nome, email, papel, ativo, criado_em`,
    [ativo, id]
  );

  return { usuario: result.rows[0], status: 200 };
}

async function atualizarPapelUsuario(id, papel, usuarioLogado) {
  const alvo = await pool.query('SELECT id, nome, email, papel, ativo FROM usuarios WHERE id = $1', [id]);
  if (!alvo.rows[0]) {
    return { erro: 'Usuário não encontrado', status: 404 };
  }

  const result = await pool.query(
    `UPDATE usuarios SET papel = $1 WHERE id = $2
     RETURNING id, nome, email, papel, ativo, criado_em`,
    [papel, id]
  );

  return { usuario: result.rows[0], status: 200 };
}

async function dashboardAdmin() {
  const totalTarefas = await pool.query('SELECT COUNT(*)::int AS total FROM tarefas');
  const concluidas = await pool.query("SELECT COUNT(*)::int AS total FROM tarefas WHERE status = 'concluido'");
  
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const atrasadas = await pool.query(
    `SELECT COUNT(*)::int AS total FROM tarefas WHERE status <> 'concluido' AND prazo IS NOT NULL AND prazo < $1`,
    [hoje]
  );
  
  const totalUsuarios = await pool.query('SELECT COUNT(*)::int AS total FROM usuarios');

  return {
    totalTarefas: totalTarefas.rows[0].total,
    concluidas: concluidas.rows[0].total,
    atrasadas: atrasadas.rows[0].total,
    totalUsuarios: totalUsuarios.rows[0].total
  };
}

async function listarTodasTarefas(filtroUsuario = '', pagination = {}) {
  let query = `
    SELECT t.*, u.nome as usuario_nome, u.email as usuario_email
    FROM tarefas t
    LEFT JOIN usuarios u ON u.id = t.usuario_id
  `;
  const params = [];
  
  if (filtroUsuario) {
    query += ` WHERE u.id = $1`;
    params.push(filtroUsuario);
  }
  
  query += ' ORDER BY t.data_criacao DESC';
  query += addPagination(pagination, params);
  
  const result = await pool.query(query, params);
  return result.rows;
}

async function listarUsuariosComEstatisticas() {
  const result = await pool.query(`
    SELECT 
      u.id, u.nome, u.email, u.papel, u.ativo, u.criado_em,
      COUNT(t.id)::int AS total_tarefas
    FROM usuarios u
    LEFT JOIN tarefas t ON t.usuario_id = u.id
    GROUP BY u.id
    ORDER BY u.id ASC
  `);
  return result.rows;
}

async function listarLogs(tipo, filtro = {}) {
  let query = 'SELECT * FROM logs_sistema WHERE 1=1';
  const params = [];
  let paramIndex = 1;
  
  if (tipo) {
    query += ` AND tipo = $${paramIndex++}`;
    params.push(tipo);
  }
  
  if (filtro.busca) {
    query += ` AND (usuario_nome ILIKE $${paramIndex} OR usuario_email ILIKE $${paramIndex})`;
    params.push(`%${filtro.busca}%`);
    paramIndex++;
  }
  
  if (filtro.periodo) {
    const dias = filtro.periodo === 'dia' ? 1 : filtro.periodo === 'semana' ? 7 : 30;
    query += ` AND criado_em >= NOW() - INTERVAL '${dias} days'`;
  }
  
  query += ' ORDER BY criado_em DESC';
  const pagination = addPagination(filtro, params);
  query += pagination || ' LIMIT 1000';
  
  const result = await pool.query(query, params);
  return result.rows;
}

async function atividadeAoVivo() {
  const result = await pool.query(`
    SELECT u.id, u.nome, u.email, u.papel, u.ativo, u.criado_em
    FROM usuarios u
    WHERE u.ativo = true
    ORDER BY u.id ASC
  `);
  return result.rows;
}

async function listarUltimasAcoes(filtro = {}) {
  let query = "SELECT id, usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes, criado_em FROM logs_sistema WHERE tipo = 'acao'";
  const params = [];
  let paramIndex = 1;

  if (filtro.busca) {
    query += ` AND (usuario_nome ILIKE $${paramIndex} OR usuario_email ILIKE $${paramIndex} OR descricao ILIKE $${paramIndex})`;
    params.push(`%${filtro.busca}%`);
    paramIndex++;
  }

  if (filtro.periodo) {
    const dias = filtro.periodo === 'dia' ? 1 : filtro.periodo === 'semana' ? 7 : 30;
    query += ` AND criado_em >= NOW() - INTERVAL '${dias} days'`;
  }

  query += ' ORDER BY id DESC';
  query += addPagination(filtro, params) || ' LIMIT 500';

  const result = await pool.query(query, params);
  return result.rows;
}

async function listarBugs(filtro = {}) {
  let query = "SELECT id, usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes, criado_em FROM logs_sistema WHERE tipo = 'erro' ORDER BY id DESC";
  const params = [];
  query += addPagination(filtro, params) || ' LIMIT 500';
  const result = await pool.query(query, params);
  return result.rows;
}

module.exports = { listarUsuarios, atualizarStatusUsuario, atualizarPapelUsuario, dashboardAdmin, listarTodasTarefas, listarUsuariosComEstatisticas, listarLogs, atividadeAoVivo, listarUltimasAcoes, listarBugs };