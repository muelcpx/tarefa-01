'use strict';

const { sanitizeForLogs } = require('../utils/logSanitizer');

function errorHandler(error, req, res, next) {
  const safeError = sanitizeForLogs(error);
  console.error('Erro não tratado na requisição:', safeError);

  if (res.headersSent) {
    res.destroy();
    return;
  }

  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : 500;
  const message = status === 413
    ? 'Corpo da requisição muito grande.'
    : status < 500
      ? 'Requisição inválida.'
      : 'Erro interno do servidor.';
  return res.status(status).json({ erro: message });
}

module.exports = { errorHandler };
