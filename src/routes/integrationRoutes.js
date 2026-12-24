'use strict';

const express = require('express');
const { autenticar } = require('../middlewares/auth');
const { validateIntegration } = require('../validators');
const { paginationMiddleware } = require('./pagination');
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

function validationMiddleware(validator) {
  return (req, res, next) => {
    const resultado = validator(req.body);
    if (resultado.errors && resultado.errors.length > 0) {
      return res.status(400).json({ erros: resultado.errors });
    }
    next();
  };
}

router.use(autenticar);
router.get('/', getIntegracoes);
router.post('/', validationMiddleware((body) => validateIntegration(body)), postIntegracao);
router.put('/:id', validationMiddleware((body) => validateIntegration(body, true)), putIntegracao);
router.patch('/:id/toggle', patchToggleIntegracao);
router.delete('/:id', deleteIntegracao);
router.post('/:id/test', postTestConnection);
router.get('/:id/logs', paginationMiddleware, getIntegrationLogs);

module.exports = router;
