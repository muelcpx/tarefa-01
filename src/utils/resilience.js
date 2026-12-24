'use strict';

const MAX_RETRIES = 10;
const MAX_TIMER_DELAY = 2147483647;

async function sleep(milliseconds) {
  let remaining = milliseconds;
  while (remaining > 0) {
    const delay = Math.min(remaining, MAX_TIMER_DELAY);
    await new Promise((resolve) => setTimeout(resolve, delay));
    remaining -= delay;
  }
}

function errorStatus(error) {
  const status = Number(
    error && (error.status || error.statusCode || (error.response && error.response.status))
  );
  return Number.isInteger(status) ? status : null;
}

function retryAfterValue(error) {
  const headers = error && (
    (error.response && error.response.headers) ||
    error.headers
  );
  if (!headers) return null;

  let value;
  if (typeof headers.get === 'function') {
    value = headers.get('retry-after');
  } else {
    value = headers['retry-after'] || headers['Retry-After'];
  }
  if (value === undefined || value === null || value === '') return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function isRecoverable(error) {
  if (error && error.externalOutcomeUnknown === true) return false;
  const status = errorStatus(error);
  if (status === 429 || (status >= 500 && status <= 599)) return true;

  const recoverableCodes = new Set([
    'ECONNRESET',
    'ECONNREFUSED',
    'ECONNABORTED',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_SOCKET',
    'ABORT_ERR'
  ]);
  let current = error;
  while (current) {
    if (recoverableCodes.has(current.code)) return true;
    if (current.name === 'AbortError' || current.name === 'TimeoutError') return true;
    if (current.name === 'TypeError' && /fetch failed|network error/i.test(current.message || '')) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

function httpRetryError(response) {
  const error = new Error(`HTTP ${response.status}`);
  error.status = response.status;
  error.response = response;
  return error;
}

async function executeWithRetry(fn, options = {}) {
  if (typeof fn !== 'function') throw new TypeError('fn deve ser uma função.');

  const requestedRetries = options.maxRetries === undefined ? 3 : Number(options.maxRetries);
  if (!Number.isInteger(requestedRetries) || requestedRetries < 0 || requestedRetries > MAX_RETRIES) {
    throw new RangeError(`maxRetries deve ser um inteiro entre 0 e ${MAX_RETRIES}.`);
  }
  const maxRetries = requestedRetries;
  const initialDelayMs = options.initialDelayMs === undefined ? 300 : Number(options.initialDelayMs);
  const maxDelayMs = options.maxDelayMs === undefined ? 30000 : Number(options.maxDelayMs);
  if (!Number.isFinite(initialDelayMs) || initialDelayMs < 0 ||
      !Number.isFinite(maxDelayMs) || maxDelayMs < 0) {
    throw new RangeError('Os intervalos de backoff devem ser números não negativos.');
  }
  const wait = options.sleep || sleep;

  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await fn({ attempt: attempt + 1, maxRetries });
      const status = errorStatus(result);
      if (status === 429 || (status >= 500 && status <= 599)) {
        throw httpRetryError(result);
      }
      return result;
    } catch (error) {
      if (!isRecoverable(error) || attempt >= maxRetries) {
        if (error && (typeof error === 'object' || typeof error === 'function')) {
          error.attempts = attempt + 1;
        }
        throw error;
      }

      const exponentialDelay = Math.min(initialDelayMs * (2 ** attempt), maxDelayMs);
      const retryAfter = retryAfterValue(error);
      const delayMs = retryAfter === null
        ? exponentialDelay
        : Math.max(exponentialDelay, retryAfter);
      if (typeof options.onRetry === 'function') {
        await options.onRetry({
          attempt: attempt + 1,
          nextAttempt: attempt + 2,
          delayMs,
          error
        });
      }
      await wait(delayMs);
    }
  }
}

async function runWithConcurrency(items, workerFn, limit = 5) {
  if (!Array.isArray(items)) throw new TypeError('items deve ser um array.');
  if (typeof workerFn !== 'function') throw new TypeError('workerFn deve ser uma função.');
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError('limit deve ser um inteiro maior que zero.');
  }
  if (items.length === 0) return [];

  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await workerFn(items[index], index, items);
    }
  }));
  return results;
}

module.exports = {
  executeWithRetry,
  isRecoverable,
  runWithConcurrency
};
