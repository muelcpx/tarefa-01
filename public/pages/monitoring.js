(function () {
  'use strict';

  var baseUrl = '/api/queues';
  var pollingTimer = null;
  var requestSequence = 0;
  var previousSubtitle = null;
  var hasActiveJobs = false;
  var typeLabels = {
    bulk_create: 'Criação em massa',
    bulk_update: 'Atualização em massa',
    bulk_delete: 'Exclusão em massa',
    csv_import: 'Importação CSV',
    automation: 'Automação'
  };
  var statusLabels = {
    aguardando: 'Aguardando',
    processando: 'Processando',
    concluido: 'Concluída',
    concluido_parcialmente: 'Concluída parcialmente',
    falhou: 'Falhou',
    cancelado: 'Cancelada'
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function createElement(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function getToken() {
    try {
      return localStorage.getItem('kanban-token') || sessionStorage.getItem('kanban-token');
    } catch (error) {
      return null;
    }
  }

  async function request(url, options) {
    var token = getToken();
    if (!token) throw new Error('Sua sessão expirou. Entre novamente para continuar.');
    var config = options || {};
    config.headers = Object.assign({}, config.headers || {}, { Authorization: 'Bearer ' + token });
    if (config.body !== undefined) {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(config.body);
    }
    var response = await fetch(url, config);
    var body;
    try {
      body = await response.json();
    } catch (error) {
      body = null;
    }
    if (!response.ok) {
      throw new Error(body && (body.erro || body.error) || 'Não foi possível concluir a operação.');
    }
    return body;
  }

  function addStyle() {
    if (byId('monitoringStyles')) return;
    var style = createElement('style');
    style.id = 'monitoringStyles';
    style.textContent =
      '.monitoring-view{max-width:1440px;margin:0 auto;padding:8px 0 32px}.monitoring-heading,.monitoring-table-heading{display:flex;align-items:center;justify-content:space-between;gap:14px}' +
      '.monitoring-heading{margin:4px 0 18px}.monitoring-heading h2{font-size:20px}.monitoring-heading p{margin-top:5px;color:var(--text-muted);font-size:13px}' +
      '.monitoring-global-note{padding:7px 10px;color:var(--warning);background:var(--surface);border:1px solid var(--warning);border-radius:999px;font-size:12px;font-weight:700}' +
      '.monitoring-global-note[hidden],.monitoring-feedback[hidden]{display:none!important}.monitoring-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:16px 0 8px}' +
      '.monitoring-stat{padding:16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-card)}' +
      '.monitoring-stat strong{display:block;font-size:26px;line-height:1.2}.monitoring-stat span{display:block;margin-top:5px;color:var(--text-muted);font-size:12px}' +
      '.monitoring-stat.processing strong{color:var(--info)}.monitoring-stat.waiting strong{color:var(--warning)}.monitoring-stat.completed strong{color:var(--success)}.monitoring-stat.failed strong{color:var(--danger)}' +
      '.monitoring-average-summary{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 18px;color:var(--text-muted);font-size:12px}.monitoring-average-summary span{padding:6px 9px;background:var(--bg-soft);border-radius:999px}' +
      '.monitoring-filters{display:flex;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-bottom:20px;padding:14px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)}' +
      '.monitoring-filters label{display:flex;min-width:145px;flex:1;flex-direction:column;gap:5px;color:var(--text-muted);font-size:11px;font-weight:600}' +
      '.monitoring-filters input,.monitoring-filters select{min-height:36px;padding:7px 9px;color:var(--text);background:var(--bg-soft);border:1px solid var(--border);border-radius:var(--radius-xs);font:inherit;font-size:12px}' +
      '.monitoring-feedback{margin:0 0 14px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-xs);font-size:13px}.monitoring-feedback.error{color:var(--danger);border-color:var(--danger)}.monitoring-feedback.success{color:var(--success);border-color:var(--success)}' +
      '.monitoring-table-heading{margin-bottom:10px}.monitoring-table-heading h3{font-size:16px}.monitoring-table-wrap{overflow:auto;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)}' +
      '.monitoring-table{width:100%;min-width:1060px;border-collapse:collapse;font-size:12px}.monitoring-table th,.monitoring-table td{padding:11px 10px;text-align:left;vertical-align:middle;border-bottom:1px solid var(--border)}' +
      '.monitoring-table th{color:var(--text-faint);font-size:10px;text-transform:uppercase;letter-spacing:.04em}.monitoring-table tbody tr:last-child td{border-bottom:0}.monitoring-job-id{font-family:monospace;font-weight:700;overflow-wrap:anywhere}' +
      '.monitoring-status{display:inline-block;padding:4px 7px;border-radius:999px;background:var(--bg-soft);font-size:10px;font-weight:700;white-space:nowrap}.monitoring-status.processando{color:var(--info)}.monitoring-status.aguardando{color:var(--warning)}.monitoring-status.concluido{color:var(--success)}.monitoring-status.falhou{color:var(--danger)}' +
      '.monitoring-progress{min-width:95px}.monitoring-progress-track{height:7px;overflow:hidden;background:var(--bg-soft);border-radius:999px}.monitoring-progress-track span{display:block;height:100%;background:var(--success);border-radius:inherit;transition:width .2s ease}.monitoring-progress small{display:block;margin-top:4px;color:var(--text-muted);font-size:10px}' +
      '.monitoring-row-actions{display:flex;flex-wrap:wrap;gap:5px}.monitoring-row-actions .btn{white-space:nowrap}.monitoring-error{max-width:300px;overflow-wrap:anywhere}' +
      '.monitoring-modal-overlay{position:fixed;inset:0;z-index:145;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.62)}.monitoring-modal{width:min(850px,100%);max-height:88vh;overflow:auto;padding:20px;background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius);box-shadow:var(--shadow-lg)}' +
      '.monitoring-modal-header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.monitoring-modal-header h3{font-size:17px}.monitoring-detail-summary{margin:0 0 14px;color:var(--text-muted);font-size:12px}' +
      '.monitoring-detail-section{margin-top:14px}.monitoring-detail-section h4{margin-bottom:8px;font-size:13px}.monitoring-detail-item{margin:8px 0;padding:11px;background:var(--bg-soft);border-radius:var(--radius-xs);font-size:12px;overflow-wrap:anywhere}.monitoring-detail-item p{margin:4px 0}.monitoring-attempt{padding:8px 0 0 10px;border-left:2px solid var(--border)}body.view-monitoring-active #btnNovaTarefa{display:none!important}' +
      '@media(max-width:850px){.monitoring-summary{grid-template-columns:repeat(2,minmax(0,1fr))}.monitoring-heading{align-items:flex-start;flex-direction:column}}@media(max-width:520px){.monitoring-summary{gap:7px}.monitoring-stat{padding:12px}.monitoring-stat strong{font-size:22px}.monitoring-filters label{flex:1 1 130px}}';
    document.head.appendChild(style);
  }

  function showFeedback(message, type) {
    var feedback = byId('monitoringFeedback');
    feedback.textContent = message;
    feedback.className = 'monitoring-feedback ' + (type || 'info');
    feedback.hidden = false;
  }

  function clearFeedback() {
    var feedback = byId('monitoringFeedback');
    feedback.textContent = '';
    feedback.hidden = true;
  }

  function formatDate(value) {
    if (!value) return '—';
    var date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function durationMs(job) {
    if (job.duration_ms !== null && job.duration_ms !== undefined && Number.isFinite(Number(job.duration_ms))) {
      return Math.max(0, Number(job.duration_ms));
    }
    var startValue = job.started_at || job.created_at || job.createdAt;
    var start = startValue ? new Date(startValue).getTime() : NaN;
    var endValue = job.completed_at || job.finished_at || job.updated_at;
    var end = endValue ? new Date(endValue).getTime() : NaN;
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return end - start;
    if (Number.isFinite(start) && (job.status === 'processando' || job.status === 'aguardando')) return Date.now() - start;
    return null;
  }

  function formatDuration(value) {
    if (value === null || !Number.isFinite(value)) return '—';
    var seconds = Math.floor(value / 1000);
    if (seconds < 60) return seconds + 's';
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + 'm ' + (seconds % 60) + 's';
    return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
  }

  function totalItems(job) {
    return Number(job.total_items) || (Array.isArray(job.items) ? job.items.length : 0);
  }

  function successfulItems(job) {
    var value = job.success_items === null || job.success_items === undefined ? NaN : Number(job.success_items);
    if (Number.isFinite(value)) return Math.max(0, value);
    if (job.status === 'concluido') return totalItems(job);
    var processed = job.processed_items === null || job.processed_items === undefined ? NaN : Number(job.processed_items);
    return Number.isFinite(processed) ? Math.max(0, processed - failedItems(job)) : 0;
  }

  function failedItems(job) {
    var count = Number(job.failed_items);
    if (Number.isFinite(count) && count > 0) return count;
    return Array.isArray(job.items)
      ? job.items.filter(function (item) { return item.status === 'falhou' || item.status === 'failed'; }).length
      : 0;
  }

  function progressPercent(job) {
    var progress = job.progress === null || job.progress === undefined ? NaN : Number(job.progress);
    if (Number.isFinite(progress)) return Math.max(0, Math.min(100, Math.round(progress)));
    var total = totalItems(job);
    var processed = job.processed_items === null || job.processed_items === undefined ? NaN : Number(job.processed_items);
    if (!Number.isFinite(processed)) processed = successfulItems(job) + failedItems(job);
    if (total > 0) return Math.max(0, Math.min(100, Math.round(processed / total * 100)));
    return ['concluido', 'concluido_parcialmente', 'falhou', 'cancelado'].includes(job.status) ? 100 : 0;
  }

  function unwrapList(body) {
    if (Array.isArray(body)) return { jobs: body, summary: null, scope: null };
    if (body && Array.isArray(body.data)) return { jobs: body.data, summary: body.summary || null, scope: body.scope || null };
    var data = body && body.data && typeof body.data === 'object' ? body.data : body;
    return {
      jobs: data && (data.jobs || data.items) || [],
      summary: data && data.summary || null,
      scope: data && data.scope || null
    };
  }

  function computeSummary(jobs) {
    var summary = {
      total_processing: 0,
      total_waiting: 0,
      total_completed: 0,
      total_failed: 0,
      average_success_rate: 0,
      average_execution_time_ms: 0
    };
    var successRates = [];
    var durations = [];
    jobs.forEach(function (job) {
      if (job.status === 'processando') summary.total_processing++;
      if (job.status === 'aguardando') summary.total_waiting++;
      if (job.status === 'concluido' || job.status === 'concluido_parcialmente') summary.total_completed++;
      if (job.status === 'falhou' || job.status === 'concluido_parcialmente') summary.total_failed++;
      var total = totalItems(job);
      if (total > 0) successRates.push(Math.max(0, Math.min(100, successfulItems(job) / total * 100)));
      var duration = durationMs(job);
      if (duration !== null) durations.push(duration);
    });
    if (successRates.length) summary.average_success_rate = successRates.reduce(function (sum, value) { return sum + value; }, 0) / successRates.length;
    if (durations.length) summary.average_execution_time_ms = durations.reduce(function (sum, value) { return sum + value; }, 0) / durations.length;
    return summary;
  }

  function valueFrom(summary, keys, fallback) {
    for (var i = 0; i < keys.length; i++) {
      var value = Number(summary && summary[keys[i]]);
      if (summary && summary[keys[i]] !== null && summary[keys[i]] !== undefined && Number.isFinite(value)) return value;
    }
    return fallback;
  }

  function renderSummary(summary, jobs, scope) {
    var fallback = computeSummary(jobs);
    var values = {
      total_processing: valueFrom(summary, ['total_processing', 'processing', 'processando'], fallback.total_processing),
      total_waiting: valueFrom(summary, ['total_waiting', 'waiting', 'aguardando'], fallback.total_waiting),
      total_completed: valueFrom(summary, ['total_completed', 'completed', 'concluidas'], fallback.total_completed),
      total_failed: valueFrom(summary, ['total_failed', 'failed', 'falhas'], fallback.total_failed),
      average_success_rate: valueFrom(summary, ['average_success_rate', 'success_rate', 'taxa_sucesso'], fallback.average_success_rate),
      average_execution_time_ms: valueFrom(summary, ['average_execution_time_ms', 'average_duration_ms', 'tempo_medio_ms'], fallback.average_execution_time_ms)
    };
    var cards = [
      ['Em andamento', values.total_processing, 'processing'],
      ['Aguardando', values.total_waiting, 'waiting'],
      ['Concluídas', values.total_completed, 'completed'],
      ['Com falhas', values.total_failed, 'failed']
    ];
    var container = byId('monitoringSummary');
    container.replaceChildren();
    cards.forEach(function (card) {
      var element = createElement('div', 'monitoring-stat ' + card[2]);
      element.appendChild(createElement('strong', '', String(card[1])));
      element.appendChild(createElement('span', '', card[0]));
      container.appendChild(element);
    });
    byId('monitoringAverages').replaceChildren(
      createElement('span', '', 'Taxa média de sucesso: ' + values.average_success_rate.toFixed(1) + '%'),
      createElement('span', '', 'Tempo médio: ' + formatDuration(values.average_execution_time_ms))
    );
    var isGlobal = scope === 'global' || summary && (summary.scope === 'global' || summary.is_global === true);
    byId('monitoringGlobalNote').hidden = !isGlobal;
  }

  function userLabel(job) {
    return job.user_name || job.usuario_nome || job.user_email || job.usuario_email ||
      (job.user_id ? 'Usuário #' + job.user_id : '—');
  }

  function createProgress(job) {
    var percent = progressPercent(job);
    var wrapper = createElement('div', 'monitoring-progress');
    var track = createElement('div', 'monitoring-progress-track');
    var bar = createElement('span');
    bar.style.width = percent + '%';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuenow', String(percent));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    track.appendChild(bar);
    wrapper.appendChild(track);
    wrapper.appendChild(createElement('small', '', percent + '%'));
    return wrapper;
  }

  function createJobRow(job) {
    var row = document.createElement('tr');
    var total = totalItems(job);
    var successes = successfulItems(job);
    var failures = failedItems(job);
    var cells = [
      createElement('td', 'monitoring-job-id', '#' + job.id),
      createElement('td', '', typeLabels[job.type] || job.type || '—'),
      createElement('td', '', userLabel(job)),
      createElement('td', '', formatDate(job.created_at || job.createdAt)),
      createElement('td', '', formatDuration(durationMs(job))),
      createElement('td', '', total + ' / ' + successes + ' / ' + failures)
    ];
    cells.forEach(function (cell) { row.appendChild(cell); });
    var progressCell = document.createElement('td');
    progressCell.appendChild(createProgress(job));
    row.appendChild(progressCell);
    var statusCell = document.createElement('td');
    statusCell.appendChild(createElement('span', 'monitoring-status ' + String(job.status || '').replace(/[^a-z_]/g, ''), statusLabels[job.status] || job.status || '—'));
    row.appendChild(statusCell);

    var actionCell = createElement('td');
    var actions = createElement('div', 'monitoring-row-actions');
    if (job.status === 'aguardando' || job.status === 'processando') {
      addActionButton(actions, 'Cancelar', 'cancel', job.id);
    }
    if (failures > 0) addActionButton(actions, 'Reprocessar falhas', 'retry', job.id);
    addActionButton(actions, 'Detalhes / Erros', 'details', job.id);
    actionCell.appendChild(actions);
    row.appendChild(actionCell);
    return row;
  }

  function addActionButton(parent, text, action, id) {
    var button = createElement('button', 'btn btn-secondary btn-sm', text);
    button.type = 'button';
    button.dataset.monitoringAction = action;
    button.dataset.id = String(id);
    parent.appendChild(button);
    return button;
  }

  function renderJobs(jobs) {
    var body = byId('monitoringJobs');
    body.replaceChildren();
    if (!jobs.length) {
      var empty = document.createElement('tr');
      var cell = createElement('td', '', 'Nenhuma operação encontrada para os filtros selecionados.');
      cell.colSpan = 9;
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    jobs.forEach(function (job) { body.appendChild(createJobRow(job)); });
  }

  function queryString() {
    var params = new URLSearchParams();
    var filters = [
      ['startDate', byId('monitoringStartDate').value],
      ['endDate', byId('monitoringEndDate').value],
      ['type', byId('monitoringType').value],
      ['status', byId('monitoringStatus').value]
    ];
    filters.forEach(function (filter) {
      if (filter[1]) params.set(filter[0], filter[1]);
    });
    var query = params.toString();
    return query ? '?' + query : '';
  }

  function stopPolling() {
    if (pollingTimer) window.clearTimeout(pollingTimer);
    pollingTimer = null;
  }

  function schedulePolling() {
    stopPolling();
    if (!hasActiveJobs || !document.body.classList.contains('view-monitoring-active')) return;
    pollingTimer = window.setTimeout(loadQueues, 3000);
  }

  async function loadQueues() {
    stopPolling();
    var sequence = ++requestSequence;
    var body = byId('monitoringJobs');
    if (!body.children.length) {
      var loading = document.createElement('tr');
      var cell = createElement('td', '', 'Carregando operações...');
      cell.colSpan = 9;
      loading.appendChild(cell);
      body.appendChild(loading);
    }
    try {
      var response = await request(baseUrl + queryString());
      if (sequence !== requestSequence) return;
      var result = unwrapList(response);
      var jobs = Array.isArray(result.jobs) ? result.jobs : [];
      renderSummary(result.summary || {}, jobs, result.scope);
      renderJobs(jobs);
      hasActiveJobs = jobs.some(function (job) {
        return job.status === 'aguardando' || job.status === 'processando';
      });
      clearFeedback();
      schedulePolling();
    } catch (error) {
      if (sequence !== requestSequence) return;
      showFeedback(error.message, 'error');
      var row = document.createElement('tr');
      var errorCell = createElement('td', 'monitoring-error', error.message);
      errorCell.colSpan = 9;
      row.appendChild(errorCell);
      body.replaceChildren(row);
      if (hasActiveJobs) schedulePolling();
    }
  }

  function showModal(title) {
    var overlay = createElement('div', 'monitoring-modal-overlay');
    var modal = createElement('section', 'monitoring-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    var header = createElement('header', 'monitoring-modal-header');
    header.appendChild(createElement('h3', '', title));
    var close = createElement('button', 'btn btn-secondary btn-sm', 'Fechar');
    close.type = 'button';
    close.addEventListener('click', function () { overlay.remove(); });
    header.appendChild(close);
    modal.appendChild(header);
    overlay.appendChild(modal);
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
    close.focus();
    return { overlay: overlay, modal: modal };
  }

  function errorText(item) {
    if (item.last_error) return String(item.last_error);
    if (item.error) return String(item.error);
    if (item.result && item.result.error) return String(item.result.error);
    if (item.result && item.result.erro) return String(item.result.erro);
    return 'Falha sem mensagem de erro.';
  }

  function renderAttempt(parent, attempt, index) {
    var line = createElement('div', 'monitoring-attempt');
    var label = attempt.attempt_number || attempt.attempt || index + 1;
    line.appendChild(createElement('strong', '', 'Tentativa ' + label + ': ' + (attempt.status || '')));
    var message = attempt.error || attempt.erro || attempt.message || attempt.details;
    if (message) line.appendChild(createElement('p', '', String(message)));
    if (attempt.created_at || attempt.executed_at || attempt.at) {
      line.appendChild(createElement('time', '', formatDate(attempt.created_at || attempt.executed_at || attempt.at)));
    }
    parent.appendChild(line);
  }

  function showDetails(id) {
    var dialog = showModal('Detalhes da operação #' + id);
    var loading = createElement('p', '', 'Carregando detalhes...');
    dialog.modal.appendChild(loading);
    request(baseUrl + '/' + encodeURIComponent(id)).then(function (response) {
      var data = response && response.data && typeof response.data === 'object' ? response.data : response;
      var job = data.job || data;
      var items = Array.isArray(data.items) ? data.items : Array.isArray(job.items) ? job.items : [];
      loading.remove();
      dialog.modal.appendChild(createElement(
        'p',
        'monitoring-detail-summary',
        'Status: ' + (statusLabels[job.status] || job.status || '—') + ' · Progresso: ' + progressPercent(job) + '% · Criada em: ' + formatDate(job.created_at)
      ));

      var jobAttempts = Array.isArray(job.attempt_history) ? job.attempt_history : [];
      if (jobAttempts.length) {
        var attemptsSection = createElement('section', 'monitoring-detail-section');
        attemptsSection.appendChild(createElement('h4', '', 'Histórico de tentativas da operação'));
        jobAttempts.forEach(function (attempt, index) { renderAttempt(attemptsSection, attempt, index); });
        dialog.modal.appendChild(attemptsSection);
      }

      var failed = items.filter(function (item) { return item.status === 'falhou' || item.status === 'failed'; });
      var failedSection = createElement('section', 'monitoring-detail-section');
      failedSection.appendChild(createElement('h4', '', 'Itens com falha (' + failed.length + ')'));
      if (!failed.length) failedSection.appendChild(createElement('p', '', 'Nenhum item com falha.'));
      failed.forEach(function (item) {
        var entry = createElement('article', 'monitoring-detail-item');
        var itemIndex = Number(item.item_index);
        entry.appendChild(createElement('strong', '', 'Item ' + (Number.isFinite(itemIndex) ? itemIndex + 1 : item.id || '')));
        entry.appendChild(createElement('p', '', errorText(item)));
        var attempts = Array.isArray(item.attempt_history) ? item.attempt_history : [];
        attempts.forEach(function (attempt, index) { renderAttempt(entry, attempt, index); });
        failedSection.appendChild(entry);
      });
      dialog.modal.appendChild(failedSection);
    }).catch(function (error) {
      loading.textContent = error.message;
      loading.className = 'monitoring-feedback error';
    });
  }

  async function handleAction(event) {
    var button = event.target.closest('[data-monitoring-action]');
    if (!button) return;
    var action = button.dataset.monitoringAction;
    var id = button.dataset.id;
    if (action === 'details') {
      showDetails(id);
      return;
    }
    if (action === 'cancel' && !window.confirm('Cancelar esta operação?')) return;
    button.disabled = true;
    try {
      if (action === 'cancel') {
        await request(baseUrl + '/' + encodeURIComponent(id) + '/cancel', { method: 'POST' });
        showFeedback('Solicitação de cancelamento enviada.', 'success');
      } else if (action === 'retry') {
        await request(baseUrl + '/' + encodeURIComponent(id) + '/retry', { method: 'POST' });
        showFeedback('Reprocessamento das falhas iniciado.', 'success');
      }
      await loadQueues();
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function showMonitoringView() {
    var view = byId('monitoringView');
    if (!document.body.classList.contains('view-monitoring-active')) {
      var subtitle = document.querySelector('.topbar .page-subtitle');
      previousSubtitle = subtitle ? subtitle.textContent : null;
    }
    document.querySelectorAll('.view').forEach(function (item) {
      item.style.display = item === view ? 'block' : 'none';
    });
    var title = byId('pageTitle');
    if (title) title.textContent = 'Monitoramento';
    var pageSubtitle = document.querySelector('.topbar .page-subtitle');
    if (pageSubtitle) pageSubtitle.textContent = 'Acompanhe o processamento das operações.';
    document.body.classList.add('view-monitoring-active');
    document.querySelectorAll('#navNormal .nav-item').forEach(function (item) {
      item.classList.toggle('active', item.dataset.nav === 'monitoring');
    });
    clearFeedback();
    loadQueues();
  }

  function leaveMonitoring(navName) {
    byId('monitoringView').style.display = 'none';
    document.body.classList.remove('view-monitoring-active');
    stopPolling();
    hasActiveJobs = false;
    if (navName !== 'automations') {
      var subtitle = document.querySelector('.topbar .page-subtitle');
      if (subtitle && previousSubtitle !== null) subtitle.textContent = previousSubtitle;
    }
    previousSubtitle = null;
  }

  function init() {
    addStyle();
    var filters = ['monitoringStartDate', 'monitoringEndDate', 'monitoringType', 'monitoringStatus'];
    filters.forEach(function (id) {
      byId(id).addEventListener('change', loadQueues);
    });
    byId('monitoringRefresh').addEventListener('click', loadQueues);
    byId('monitoringClearFilters').addEventListener('click', function () {
      filters.forEach(function (id) { byId(id).value = ''; });
      loadQueues();
    });
    byId('monitoringJobs').addEventListener('click', function (event) {
      handleAction(event).catch(function (error) {
        showFeedback(error.message, 'error');
      });
    });
    document.addEventListener('click', function (event) {
      var navButton = event.target.closest('#navNormal [data-nav]');
      if (!navButton) return;
      if (navButton.dataset.nav === 'monitoring') {
        event.preventDefault();
        showMonitoringView();
      } else {
        leaveMonitoring(navButton.dataset.nav);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
