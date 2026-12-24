'use strict';

const jwt = require('jsonwebtoken');
const { getPool } = require('../config/database');
const pool = getPool();
const { logError, registrarLogErro } = require('../utils/logger');
const { sanitizeForLogs, sanitizeRequestForLogs } = require('../utils/logSanitizer');

function registrarLogErroSeguro(req, mensagem, detalhes) {
  return registrarLogErro(
    sanitizeRequestForLogs(req),
    sanitizeForLogs(mensagem),
    sanitizeForLogs(detalhes)
  );
}

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

async function autenticar(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const partes = authHeader.split(' ');
    const token = partes.length === 2 && partes[0] === 'Bearer' ? partes[1] : null;

    if (!token) {
      await registrarLogErroSeguro(req, 'Tentativa sem token (401)');
      return res.status(401).json({ erro: 'Não autorizado. Token não informado.' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (erroToken) {
      await registrarLogErroSeguro(req, 'Token inválido ou expirado (401)');
      return res.status(401).json({ erro: 'Token inválido ou expirado.' });
    }

    const result = await pool.query(
      'SELECT id, nome, email, papel, ativo, token_version, criado_em FROM usuarios WHERE id = $1',
      [payload.id]
    );
    const usuario = result.rows[0];

    if (!usuario) {
      await registrarLogErroSeguro(req, 'Token de usuário inexistente (401)', { usuarioId: payload.id, email: payload.email });
      return res.status(401).json({ erro: 'Não autorizado. Usuário não encontrado.' });
    }
    if (!usuario.ativo) {
      req.usuario = usuario;
      await registrarLogErroSeguro(req, 'Usuário desativado tentou acessar (403)');
      return res.status(403).json({ erro: 'Usuário desativado. Acesso negado.' });
    }

    const tokenVer = payload.token_version !== undefined ? Number(payload.token_version) : 0;
    const dbVer = usuario.token_version !== undefined && usuario.token_version !== null ? Number(usuario.token_version) : 0;
    if (tokenVer !== dbVer) {
      await registrarLogErroSeguro(req, 'Token revogado por versão (401)', { usuarioId: payload.id });
      return res.status(401).json({ erro: 'Token inválido ou expirado.' });
    }

    req.usuario = usuario;
    return next();
  } catch (error) {
    logError('Erro no middleware de autenticação:', sanitizeForLogs(error));
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

function somenteAdmin(req, res, next) {
  if (!req.usuario || req.usuario.papel !== 'admin') {
    registrarLogErroSeguro(req, 'Acesso negado a rota de admin (403)');
    return res.status(403).json({ erro: 'Acesso negado. Apenas administradores.' });
  }
  return next();
}

function gerarToken(usuario) {
  return jwt.sign(
    {
      id: usuario.id,
      email: usuario.email,
      papel: usuario.papel,
      token_version: usuario.token_version !== undefined && usuario.token_version !== null ? Number(usuario.token_version) : 0
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function usuarioPublico(usuario) {
  return {
    id: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    papel: usuario.papel,
    ativo: usuario.ativo,
    criado_em: usuario.criado_em
  };
}

module.exports = { autenticar, somenteAdmin, gerarToken, usuarioPublico };