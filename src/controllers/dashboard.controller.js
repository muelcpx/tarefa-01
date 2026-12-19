'use strict';

const { gerarDashboard } = require('../services/dashboard.service');

async function getDashboard(req, res) {
  try {
    const { period = '7d', startDate, endDate } = req.query;
    const resultado = await gerarDashboard(req.usuario.id, { period, startDate, endDate });
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.data);
  } catch (error) {
    require('../utils/logger').logError('Erro ao gerar dashboard:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = { getDashboard };