'use strict';

const express = require('express');
const automationController = require('../controllers/automationController');
const { paginationMiddleware } = require('./pagination');

const router = express.Router();

router.get('/', automationController.listar);
router.post('/', automationController.criar);
router.put('/:id', automationController.atualizar);
router.patch('/:id/toggle', automationController.alternar);
router.delete('/:id', automationController.remover);
router.post('/:id/run', automationController.executarAgora);
router.get('/:id/executions', paginationMiddleware, automationController.historico);

module.exports = router;
