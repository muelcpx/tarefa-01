'use strict';

const { listarUsuarios, atualizarStatusUsuario, atualizarPapelUsuario, dashboardAdmin, listarTodasTarefas, listarUsuariosComEstatisticas, listarLogs, atividadeAoVivo, listarUltimasAcoes, listarBugs } = require('../services/admin.service');
const { getPresenca: getPresencaAuth } = require('../services/auth.service');
const { parseId } = require('../validators');

async function getUsuarios(req, res) {
  try {
    const usuarios = await listarUsuarios();
    res.json(usuarios);
  } catch (error) {
    require('../utils/logger').logError('Erro ao listar usuários (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function patchUsuarioStatus(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }
    const { ativo } = req.body || {};

    if (typeof ativo !== 'boolean') {
      return res.status(400).json({ erro: "O campo 'ativo' deve ser true ou false" });
    }

    const resultado = await atualizarStatusUsuario(id, ativo, req.usuario);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.usuario);
  } catch (error) {
    require('../utils/logger').logError('Erro ao atualizar status do usuário:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function patchUsuarioPapel(req, res) {
  try {
    const { id } = req.params;
    if (!parseId(id)) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }
    const { papel } = req.body || {};

    if (!['admin', 'usuario'].includes(papel)) {
      return res.status(400).json({ erro: "Papel deve ser 'admin' ou 'usuario'" });
    }

    const resultado = await atualizarPapelUsuario(id, papel, req.usuario);
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    res.json(resultado.usuario);
  } catch (error) {
    require('../utils/logger').logError('Erro ao atualizar papel do usuário:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getDashboardAdmin(req, res) {
  try {
    const resumo = await dashboardAdmin();
    const tarefas = await listarTodasTarefas(req.query.usuario_id || '');
    const usuarios = await listarUsuariosComEstatisticas();
    
    res.json({ resumo, tarefas, usuarios });
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar dashboard admin:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getResumo(req, res) {
  try {
    const resumo = await dashboardAdmin();
    res.json(resumo);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar resumo admin:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getTarefas(req, res) {
  try {
    const tarefas = await listarTodasTarefas();
    res.json(tarefas);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar tarefas admin:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getLogs(req, res) {
  try {
    const { tipo, busca, periodo } = req.query;
    const logs = await listarLogs(tipo, { busca, periodo });
    res.json(logs);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar logs:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getAtividadeAoVivo(req, res) {
  try {
    // Retorna todos os usuários com dados de presença em memória
    const usuarios = await atividadeAoVivo();
    const usuariosComPresenca = await Promise.all(usuarios.map(async (u) => {
      const presenca = await getPresencaAuth(u.id);
      return {
        ...u,
        aba_atual: presenca ? presenca.aba_atual : null,
        ultima_atividade: presenca ? presenca.ultima_atividade : null,
        req_por_minuto: presenca ? presenca.req_por_minuto : 0
      };
    }));
    res.json(usuariosComPresenca);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar atividade ao vivo:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getUltimasAcoes(req, res) {
  try {
    const { busca, periodo } = req.query;
    const logs = await listarUltimasAcoes({ busca, periodo });
    res.json(logs);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar últimas ações:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getBugs(req, res) {
  try {
    const logs = await listarBugs();
    res.json(logs);
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar bugs:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = { getUsuarios, patchUsuarioStatus, patchUsuarioPapel, getDashboardAdmin, getLogs, getAtividadeAoVivo, getResumo, getTarefas, getUltimasAcoes, getBugs };