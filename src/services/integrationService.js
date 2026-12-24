'use strict';

const { getPool } = require('../config/database');
const { decrypt, encrypt, isEncrypted } = require('../utils/crypto');
const { sanitizeForLogs } = require('../utils/logSanitizer');
const { validateExternalUrl } = require('../utils/urlSecurity');
const { getPaginationOptions } = require('./paginationContext');
const pool = getPool();

const TIPOS_VALIDOS = ['discord', 'externa'];
const MAX_PAYLOAD_LENGTH = 8192;

function addPagination(options, values) {
  options = getPaginationOptions(options);
  if (!options || (options.page === undefined && options.limit === undefined)) return '';
  const page = options.page === undefined ? 1 : Number(options.page);
  const requestedLimit = options.limit === undefined ? 50 : Number(options.limit);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
    throw new RangeError('page e limit devem ser inteiros positivos.');
  }
  const limit = Math.min(requestedLimit, 100);
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || offset > 2147483647) {
    throw new RangeError('page excede o limite suportado.');
  }
  values.push(limit, offset);
  return ` LIMIT $${values.length - 1} OFFSET $${values.length}`;
}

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

function segredoAtualizado(valor, atual) {
  return valor === mascararValor(atual) ? atual : valor;
}

async function descriptografarIntegracao(integracao, { tolerateDecryptErrors = false } = {}) {
  if (!integracao) return null;
  const resultado = { ...integracao };
  const secrets = ['webhook_url', 'api_key'];
  const migrated = {};

  for (const field of secrets) {
    const stored = resultado[field];
    if (typeof stored !== 'string' || stored.length === 0) continue;
    if (!isEncrypted(stored)) {
      migrated[field] = encrypt(stored);
      resultado[field] = stored;
      continue;
    }
    try {
      resultado[field] = decrypt(stored);
    } catch (error) {
      if (!tolerateDecryptErrors ||
          (process.env.NODE_ENV === 'production' && !process.env.INTEGRATION_ENCRYPTION_KEY)) {
        throw error;
      }
      resultado[field] = stored;
    }
  }

  for (const field of secrets) {
    if (migrated[field]) {
      await pool.query(
        `UPDATE integrations SET ${field} = $1, updated_at = NOW()
         WHERE id = $2 AND ${field} = $3`,
        [migrated[field], integracao.id, integracao[field]]
      );
    }
  }
  return resultado;
}

function validarUrl(valor, tipo) {
  if (typeof valor !== 'string') return 'Informe uma URL válida.';
  let url;
  try {
    url = new URL(valor);
  } catch {
    return 'Informe uma URL válida.';
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (tipo === 'discord' && url.protocol !== 'https:')
  ) {
    return 'A URL deve usar HTTP ou HTTPS válido e não pode conter credenciais.';
  }

  if (tipo === 'discord') {
    const hostDiscord = ['discord.com', 'discordapp.com'].includes(hostname);
    if (!hostDiscord || !url.pathname.startsWith('/api/webhooks/')) {
      return 'Informe uma URL de webhook válida do Discord.';
    }
  }

  return null;
}

async function validarUrlSegura(valor, tipo) {
  const erro = validarUrl(valor, tipo);
  if (erro) return erro;
  try {
    await validateExternalUrl(valor);
    return null;
  } catch {
    return 'A URL deve apontar para um endereço público e seguro.';
  }
}

async function validarDados(dados, existente) {
  const entrada = dados || {};
  const tipo = entrada.tipo !== undefined ? entrada.tipo : existente && existente.tipo;
  const nome = entrada.nome !== undefined ? entrada.nome : existente && existente.nome;
  const webhookUrl = entrada.webhook_url !== undefined
    ? existente && entrada.webhook_url === mascararValor(existente.webhook_url)
      ? existente.webhook_url
      : entrada.webhook_url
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
    const erroUrl = await validarUrlSegura(webhookUrl, tipo);
    if (erroUrl) return erroUrl;
    if (apiUrl) {
      const erroApiUrl = await validarUrlSegura(apiUrl, 'externa');
      if (erroApiUrl) return erroApiUrl;
    }
  }
  if (tipo === 'externa') {
    if (!apiUrl) return 'api_url é obrigatório para integrações externas.';
    const erroUrl = await validarUrlSegura(apiUrl, tipo);
    if (erroUrl) return erroUrl;
    if (webhookUrl) {
      const erroWebhook = await validarUrlSegura(webhookUrl, 'discord');
      if (erroWebhook) return erroWebhook;
    }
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
  return limitarTexto(sanitizeForLogs(mensagem), 1000);
}

function sanitizarPayload(payload, integracao) {
  let texto = payload || '';
  for (const segredo of [integracao.webhook_url, integracao.api_key]) {
    if (segredo) texto = texto.split(segredo).join('[credencial ocultada]');
  }
  return limitarTexto(sanitizeForLogs(texto));
}

async function registrarResultado(integracao, usuarioId, {
  resultado,
  statusHttp,
  requestPayload,
  responsePayload,
  erro,
  isTest
}) {
  let payload = JSON.stringify(sanitizeForLogs({
    request: requestPayload,
    response: responsePayload
  }));
  erro = erro ? sanitizeForLogs(erro) : null;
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
  const erroUrl = await validarUrlSegura(url, integracao.tipo);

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
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  };
  if (discord) options.body = JSON.stringify(requestPayload);

  try {
    const response = await fetch(url, options);
    if (response.status >= 300 && response.status < 400) {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel();
      }
      return {
        resultado: 'falha',
        statusHttp: response.status,
        requestPayload,
        responsePayload: null,
        erro: `Redirecionamento bloqueado (HTTP ${response.status}).`
      };
    }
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
  const integrations = await Promise.all(
    result.rows.map((row) => descriptografarIntegracao(row, { tolerateDecryptErrors: true }))
  );
  return integrations.map(mascararIntegracao);
}

async function buscarIntegracao(id, usuarioId) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };

  const result = await pool.query(
    'SELECT * FROM integrations WHERE id = $1 AND user_id = $2',
    [id, usuarioId]
  );
  if (!result.rows[0]) return { erro: 'Integração não encontrada', status: 404 };
  const integracao = await descriptografarIntegracao(
    result.rows[0],
    { tolerateDecryptErrors: true }
  );
  return { integracao: mascararIntegracao(integracao), status: 200 };
}

async function buscarIntegracaoInterna(id, usuarioId) {
  const result = await pool.query(
    'SELECT * FROM integrations WHERE id = $1 AND user_id = $2',
    [id, usuarioId]
  );
  return descriptografarIntegracao(result.rows[0]);
}

async function criarIntegracao(usuarioId, dados) {
  const entrada = dados || {};
  const erroValidacao = await validarDados(entrada);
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
      entrada.webhook_url ? encrypt(entrada.webhook_url) : null,
      entrada.api_url || null,
      entrada.api_key ? encrypt(entrada.api_key) : null,
      entrada.is_active !== undefined ? entrada.is_active : true
    ]
  );

  return {
    integracao: mascararIntegracao(await descriptografarIntegracao(result.rows[0])),
    status: 201
  };
}

async function atualizarIntegracao(id, usuarioId, dados) {
  if (!idValido(id)) return { erro: 'Integração não encontrada', status: 404 };
  const existenteResult = await pool.query(
    'SELECT * FROM integrations WHERE id = $1 AND user_id = $2',
    [id, usuarioId]
  );
  if (!existenteResult.rows[0]) return { erro: 'Integração não encontrada', status: 404 };
  const existente = await descriptografarIntegracao(existenteResult.rows[0]);

  const entrada = dados || {};
  const erroValidacao = await validarDados(entrada, existente);
  if (erroValidacao) return { erro: erroValidacao, status: 400 };

  const atualizado = {
    tipo: entrada.tipo !== undefined ? entrada.tipo : existente.tipo,
    nome: entrada.nome !== undefined ? entrada.nome.trim() : existente.nome,
    webhook_url: entrada.webhook_url !== undefined
      ? segredoAtualizado(entrada.webhook_url, existente.webhook_url) || null
      : existente.webhook_url,
    api_url: entrada.api_url !== undefined ? entrada.api_url || null : existente.api_url,
    api_key: entrada.api_key !== undefined
      ? segredoAtualizado(entrada.api_key, existente.api_key) || null
      : existente.api_key,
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
      atualizado.webhook_url ? encrypt(atualizado.webhook_url) : null,
      atualizado.api_url,
      atualizado.api_key ? encrypt(atualizado.api_key) : null,
      atualizado.is_active,
      id,
      usuarioId
    ]
  );

  return {
    integracao: mascararIntegracao(await descriptografarIntegracao(result.rows[0])),
    status: 200
  };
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

async function buscarLogs(integracaoId, usuarioId, options = {}) {
  const resultadoBusca = await buscarIntegracao(integracaoId, usuarioId);
  if (resultadoBusca.erro) return resultadoBusca;

  const values = [integracaoId, usuarioId];
  let query = `SELECT * FROM integration_logs
     WHERE integration_id = $1 AND user_id = $2
     ORDER BY criado_em DESC`;
  query += addPagination(options, values);
  const result = await pool.query(query, values);
  return { logs: result.rows, status: 200 };
}

async function testConnection(integrationId, usuarioId) {
  const resultadoBusca = await buscarIntegracao(integrationId, usuarioId);
  if (resultadoBusca.erro) return resultadoBusca;

  const integracao = await buscarIntegracaoInterna(integrationId, usuarioId);
  if (!integracao) return { erro: 'Integração não encontrada', status: 404 };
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
  const storedIntegration = result.rows[0];
  if (!storedIntegration) {
    return { ok: false, erro: 'Nenhuma integração Discord ativa encontrada.', status: 404 };
  }
  const integracao = await descriptografarIntegracao(storedIntegration);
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
