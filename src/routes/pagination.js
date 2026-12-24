'use strict';

const { runWithPagination } = require('../services/paginationContext');

function paginationMiddleware(req, res, next) {
  for (const key of ['page', 'limit']) {
    if (req.query[key] === undefined) continue;
    const value = Number(req.query[key]);
    if (!Number.isSafeInteger(value) || value < 1) {
      return res.status(400).json({ erro: `${key} deve ser um inteiro positivo.` });
    }
    req.query[key] = value;
  }

  const page = req.query.page === undefined ? 1 : req.query.page;
  const limit = req.query.limit === undefined ? 50 : Math.min(req.query.limit, 100);
  if ((page - 1) * limit > 2147483647) {
    return res.status(400).json({ erro: 'page excede o limite suportado.' });
  }
  if (req.query.limit !== undefined) req.query.limit = limit;
  return runWithPagination(req.query, next);
}

module.exports = { paginationMiddleware };
