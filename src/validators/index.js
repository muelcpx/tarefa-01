'use strict';

const PRIORIDADES = ['baixa', 'media', 'alta', 'urgente'];
const STATUS = ['a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido'];
const PAPEIS = ['usuario', 'admin'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validateBody(body, allowed) {
  if (!isObject(body)) return ['O corpo da requisição deve ser um objeto JSON.'];
  return Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .map((key) => `Campo não permitido: ${key}.`);
}

function stringField(value, name, errors, { required = false, min = 0, max = 255, nullable = false } = {}) {
  if (value === undefined) {
    if (required) errors.push(`${name} é obrigatório.`);
    return undefined;
  }
  if (nullable && value === null) return null;
  if (typeof value !== 'string') {
    errors.push(`${name} deve ser uma string.`);
    return undefined;
  }
  if (value.length > max) errors.push(`${name} deve ter no máximo ${max} caracteres.`);
  const text = value.trim();
  if (required && !text) errors.push(`${name} é obrigatório.`);
  if (text && text.length < min) errors.push(`${name} deve ter pelo menos ${min} caracteres.`);
  if (/\u0000/.test(text)) errors.push(`${name} contém caracteres inválidos.`);
  return text;
}

function passwordField(value, name, errors, { required = false, minimum = 6 } = {}) {
  if (value === undefined) {
    if (required) errors.push(`${name} é obrigatório.`);
    return undefined;
  }
  if (typeof value !== 'string') {
    errors.push(`${name} deve ser uma string.`);
    return undefined;
  }
  if (!value) errors.push(`${name} é obrigatório.`);
  if (value.length < minimum) errors.push(`${name} deve ter pelo menos ${minimum} caracteres.`);
  if (value.length > 128) errors.push(`${name} deve ter no máximo 128 caracteres.`);
  if (/\u0000/.test(value)) errors.push(`${name} contém caracteres inválidos.`);
  return value;
}

function emailField(value, errors, required = true) {
  const email = stringField(value, 'E-mail', errors, { required, min: 5, max: 254 });
  if (email && !EMAIL.test(email)) errors.push('E-mail inválido.');
  return email ? email.toLowerCase() : email;
}

function validDate(value, name, errors, nullable = true) {
  if (value === undefined || (nullable && value === null) || (nullable && value === '')) return null;
  if (typeof value !== 'string' || !DATA.test(value)) {
    errors.push(`${name} deve estar no formato YYYY-MM-DD.`);
    return undefined;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    errors.push(`${name} deve ser uma data válida.`);
  }
  return value;
}

function enumField(value, name, allowed, errors, fallback) {
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    errors.push(`${name} deve ser um dos valores: ${allowed.join(', ')}.`);
    return fallback;
  }
  return value;
}

function validateCadastro(body) {
  const errors = validateBody(body, ['nome', 'email', 'senha', 'papel']);
  if (!isObject(body)) return { errors };
  const nome = stringField(body.nome, 'Nome', errors, { required: true, min: 2, max: 100 });
  const email = emailField(body.email, errors);
  const senha = passwordField(body.senha, 'Senha', errors, { required: true });
  return { errors, value: { nome, email, senha } };
}

function validateLogin(body) {
  const errors = validateBody(body, ['email', 'senha']);
  if (!isObject(body)) return { errors };
  const email = emailField(body.email, errors);
  const senha = passwordField(body.senha, 'Senha', errors, { required: true, minimum: 1 });
  return { errors, value: { email, senha } };
}

function validatePerfil(body) {
  const fields = ['nome', 'email', 'senha', 'currentPassword', 'senhaAtual', 'novaSenha'];
  const errors = validateBody(body, fields);
  if (!isObject(body)) return { errors };
  // Check if at least one field is being updated (nome, email, senha, or novaSenha for password change)
  const updateFields = ['nome', 'email', 'senha', 'novaSenha'];
  if (!updateFields.some((field) => body[field] !== undefined)) {
    errors.push('Informe nome, e-mail ou senha para atualizar.');
  }
  // Check both senhaAtual and currentPassword for backward compatibility
  const hasOldPassword = body.currentPassword !== undefined || body.senhaAtual !== undefined;
  const hasNewPassword = body.senha !== undefined || body.novaSenha !== undefined;
  if (hasOldPassword && !hasNewPassword) {
    errors.push('Informe a nova senha junto com a senha atual.');
  }

  const nome = stringField(body.nome, 'Nome', errors, { min: 2, max: 100 });
  const email = body.email === undefined ? undefined : emailField(body.email, errors);
  const senha = passwordField(body.senha || body.novaSenha, 'Nova senha', errors);
  let currentPassword = body.currentPassword !== undefined ? body.currentPassword : body.senhaAtual;
  if (senha !== undefined) {
    currentPassword = passwordField(currentPassword, 'Senha atual', errors, { required: true, minimum: 1 });
  }
  return { errors, value: { nome, email, senha, currentPassword } };
}

function validateTarefa(body) {
  const errors = validateBody(body, ['titulo', 'descricao', 'prazo', 'prioridade', 'categoria', 'status']);
  if (!isObject(body)) return { errors };
  
  // Verifica se está apenas atualizando status (mudança de coluna)
  const apenasStatus = Object.keys(body).length === 1 && body.status !== undefined;
  
  const titulo = stringField(body.titulo, 'Título', errors, {
    required: !apenasStatus,
    min: 1,
    max: 200
  });
  const descricao = stringField(body.descricao, 'Descrição', errors, { max: 5000, nullable: true });
  const categoria = stringField(body.categoria, 'Categoria', errors, { max: 100, nullable: true });
  const prazo = validDate(body.prazo, 'Prazo', errors);
  const prioridade = enumField(body.prioridade, 'Prioridade', PRIORIDADES, errors, 'media');
  const status = enumField(body.status, 'Status', STATUS, errors, 'a_fazer');
  return {
    errors,
    value: {
      titulo,
      descricao: descricao || null,
      prazo: prazo || null,
      prioridade,
      categoria: categoria || null,
      status
    }
  };
}

function validateIntegration(body, partial = false) {
  const allowed = ['tipo', 'nome', 'webhook_url', 'api_url', 'api_key', 'is_active'];
  const errors = validateBody(body, allowed);
  if (!isObject(body)) return { errors };

  let tipo;
  if (body.tipo === undefined) {
    if (!partial) errors.push('Tipo é obrigatório.');
  } else if (typeof body.tipo !== 'string' || !['discord', 'externa'].includes(body.tipo)) {
    errors.push('Tipo deve ser discord ou externa.');
  } else {
    tipo = body.tipo;
  }

  const nome = stringField(body.nome, 'Nome', errors, {
    required: !partial || body.nome !== undefined,
    min: 1,
    max: 120
  });
  const webhookUrl = stringField(body.webhook_url, 'webhook_url', errors, {
    max: 2048,
    nullable: true
  });
  const apiUrl = stringField(body.api_url, 'api_url', errors, {
    max: 2048,
    nullable: true
  });
  const apiKey = stringField(body.api_key, 'api_key', errors, {
    max: 4096,
    nullable: true
  });

  for (const [name, value] of [['webhook_url', webhookUrl], ['api_url', apiUrl]]) {
    if (typeof value !== 'string' || value.length === 0) continue;
    if (partial && name === 'webhook_url' && value.startsWith('****')) continue;
    let url;
    try {
      url = new URL(value);
    } catch {
      errors.push(`${name} deve ser uma URL válida.`);
      continue;
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      errors.push(`${name} deve usar HTTP ou HTTPS e não pode conter credenciais.`);
    }
  }

  if (tipo === 'discord' && !partial && (!webhookUrl || !webhookUrl.trim())) {
    errors.push('webhook_url é obrigatório para integrações Discord.');
  }
  if (tipo === 'externa' && !partial && (!apiUrl || !apiUrl.trim())) {
    errors.push('api_url é obrigatório para integrações externas.');
  }
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    errors.push('is_active deve ser um valor booleano.');
  }

  return {
    errors,
    value: { tipo, nome, webhook_url: webhookUrl, api_url: apiUrl, api_key: apiKey, is_active: body.is_active }
  };
}

function validateQuery(query, allowed) {
  const errors = validateBody(query, allowed);
  if (!isObject(query)) return { errors };
  for (const [key, value] of Object.entries(query)) {
    if (allowed.includes(key) && typeof value !== 'string') errors.push(`${key} deve ser informado apenas uma vez.`);
  }
  return errors;
}



function validateFiltrosTarefas(query) {
  const errors = validateQuery(query, ['status', 'prioridade', 'categoria', 'busca', 'data_inicio', 'data_fim']);
  const value = {};
  for (const field of ['categoria', 'busca']) {
    if (query[field] !== undefined) value[field] = stringField(query[field], field, errors, { min: 1, max: 200 });
  }
  if (query.status !== undefined) value.status = enumField(query.status, 'Status', STATUS, errors);
  if (query.prioridade !== undefined) value.prioridade = enumField(query.prioridade, 'Prioridade', PRIORIDADES, errors);
  if (query.data_inicio !== undefined) value.data_inicio = validDate(query.data_inicio, 'Data inicial', errors, false);
  if (query.data_fim !== undefined) value.data_fim = validDate(query.data_fim, 'Data final', errors, false);
  if (value.data_inicio && value.data_fim && value.data_inicio > value.data_fim) {
    errors.push('Data inicial não pode ser posterior à data final.');
  }
  return { errors, value };
}

function validateFiltrosAcoes(query) {
  const errors = validateQuery(query, ['busca', 'periodo']);
  const value = {};
  if (query.busca !== undefined) value.busca = stringField(query.busca, 'Busca', errors, { min: 1, max: 200 });
  if (query.periodo !== undefined) value.periodo = enumField(query.periodo, 'Período', ['dia', 'semana', 'mes'], errors);
  return { errors, value };
}

function validateAdminStatus(body) {
  const errors = validateBody(body, ['ativo']);
  if (!isObject(body)) return { errors };
  if (typeof body.ativo !== 'boolean') errors.push("O campo 'ativo' é obrigatório e deve ser booleano.");
  return { errors, value: { ativo: body.ativo } };
}

function validateAdminPapel(body) {
  const errors = validateBody(body, ['papel']);
  if (!isObject(body)) return { errors };
  const papel = enumField(body.papel, 'Papel', PAPEIS, errors);
  if (body.papel === undefined) errors.push('Papel é obrigatório.');
  return { errors, value: { papel } };
}

function validatePresenca(body) {
  const errors = validateBody(body, ['aba_atual']);
  if (!isObject(body)) return { errors };
  const abaAtual = stringField(body.aba_atual, 'Aba atual', errors, { min: 1, max: 100, nullable: true });
  return { errors, value: { aba_atual: abaAtual || null } };
}

function parseId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647
    ? Number(value)
    : null;
}

module.exports = {
  parseId,
  validateAdminPapel,
  validateAdminStatus,
  validateCadastro,
  validateFiltrosAcoes,
  validateFiltrosTarefas,
  validateIntegration,
  validateLogin,
  validatePerfil,
  validatePresenca,
  validateTarefa
};
