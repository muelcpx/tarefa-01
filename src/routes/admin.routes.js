'use strict';

const express = require('express');
const router = express.Router();
const { autenticar, somenteAdmin } = require('../middlewares/auth');
const { parseId } = require('../validators');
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
router.get('/tarefas', getTarefas);
router.get('/logs', getLogs);
router.get('/ao-vivo', getAtividadeAoVivo);
router.get('/ultimas-acoes', getUltimasAcoes);
router.get('/bugs', getBugs);

module.exports = router;