'use strict';

const { cadastrar, login, logout, me } = require('../services/auth.service');
const { atualizarPerfil } = require('../services/auth.service');
const { registrarLogErro } = require('../utils/logger');

async function postCadastro(req, res) {
  try {
    const { nome, email, senha } = req.body || {};
    const resultado = await cadastrar({ nome, email, senha });
    
    if (resultado.erros) {
      return res.status(resultado.status).json({ erros: resultado.erros });
    }
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    return res.status(resultado.status).json({
      mensagem: resultado.mensagem,
      usuario: resultado.usuario,
      token: resultado.token
    });
  } catch (error) {
    if (error && error.code === '23505') {
      await registrarLogErro(req, 'Cadastro com e-mail duplicado (409)', { email: req.body?.email });
      return res.status(409).json({ erro: 'E-mail já cadastrado' });
    }
    require('../utils/logger').logError('Erro ao cadastrar usuário:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postLogin(req, res) {
  try {
    const { email, senha } = req.body || {};
    const resultado = await login({ email, senha }, req);
    
    if (resultado.erros) {
      return res.status(resultado.status).json({ erros: resultado.erros });
    }
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    return res.status(resultado.status).json({
      token: resultado.token,
      usuario: resultado.usuario
    });
  } catch (error) {
    require('../utils/logger').logError('Erro ao fazer login:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function postLogout(req, res) {
  try {
    const resultado = await logout(req.usuario);
    return res.status(resultado.status).json({ mensagem: resultado.mensagem });
  } catch (error) {
    require('../utils/logger').logError('Erro ao realizar logout:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function getMe(req, res) {
  try {
    const resultado = await me(req.usuario);
    return res.status(resultado.status).json({ usuario: resultado.usuario });
  } catch (error) {
    require('../utils/logger').logError('Erro ao buscar usuário:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

async function putPerfil(req, res) {
  try {
    const { nome, email, senha, novaSenha, senhaAtual, currentPassword } = req.body || {};
    const resultado = await atualizarPerfil(req.usuario, { nome, email, senha, novaSenha, senhaAtual, currentPassword });
    
    if (resultado.erro) {
      return res.status(resultado.status).json({ erro: resultado.erro });
    }
    
    return res.status(resultado.status).json({
      mensagem: resultado.mensagem,
      usuario: resultado.usuario,
      token: resultado.token
    });
  } catch (error) {
    if (error && error.code === '23505') {
      await registrarLogErro(req, 'Perfil: e-mail ja cadastrado por outro usuario (409)', { email: req.body?.email });
      return res.status(409).json({ erro: 'E-mail já cadastrado por outro usuário' });
    }
    require('../utils/logger').logError('Erro ao atualizar perfil:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

module.exports = { postCadastro, postLogin, postLogout, getMe, putPerfil };