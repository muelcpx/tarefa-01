'use strict';

(() => {
  const view = document.getElementById('integrationsView');
  if (!view) return;

  const elements = {
    navButton: document.querySelector('[data-nav="integrations"]'),
    title: document.getElementById('pageTitle'),
    subtitle: document.querySelector('.topbar-left .page-subtitle'),
    taskButton: document.getElementById('btnNovaTarefa'),
    form: document.getElementById('integrationForm'),
    formTitle: document.getElementById('integrationFormTitle'),
    type: document.getElementById('integrationType'),
    name: document.getElementById('integrationName'),
    webhookGroup: document.getElementById('integrationWebhookGroup'),
    webhook: document.getElementById('integrationWebhook'),
    webhookHelp: document.getElementById('integrationWebhookHelp'),
    externalFields: document.getElementById('integrationExternalFields'),
    apiUrl: document.getElementById('integrationApiUrl'),
    apiKey: document.getElementById('integrationApiKey'),
    apiKeyHelp: document.getElementById('integrationApiKeyHelp'),
    saveButton: document.getElementById('integrationSaveButton'),
    cancelButton: document.getElementById('integrationCancelEdit'),
    newButton: document.getElementById('integrationNewButton'),
    refreshButton: document.getElementById('integrationRefreshButton'),
    list: document.getElementById('integrationList'),
    feedback: document.getElementById('integrationFeedback')
  };

  let integrations = [];
  let editingId = null;
  let headerSnapshot = null;
  const testingIds = new Set();
  const testFeedback = new Map();

  function jwtValue(value) {
    if (!value) return null;
    const raw = value.replace(/^Bearer\s+/i, '').trim();
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) return raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.token === 'string') return jwtValue(parsed.token);
    } catch (error) {
      return null;
    }
    return null;
  }

  function getToken() {
    const keys = ['token', 'jwt', 'authToken', 'accessToken', 'access_token'];
    const stores = [window.localStorage, window.sessionStorage];
    for (const storage of stores) {
      for (const key of keys) {
        const token = jwtValue(storage.getItem(key));
        if (token) return token;
      }
      for (let index = 0; index < storage.length; index += 1) {
        const token = jwtValue(storage.getItem(storage.key(index)));
        if (token) return token;
      }
    }
    throw new Error('Sessão não encontrada. Entre novamente para gerenciar integrações.');
  }

  async function api(path, options = {}) {
    const headers = { Authorization: `Bearer ${getToken()}` };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`/api/integrations${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });

    const raw = await response.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (error) {
        data = { erro: raw };
      }
    }
    if (!response.ok) {
      if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
      throw new Error((data && data.erro) || `Não foi possível concluir a solicitação (${response.status}).`);
    }
    return data;
  }

  function showFeedback(message, kind = '') {
    elements.feedback.textContent = message;
    elements.feedback.className = `integration-feedback${kind ? ` is-${kind}` : ''}`;
    elements.feedback.hidden = !message;
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
  }

  function formatDate(value) {
    if (!value) return 'Nunca';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(date);
  }

  function statusInfo(status) {
    if (['sucesso', 'success', 'connected', 'conectado'].includes(String(status || '').toLowerCase())) {
      return { label: 'Conectado', className: 'success' };
    }
    if (['falha', 'error', 'erro', 'failed'].includes(String(status || '').toLowerCase())) {
      return { label: 'Erro', className: 'error' };
    }
    return { label: 'Pendente', className: 'pending' };
  }

  function addMetaRow(list, label, value, valueClass = '') {
    const row = createElement('div', 'integration-meta-row');
    const term = createElement('dt', '', label);
    const description = createElement('dd', valueClass, value || '—');
    row.append(term, description);
    list.appendChild(row);
  }

  function renderIntegrations() {
    elements.list.replaceChildren();
    if (integrations.length === 0) {
      elements.list.appendChild(createElement('div', 'empty-state', 'Nenhuma integração cadastrada. Adicione uma para começar.'));
      return;
    }

    integrations.forEach((integration) => {
      const card = createElement('article', 'integration-card');
      const header = createElement('div', 'integration-card-header');
      const titleWrap = createElement('div', 'integration-card-title');
      const titleContent = createElement('div');
      const title = createElement('h4', '', integration.nome || 'Integração');
      const type = createElement(
        'span',
        'integration-type',
        integration.tipo === 'discord' ? 'Discord Webhook' : 'API Externa'
      );
      const status = statusInfo(integration.status);
      const badge = createElement('span', `integration-status integration-status--${status.className}`, status.label);
      titleContent.append(title, type);
      titleWrap.appendChild(titleContent);
      header.append(titleWrap, badge);
      card.appendChild(header);

      const meta = createElement('dl', 'integration-meta');
      if (integration.tipo === 'externa') addMetaRow(meta, 'Endpoint', integration.api_url);
      addMetaRow(
        meta,
        'Credencial',
        integration.tipo === 'discord' ? integration.webhook_url : integration.api_key || 'Não configurada'
      );
      addMetaRow(meta, 'Último sucesso', formatDate(integration.last_success_at));
      addMetaRow(meta, 'Última falha', integration.last_error || 'Nenhuma', integration.last_error ? 'integration-error-text' : '');
      addMetaRow(meta, 'Ativação', integration.is_active ? 'Ativa' : 'Inativa');
      card.appendChild(meta);

      const integrationKey = String(integration.id);
      const testResult = testFeedback.get(integrationKey);
      if (testingIds.has(integrationKey) || testResult) {
        const feedback = createElement(
          'div',
          `integration-card-feedback${testResult ? ` is-${testResult.kind}` : ''}`,
          testingIds.has(integrationKey) ? 'Testando conexão…' : testResult.message
        );
        feedback.setAttribute('role', 'status');
        card.appendChild(feedback);
      }

      const actions = createElement('div', 'integration-card-actions');
      const toggleButton = createElement('button', 'btn btn-secondary btn-sm', integration.is_active ? 'Desativar' : 'Ativar');
      toggleButton.type = 'button';
      toggleButton.dataset.action = 'toggle';
      toggleButton.dataset.id = integration.id;
      const testButton = createElement(
        'button',
        'btn btn-secondary btn-sm',
        testingIds.has(integrationKey) ? 'Testando…' : 'Testar conexão'
      );
      testButton.type = 'button';
      testButton.dataset.action = 'test';
      testButton.dataset.id = integration.id;
      testButton.disabled = testingIds.has(integrationKey);
      const logsButton = createElement('button', 'btn btn-secondary btn-sm', 'Ver logs');
      logsButton.type = 'button';
      logsButton.dataset.action = 'logs';
      logsButton.dataset.id = integration.id;
      const editButton = createElement('button', 'btn btn-secondary btn-sm', 'Editar');
      editButton.type = 'button';
      editButton.dataset.action = 'edit';
      editButton.dataset.id = integration.id;
      const deleteButton = createElement('button', 'btn btn-danger-outline btn-sm', 'Excluir');
      deleteButton.type = 'button';
      deleteButton.dataset.action = 'delete';
      deleteButton.dataset.id = integration.id;
      actions.append(toggleButton, testButton, logsButton, editButton, deleteButton);
      card.appendChild(actions);
      elements.list.appendChild(card);
    });
  }

  async function loadIntegrations() {
    elements.list.replaceChildren(createElement('div', 'empty-state', 'Carregando integrações…'));
    try {
      const data = await api('');
      integrations = Array.isArray(data) ? data : [];
      renderIntegrations();
    } catch (error) {
      integrations = [];
      elements.list.replaceChildren(createElement('div', 'empty-state', error.message));
      showFeedback(error.message, 'error');
    }
  }

  function setTypeFields() {
    const isDiscord = elements.type.value === 'discord';
    elements.webhookGroup.hidden = !isDiscord;
    elements.externalFields.hidden = isDiscord;
    elements.webhook.required = isDiscord && !editingId;
    elements.apiUrl.required = !isDiscord;
    if (!editingId) {
      elements.webhookHelp.textContent = 'Cole a URL do webhook do Discord.';
      elements.apiKeyHelp.textContent = 'Deixe vazio se o endpoint não exigir chave.';
    }
  }

  function resetForm() {
    editingId = null;
    elements.form.reset();
    elements.formTitle.textContent = 'Adicionar integração';
    elements.saveButton.textContent = 'Salvar integração';
    elements.cancelButton.hidden = true;
    elements.webhookHelp.textContent = 'Cole a URL do webhook do Discord.';
    elements.apiKeyHelp.textContent = 'Deixe vazio se o endpoint não exigir chave.';
    setTypeFields();
  }

  function editIntegration(integration) {
    editingId = integration.id;
    elements.formTitle.textContent = 'Editar integração';
    elements.saveButton.textContent = 'Salvar alterações';
    elements.cancelButton.hidden = false;
    elements.type.value = integration.tipo;
    elements.name.value = integration.nome || '';
    elements.webhook.value = '';
    elements.apiUrl.value = integration.api_url || '';
    elements.apiKey.value = '';
    elements.webhookHelp.textContent = integration.webhook_url
      ? `Webhook atual: ${integration.webhook_url}. Deixe vazio para manter.`
      : 'Informe uma nova URL para substituir o webhook.';
    elements.apiKeyHelp.textContent = integration.api_key
      ? `Chave atual: ${integration.api_key}. Deixe vazio para manter.`
      : 'Deixe vazio se o endpoint não exigir chave.';
    setTypeFields();
    elements.webhook.required = false;
    elements.name.focus();
    elements.form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function saveIntegration(event) {
    event.preventDefault();
    const tipo = elements.type.value;
    const data = {
      tipo,
      nome: elements.name.value.trim()
    };
    const webhook = elements.webhook.value.trim();
    const apiUrl = elements.apiUrl.value.trim();
    const apiKey = elements.apiKey.value.trim();
    if (webhook) data.webhook_url = webhook;
    if (apiUrl) data.api_url = apiUrl;
    if (apiKey) data.api_key = apiKey;

    elements.saveButton.disabled = true;
    showFeedback('');
    try {
      await api(editingId ? `/${encodeURIComponent(editingId)}` : '', {
        method: editingId ? 'PUT' : 'POST',
        body: data
      });
      showFeedback(editingId ? 'Integração atualizada.' : 'Integração adicionada.', 'success');
      resetForm();
      await loadIntegrations();
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      elements.saveButton.disabled = false;
    }
  }

  function parsePayload(value) {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }

  function createLogsModal() {
    const overlay = createElement('div', 'modal-overlay');
    overlay.id = 'integrationLogsOverlay';
    overlay.setAttribute('aria-hidden', 'true');
    const modal = createElement('section', 'modal integration-logs-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'integrationLogsTitle');
    const header = createElement('div', 'modal-header');
    const heading = createElement('h2', '', 'Histórico de requisições');
    heading.id = 'integrationLogsTitle';
    const close = createElement('button', 'modal-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar histórico');
    const content = createElement('div', 'integration-log-list');
    content.id = 'integrationLogList';
    header.append(heading, close);
    modal.append(header, content);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    close.addEventListener('click', () => closeLogsModal(overlay));
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeLogsModal(overlay);
    });
    return overlay;
  }

  function closeLogsModal(overlay) {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function renderLogs(logList, logs) {
    logList.replaceChildren();
    if (!logs.length) {
      logList.appendChild(createElement('div', 'empty-state', 'Ainda não há requisições registradas.'));
      return;
    }

    logs.forEach((log) => {
      const item = createElement('article', 'integration-log');
      const heading = createElement('div', 'integration-log-heading');
      const action = createElement('strong', '', log.mensagem || log.tipo || 'Requisição');
      const succeeded = log.resultado === 'sucesso' || log.resultado === 'success';
      const badge = createElement(
        'span',
        `integration-status integration-status--${succeeded ? 'success' : 'error'}`,
        succeeded ? 'Sucesso' : 'Erro'
      );
      heading.append(action, badge);
      item.appendChild(heading);
      item.appendChild(createElement('p', '', formatDate(log.criado_em || log.created_at)));
      item.appendChild(createElement('p', '', `HTTP: ${log.status_http ?? log.status_code ?? '—'}`));
      if (log.erro || log.error_message) {
        item.appendChild(createElement('p', 'integration-error-text', log.erro || log.error_message));
      }

      const payload = parsePayload(log.payload || log.response_body || log.request_payload);
      if (payload) {
        const response = payload && typeof payload === 'object' && payload.response !== undefined
          ? payload.response
          : payload;
        const details = createElement('pre', '', typeof response === 'string' ? response : JSON.stringify(response, null, 2));
        item.appendChild(details);
      }
      logList.appendChild(item);
    });
  }

  async function showLogs(integrationId) {
    let overlay = document.getElementById('integrationLogsOverlay');
    if (!overlay) overlay = createLogsModal();
    const heading = document.getElementById('integrationLogsTitle');
    const logList = document.getElementById('integrationLogList');
    const integration = integrations.find((item) => String(item.id) === String(integrationId));
    heading.textContent = `Histórico: ${integration ? integration.nome : 'Integração'}`;
    logList.replaceChildren(createElement('div', 'empty-state', 'Carregando histórico…'));
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    try {
      const logs = await api(`/${encodeURIComponent(integrationId)}/logs`);
      renderLogs(logList, Array.isArray(logs) ? logs : []);
    } catch (error) {
      logList.replaceChildren(createElement('div', 'empty-state', error.message));
    }
  }

  async function testIntegration(integrationId) {
    const integrationKey = String(integrationId);
    testingIds.add(integrationKey);
    testFeedback.delete(integrationKey);
    renderIntegrations();
    try {
      const result = await api(`/${encodeURIComponent(integrationId)}/test`, { method: 'POST' });
      const succeeded = result.resultado === 'sucesso';
      const detail = result.status_http ? ` (HTTP ${result.status_http})` : '';
      testFeedback.set(integrationKey, {
        kind: succeeded ? 'success' : 'error',
        message: succeeded
          ? `Conexão testada com sucesso${detail}.`
          : `Falha no teste${detail}: ${result.erro || 'verifique o histórico de logs.'}`
      });
    } catch (error) {
      testFeedback.set(integrationKey, { kind: 'error', message: error.message });
    } finally {
      testingIds.delete(integrationKey);
      await loadIntegrations();
      renderIntegrations();
    }
  }

  async function handleCardAction(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const integrationId = button.dataset.id;
    const integration = integrations.find((item) => String(item.id) === String(integrationId));
    if (!integration) return;

    if (button.dataset.action === 'edit') {
      editIntegration(integration);
      return;
    }
    if (button.dataset.action === 'logs') {
      await showLogs(integrationId);
      return;
    }
    if (button.dataset.action === 'test') {
      await testIntegration(integrationId);
      return;
    }
    if (button.dataset.action === 'delete') {
      if (!window.confirm(`Excluir a integração "${integration.nome}"? Esta ação também remove o histórico de logs.`)) return;
      try {
        await api(`/${encodeURIComponent(integrationId)}`, { method: 'DELETE' });
        if (String(editingId) === String(integrationId)) resetForm();
        showFeedback('Integração excluída.', 'success');
        await loadIntegrations();
      } catch (error) {
        showFeedback(error.message, 'error');
      }
      return;
    }
    if (button.dataset.action === 'toggle') {
      button.disabled = true;
      try {
        await api(`/${encodeURIComponent(integrationId)}/toggle`, { method: 'PATCH' });
        showFeedback(`Integração ${integration.is_active ? 'desativada' : 'ativada'}.`, 'success');
        await loadIntegrations();
      } catch (error) {
        showFeedback(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    }
  }

  function enterView() {
    if (view.style.display !== 'none') {
      loadIntegrations();
      return;
    }
    headerSnapshot = {
      title: elements.title.textContent,
      subtitle: elements.subtitle.textContent,
      taskButtonDisplay: elements.taskButton ? elements.taskButton.style.display : ''
    };
    document.querySelectorAll('.main-area > .view').forEach((item) => {
      item.style.display = 'none';
    });
    view.style.display = '';
    if (elements.title) elements.title.textContent = 'Integrações';
    if (elements.subtitle) elements.subtitle.textContent = 'Conecte serviços externos e acompanhe suas comunicações.';
    if (elements.taskButton) elements.taskButton.style.display = 'none';
    document.querySelectorAll('#navNormal .nav-item').forEach((item) => item.classList.remove('active'));
    elements.navButton.classList.add('active');
    showFeedback('');
    loadIntegrations();
  }

  function leaveView() {
    if (view.style.display === 'none') return;
    view.style.display = 'none';
    if (headerSnapshot) {
      if (elements.title) elements.title.textContent = headerSnapshot.title;
      if (elements.subtitle) elements.subtitle.textContent = headerSnapshot.subtitle;
      if (elements.taskButton) elements.taskButton.style.display = headerSnapshot.taskButtonDisplay;
      headerSnapshot = null;
    }
  }

  document.addEventListener('click', (event) => {
    const navigationButton = event.target.closest('button[data-nav], button[data-admin-tab], #btnVoltarKanban');
    if (!navigationButton) return;
    if (navigationButton.dataset.nav === 'integrations') {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      enterView();
      return;
    }
    leaveView();
  }, true);

  elements.type.addEventListener('change', setTypeFields);
  elements.form.addEventListener('submit', saveIntegration);
  elements.list.addEventListener('click', handleCardAction);
  elements.newButton.addEventListener('click', () => {
    resetForm();
    elements.name.focus();
  });
  elements.cancelButton.addEventListener('click', resetForm);
  elements.refreshButton.addEventListener('click', loadIntegrations);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const overlay = document.getElementById('integrationLogsOverlay');
      if (overlay) closeLogsModal(overlay);
    }
  });
  setTypeFields();
})();
