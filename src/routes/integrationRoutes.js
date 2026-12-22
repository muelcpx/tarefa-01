'use strict';

const express = require('express');
const { autenticar } = require('../middlewares/auth');
const {
  getIntegracoes,
  postIntegracao,
  putIntegracao,
  patchToggleIntegracao,
  deleteIntegracao,
  postTestConnection,
  getIntegrationLogs
} = require('../controllers/integrationController');

const router = express.Router();

router.use(autenticar);
router.get('/', getIntegracoes);
router.post('/', postIntegracao);
router.put('/:id', putIntegracao);
router.patch('/:id/toggle', patchToggleIntegracao);
router.delete('/:id', deleteIntegracao);
router.post('/:id/test', postTestConnection);
router.get('/:id/logs', getIntegrationLogs);

module.exports = router;
