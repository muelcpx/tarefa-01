'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const paginationStorage = new AsyncLocalStorage();

function runWithPagination(options, callback) {
  return paginationStorage.run(options || {}, callback);
}

function getPaginationOptions(options = {}) {
  return { ...(paginationStorage.getStore() || {}), ...(options || {}) };
}

module.exports = { getPaginationOptions, runWithPagination };
