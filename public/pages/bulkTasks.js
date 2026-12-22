(function () {
  'use strict';

  var selectedTaskIds = new Set();
  var board;
  var selectionBar;
  var selectionCount;
  var selectAllButton;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function token() {
    try {
      return localStorage.getItem('kanban-token') || sessionStorage.getItem('kanban-token');
    } catch (error) {
      return null;
    }
  }

  function authHeaders(extra) {
    var value = token();
    if (!value) throw new Error('Sua sessão expirou. Entre novamente para continuar.');
    var headers = Object.assign({}, extra || {});
    headers.Authorization = 'Bearer ' + value;
    return headers;
  }

  async function responseError(response) {
    var message = 'Não foi possível concluir a solicitação.';
    try {
      var body = await response.json();
      message = body.erro || body.error || message;
    } catch (error) {
      try {
        message = (await response.text()) || message;
      } catch (ignored) {}
    }
    var result = new Error(message);
    result.status = response.status;
    return result;
  }

  async function postJob(path, body, method, label) {
    var response = await fetch(path, {
      method: method || 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body)
    });
    if (!response.ok) throw await responseError(response);
    var result = await response.json();
    var id = result.jobId || (result.job && result.job.id);
    if (!id) throw new Error('A API não retornou o ID da tarefa enfileirada.');
    addJobTracker(id, label || result.label || 'Operação em massa');
    return id;
  }

  function showNotice(message, type) {
    var host = document.getElementById('bulkNoticeHost');
    if (!host) {
      host = element('div', 'bulk-notice-host');
      host.id = 'bulkNoticeHost';
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    var notice = element('div', 'bulk-notice ' + (type || 'info'), message);
    host.appendChild(notice);
    window.setTimeout(function () {
      if (notice.parentNode) notice.parentNode.removeChild(notice);
    }, 4200);
  }

  function clearSelection() {
    selectedTaskIds.clear();
    updateSelectionUi();
    syncCardCheckboxes();
  }

  function visibleTaskCards() {
    return board ? Array.prototype.slice.call(board.querySelectorAll('.task-card[data-id]')) : [];
  }

  function updateSelectionUi() {
    var count = selectedTaskIds.size;
    if (selectionCount) selectionCount.textContent = count + (count === 1 ? ' tarefa selecionada' : ' tarefas selecionadas');
    if (selectionBar) selectionBar.hidden = count === 0;
    if (selectAllButton) {
      var cards = visibleTaskCards();
      var allVisibleSelected = cards.length > 0 && cards.every(function (card) {
        return selectedTaskIds.has(String(card.getAttribute('data-id')));
      });
      selectAllButton.textContent = allVisibleSelected ? 'Limpar Seleção' : 'Selecionar Todas';
      selectAllButton.setAttribute('aria-pressed', allVisibleSelected ? 'true' : 'false');
    }
  }

  function syncCardCheckboxes() {
    if (!board) return;
    visibleTaskCards().forEach(function (card) {
      var id = String(card.getAttribute('data-id'));
      var label = card.querySelector('.bulk-task-select');
      if (!label) {
        label = element('label', 'bulk-task-select');
        var checkbox = element('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'bulk-task-checkbox';
        checkbox.value = id;
        checkbox.setAttribute('aria-label', 'Selecionar tarefa');
        label.appendChild(checkbox);
        card.insertBefore(label, card.firstChild);
        card.classList.add('bulk-selectable');
        label.addEventListener('click', function (event) { event.stopPropagation(); });
        label.addEventListener('dragstart', function (event) { event.preventDefault(); });
      }
      var input = label.querySelector('input');
      input.checked = selectedTaskIds.has(id);
      input.value = id;
    });
    updateSelectionUi();
  }

  function addActionButton(parent, text, action, className) {
    var button = element('button', 'btn btn-secondary btn-sm ' + (className || ''), text);
    button.type = 'button';
    button.dataset.bulkAction = action;
    parent.appendChild(button);
    return button;
  }

  function createToolbar() {
    var view = document.getElementById('boardView');
    if (!view || document.getElementById('bulkTaskToolbar')) return;

    var toolbar = element('section', 'bulk-task-toolbar');
    toolbar.id = 'bulkTaskToolbar';
    toolbar.setAttribute('aria-label', 'Ações em massa');

    var tools = element('div', 'bulk-task-tools');
    var selectGroup = element('div', 'bulk-select-tools');
    selectAllButton = addActionButton(selectGroup, 'Selecionar Todas', 'select-all');
    selectionCount = element('span', 'bulk-selection-count', '0 tarefas selecionadas');
    selectGroup.appendChild(selectionCount);
    tools.appendChild(selectGroup);

    var fileActions = element('div', 'bulk-file-actions');
    addActionButton(fileActions, 'Criar Tarefas em Massa', 'create');
    addActionButton(fileActions, 'Importar CSV', 'import');
    addActionButton(fileActions, 'Exportar CSV', 'export');
    tools.appendChild(fileActions);
    toolbar.appendChild(tools);

    selectionBar = element('div', 'bulk-selection-bar');
    selectionBar.hidden = true;
    var actionLabel = element('strong', 'bulk-selection-label', 'Aplicar às selecionadas');
    selectionBar.appendChild(actionLabel);

    var statusSelect = element('select', 'bulk-control');
    statusSelect.setAttribute('aria-label', 'Novo status');
    statusSelect.dataset.bulkField = 'status';
    addOption(statusSelect, '', 'Status...');
    addOption(statusSelect, 'a_fazer', 'A Fazer');
    addOption(statusSelect, 'em_desenvolvimento', 'Em Desenvolvimento');
    addOption(statusSelect, 'em_revisao', 'Em Revisão');
    addOption(statusSelect, 'concluido', 'Concluído');
    selectionBar.appendChild(statusSelect);
    addActionButton(selectionBar, 'Aplicar status', 'update-status');

    var prioritySelect = element('select', 'bulk-control');
    prioritySelect.setAttribute('aria-label', 'Nova prioridade');
    prioritySelect.dataset.bulkField = 'priority';
    addOption(prioritySelect, '', 'Prioridade...');
    addOption(prioritySelect, 'baixa', 'Baixa');
    addOption(prioritySelect, 'media', 'Média');
    addOption(prioritySelect, 'alta', 'Alta');
    addOption(prioritySelect, 'urgente', 'Urgente');
    selectionBar.appendChild(prioritySelect);
    addActionButton(selectionBar, 'Aplicar prioridade', 'update-priority');

    var categoryInput = element('input', 'bulk-control');
    categoryInput.type = 'text';
    categoryInput.placeholder = 'Categoria (vazio remove)';
    categoryInput.setAttribute('aria-label', 'Nova categoria');
    categoryInput.dataset.bulkField = 'category';
    selectionBar.appendChild(categoryInput);
    addActionButton(selectionBar, 'Aplicar categoria', 'update-category');

    var dateInput = element('input', 'bulk-control');
    dateInput.type = 'date';
    dateInput.setAttribute('aria-label', 'Novo prazo');
    dateInput.dataset.bulkField = 'dueDate';
    selectionBar.appendChild(dateInput);
    addActionButton(selectionBar, 'Aplicar prazo', 'update-date');

    addActionButton(selectionBar, 'Excluir selecionadas', 'delete', 'btn-danger-outline');
    addActionButton(selectionBar, 'Limpar', 'clear');
    toolbar.appendChild(selectionBar);

    var stats = document.getElementById('statsBar');
    view.insertBefore(toolbar, stats || view.firstChild);
    toolbar.addEventListener('click', handleToolbarClick);
  }

  function addOption(select, value, label) {
    var option = element('option', '', label);
    option.value = value;
    select.appendChild(option);
  }

  function selectedIds() {
    return Array.from(selectedTaskIds).map(Number).filter(function (id) {
      return Number.isInteger(id) && id > 0;
    });
  }

  async function runUpdate(fields) {
    var ids = selectedIds();
    if (!ids.length) return showNotice('Selecione ao menos uma tarefa.', 'error');
    try {
      await postJob('/api/tasks/bulk/update', { taskIds: ids, ...fields }, 'PATCH', 'Atualização em massa');
      clearSelection();
    } catch (error) {
      showNotice(error.message, 'error');
    }
  }

  async function handleToolbarClick(event) {
    var button = event.target.closest('[data-bulk-action]');
    if (!button) return;
    var action = button.dataset.bulkAction;
    if (action === 'select-all') {
      var cards = visibleTaskCards();
      var allSelected = cards.length > 0 && cards.every(function (card) {
        return selectedTaskIds.has(String(card.getAttribute('data-id')));
      });
      if (allSelected) selectedTaskIds.clear();
      else cards.forEach(function (card) { selectedTaskIds.add(String(card.getAttribute('data-id'))); });
      syncCardCheckboxes();
    } else if (action === 'clear') {
      clearSelection();
    } else if (action === 'create') {
      openCreateModal();
    } else if (action === 'import') {
      openImportModal();
    } else if (action === 'export') {
      exportCsv();
    } else if (action === 'delete') {
      deleteSelected();
    } else if (action === 'update-status') {
      var status = selectionBar.querySelector('[data-bulk-field="status"]').value;
      if (status) runUpdate({ status: status });
      else showNotice('Escolha o status para aplicar.', 'error');
    } else if (action === 'update-priority') {
      var priority = selectionBar.querySelector('[data-bulk-field="priority"]').value;
      if (priority) runUpdate({ priority: priority });
      else showNotice('Escolha a prioridade para aplicar.', 'error');
    } else if (action === 'update-category') {
      var category = selectionBar.querySelector('[data-bulk-field="category"]').value.trim();
      runUpdate({ category: category || null });
    } else if (action === 'update-date') {
      var dueDate = selectionBar.querySelector('[data-bulk-field="dueDate"]').value;
      runUpdate({ dueDate: dueDate || null });
    }
  }

  async function deleteSelected() {
    var ids = selectedIds();
    if (!ids.length) return showNotice('Selecione ao menos uma tarefa.', 'error');
    if (!window.confirm('Excluir ' + ids.length + (ids.length === 1 ? ' tarefa selecionada?' : ' tarefas selecionadas?'))) return;
    try {
      await postJob('/api/tasks/bulk/delete', { taskIds: ids }, 'POST', 'Exclusão em massa');
      clearSelection();
    } catch (error) {
      showNotice(error.message, 'error');
    }
  }

  function createModal(title, sizeClass) {
    var overlay = element('div', 'modal-overlay open bulk-modal-overlay');
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) overlay.remove();
    });
    var modal = element('section', 'modal bulk-modal ' + (sizeClass || ''));
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    var header = element('div', 'modal-header');
    var heading = element('h2', '', title);
    header.appendChild(heading);
    var close = element('button', 'modal-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', function () { overlay.remove(); });
    header.appendChild(close);
    modal.appendChild(header);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    close.focus();
    return { overlay: overlay, modal: modal };
  }

  function makeField(labelText, input) {
    var wrapper = element('label', 'bulk-form-field');
    wrapper.appendChild(element('span', '', labelText));
    wrapper.appendChild(input);
    return wrapper;
  }

  function addTaskInputRow(container) {
    var row = element('div', 'bulk-task-row');
    var title = element('input', 'bulk-modal-input');
    title.type = 'text';
    title.placeholder = 'Título da tarefa';
    title.required = true;
    title.maxLength = 200;
    row.appendChild(makeField('Título', title));

    var priority = element('select', 'bulk-modal-input');
    addOption(priority, 'media', 'Média');
    addOption(priority, 'baixa', 'Baixa');
    addOption(priority, 'alta', 'Alta');
    addOption(priority, 'urgente', 'Urgente');
    row.appendChild(makeField('Prioridade', priority));

    var category = element('input', 'bulk-modal-input');
    category.type = 'text';
    category.placeholder = 'Opcional';
    row.appendChild(makeField('Categoria', category));

    var dueDate = element('input', 'bulk-modal-input');
    dueDate.type = 'date';
    row.appendChild(makeField('Prazo', dueDate));

    var remove = element('button', 'btn btn-secondary btn-sm bulk-remove-row', 'Remover');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remover linha');
    remove.addEventListener('click', function () { row.remove(); });
    row.appendChild(remove);
    container.appendChild(row);
    title.focus();
  }

  function openCreateModal() {
    var dialog = createModal('Criar tarefas em massa', 'bulk-modal-wide');
    var form = element('form', 'bulk-modal-content');
    var rows = element('div', 'bulk-task-rows');
    form.appendChild(rows);
    addTaskInputRow(rows);

    var add = element('button', 'btn btn-secondary btn-sm', '+ Adicionar linha');
    add.type = 'button';
    add.addEventListener('click', function () { addTaskInputRow(rows); });
    form.appendChild(add);

    var actions = element('div', 'modal-actions bulk-modal-actions');
    var cancel = element('button', 'btn btn-secondary', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { dialog.overlay.remove(); });
    actions.appendChild(cancel);
    var submit = element('button', 'btn btn-primary', 'Criar tarefas');
    submit.type = 'submit';
    actions.appendChild(submit);
    form.appendChild(actions);
    dialog.modal.appendChild(form);

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var tasks = Array.prototype.slice.call(rows.querySelectorAll('.bulk-task-row')).map(function (row) {
        var inputs = row.querySelectorAll('input, select');
        return {
          titulo: inputs[0].value.trim(),
          prioridade: inputs[1].value,
          categoria: inputs[2].value.trim() || null,
          prazo: inputs[3].value || null
        };
      });
      if (!tasks.length || tasks.some(function (task) { return !task.titulo; })) {
        showNotice('Preencha o título de cada tarefa.', 'error');
        return;
      }
      submit.disabled = true;
      try {
        await postJob('/api/tasks/bulk/create', { tasks: tasks }, 'POST', 'Criação em massa');
        dialog.overlay.remove();
      } catch (error) {
        showNotice(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  function downloadTemplate() {
    var content = 'titulo,descricao,status,prioridade,categoria,prazo\r\nNova tarefa,Descrição opcional,a_fazer,media,Trabalho,\r\n';
    var blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = element('a');
    link.href = url;
    link.download = 'modelo-tarefas.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function openImportModal() {
    var dialog = createModal('Importar tarefas por CSV');
    var form = element('form', 'bulk-modal-content');
    var description = element('p', 'bulk-modal-description', 'Selecione um arquivo CSV com os cabeçalhos titulo e prioridade. Linhas inválidas serão apontadas no resultado do job.');
    form.appendChild(description);
    var fileInput = element('input', 'bulk-modal-input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,text/csv';
    fileInput.required = true;
    form.appendChild(makeField('Arquivo CSV', fileInput));
    var template = element('button', 'btn btn-secondary btn-sm', 'Baixar modelo CSV');
    template.type = 'button';
    template.addEventListener('click', downloadTemplate);
    form.appendChild(template);

    var actions = element('div', 'modal-actions bulk-modal-actions');
    var cancel = element('button', 'btn btn-secondary', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { dialog.overlay.remove(); });
    actions.appendChild(cancel);
    var submit = element('button', 'btn btn-primary', 'Importar CSV');
    submit.type = 'submit';
    actions.appendChild(submit);
    form.appendChild(actions);
    dialog.modal.appendChild(form);

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var file = fileInput.files && fileInput.files[0];
      if (!file) return showNotice('Escolha um arquivo CSV.', 'error');
      var body = new FormData();
      body.append('file', file);
      submit.disabled = true;
      try {
        var response = await fetch('/api/tasks/bulk/import-csv', {
          method: 'POST',
          headers: authHeaders(),
          body: body
        });
        if (!response.ok) throw await responseError(response);
        var result = await response.json();
        var id = result.jobId || (result.job && result.job.id);
        if (!id) throw new Error('A API não retornou o ID da tarefa enfileirada.');
        addJobTracker(id, 'Importação CSV');
        dialog.overlay.remove();
      } catch (error) {
        showNotice(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  async function exportCsv() {
    try {
      var response = await fetch('/api/tasks/bulk/export-csv', { headers: authHeaders() });
      if (!response.ok) throw await responseError(response);
      var blob = await response.blob();
      var url = URL.createObjectURL(blob);
      var link = element('a');
      link.href = url;
      link.download = 'tarefas.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showNotice('Exportação CSV iniciada.', 'success');
    } catch (error) {
      showNotice(error.message, 'error');
    }
  }

  function addJobTracker(jobId, label) {
    var host = document.getElementById('bulkJobHost');
    if (!host) {
      host = element('aside', 'bulk-job-host');
      host.id = 'bulkJobHost';
      host.setAttribute('aria-label', 'Progresso das operações em massa');
      document.body.appendChild(host);
    }
    var card = element('section', 'bulk-job-card');
    card.setAttribute('aria-live', 'polite');
    var header = element('div', 'bulk-job-header');
    var title = element('strong', '', label + ' · Job #' + jobId);
    header.appendChild(title);
    var close = element('button', 'bulk-job-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar acompanhamento');
    header.appendChild(close);
    card.appendChild(header);
    var status = element('p', 'bulk-job-status', 'Na fila');
    card.appendChild(status);
    var progress = element('div', 'bulk-progress');
    var progressBar = element('span', 'bulk-progress-bar');
    progress.appendChild(progressBar);
    card.appendChild(progress);
    var counts = element('p', 'bulk-job-counts', 'Aguardando atualização...');
    card.appendChild(counts);
    var errors = element('ul', 'bulk-job-errors');
    card.appendChild(errors);
    host.prepend(card);
    showNotice((label || 'Operação em massa') + ' iniciada. Job #' + jobId, 'info');

    var state = {
      timer: null,
      dismissTimer: null,
      removeTimer: null,
      stopped: false,
      refreshTriggered: false,
      card: card,
      host: host,
      status: status,
      progressBar: progressBar,
      counts: counts,
      errors: errors
    };
    close.addEventListener('click', function () {
      if (state.dismissTimer) window.clearTimeout(state.dismissTimer);
      if (state.removeTimer) window.clearTimeout(state.removeTimer);
      card.remove();
      if (!host.childElementCount) host.remove();
    });
    pollJob(jobId, state);
  }

  function unwrapJob(data) {
    var root = data && data.data && typeof data.data === 'object' ? data.data : data;
    return {
      job: root && (root.job || root),
      items: root && (root.items || (root.job && root.job.items)) || []
    };
  }

  function countItems(items, status) {
    return items.filter(function (item) { return item.status === status; }).length;
  }

  function renderJob(data, state) {
    var result = unwrapJob(data);
    var job = result.job || {};
    var items = Array.isArray(result.items) ? result.items : [];
    var total = Number(job.total_items) || items.length;
    var processed = Number(job.processed_items);
    if (!Number.isFinite(processed)) processed = countItems(items, 'concluido') + countItems(items, 'falhou');
    var progress = Number(job.progress);
    if (!Number.isFinite(progress)) progress = total ? Math.round((processed / total) * 100) : 100;
    progress = Math.max(0, Math.min(100, progress));
    state.progressBar.style.width = progress + '%';
    state.status.textContent = statusLabel(job.status);
    state.counts.textContent = 'Progresso: ' + progress + '% · ' + processed + '/' + total +
      ' · Sucessos: ' + (Number(job.success_items) || countItems(items, 'concluido')) +
      ' · Falhas: ' + (Number(job.failed_items) || countItems(items, 'falhou'));

    while (state.errors.firstChild) state.errors.removeChild(state.errors.firstChild);
    var failed = items.filter(function (item) { return item.status === 'falhou'; });
    failed.forEach(function (item) {
      var error = item.last_error || item.error || (item.result && item.result.error) || 'Falha sem detalhes';
      state.errors.appendChild(element('li', '', 'Item ' + (Number(item.item_index) + 1 || '') + ': ' + error));
    });
    if (!failed.length && Number(job.failed_items) > 0) {
      state.errors.appendChild(element('li', '', 'Há itens com falha. Consulte os detalhes do job para ver os erros.'));
    }
    var terminal = ['concluido', 'concluido_parcialmente', 'falhou', 'cancelado'].includes(job.status);
    return terminal;
  }

  function statusLabel(status) {
    var labels = {
      aguardando: 'Aguardando na fila',
      processando: 'Processando',
      concluido: 'Concluído',
      concluido_parcialmente: 'Concluído parcialmente',
      falhou: 'Falhou',
      cancelado: 'Cancelado'
    };
    return labels[status] || 'Atualizando status...';
  }

  async function pollJob(jobId, state) {
    if (state.stopped) return;
    var terminal = false;
    try {
      var response = await fetch('/api/queues/' + encodeURIComponent(jobId), { headers: authHeaders() });
      if (!response.ok) {
        var error = await responseError(response);
        if (error.status === 401 || error.status === 403 || error.status === 404) {
          state.status.textContent = error.message;
          state.stopped = true;
          return;
        }
        throw error;
      }
      terminal = renderJob(await response.json(), state);
      if (terminal && !state.refreshTriggered) {
        state.refreshTriggered = true;
        window.dispatchEvent(new Event('tasks:changed'));
        state.dismissTimer = window.setTimeout(function () {
          state.card.classList.add('is-dismissing');
          state.removeTimer = window.setTimeout(function () {
            state.card.remove();
            if (!state.host.childElementCount) state.host.remove();
          }, 220);
        }, 1600);
      }
    } catch (error) {
      state.status.textContent = error.message || 'Falha ao consultar o progresso; tentando novamente...';
    }
    if (terminal || state.stopped) return;
    state.timer = window.setTimeout(function () { pollJob(jobId, state); }, 1400);
  }

  function bindCardSelection() {
    if (!board || board.dataset.bulkSelectionBound) return;
    board.dataset.bulkSelectionBound = '1';
    board.addEventListener('change', function (event) {
      var checkbox = event.target.closest('.bulk-task-checkbox');
      if (!checkbox) return;
      var id = String(checkbox.value);
      if (checkbox.checked) selectedTaskIds.add(id);
      else selectedTaskIds.delete(id);
      updateSelectionUi();
    });
    var observer = new MutationObserver(syncCardCheckboxes);
    observer.observe(board, { childList: true, subtree: true });
    syncCardCheckboxes();
  }

  function init() {
    board = document.getElementById('kanbanBoard');
    if (!board) return;
    createToolbar();
    bindCardSelection();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
