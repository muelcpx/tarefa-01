'use strict';

const { getPool } = require('../config/database');
const pool = getPool();
const { logError, registrarLogAcao, registrarHistoricoTarefa, resumoTarefa } = require('../utils/logger');

function idValido(id) {
  return Number.isInteger(Number(id)) && Number(id) > 0;
}

async function listarTarefas(usuarioId, filtros) {
  const params = [usuarioId];
  const conditions = ['usuario_id = $1'];

  if (filtros.status) {
    params.push(filtros.status);
    conditions.push(`status = $${params.length}`);
  }
  if (filtros.prioridade) {
    params.push(filtros.prioridade);
    conditions.push(`prioridade = $${params.length}`);
  }
  if (filtros.categoria) {
    params.push(filtros.categoria);
    conditions.push(`categoria = $${params.length}`);
  }
  if (filtros.busca) {
    params.push(`%${String(filtros.busca)}%`);
    const p = `$${params.length}`;
    conditions.push(`(titulo ILIKE ${p} OR descricao ILIKE ${p} OR categoria ILIKE ${p})`);
  }
  if (filtros.data_inicio) {
    params.push(filtros.data_inicio);
    conditions.push(`prazo >= $${params.length}`);
  }
  if (filtros.data_fim) {
    params.push(filtros.data_fim);
    conditions.push(`prazo <= $${params.length}`);
  }

  const query = 'SELECT * FROM tarefas WHERE ' + conditions.join(' AND ') + ' ORDER BY data_criacao DESC';
  const result = await pool.query(query, params);
  return result.rows;
}

async function buscarTarefa(id, usuarioId) {
  if (!idValido(id)) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }
  const result = await pool.query('SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  if (!result.rows[0]) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }
  return { tarefa: result.rows[0], status: 200 };
}

async function criarTarefa(usuarioId, dados) {
  const { titulo, descricao, prazo, prioridade, categoria, status } = dados;
  const result = await pool.query(`
    INSERT INTO tarefas (titulo, descricao, prazo, prioridade, categoria, status, usuario_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *
  `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer', usuarioId]);
  
  const criada = result.rows[0];
  await registrarLogAcao({ id: usuarioId, nome: '', email: '' }, `Criou a tarefa: ${criada.titulo}`, resumoTarefa(criada));
  await registrarHistoricoTarefa({ taskId: criada.id, userId: usuarioId, action: 'criacao', field: null, oldValue: null, newValue: JSON.stringify(resumoTarefa(criada)) });
  return { tarefa: criada, status: 201 };
}

async function atualizarTarefa(id, usuarioId, dados) {
  if (!idValido(id)) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }
  
  const tarefaExistente = await pool.query('SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  if (!tarefaExistente.rows[0]) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }
  const tarefaAtual = tarefaExistente.rows[0];

  // Suporte a atualização parcial - usa valores atuais se não fornecidos
  const { titulo, descricao, prazo, prioridade, categoria, status } = dados;
  const novoTitulo = titulo !== undefined ? titulo : tarefaAtual.titulo;
  const novaDescricao = descricao !== undefined ? descricao : tarefaAtual.descricao;
  const novoPrazo = prazo !== undefined ? prazo : tarefaAtual.prazo;
  const novaPrioridade = prioridade !== undefined ? prioridade : tarefaAtual.prioridade;
  const novaCategoria = categoria !== undefined ? categoria : tarefaAtual.categoria;
  const novoStatus = status !== undefined ? status : tarefaAtual.status;

  await pool.query(`
    UPDATE tarefas
    SET titulo = $1, descricao = $2, prazo = $3, prioridade = $4, categoria = $5, status = $6
    WHERE id = $7 AND usuario_id = $8
  `, [novoTitulo, novaDescricao || null, novoPrazo || null, novaPrioridade || 'media', novaCategoria || null, novoStatus || 'a_fazer', id, usuarioId]);

  const result = await pool.query('SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  const tarefaAtualizada = result.rows[0];

  if (tarefaAtual.status !== tarefaAtualizada.status) {
    await registrarHistoricoTarefa({ taskId: id, userId: usuarioId, action: 'mudanca_status', field: 'status', oldValue: tarefaAtual.status, newValue: tarefaAtualizada.status });
    await registrarLogAcao({ id: usuarioId }, `Moveu a tarefa para ${tarefaAtualizada.status}: ${tarefaAtualizada.titulo}`, { de: tarefaAtual.status, para: tarefaAtualizada.status, tarefa: resumoTarefa(tarefaAtualizada) });
  }
  if (tarefaAtual.prioridade !== tarefaAtualizada.prioridade) {
    await registrarHistoricoTarefa({ taskId: id, userId: usuarioId, action: 'mudanca_prioridade', field: 'prioridade', oldValue: tarefaAtual.prioridade, newValue: tarefaAtualizada.prioridade });
  }
  if (tarefaAtual.prazo !== tarefaAtualizada.prazo) {
    await registrarHistoricoTarefa({ taskId: id, userId: usuarioId, action: 'mudanca_prazo', field: 'prazo', oldValue: tarefaAtual.prazo, newValue: tarefaAtualizada.prazo });
  }

  if (tarefaAtual.status === tarefaAtualizada.status) {
    await registrarLogAcao({ id: usuarioId }, `Editou a tarefa: ${tarefaAtualizada.titulo}`, resumoTarefa(tarefaAtualizada));
  }
  
  return { tarefa: tarefaAtualizada, status: 200 };
}

async function deletarTarefa(id, usuarioId) {
  if (!idValido(id)) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }

  const tarefaExistente = await pool.query('SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  if (!tarefaExistente.rows[0]) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }

  await pool.query('DELETE FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  await registrarLogAcao({ id: usuarioId }, `Excluiu a tarefa: ${tarefaExistente.rows[0].titulo}`, resumoTarefa(tarefaExistente.rows[0]));
  return { mensagem: 'Tarefa deletada com sucesso', status: 200 };
}

async function buscarHistorico(id, usuarioId) {
  if (!idValido(id)) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }

  const tarefa = await pool.query('SELECT id FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
  if (!tarefa.rows[0]) {
    return { erro: 'Tarefa não encontrada', status: 404 };
  }

  const result = await pool.query(`
    SELECT
      th.id,
      th.task_id,
      th.user_id,
      th.action,
      th.field,
      th.old_value,
      th.new_value,
      th.created_at,
      u.nome AS usuario_nome,
      u.email AS usuario_email
    FROM task_history th
    LEFT JOIN usuarios u ON u.id = th.user_id
    WHERE th.task_id = $1
    ORDER BY th.created_at DESC
  `, [id]);

  return { historico: result.rows, status: 200 };
}

module.exports = { listarTarefas, buscarTarefa, criarTarefa, atualizarTarefa, deletarTarefa, buscarHistorico };