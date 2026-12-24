'use strict';

const express = require('express');
const router = express.Router();
const { autenticar } = require('../middlewares/auth');
const { validateTarefa, parseId, validateFiltrosTarefas } = require('../validators');
const { getTarefas, getTarefa, postTarefa, putTarefa, deleteTarefa, getHistorico } = require('../controllers/tarefa.controller');
const { paginationMiddleware } = require('./pagination');

function validationMiddleware(validator) {
  return (req, res, next) => {
    const resultado = validator(req.body);
    if (resultado.errors && resultado.errors.length > 0) {
      return res.status(400).json({ erros: resultado.errors });
    }
    next();
  };
}

function queryValidationMiddleware(validator) {
  return (req, res, next) => {
    const filtros = { ...req.query };
    delete filtros.page;
    delete filtros.limit;
    const resultado = validator(filtros);
    if (resultado.errors && resultado.errors.length > 0) {
      return res.status(400).json({ erros: resultado.errors });
    }
    next();
  };
}

router.get('/', autenticar, paginationMiddleware, queryValidationMiddleware(validateFiltrosTarefas), getTarefas);
router.get('/:id', autenticar, (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }
  next();
}, getTarefa);
router.get('/:id/historico', autenticar, paginationMiddleware, (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }
  next();
}, getHistorico);
router.post('/', autenticar, validationMiddleware(validateTarefa), postTarefa);
router.put('/:id', autenticar, (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }
  next();
}, validationMiddleware(validateTarefa), putTarefa);
router.delete('/:id', autenticar, (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }
  next();
}, deleteTarefa);

module.exports = router;