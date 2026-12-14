/* ============================================
   Kanban Tasks — app.js
   Painel Kanban completo: carrega tarefas da API
   (/api/tarefas), drag-and-drop entre colunas,
   tarefas atrasadas, modal CRUD, pesquisa e filtros.
   ============================================ */
'use strict';

var API_URL = '/api/tarefas';

var COLUNAS = [
  { status: 'a_fazer', titulo: 'A Fazer' },
  { status: 'em_desenvolvimento', titulo: 'Em Desenvolvimento' },
  { status: 'em_revisao', titulo: 'Em Revisão' },
  { status: 'concluido', titulo: 'Concluído' }
];

var PRIORIDADE_LABELS = { baixa: 'Baixa', media: 'Média', alta: 'Alta', urgente: 'Urgente' };

var STATUS_LABELS = {
  a_fazer: 'A Fazer',
  em_desenvolvimento: 'Em Desenvolvimento',
  em_revisao: 'Em Revisão',
  concluido: 'Concluído'
};

var tarefas = [];
var draggedId = null;
var filtros = { busca: '', prioridade: '', categoria: '', somenteAtrasadas: false };

function $(seletor, raiz) { return (raiz || document).querySelector(seletor); }

function hojeISO() {
  var d = new Date();
  var mes = String(d.getMonth() + 1).padStart(2, '0');
  var dia = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + mes + '-' + dia;
}

function prazoISO(tarefa) {
  return (tarefa && tarefa.prazo) ? String(tarefa.prazo).slice(0, 10) : '';
}

/* Atrasada: prazo menor que hoje e status diferente de "concluido" */
function isAtrasada(tarefa) {
  var prazo = prazoISO(tarefa);
  return !!prazo && tarefa.status !== 'concluido' && prazo < hojeISO();
}

/* "YYYY-MM-DD" -> "DD/MM/AAAA" sem problemas de fuso horário */
function formatarData(valor) {
  if (!valor) return '';
  var partes = String(valor).slice(0, 10).split('-');
  if (partes.length !== 3) return String(valor);
  return partes[2] + '/' + partes[1] + '/' + partes[0];
}

/* Minúsculas e sem acentos, para a pesquisa ser tolerante */
function normalizarTexto(valor) {
  return String(valor || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function buscarTarefa(id) {
  for (var i = 0; i < tarefas.length; i++) {
    if (String(tarefas[i].id) === String(id)) return tarefas[i];
  }
  return null;
}

/* PUT exige a tarefa completa (o servidor valida título e demais campos) */
function montarPayload(tarefa) {
  return {
    titulo: tarefa.titulo,
    descricao: tarefa.descricao || null,
    prazo: prazoISO(tarefa) || null,
    prioridade: tarefa.prioridade || 'media',
    categoria: tarefa.categoria || null,
    status: tarefa.status
  };
}
/*__NEXT__*/
/* ---------- Ícones SVG ---------- */
function svgIcon(corpo) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + corpo + '</svg>';
}
var ICON_EDITAR = svgIcon('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>');
var ICON_EXCLUIR = svgIcon('<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>');
var ICON_CONCLUIR = svgIcon('<polyline points="20 6 9 17 4 12"/>');
var ICON_REABRIR = svgIcon('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>');
var ICON_CALENDARIO = svgIcon('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>');
var ICON_VAZIO = svgIcon('<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>');
var ICON_BUSCA = svgIcon('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>');

/* ---------- Escape de HTML ---------- */
function escapeHTML(valor) {
  return String(valor || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
/*__NEXT2__*/
/* ---------- Loading ---------- */
function mostrarLoading(mostrar) {
  var overlay = $('#loadingOverlay');
  if (!overlay) return;
  overlay.style.display = mostrar ? 'flex' : 'none';
}

/* ---------- Toasts ---------- */
function mostrarToast(mensagem, tipo) {
  var container = $('#toastContainer');
  if (!container) return;
  var toast = document.createElement('div');
  toast.className = 'toast ' + (tipo || 'info');
  toast.innerHTML = '<span>' + escapeHTML(mensagem) + '</span>';
  container.appendChild(toast);
  setTimeout(function () { toast.classList.add('hiding'); }, 2600);
  setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 2900);
}

function mensagemDeErro(resposta, padrao) {
  return padrao;
}

/* ---------- Estrutura do quadro (criada pelo app.js) ---------- */
function montarColunas() {
  var board = $('#kanbanBoard');
  if (!board) return;
  board.innerHTML = '';
  COLUNAS.forEach(function (coluna) {
    var el = document.createElement('section');
    el.className = 'kanban-column';
    el.setAttribute('data-status', coluna.status);
    el.innerHTML =
      '<div class="column-header">' +
      '<span class="column-title">' + coluna.titulo + '</span>' +
      '<span class="column-count">0</span>' +
      '</div>' +
      '<div class="column-body"></div>';
    board.appendChild(el);
  });
}

/* Filtros respeitam: busca (título/descrição/categoria), prioridade, categoria e "somente atrasadas" */
function tarefaPassaNosFiltros(tarefa) {
  if (filtros.somenteAtrasadas && !isAtrasada(tarefa)) return false;
  if (filtros.prioridade && (tarefa.prioridade || 'media') !== filtros.prioridade) return false;
  if (filtros.categoria && normalizarTexto(tarefa.categoria) !== normalizarTexto(filtros.categoria)) return false;
  if (filtros.busca) {
    var texto = normalizarTexto(tarefa.titulo + ' ' + (tarefa.descricao || '') + ' ' + (tarefa.categoria || ''));
    if (texto.indexOf(normalizarTexto(filtros.busca)) === -1) return false;
  }
  return true;
}
/*__NEXT3__*/
/* ---------- Renderização ---------- */
function badgePrioridadeHTML(prioridade) {
  var p = prioridade || 'media';
  return '<span class="badge badge-' + p + '" data-prioridade="' + p + '">' + (PRIORIDADE_LABELS[p] || 'Média') + '</span>';
}

function acoesCardHTML(tarefa) {
  var done = tarefa.status === 'concluido';
  return '<div class="task-actions">' +
    '<button class="btn-edit" title="Editar" aria-label="Editar tarefa" data-id="' + tarefa.id + '">' + ICON_EDITAR + '</button>' +
    '<button class="btn-delete" title="Excluir" aria-label="Excluir tarefa" data-id="' + tarefa.id + '">' + ICON_EXCLUIR + '</button>' +
    '<button class="btn-concluir' + (done ? ' done' : '') + '" title="' + (done ? 'Reabrir' : 'Concluir') + '" aria-label="' + (done ? 'Reabrir tarefa' : 'Marcar como concluída') + '" data-id="' + tarefa.id + '">' + (done ? ICON_REABRIR : ICON_CONCLUIR) + '</button>' +
    '</div>';
}

function criarCard(tarefa) {
  var atrasada = isAtrasada(tarefa);
  var status = tarefa.status || 'a_fazer';
  var prioridade = tarefa.prioridade || 'media';
  var dataPrazo = formatarData(tarefa.prazo);
  var cls = 'task-card' + (atrasada ? ' overdue' : '') + (status === 'concluido' ? ' concluido' : '');

  var card = document.createElement('article');
  card.className = cls;
  card.draggable = true;
  card.setAttribute('data-id', tarefa.id);
  card.setAttribute('data-status', status);
  card.setAttribute('data-prioridade', prioridade);

  var metaHTML = '';
  if (dataPrazo) {
    metaHTML += '<span class="task-date">' + ICON_CALENDARIO + escapeHTML(dataPrazo) + '</span>';
  }
  if (tarefa.categoria) {
    metaHTML += '<span class="task-category">' + escapeHTML(tarefa.categoria) + '</span>';
  }
  if (atrasada) {
    metaHTML += '<span class="badge badge-urgente">ATRASADA</span>';
  }

  card.innerHTML =
    '<div class="task-header">' +
    '<h3 class="task-title">' + escapeHTML(tarefa.titulo) + '</h3>' +
    badgePrioridadeHTML(prioridade) +
    '</div>' +
    (tarefa.descricao ? '<p class="task-description">' + escapeHTML(tarefa.descricao) + '</p>' : '') +
    '<div class="task-footer">' +
    '<div class="task-meta">' + metaHTML + '</div>' +
    acoesCardHTML(tarefa) +
    '</div>';

  return card;
}

function renderColuna(coluna) {
  var colunaEl = $('.kanban-column[data-status="' + coluna.status + '"]');
  if (!colunaEl) return;
  var container = $('.column-body', colunaEl);
  if (!container) return;
  var itens = tarefas.filter(function (t) {
    return t.status === coluna.status && tarefaPassaNosFiltros(t);
  });
  var contador = $('.column-count', colunaEl);
  if (contador) contador.textContent = itens.length;
  container.innerHTML = '';
  if (itens.length === 0) {
    var vazio = document.createElement('div');
    vazio.className = 'empty-state';
    vazio.innerHTML = ICON_VAZIO + '<span>Nenhuma tarefa</span>';
    container.appendChild(vazio);
    return;
  }
  itens.forEach(function (tarefa) {
    container.appendChild(criarCard(tarefa));
  });
}

function atualizarEstatisticas() {
  var totalEl = $('#statTotal');
  var atrasadasEl = $('#statAtrasadas');
  var concluidasEl = $('#statConcluidas');
  var urgentesEl = $('#statUrgentes');
  if (totalEl) totalEl.textContent = tarefas.length;
  if (atrasadasEl) atrasadasEl.textContent = tarefas.filter(isAtrasada).length;
  if (concluidasEl) concluidasEl.textContent = tarefas.filter(function (t) { return t.status === 'concluido'; }).length;
  if (urgentesEl) urgentesEl.textContent = tarefas.filter(function (t) { return (t.prioridade || 'media') === 'urgente'; }).length;
}

function renderizar() {
  COLUNAS.forEach(function (coluna) { renderColuna(coluna); });
  atualizarEstatisticas();
  aplicarDragAndDrop();
  aplicarAcoesCards();
}
/*__NEXT4__*/
/* ---------- API ---------- */
async function carregarTarefas() {
  mostrarLoading(true);
  try {
    var resposta = await fetch(API_URL);
    if (!resposta.ok) throw new Error('Erro ao carregar tarefas (HTTP ' + resposta.status + ')');
    var dados = await resposta.json();
    tarefas = Array.isArray(dados) ? dados : [];
    renderizar();
    popularCategorias();
  } catch (erro) {
    console.error(erro);
    mostrarToast('Não foi possível carregar as tarefas. Tente novamente.', 'error');
  } finally {
    mostrarLoading(false);
  }
}

async function criarTarefa(dados) {
  var resposta = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados)
  });
  var corpo = await resposta.json().catch(function () { return {}; });
  if (!resposta.ok) {
    var msgCriar = (corpo.erros && corpo.erros.join('. ')) || corpo.erro || 'Erro ao criar a tarefa.';
    throw new Error(msgCriar);
  }
  tarefas.push(corpo);
  renderizar();
  popularCategorias();
  return corpo;
}

async function atualizarTarefa(id, dados) {
  var resposta = await fetch(API_URL + '/' + id, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados)
  });
  var corpo = await resposta.json().catch(function () { return {}; });
  if (!resposta.ok) {
    var msgAtualizar = (corpo.erros && corpo.erros.join('. ')) || corpo.erro || 'Erro ao atualizar a tarefa.';
    throw new Error(msgAtualizar);
  }
  for (var i = 0; i < tarefas.length; i++) {
    if (String(tarefas[i].id) === String(id)) { tarefas[i] = corpo; break; }
  }
  renderizar();
  popularCategorias();
  return corpo;
}

/* PUT com a tarefa completa, alterando apenas o status */
async function mudarStatus(id, novoStatus, silencioso) {
  var tarefa = buscarTarefa(id);
  if (!tarefa) return;
  var anterior = tarefa.status;
  if (anterior === novoStatus) return;
  tarefa.status = novoStatus;
  renderizar();
  try {
    await atualizarTarefa(id, montarPayload(tarefa));
    if (!silencioso) mostrarToast('Tarefa movida para "' + (STATUS_LABELS[novoStatus] || novoStatus) + '".', 'success');
  } catch (erro) {
    tarefa.status = anterior;
    renderizar();
    console.error(erro);
    mostrarToast(erro.message || 'Não foi possível salvar a mudança de status.', 'error');
  }
}

async function excluirTarefa(id) {
  var resposta = await fetch(API_URL + '/' + id, { method: 'DELETE' });
  if (!resposta.ok) throw new Error('Erro ao excluir a tarefa.');
  tarefas = tarefas.filter(function (t) { return String(t.id) !== String(id); });
  renderizar();
  popularCategorias();
}
/*__NEXT5__*/
/* ---------- Modal ---------- */
function definirCarregandoSalvar(carregando) {
  var btn = $('#btnSalvar');
  if (!btn) return;
  var texto = $('.btn-text', btn);
  var loading = $('.btn-loading', btn);
  btn.disabled = carregando;
  if (texto) texto.style.display = carregando ? 'none' : '';
  if (loading) loading.style.display = carregando ? 'inline-flex' : 'none';
}

function abrirModal(modo, tarefa) {
  var form = $('#tarefaForm');
  var overlay = $('#modalOverlay');
  if (!form || !overlay) return;
  form.reset();
  $('#tarefaId').value = tarefa ? tarefa.id : '';
  if (tarefa) {
    $('#titulo').value = tarefa.titulo || '';
    $('#descricao').value = tarefa.descricao || '';
    $('#categoria').value = tarefa.categoria || '';
    $('#prazo').value = prazoISO(tarefa);
    $('#prioridade').value = tarefa.prioridade || 'media';
    $('#status').value = tarefa.status || 'a_fazer';
  } else {
    $('#prioridade').value = 'media';
    $('#status').value = 'a_fazer';
  }
  $('#modalTitle').textContent = modo === 'editar' ? 'Editar Tarefa' : 'Nova Tarefa';
  definirCarregandoSalvar(false);
  overlay.classList.add('open');
  setTimeout(function () { var t = $('#titulo'); if (t) t.focus(); }, 50);
}

function fecharModal() {
  var overlay = $('#modalOverlay');
  if (overlay) overlay.classList.remove('open');
}

function lerFormulario() {
  return {
    titulo: $('#titulo').value.trim(),
    descricao: $('#descricao').value.trim() || null,
    prazo: $('#prazo').value || null,
    prioridade: $('#prioridade').value || 'media',
    categoria: $('#categoria').value.trim() || null,
    status: $('#status').value || 'a_fazer'
  };
}

async function aoSalvar(evento) {
  evento.preventDefault();
  var id = $('#tarefaId').value;
  var dados = lerFormulario();
  if (!dados.titulo) {
    mostrarToast('O título é obrigatório.', 'warning');
    $('#titulo').focus();
    return;
  }
  definirCarregandoSalvar(true);
  try {
    if (id) {
      await atualizarTarefa(id, dados);
      mostrarToast('Tarefa atualizada com sucesso!', 'success');
    } else {
      await criarTarefa(dados);
      mostrarToast('Tarefa criada com sucesso!', 'success');
    }
    fecharModal();
  } catch (erro) {
    console.error(erro);
    mostrarToast(erro.message || 'Erro ao salvar a tarefa.', 'error');
  } finally {
    definirCarregandoSalvar(false);
  }
}
/*__NEXT6__*/
/* ---------- Drag and Drop ---------- */
function aplicarDragAndDrop() {
  document.querySelectorAll('.task-card').forEach(function (card) {
    if (card.dataset.dndAplicado) return;
    card.dataset.dndAplicado = '1';
    card.addEventListener('dragstart', function (evento) {
      draggedId = this.getAttribute('data-id');
      this.classList.add('dragging');
      if (evento.dataTransfer) {
        evento.dataTransfer.effectAllowed = 'move';
        try { evento.dataTransfer.setData('text/plain', String(draggedId)); } catch (e) { /* alguns navegadores restringem */ }
      }
    });
    card.addEventListener('dragend', function () {
      this.classList.remove('dragging');
      document.querySelectorAll('.kanban-column.drag-over').forEach(function (c) {
        c.classList.remove('drag-over');
      });
      draggedId = null;
    });
  });

  document.querySelectorAll('.kanban-column').forEach(function (coluna) {
    if (coluna.dataset.dndAplicado) return;
    coluna.dataset.dndAplicado = '1';
    coluna.addEventListener('dragover', function (evento) {
      evento.preventDefault();
      if (evento.dataTransfer) evento.dataTransfer.dropEffect = 'move';
    });
    coluna.addEventListener('dragenter', function () { this.classList.add('drag-over'); });
    coluna.addEventListener('dragleave', function (evento) {
      if (!this.contains(evento.relatedTarget)) this.classList.remove('drag-over');
    });
    coluna.addEventListener('drop', function (evento) {
      evento.preventDefault();
      this.classList.remove('drag-over');
      var id = draggedId;
      if (!id && evento.dataTransfer) {
        var texto = '';
        try { texto = evento.dataTransfer.getData('text/plain'); } catch (e) { texto = ''; }
        if (texto) id = texto;
      }
      if (id == null || id === '') return;
      var novoStatus = this.getAttribute('data-status');
      if (novoStatus) mudarStatus(id, novoStatus, false);
    });
  });
}

/* ---------- Ações dos cards (delegação: editar, excluir, concluir/reabrir) ---------- */
function aplicarAcoesCards() {
  var board = $('#kanbanBoard');
  if (!board || board.dataset.acoesAplicadas) return;
  board.dataset.acoesAplicadas = '1';
  board.addEventListener('click', function (evento) {
    var botaoEditar = evento.target.closest('.btn-edit');
    var botaoExcluir = evento.target.closest('.btn-delete');
    var botaoConcluir = evento.target.closest('.btn-concluir');
    if (botaoEditar) {
      evento.preventDefault();
      var tarefaEditar = buscarTarefa(botaoEditar.getAttribute('data-id'));
      if (tarefaEditar) abrirModal('editar', tarefaEditar);
    } else if (botaoExcluir) {
      evento.preventDefault();
      var idExcluir = botaoExcluir.getAttribute('data-id');
      var tarefaExcluir = buscarTarefa(idExcluir);
      var nome = tarefaExcluir ? tarefaExcluir.titulo : '';
      if (window.confirm('Excluir a tarefa "' + nome + '"? Esta ação não pode ser desfeita.')) {
        excluirTarefa(idExcluir)
          .then(function () { mostrarToast('Tarefa excluída com sucesso!', 'success'); })
          .catch(function (erro) {
            console.error(erro);
            mostrarToast(erro.message || 'Erro ao excluir a tarefa.', 'error');
          });
      }
    } else if (botaoConcluir) {
      evento.preventDefault();
      var idConcluir = botaoConcluir.getAttribute('data-id');
      var tarefaConcluir = buscarTarefa(idConcluir);
      if (!tarefaConcluir) return;
      var novo = tarefaConcluir.status === 'concluido' ? 'a_fazer' : 'concluido';
      mudarStatus(idConcluir, novo, true);
    }
  });
}
/*__NEXT7__*/
/* ---------- Barra de pesquisa e filtros (criada pelo app.js) ---------- */
function montarBarraFiltros() {
  var stats = $('#statsBar');
  var board = $('#kanbanBoard');
  if (!stats || !board || $('#barraFiltros')) return;

  var estilo = document.createElement('style');
  estilo.id = 'barraFiltrosEstilo';
  estilo.textContent =
    '#barraFiltros{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 18px}' +
    '#barraFiltros .bf-busca{position:relative;flex:2 1 260px;min-width:220px}' +
    '#barraFiltros .bf-busca svg{position:absolute;left:12px;top:50%;transform:translateY(-50%);width:16px;height:16px;color:var(--text-faint);pointer-events:none}' +
    '#barraFiltros input[type="search"],#barraFiltros select{width:100%;padding:10px 12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-xs);font-size:14px;color:var(--text);transition:border-color var(--transition),box-shadow var(--transition)}' +
    '#barraFiltros input[type="search"]{padding-left:36px}' +
    '#barraFiltros select{appearance:none;-webkit-appearance:none;padding-right:34px;cursor:pointer;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2716%27 height=%2716%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%2364748b%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpolyline points=%276 9 12 15 18 9%27/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center}' +
    '#barraFiltros input[type="search"]:hover,#barraFiltros select:hover{border-color:var(--border-strong)}' +
    '#barraFiltros input[type="search"]:focus,#barraFiltros select:focus{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring);outline:none}' +
    '#barraFiltros .bf-grupo{flex:1 1 160px;min-width:150px}' +
    '#barraFiltros .bf-check{display:inline-flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600;color:var(--text-muted);cursor:pointer;user-select:none}' +
    '#barraFiltros .bf-limpar{flex:0 0 auto}' +
    '#barraFiltros .bf-contador{flex-basis:100%;font-size:12.5px;color:var(--text-faint);margin:0}';
  document.head.appendChild(estilo);

  var barra = document.createElement('div');
  barra.id = 'barraFiltros';
  barra.innerHTML =
    '<div class="bf-busca">' + ICON_BUSCA +
    '<input type="search" id="filtroBusca" placeholder="Pesquisar por título, descrição ou categoria..." aria-label="Pesquisar tarefas">' +
    '</div>' +
    '<div class="bf-grupo">' +
    '<select id="filtroPrioridade" aria-label="Filtrar por prioridade">' +
    '<option value="">Todas as prioridades</option>' +
    '<option value="baixa">Baixa</option>' +
    '<option value="media">Média</option>' +
    '<option value="alta">Alta</option>' +
    '<option value="urgente">Urgente</option>' +
    '</select>' +
    '</div>' +
    '<div class="bf-grupo">' +
    '<select id="filtroCategoria" aria-label="Filtrar por categoria">' +
    '<option value="">Todas as categorias</option>' +
    '</select>' +
    '</div>' +
    '<label class="bf-check">' +
    '<input type="checkbox" id="filtroAtrasadas"> Somente atrasadas' +
    '</label>' +
    '<button type="button" class="btn btn-secondary bf-limpar" id="filtroLimpar">Limpar filtros</button>' +
    '<p class="bf-contador" id="filtroContador" aria-live="polite"></p>';

  stats.parentNode.insertBefore(barra, board);

  $('#filtroBusca').addEventListener('input', function () {
    filtros.busca = this.value;
    renderizar();
  });
  $('#filtroPrioridade').addEventListener('change', function () {
    filtros.prioridade = this.value || '';
    renderizar();
  });
  $('#filtroCategoria').addEventListener('change', function () {
    filtros.categoria = this.value || '';
    renderizar();
  });
  $('#filtroAtrasadas').addEventListener('change', function () {
    filtros.somenteAtrasadas = this.checked;
    renderizar();
  });
  $('#filtroLimpar').addEventListener('click', function () {
    filtros = { busca: '', prioridade: '', categoria: '', somenteAtrasadas: false };
    $('#filtroBusca').value = '';
    $('#filtroPrioridade').value = '';
    $('#filtroCategoria').value = '';
    $('#filtroAtrasadas').checked = false;
    renderizar();
  });
}

function popularCategorias() {
  var select = $('#filtroCategoria');
  var datalist = $('#categoriasList');
  var lista = [];
  tarefas.forEach(function (t) {
    var cat = (t.categoria || '').trim();
    if (cat && lista.indexOf(cat) === -1) lista.push(cat);
  });
  lista.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
  if (select) {
    var atual = select.value || filtros.categoria || '';
    select.innerHTML = '<option value="">Todas as categorias</option>' +
      lista.map(function (cat) {
        return '<option value="' + escapeHTML(cat) + '">' + escapeHTML(cat) + '</option>';
      }).join('');
    select.value = atual && lista.indexOf(atual) !== -1 ? atual : '';
  }
  if (datalist) {
    datalist.innerHTML = lista.map(function (cat) {
      return '<option value="' + escapeHTML(cat) + '"></option>';
    }).join('');
  }
}
/*__NEXT8__*/
/* ---------- Tema claro/escuro ---------- */
function aplicarTema(tema) {
  document.documentElement.setAttribute('data-theme', tema);
  try { localStorage.setItem('kanban-tema', tema); } catch (e) { /* armazenamento indisponível */ }
}

function inicializarTema() {
  var salvo = '';
  try { salvo = localStorage.getItem('kanban-tema') || ''; } catch (e) { salvo = ''; }
  var inicial = salvo || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  aplicarTema(inicial);
  var botao = $('#themeToggle');
  if (botao) {
    botao.setAttribute('role', 'button');
    botao.setAttribute('tabindex', '0');
    botao.addEventListener('click', function () {
      var atual = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      aplicarTema(atual === 'dark' ? 'light' : 'dark');
    });
    botao.addEventListener('keydown', function (evento) {
      if (evento.key === 'Enter' || evento.key === ' ') {
        evento.preventDefault();
        this.click();
      }
    });
  }
}

/* ---------- Inicialização ---------- */
function init() {
  inicializarTema();
  montarColunas();
  montarBarraFiltros();
  aplicarAcoesCards();

  var btnNova = $('#btnNovaTarefa');
  if (btnNova) btnNova.addEventListener('click', function () { abrirModal('criar', null); });

  var btnCancelar = $('#btnCancelar');
  if (btnCancelar) btnCancelar.addEventListener('click', fecharModal);

  var btnFechar = $('#modalClose');
  if (btnFechar) btnFechar.addEventListener('click', fecharModal);

  var form = $('#tarefaForm');
  if (form) form.addEventListener('submit', aoSalvar);

  var overlay = $('#modalOverlay');
  if (overlay) {
    overlay.addEventListener('mousedown', function (evento) {
      if (evento.target === overlay) fecharModal();
    });
  }

  document.addEventListener('keydown', function (evento) {
    if (evento.key === 'Escape') {
      var modal = $('#modalOverlay');
      if (modal && modal.classList.contains('open')) fecharModal();
    }
  });

  carregarTarefas();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}