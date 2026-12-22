'use strict';

const { listarTarefas, buscarTarefa, criarTarefa, atualizarTarefa, deletarTarefa, buscarHistorico } = require('../services/tarefa.service');
const { validateTarefa, parseId, validateFiltrosTarefas } = require('../validators');

async function getTarefas(req, res) {
  try {
    const filtros = req.query || {};
    const tarefas = await listarTarefas(req.usuario.id, filtros);
    res.json(tarefas);
  } catch (error) {
    require('../utils/logger').logError('Erro ao listar tarefas:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getTarefa(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    const resultado = await buscarTarefa(id, req.usuario.id);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.tarefa);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postTarefa(req, res) {
  try {
    const erros = validateTarefa(req.body).errors;
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const resultado = await criarTarefa(req.usuario.id, req.body);
    res.status(resultado.status).json(resultado.tarefa);
  } catch (error) {
    require('../utils/logger').logError('Erro ao criar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function putTarefa(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    const erros = validateTarefa(req.body).errors;
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const resultado = await atualizarTarefa(id, req.usuario.id, req.body);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.tarefa);
  } catch (error) {
    require('../utils/logger').logError('Erro ao atualizar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function deleteTarefa(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    const resultado = await deletarTarefa(id, req.usuario.id);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json({ mensagem: resultado.mensagem });
  } catch (error) {
    require('../utils/logger').logError('Erro ao deletar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getHistorico(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    const resultado = await buscarHistorico(id, req.usuario.id);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.historico);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar histórico da tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = { getTarefas, getTarefa, postTarefa, putTarefa, deleteTarefa, getHistorico };