'use strict';

const SENSITIVE_KEYS = [
  'password',
  'senha',
  'token',
  'authorization',
  'apikey',
  'webhookurl',
  'secret'
];

function isSensitiveKey(key) {
  const normalized = String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();
  return SENSITIVE_KEYS.some((sensitive) => normalized.includes(sensitive));
}

function redactString(value) {
  return value
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(
      /([?&](?:password|senha|token|authorization|api[_-]?key|webhook[_-]?url|secret)=)[^&#\s]*/gi,
      '$1[REDACTED]'
    )
    .replace(
      /(["']?(?:password|senha|token|authorization|api[_-]?key|webhook[_-]?url|secret)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1"[REDACTED]"'
    )
    .replace(/\/api\/webhooks\/\d+\/[^/?#\s]+/gi, '/api/webhooks/[REDACTED]');
}

function sanitizeForLogs(value, seen = new WeakSet()) {
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message || ''),
      stack: redactString(value.stack || '')
    };
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeForLogs(item, seen));

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSensitiveKey(key) ? '[REDACTED]' : sanitizeForLogs(item, seen)
    ])
  );
}

function sanitizeRequestForLogs(req) {
  return {
    method: req.method,
    originalUrl: sanitizeForLogs(req.originalUrl || ''),
    url: sanitizeForLogs(req.url || ''),
    ip: req.ip,
    headers: sanitizeForLogs(req.headers || {}),
    body: sanitizeForLogs(req.body),
    params: sanitizeForLogs(req.params),
    query: sanitizeForLogs(req.query),
    usuario: sanitizeForLogs(req.usuario)
  };
}

module.exports = { sanitizeForLogs, sanitizeRequestForLogs };
