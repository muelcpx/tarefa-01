'use strict';

const bcrypt = require('bcryptjs');
const { getPool } = require('../config/database');
const pool = getPool();
const { emailValido } = require('../utils/helpers');
const { registrarLogAcao, registrarLogErro } = require('../utils/logger');
const { gerarToken, usuarioPublico } = require('../middlewares/auth');

// In-memory presence store
const presenca = new Map();

function atualizarPresenca(usuarioId, abaAtual) {
  const agora = Date.now();
  const registro = presenca.get(usuarioId) || { usuarioId, reqCount: 0, janelaInicio: agora };
  registro.aba_atual = abaAtual || null;
  registro.ultima_atividade = agora;
  registro.reqCount++;
  // Reset counter every minute
  if (agora - registro.janelaInicio >= 60000) {
    registro.janelaInicio = agora;
    registro.reqCount = 1;
  }
  presenca.set(usuarioId, registro);
}

async function getPresenca(usuarioId) {
  const registro = presenca.get(usuarioId);
  if (!registro) return null;
  return {
    ok: true,
    usuario_id: usuarioId,
    aba_atual: registro.aba_atual,
    ultima_atividade: registro.ultima_atividade ? new Date(registro.ultima_atividade).toISOString() : null,
    req_por_minuto: registro.reqCount
  };
}

async function cadastrar({ nome, email, senha }) {
  const erros = [];
  if (!nome) erros.push('Nome é obrigatório');
  if (!email) erros.push('E-mail é obrigatório');
  else if (!emailValido(email)) erros.push('E-mail inválido');
  if (!senha) erros.push('Senha é obrigatória');
  else if (String(senha).length < 6) erros.push('A senha deve ter pelo menos 6 caracteres');
  if (erros.length > 0) {
    return { status: 400, erros };
  }

  const existente = await pool.query('SELECT id FROM usuarios WHERE email = $1', [email]);
  if (existente.rows.length > 0) {
    await registrarLogErro(null, 'Cadastro com e-mail duplicado (409)', { email, usuarioId: existente.rows[0].id });
    return { status: 409, erro: 'E-mail já cadastrado' };
  }

  const senhaHash = await bcrypt.hash(String(senha), 10);
  const result = await pool.query(
    `INSERT INTO usuarios (nome, email, senha_hash, papel, ativo)
     VALUES ($1, $2, $3, 'usuario', true)
     RETURNING id, nome, email, papel, ativo, criado_em`,
    [nome, email, senhaHash]
  );

  const usuario = result.rows[0];
  await registrarLogAcao(usuario, `Criou a conta: ${usuario.nome} (${usuario.email})`, usuarioPublico(usuario));
  return {
    status: 201,
    mensagem: 'Usuário cadastrado com sucesso',
    usuario: usuarioPublico(usuario),
    token: gerarToken(usuario)
  };
}

async function login({ email, senha }, req) {
  const erros = [];
  if (!email) erros.push('E-mail é obrigatório');
  else if (!emailValido(email)) erros.push('E-mail inválido');
  if (!senha) erros.push('Senha é obrigatória');
  else if (String(senha).length < 6) erros.push('A senha deve ter pelo menos 6 caracteres');
  if (erros.length > 0) {
    return { status: 400, erros };
  }

  const result = await pool.query('SELECT * FROM usuarios WHERE email = $1', [email]);
  const usuario = result.rows[0];
  if (!usuario) {
    await registrarLogErro(req, 'Login com e-mail inexistente (401)', { email });
    return { status: 401, erro: 'Credenciais inválidas' };
  }
  if (!usuario.ativo) {
    await registrarLogErro(req, 'Login de usuário desativado (403)', { email, usuarioId: usuario.id, usuarioNome: usuario.nome });
    return { status: 403, erro: 'Usuário desativado. Acesso negado.' };
  }

  const senhaConfere = await bcrypt.compare(String(senha), usuario.senha_hash);
  if (!senhaConfere) {
    await registrarLogErro(req, 'Login com senha incorreta (401)', { email, usuarioId: usuario.id, usuarioNome: usuario.nome });
    return { status: 401, erro: 'Credenciais inválidas' };
  }

  await registrarLogAcao(usuario, `Fez login: ${usuario.nome} (${usuario.email})`, null);
  return {
    status: 200,
    token: gerarToken(usuario),
    usuario: usuarioPublico(usuario)
  };
}

async function logout(usuario) {
  await pool.query('UPDATE usuarios SET token_version = token_version + 1 WHERE id = $1', [usuario.id]);
  await registrarLogAcao(usuario, `Fez logout: ${usuario.nome} (${usuario.email})`, null);
  return { status: 200, mensagem: 'Logout realizado com sucesso' };
}

async function me(usuario) {
  return { status: 200, usuario: usuarioPublico(usuario) };
}

async function atualizarPerfil(usuarioAtual, { nome, email, senha, novaSenha, senhaAtual, currentPassword }) {
  const novoNome = nome !== undefined ? String(nome).trim() : usuarioAtual.nome;
  const novoEmail = email !== undefined ? String(email).trim().toLowerCase() : usuarioAtual.email;
  const passNova = novaSenha !== undefined ? novaSenha : senha;
  const passAtual = senhaAtual !== undefined ? senhaAtual : currentPassword;

  if (!novoNome) {
    return { status: 400, erro: 'Nome é obrigatório' };
  }
  if (!emailValido(novoEmail)) {
    return { status: 400, erro: 'E-mail inválido' };
  }

  if (passNova !== undefined && passNova !== null && String(passNova) !== '') {
    if (String(passNova).length < 6) {
      return { status: 400, erro: 'A senha deve ter pelo menos 6 caracteres' };
    }
    if (!passAtual) {
      await registrarLogErro(null, 'Tentativa de alteração de senha sem informar a senha atual (400)', { usuarioId: usuarioAtual.id });
      return { status: 400, erro: 'Informe a senha atual para alterar a senha' };
    }
    const resultSenha = await pool.query('SELECT senha_hash FROM usuarios WHERE id = $1', [usuarioAtual.id]);
    const senhaConfere = await bcrypt.compare(String(passAtual), resultSenha.rows[0].senha_hash);
    if (!senhaConfere) {
      await registrarLogErro(null, 'Tentativa de alteração de senha com senha atual incorreta (400)', { usuarioId: usuarioAtual.id });
      return { status: 400, erro: 'A senha atual está incorreta' };
    }
  }

  const emailEmUso = await pool.query(
    'SELECT id FROM usuarios WHERE email = $1 AND id <> $2',
    [novoEmail, usuarioAtual.id]
  );
  if (emailEmUso.rows.length > 0) {
    await registrarLogErro(null, 'Perfil: e-mail ja cadastrado por outro usuario (409)', { email: novoEmail, detalhes: { conflito_com_usuario_id: emailEmUso.rows[0].id } });
    return { status: 409, erro: 'E-mail já cadastrado por outro usuário' };
  }

  let result;
  if (passNova !== undefined && passNova !== null && String(passNova) !== '') {
    const senhaHash = await bcrypt.hash(String(passNova), 10);
    result = await pool.query(
      `UPDATE usuarios SET nome = $1, email = $2, senha_hash = $3, token_version = token_version + 1 WHERE id = $4
       RETURNING id, nome, email, papel, ativo, token_version, criado_em`,
      [novoNome, novoEmail, senhaHash, usuarioAtual.id]
    );
  } else {
    result = await pool.query(
      `UPDATE usuarios SET nome = $1, email = $2 WHERE id = $3
       RETURNING id, nome, email, papel, ativo, token_version, criado_em`,
      [novoNome, novoEmail, usuarioAtual.id]
    );
  }

  const atualizado = result.rows[0];
  const campos = [];
  if (nome !== undefined && String(nome).trim() !== usuarioAtual.nome) campos.push('nome');
  if (email !== undefined && String(email).trim().toLowerCase() !== usuarioAtual.email) campos.push('e-mail');
  if (passNova !== undefined && String(passNova) !== '') campos.push('senha');
  await registrarLogAcao({ usuario: usuarioAtual }, `Atualizou o perfil (${campos.length ? campos.join(', ') : 'sem alteracoes visiveis'})`, usuarioPublico(atualizado));
  return {
    status: 200,
    mensagem: 'Perfil atualizado com sucesso',
    usuario: usuarioPublico(atualizado),
    token: gerarToken(atualizado)
  };
}


module.exports = { cadastrar, login, logout, me, atualizarPerfil, atualizarPresenca, getPresenca };