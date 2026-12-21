'use strict';

const { isIP } = require('net');
const { getPool } = require('../config/database');
const pool = getPool();

const TIPOS_VALIDOS = ['discord', 'externa'];
const MAX_PAYLOAD_LENGTH = 8192;

function idValido(id) {
  return Number.isInteger(Number(id)) && Number(id) > 0;
}

function mascararValor(valor) {
  if (typeof valor !== 'string' || valor.length === 0) return null;
  if (valor.length <= 4) return '****';
  return `****${valor.slice(-4)}`;
}

function mascararIntegracao(integracao) {
  if (!integracao) return null;
  return {
    ...integracao,
    webhook_url: mascararValor(integracao.webhook_url),
    api_key: mascararValor(integracao.api_key)
  };
}

function validarUrl(valor, tipo) {
  if (typeof valor !== 'string') return 'Informe uma URL válida.';
  let url;
  try {
    url = new URL(valor);
  } catch {
    return 'Informe uma URL válida.';
  }

  if (url.protocol !== 'https:' || url.username || url.password) {
    return 'A URL deve usar HTTPS e não pode conter credenciais.';
  }

  const hostname = url.hostname.toLowerCase();
  const hostSemColchetes = hostname.replace(/^\[|\]$/g, '');
  if (
    isIP(hostSemColchetes) ||
    !hostname.includes('.') ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return 'A URL deve apontar para um host público.';
  }

  if (tipo === 'discord') {
    const hostDiscord = ['discord.com', 'discordapp.com'].includes(hostname);
    if (!hostDiscord || !url.pathname.startsWith('/api/webhooks/')) {
      return 'Informe uma URL de webhook válida do Discord.';
    }
  }

  return null;
}

function validarDados(dados, existente) {
  const entrada = dados || {};
  const tipo = entrada.tipo !== undefined ? entrada.tipo : existente && existente.tipo;
  const nome = entrada.nome !== undefined ? entrada.nome : existente && existente.nome;
  const webhookUrl = entrada.webhook_url !== undefined
    ? entrada.webhook_url
    : existente && existente.webhook_url;
  const apiUrl = entrada.api_url !== undefined ? entrada.api_url : existente && existente.api_url;

  if (!TIPOS_VALIDOS.includes(tipo)) {
    return 'Tipo inválido. Use: discord ou externa.';
  }
  if (typeof nome !== 'string' || nome.trim().length === 0) {
    return 'O nome da integração é obrigatório.';
  }
  for (const campo of ['webhook_url', 'api_url', 'api_key']) {
    if (entrada[campo] !== undefined && entrada[campo] !== null && typeof entrada[campo] !== 'string') {
      return `${campo} deve ser um texto.`;
    }
  }
  if (entrada.is_active !== undefined && typeof entrada.is_active !== 'boolean') {
    return 'is_active deve ser um valor booleano.';
  }
  if (tipo === 'discord') {
    if (!webhookUrl) return 'webhook_url é obrigatório para integrações Discord.';
    const erroUrl = validarUrl(webhookUrl, tipo);
    if (erroUrl) return erroUrl;
  }
  if (tipo === 'externa') {
    if (!apiUrl) return 'api_url é obrigatório para integrações externas.';
    const erroUrl = validarUrl(apiUrl, tipo);
    if (erroUrl) return erroUrl;
  }

  return null;
}

function limitarTexto(valor, limite = MAX_PAYLOAD_LENGTH) {
  return typeof valor === 'string' ? valor.slice(0, limite) : '';
}

function sanitizarErro(error, integracao) {
  let mensagem = error && error.message ? error.message : 'Falha ao conectar com a integração.';
  for (const segredo of [integracao.webhook_url, integracao.api_key]) {
    if (segredo) mensagem = mensagem.split(segredo).join('[credencial ocultada]');
  }
  return limitarTexto(mensagem, 1000);
}

function sanitizarPayload(payload, integracao) {
  let texto = payload || '';
  for (const segredo of [integracao.webhook_url, integracao.api_key]) {
    if (segredo) texto = texto.split(segredo).join('[credencial ocultada]');
  }
  return limitarTexto(texto);
}

async function registrarResultado(integracao, usuarioId, {
  resultado,
  statusHttp,
  requestPayload,
  responsePayload,
  erro,
  isTest
}) {
  let payload = JSON.stringify({
    request: requestPayload,
    response: responsePayload
  });
  payload = limitarTexto(payload);

  await pool.query(
    `INSERT INTO integration_logs
      (integration_id, user_id, tipo, mensagem, resultado, status_http, payload, erro, is_test)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      integracao.id,
      usuarioId,
      integracao.tipo,
      isTest ? 'Teste de conexão' : 'Notificação enviada',
      resultado,
      statusHttp,
      payload || null,
      erro || null,
      isTest
    ]
  );

  if (resultado === 'sucesso') {
    await pool.query(
      `UPDATE integrations
       SET status = $1, last_success_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [resultado, integracao.id, usuarioId]
    );
  } else {
    await pool.query(
      `UPDATE integrations
       SET status = $1, last_error = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [resultado, erro || 'Falha na conexão', integracao.id, usuarioId]
    );
  }

  return {
    resultado,
    status_http: statusHttp,
    payload: payload || null,
    erro: erro || null
  };
}

async function executarRequisicao(integracao, mensagem) {
  const discord = integracao.tipo === 'discord';
  const requestPayload = discord ? { content: mensagem } : null;
  const headers = {};
  const url = discord ? integracao.webhook_url : integracao.api_url;
  const erroUrl = validarUrl(url, integracao.tipo);

  if (erroUrl) {
    return {
      resultado: 'falha',
      statusHttp: null,
      requestPayload,
      responsePayload: null,
      erro: erroUrl
    };
  }

  if (discord) {
    headers['Content-Type'] = 'application/json';
  } else if (integracao.api_key) {
    headers.Authorization = `Bearer ${integracao.api_key}`;
  }

  const options = {
    method: discord ? 'POST' : 'GET',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  };
  if (discord) options.body = JSON.stringify(requestPayload);

  try {
    const response = await fetch(url, options);
    const textoResposta = sanitizarPayload(await response.text(), integracao);
    const erro = response.ok
      ? null
      : limitarTexto(`HTTP ${response.status}: ${textoResposta}`, 1000);
    return {
      resultado: response.ok ? 'sucesso' : 'falha',
      statusHttp: response.status,
      requestPayload,
      responsePayload: textoResposta || null,
      erro
    };
  } catch (error) {
    return {
      resultado: 'falha',
      statusHttp: null,
      requestPayload,
      responsePayload: null,
      erro: sanitizarErro(error, integracao)
    };
  }
}

async function listarIntegracoes(usuarioId) {
  const result = await pool.query(
    `SELECT * FROM integrations
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [usuarioId]
  );
  return result.rows.map(mascararIntegracao);
}

async function buscarIntegracao(id, usuarioId) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };

  const result = await pool.query(
    'SELECT * FROM integrations WHERE id = $1 AND user_id = $2',
    [id, usuarioId]
  );
  if (!result.rows[0]) return { erro: 'Integração não encontrada', status: 404 };
  return { integracao: result.rows[0], status: 200 };
}

async function criarIntegracao(usuarioId, dados) {
  const entrada = dados || {};
  const erroValidacao = validarDados(entrada);
  if (erroValidacao) return { erro: erroValidacao, status: 400 };

  const result = await pool.query(
    `INSERT INTO integrations
      (user_id, tipo, nome, webhook_url, api_url, api_key, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      usuarioId,
      entrada.tipo,
      entrada.nome.trim(),
      entrada.webhook_url || null,
      entrada.api_url || null,
      entrada.api_key || null,
      entrada.is_active !== undefined ? entrada.is_active : true
    ]
  );

  return { integracao: mascararIntegracao(result.rows[0]), status: 201 };
}

async function atualizarIntegracao(id, usuarioId, dados) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };
  const existenteResult = await pool.query(
    'SELECT * FROM integrations WHERE id = $1 AND user_id = $2',
    [id, usuarioId]
  );
  const existente = existenteResult.rows[0];
  if (!existente) return { erro: 'Integração não encontrada', status: 404 };

  const entrada = dados || {};
  const erroValidacao = validarDados(entrada, existente);
  if (erroValidacao) return { erro: erroValidacao, status: 400 };

  const atualizado = {
    tipo: entrada.tipo !== undefined ? entrada.tipo : existente.tipo,
    nome: entrada.nome !== undefined ? entrada.nome.trim() : existente.nome,
    webhook_url: entrada.webhook_url !== undefined ? entrada.webhook_url || null : existente.webhook_url,
    api_url: entrada.api_url !== undefined ? entrada.api_url || null : existente.api_url,
    api_key: entrada.api_key !== undefined ? entrada.api_key || null : existente.api_key,
    is_active: entrada.is_active !== undefined ? entrada.is_active : existente.is_active
  };

  const result = await pool.query(
    `UPDATE integrations
     SET tipo = $1, nome = $2, webhook_url = $3, api_url = $4, api_key = $5,
         is_active = $6, updated_at = NOW()
     WHERE id = $7 AND user_id = $8
     RETURNING *`,
    [
      atualizado.tipo,
      atualizado.nome,
      atualizado.webhook_url,
      atualizado.api_url,
      atualizado.api_key,
      atualizado.is_active,
      id,
      usuarioId
    ]
  );

  return { integracao: mascararIntegracao(result.rows[0]), status: 200 };
}

async function alternarStatus(id, usuarioId) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };
  const result = await pool.query(
    `UPDATE integrations
     SET is_active = NOT is_active, updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id, is_active`,
    [id, usuarioId]
  );
  if (!result.rows[0]) return { erro: 'Integração não encontrada', status: 404 };
  return { ...result.rows[0], status: 200 };
}

async function deletarIntegracao(id, usuarioId) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };
  const result = await pool.query(
    'DELETE FROM integrations WHERE id = $1 AND user_id = $2 RETURNING id',
    [id, usuarioId]
  );
  if (!result.rows[0]) return { erro: 'Integração não encontrada', status: 404 };
  return { mensagem: 'Integração deletada com sucesso', status: 200 };
}

async function buscarLogs(integracaoId, usuarioId) {
  const resultadoBusca = await buscarIntegracao(integracaoId, usuarioId);
  if (resultadoBusca.erro) return resultadoBusca;

  const result = await pool.query(
    `SELECT * FROM integration_logs
     WHERE integration_id = $1 AND user_id = $2
     ORDER BY criado_em DESC`,
    [integracaoId, usuarioId]
  );
  return { logs: result.rows, status: 200 };
}

async function testConnection(integrationId, usuarioId) {
  const resultadoBusca = await buscarIntegracao(integrationId, usuarioId);
  if (resultadoBusca.erro) return resultadoBusca;

  const integracao = resultadoBusca.integracao;
  const mensagem = 'Teste de conexão - Central de Integrações';
  const tentativa = await executarRequisicao(integracao, mensagem);
  const resultado = await registrarResultado(integracao, usuarioId, {
    ...tentativa,
    erro: tentativa.erro ? sanitizarErro({ message: tentativa.erro }, integracao) : null,
    isTest: true
  });

  return { ...resultado, status: 200 };
}

async function sendDiscordNotification(userId, message) {
  if (typeof message !== 'string' || message.trim().length === 0 || message.length > 2000) {
    return { ok: false, erro: 'A mensagem deve conter entre 1 e 2000 caracteres.', status: 400 };
  }

  const result = await pool.query(
    `SELECT * FROM integrations
     WHERE user_id = $1 AND tipo = 'discord' AND is_active = true
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
  const integracao = result.rows[0];
  if (!integracao) {
    return { ok: false, erro: 'Nenhuma integração Discord ativa encontrada.', status: 404 };
  }
  if (!integracao.webhook_url) {
    return { ok: false, erro: 'Integração Discord sem webhook_url configurado.', status: 400 };
  }

  const tentativa = await executarRequisicao(integracao, message);
  const resultado = await registrarResultado(integracao, userId, {
    ...tentativa,
    erro: tentativa.erro ? sanitizarErro({ message: tentativa.erro }, integracao) : null,
    isTest: false
  });
  return { ok: resultado.resultado === 'sucesso', ...resultado };
}

module.exports = {
  listarIntegracoes,
  buscarIntegracao,
  criarIntegracao,
  atualizarIntegracao,
  alternarStatus,
  deletarIntegracao,
  testConnection,
  buscarLogs,
  sendDiscordNotification
};
