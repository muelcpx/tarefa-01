'use strict';

const express = require('express');
const router = express.Router();
const { autenticar, somenteAdmin } = require('../middlewares/auth');
const { parseId } = require('../validators');
const { paginationMiddleware } = require('./pagination');
const { getUsuarios, patchUsuarioStatus, patchUsuarioPapel, getDashboardAdmin, getLogs, getAtividadeAoVivo, getResumo, getTarefas, getUltimasAcoes, getBugs } = require('../controllers/admin.controller');

router.use(autenticar, somenteAdmin);

router.get('/usuarios', getUsuarios);
router.patch('/usuarios/:id/status', (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Usuário não encontrado' });
  }
  next();
}, patchUsuarioStatus);
router.patch('/usuarios/:id/papel', (req, res, next) => {
  if (!parseId(req.params.id)) {
    return res.status(404).json({ erro: 'Usuário não encontrado' });
  }
  next();
}, patchUsuarioPapel);
router.get('/dashboard', getDashboardAdmin);
router.get('/resumo', getResumo);
router.get('/tarefas', paginationMiddleware, getTarefas);
router.get('/logs', paginationMiddleware, getLogs);
router.get('/ao-vivo', getAtividadeAoVivo);
router.get('/ultimas-acoes', paginationMiddleware, getUltimasAcoes);
router.get('/bugs', paginationMiddleware, getBugs);

module.exports = router;