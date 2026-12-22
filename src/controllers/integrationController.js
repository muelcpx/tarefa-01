'use strict';

const {
  listarIntegracoes,
  criarIntegracao,
  atualizarIntegracao,
  alternarStatus,
  deletarIntegracao,
  testConnection,
  buscarLogs
} = require('../services/integrationService');
const { logError } = require('../utils/logger');

async function getIntegracoes(req, res) {
  try {
    const integracoes = await listarIntegracoes(req.usuario.id);
    return res.json(integracoes);
  } catch (error) {
    logError('Erro ao listar integrações:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postIntegracao(req, res) {
  try {
    const resultado = await criarIntegracao(req.usuario.id, req.body);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.status(resultado.status).json(resultado.integracao);
  } catch (error) {
    logError('Erro ao criar integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function putIntegracao(req, res) {
  try {
    const resultado = await atualizarIntegracao(req.params.id, req.usuario.id, req.body);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.status(resultado.status).json(resultado.integracao);
  } catch (error) {
    logError('Erro ao atualizar integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function patchToggleIntegracao(req, res) {
  try {
    const resultado = await alternarStatus(req.params.id, req.usuario.id);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.json({ id: resultado.id, is_active: resultado.is_active });
  } catch (error) {
    logError('Erro ao alternar integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function deleteIntegracao(req, res) {
  try {
    const resultado = await deletarIntegracao(req.params.id, req.usuario.id);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.json({ mensagem: resultado.mensagem });
  } catch (error) {
    logError('Erro ao excluir integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postTestConnection(req, res) {
  try {
    const resultado = await testConnection(req.params.id, req.usuario.id);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    const { status, ...resposta } = resultado;
    return res.status(status).json(resposta);
  } catch (error) {
    logError('Erro ao testar integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getIntegrationLogs(req, res) {
  try {
    const resultado = await buscarLogs(req.params.id, req.usuario.id);
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    return res.json(resultado.logs);
  } catch (error) {
    logError('Erro ao buscar logs da integração:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = {
  getIntegracoes,
  postIntegracao,
  putIntegracao,
  patchToggleIntegracao,
  deleteIntegracao,
  postTestConnection,
  getIntegrationLogs
};
