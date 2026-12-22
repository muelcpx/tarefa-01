'use strict';

const automationService = require('../services/automationService');

function respondError(res, error) {
  const status = Number(error && error.status) || 500;
  if (status >= 500) console.error('Erro na Central de Automações:', error);
  return res.status(status).json({
    erro: status >= 500 ? 'Não foi possível concluir a operação de automação.' : error.message
  });
}

async function executar(res, operation, status = 200) {
  try {
    const result = await operation();
    return res.status(status).json(result);
  } catch (error) {
    return respondError(res, error);
  }
}

async function listar(req, res) {
  return executar(res, () => automationService.listAutomations(req.usuario.id));
}

async function criar(req, res) {
  return executar(res, () => automationService.createAutomation(req.usuario.id, req.body), 201);
}

async function atualizar(req, res) {
  return executar(res, async () => {
    const automation = await automationService.updateAutomation(req.params.id, req.usuario.id, req.body);
    if (!automation) throw Object.assign(new Error('Automação não encontrada.'), { status: 404 });
    return automation;
  });
}

async function alternar(req, res) {
  return executar(res, async () => {
    const automation = await automationService.toggleAutomation(req.params.id, req.usuario.id);
    if (!automation) throw Object.assign(new Error('Automação não encontrada.'), { status: 404 });
    return automation;
  });
}

async function remover(req, res) {
  return executar(res, async () => {
    const automation = await automationService.deleteAutomation(req.params.id, req.usuario.id);
    if (!automation) throw Object.assign(new Error('Automação não encontrada.'), { status: 404 });
    return { mensagem: 'Automação excluída com sucesso.' };
  });
}

async function executarAgora(req, res) {
  return executar(res, async () => {
    const result = await automationService.runAutomationNow(req.params.id, req.usuario.id);
    if (!result) throw Object.assign(new Error('Automação não encontrada.'), { status: 404 });
    return result;
  });
}

async function historico(req, res) {
  return executar(res, async () => {
    const result = await automationService.getAutomationExecutions(req.params.id, req.usuario.id);
    if (!result) throw Object.assign(new Error('Automação não encontrada.'), { status: 404 });
    return result;
  });
}

module.exports = { alternar, atualizar, criar, executarAgora, historico, listar, remover };
