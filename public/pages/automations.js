(function () {
  'use strict';

  var baseUrl = '/api/automations';
  var editingId = null;
  var loading = false;
  var previousSubtitle = null;
  var triggerLabels = {
    task_overdue: 'Tarefa atrasada',
    task_completed: 'Tarefa concluída',
    task_due_soon: 'Próxima do vencimento',
    task_stale: 'Tarefa parada',
    daily_summary: 'Resumo diário'
  };
  var actionLabels = {
    set_priority_urgent: 'Definir prioridade urgente',
    notify_discord: 'Notificar no Discord',
    notify_alert: 'Registrar alerta no histórico'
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
    if (config.body && !(config.body instanceof FormData)) {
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

  function showFeedback(message, type) {
    var feedback = byId('automationFeedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = 'automation-feedback ' + (type || 'info');
    feedback.hidden = false;
  }

  function clearFeedback() {
    var feedback = byId('automationFeedback');
    if (feedback) {
      feedback.hidden = true;
      feedback.textContent = '';
    }
  }

  function formatDate(value) {
    if (!value) return 'Nunca';
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function addStyle() {
    if (byId('automationStyles')) return;
    var style = createElement('style');
    style.id = 'automationStyles';
    style.textContent =
      '.automation-view{max-width:1180px;margin:0 auto;padding:8px 0 32px}' +
      '.automation-heading,.automation-list-heading,.automation-section-heading{display:flex;align-items:center;justify-content:space-between;gap:14px}' +
      '.automation-heading{margin:4px 0 20px}.automation-heading h2{font-size:20px}.automation-heading p{margin-top:5px;color:var(--text-muted);font-size:13px}' +
      '.automation-form-card,.automation-card{padding:18px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-card)}' +
      '.automation-form-card{margin-bottom:22px}.automation-section-heading{margin-bottom:16px}.automation-section-heading h3,.automation-list-heading h3{font-size:16px}' +
      '.automation-form{display:flex;flex-direction:column;gap:16px}.automation-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}' +
      '.automation-field{display:flex;min-width:0;flex-direction:column;gap:6px;color:var(--text-muted);font-size:12px;font-weight:600}' +
      '.automation-field input,.automation-field select,.automation-field textarea{width:100%;padding:10px 11px;color:var(--text);background:var(--bg-soft);border:1px solid var(--border);border-radius:var(--radius-xs);font:inherit;font-size:13px}' +
      '.automation-field textarea{resize:vertical}.automation-field input:focus,.automation-field select:focus,.automation-field textarea:focus{outline:2px solid var(--primary-ring);border-color:var(--border-strong)}' +
      '.automation-field-wide{grid-column:1/-1}.automation-form-actions{display:flex;justify-content:flex-end;gap:9px}' +
      '.automation-form-actions [hidden]{display:none!important}' +
      '.automation-config-placeholder{color:var(--text-faint);font-weight:400}.automation-list-heading{margin-bottom:12px}.automation-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}' +
      '.automation-card{min-width:0}.automation-card-header{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.automation-card h4{font-size:15px;overflow-wrap:anywhere}' +
      '.automation-card-description{margin:8px 0;color:var(--text-muted);font-size:13px;overflow-wrap:anywhere}.automation-meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0;color:var(--text-muted);font-size:12px}' +
      '.automation-meta strong{display:block;margin-bottom:3px;color:var(--text-faint);font-size:10px;text-transform:uppercase;letter-spacing:.04em}' +
      '.automation-state{flex:0 0 auto;padding:4px 8px;border-radius:999px;font-size:11px;font-weight:700}.automation-state.active{color:var(--success);background:color-mix(in srgb,var(--success) 12%,transparent)}' +
      '.automation-state.inactive{color:var(--text-muted);background:var(--bg-soft)}.automation-actions{display:flex;flex-wrap:wrap;gap:7px;padding-top:12px;border-top:1px solid var(--border)}' +
      '.automation-feedback{margin-bottom:14px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-xs);font-size:13px}.automation-feedback.error{border-color:var(--danger);color:var(--danger)}' +
      '.automation-feedback.success{border-color:var(--success);color:var(--success)}.automation-feedback[hidden]{display:none}' +
      '.automation-modal-overlay{position:fixed;inset:0;z-index:140;display:grid;place-items:center;padding:18px;background:rgba(0,0,0,.62)}' +
      '.automation-modal{width:min(720px,100%);max-height:85vh;overflow:auto;padding:20px;background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius);box-shadow:var(--shadow-lg)}' +
      '.automation-modal-header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:15px}.automation-modal-header h3{font-size:17px}' +
      '.automation-history-list{display:flex;flex-direction:column;gap:9px}.automation-history-item{padding:11px;background:var(--bg-soft);border-radius:var(--radius-xs);font-size:12px}' +
      '.automation-history-item p{margin:4px 0;overflow-wrap:anywhere}.automation-history-item time{color:var(--text-faint)}' +
      'body.view-automations-active #btnNovaTarefa{display:none!important}' +
      '@media(max-width:760px){.automation-list{grid-template-columns:1fr}.automation-form-grid{grid-template-columns:1fr}.automation-field-wide{grid-column:auto}.automation-meta{grid-template-columns:1fr 1fr}}';
    document.head.appendChild(style);
  }

  function renderTriggerConfig(triggerType, config) {
    var container = byId('automationTriggerConfig');
    if (!container) return;
    container.replaceChildren();
    var labelText;
    var inputType = 'number';
    var inputName;
    var value;
    var min = 1;
    var max = 8760;
    if (triggerType === 'task_due_soon') {
      labelText = 'Antecedência (horas)';
      inputName = 'hours_before';
      value = config && config.hours_before || 24;
      max = 720;
    } else if (triggerType === 'task_stale') {
      labelText = 'Parada há (horas)';
      inputName = 'hours';
      value = config && config.hours || 24;
    } else if (triggerType === 'daily_summary') {
      labelText = 'Horário do resumo (UTC)';
      inputType = 'time';
      inputName = 'time';
      value = config && config.time || '09:00';
    } else {
      container.appendChild(createElement('span', 'automation-config-placeholder', 'Sem configuração adicional'));
      return;
    }
    var label = createElement('label', 'automation-field');
    label.appendChild(createElement('span', '', labelText));
    var input = createElement('input');
    input.type = inputType;
    input.name = inputName;
    input.value = value;
    if (inputType === 'number') {
      input.min = String(min);
      input.max = String(max);
      input.required = true;
    }
    label.appendChild(input);
    container.appendChild(label);
  }

  function configureActionForTrigger(triggerType) {
    var action = byId('automationAction');
    var urgent = action.querySelector('option[value="set_priority_urgent"]');
    var alert = action.querySelector('option[value="notify_alert"]');
    urgent.disabled = triggerType === 'daily_summary' || triggerType === 'task_completed';
    alert.disabled = triggerType === 'task_completed';
    if (action.selectedOptions[0].disabled) action.value = 'notify_discord';
  }

  function resetForm() {
    editingId = null;
    byId('automationForm').reset();
    byId('automationFrequency').value = '15';
    byId('automationTrigger').value = 'task_overdue';
    byId('automationAction').value = 'set_priority_urgent';
    byId('automationFormTitle').textContent = 'Nova automação';
    byId('automationSaveButton').textContent = 'Criar automação';
    byId('automationCancelEdit').hidden = true;
    configureActionForTrigger('task_overdue');
    renderTriggerConfig('task_overdue', {});
  }

  function editAutomation(automation) {
    editingId = automation.id;
    byId('automationName').value = automation.name || '';
    byId('automationDescription').value = automation.description || '';
    byId('automationTrigger').value = automation.trigger_type;
    byId('automationAction').value = automation.action_type;
    configureActionForTrigger(automation.trigger_type);
    byId('automationFrequency').value = String(automation.frequency_minutes || 15);
    renderTriggerConfig(automation.trigger_type, automation.trigger_config || {});
    byId('automationFormTitle').textContent = 'Editar automação';
    byId('automationSaveButton').textContent = 'Salvar alterações';
    byId('automationCancelEdit').hidden = false;
    byId('automationForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function createAutomationCard(automation) {
    var card = createElement('article', 'automation-card');
    var header = createElement('div', 'automation-card-header');
    header.appendChild(createElement('h4', '', automation.name || 'Automação sem nome'));
    header.appendChild(createElement(
      'span',
      'automation-state ' + (automation.is_active ? 'active' : 'inactive'),
      automation.is_active ? 'Ativa' : 'Inativa'
    ));
    card.appendChild(header);
    if (automation.description) card.appendChild(createElement('p', 'automation-card-description', automation.description));

    var meta = createElement('div', 'automation-meta');
    [
      ['Condição', triggerLabels[automation.trigger_type] || automation.trigger_type],
      ['Ação', actionLabels[automation.action_type] || automation.action_type],
      ['Frequência', automation.trigger_type === 'daily_summary' ? 'Diária' : automation.frequency_minutes + ' min'],
      ['Última execução', formatDate(automation.last_run_at)],
      ['Próxima execução', automation.is_active ? formatDate(automation.next_run_at) : 'Pausada']
    ].forEach(function (item) {
      var value = createElement('div');
      value.appendChild(createElement('strong', '', item[0]));
      value.appendChild(createElement('span', '', item[1]));
      meta.appendChild(value);
    });
    card.appendChild(meta);

    var actions = createElement('div', 'automation-actions');
    addButton(actions, automation.is_active ? 'Desativar' : 'Ativar', 'toggle', automation.id);
    addButton(actions, 'Executar Agora', 'run', automation.id);
    addButton(actions, 'Editar', 'edit', automation.id);
    addButton(actions, 'Histórico', 'history', automation.id);
    addButton(actions, 'Excluir', 'delete', automation.id, 'btn-danger-outline');
    card.appendChild(actions);
    return card;
  }

  function addButton(parent, text, action, id, extraClass) {
    var button = createElement('button', 'btn btn-secondary btn-sm ' + (extraClass || ''), text);
    button.type = 'button';
    button.dataset.automationAction = action;
    button.dataset.id = String(id);
    parent.appendChild(button);
    return button;
  }

  async function loadAutomations() {
    if (loading) return;
    loading = true;
    var list = byId('automationList');
    list.replaceChildren(createElement('div', 'empty-state', 'Carregando automações...'));
    try {
      var automations = await request(baseUrl);
      list.replaceChildren();
      if (!Array.isArray(automations) || automations.length === 0) {
        list.appendChild(createElement('div', 'empty-state', 'Você ainda não criou automações.'));
        return;
      }
      automations.forEach(function (automation) {
        list.appendChild(createAutomationCard(automation));
      });
    } catch (error) {
      list.replaceChildren(createElement('div', 'empty-state', error.message));
      showFeedback(error.message, 'error');
    } finally {
      loading = false;
    }
  }

  function showAutomationView() {
    var view = byId('automationsView');
    if (!view) return;
    if (!document.body.classList.contains('view-automations-active')) {
      var currentSubtitle = document.querySelector('.topbar .page-subtitle');
      previousSubtitle = currentSubtitle ? currentSubtitle.textContent : null;
    }
    document.querySelectorAll('.view').forEach(function (item) {
      item.style.display = item === view ? 'block' : 'none';
    });
    var title = byId('pageTitle');
    if (title) title.textContent = 'Automações';
    var subtitle = document.querySelector('.topbar .page-subtitle');
    if (subtitle) subtitle.textContent = 'Gerencie regras automáticas para suas tarefas.';
    document.body.classList.add('view-automations-active');
    document.querySelectorAll('#navNormal .nav-item').forEach(function (item) {
      item.classList.toggle('active', item.dataset.nav === 'automations');
    });
    clearFeedback();
    loadAutomations();
  }

  function showModal(title, content) {
    var overlay = createElement('div', 'automation-modal-overlay');
    overlay.setAttribute('role', 'presentation');
    var modal = createElement('section', 'automation-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    var header = createElement('header', 'automation-modal-header');
    header.appendChild(createElement('h3', '', title));
    var close = createElement('button', 'btn btn-secondary btn-sm', 'Fechar');
    close.type = 'button';
    close.addEventListener('click', function () { overlay.remove(); });
    header.appendChild(close);
    modal.appendChild(header);
    modal.appendChild(content);
    overlay.appendChild(modal);
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
    close.focus();
    return overlay;
  }

  async function showHistory(id) {
    var content = createElement('div', 'automation-history-list', 'Carregando histórico...');
    var overlay = showModal('Histórico de execuções', content);
    try {
      var entries = await request(baseUrl + '/' + encodeURIComponent(id) + '/executions');
      content.replaceChildren();
      if (!entries.length) {
        content.appendChild(createElement('p', 'empty-state', 'Ainda não há execuções registradas.'));
        return;
      }
      entries.forEach(function (entry) {
        var row = createElement('article', 'automation-history-item');
        row.appendChild(createElement('strong', '', (entry.status || 'desconhecido').toUpperCase()));
        row.appendChild(createElement('p', '', entry.details || 'Sem detalhes.'));
        if (entry.task_id) row.appendChild(createElement('p', '', 'Tarefa #' + entry.task_id));
        var time = createElement('time', '', formatDate(entry.executed_at));
        row.appendChild(time);
        content.appendChild(row);
      });
    } catch (error) {
      content.replaceChildren(createElement('p', 'automation-feedback error', error.message));
    }
    return overlay;
  }

  async function submitAutomation(event) {
    event.preventDefault();
    clearFeedback();
    var triggerType = byId('automationTrigger').value;
    var configInput = byId('automationTriggerConfig').querySelector('input');
    var triggerConfig = {};
    if (configInput) {
      triggerConfig[configInput.name] = configInput.type === 'number' ? Number(configInput.value) : configInput.value;
    }
    var payload = {
      name: byId('automationName').value.trim(),
      description: byId('automationDescription').value.trim(),
      trigger_type: triggerType,
      trigger_config: triggerConfig,
      action_type: byId('automationAction').value,
      action_config: {},
      frequency_minutes: Number(byId('automationFrequency').value)
    };
    var saveButton = byId('automationSaveButton');
    saveButton.disabled = true;
    try {
      if (editingId) {
        await request(baseUrl + '/' + encodeURIComponent(editingId), { method: 'PUT', body: payload });
        showFeedback('Automação atualizada.', 'success');
      } else {
        await request(baseUrl, { method: 'POST', body: payload });
        showFeedback('Automação criada.', 'success');
      }
      resetForm();
      await loadAutomations();
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      saveButton.disabled = false;
    }
  }

  async function handleListAction(event) {
    var button = event.target.closest('[data-automation-action]');
    if (!button) return;
    var id = button.dataset.id;
    var action = button.dataset.automationAction;
    if (action === 'edit') {
      var automations = await request(baseUrl);
      var target = automations.find(function (item) { return String(item.id) === String(id); });
      if (target) editAutomation(target);
      return;
    }
    if (action === 'history') {
      await showHistory(id);
      return;
    }
    if (action === 'delete' && !window.confirm('Excluir esta automação e seu histórico de execuções?')) return;
    button.disabled = true;
    try {
      if (action === 'toggle') {
        await request(baseUrl + '/' + encodeURIComponent(id) + '/toggle', { method: 'PATCH' });
        showFeedback('Status da automação atualizado.', 'success');
      } else if (action === 'run') {
        var result = await request(baseUrl + '/' + encodeURIComponent(id) + '/run', { method: 'POST' });
        var counts = { success: 0, skipped: 0, error: 0 };
        (result.executions || []).forEach(function (item) {
          if (Object.prototype.hasOwnProperty.call(counts, item.status)) counts[item.status]++;
        });
        showFeedback(
          'Execução finalizada: ' + counts.success + ' sucesso(s), ' +
          counts.skipped + ' ignorada(s), ' + counts.error + ' falha(s).',
          counts.error ? 'error' : 'success'
        );
      } else if (action === 'delete') {
        await request(baseUrl + '/' + encodeURIComponent(id), { method: 'DELETE' });
        showFeedback('Automação excluída.', 'success');
      }
      await loadAutomations();
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function init() {
    addStyle();
    renderTriggerConfig(byId('automationTrigger').value, {});
    configureActionForTrigger(byId('automationTrigger').value);
    byId('automationTrigger').addEventListener('change', function () {
      renderTriggerConfig(this.value, {});
      configureActionForTrigger(this.value);
    });
    byId('automationForm').addEventListener('submit', submitAutomation);
    byId('automationList').addEventListener('click', function (event) {
      handleListAction(event).catch(function (error) {
        showFeedback(error.message, 'error');
      });
    });
    byId('automationRefreshButton').addEventListener('click', loadAutomations);
    byId('automationCancelEdit').addEventListener('click', resetForm);
    document.addEventListener('click', function (event) {
      var navButton = event.target.closest('#navNormal [data-nav]');
      if (!navButton) return;
      if (navButton.dataset.nav === 'automations') {
        event.preventDefault();
        showAutomationView();
      } else {
        byId('automationsView').style.display = 'none';
        document.body.classList.remove('view-automations-active');
        var subtitle = document.querySelector('.topbar .page-subtitle');
        if (subtitle && previousSubtitle !== null) subtitle.textContent = previousSubtitle;
        previousSubtitle = null;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
