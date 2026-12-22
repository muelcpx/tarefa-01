/* ============================================
   Kanban Tasks — app.js
   Painel Kanban completo: carrega tarefas da API
   (/api/tarefas), drag-and-drop entre colunas,
   tarefas atrasadas, modal CRUD, pesquisa e filtros.
   ============================================ */
'use strict';

var API_URL = '/api/tarefas';
var TOKEN_KEY = 'kanban-token';
var USUARIO_KEY = 'kanban-usuario';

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
var todasTarefas = [];
var statusUpdateStates = Object.create(null);
var draggedId = null;
var filtros = { busca: '', prioridade: '', categoria: '', status: '', dataInicio: '', dataFim: '', somenteAtrasadas: false };
var usuarioAtual = null;
var adminUsuarios = [];
var adminTarefas = [];
var adminResumo = null;
var adminAbaAtiva = 'dashboard';
var adminFiltroUsuario = '';
var categoriasConhecidas = [];
var carregamentoSeq = 0;
var encerrandoSessao = false;
var bloqueandoAdmin = false;
var adminNosRemovidos = null;
var presencaTimer = null;
var abaAtualPresenca = 'Quadro Kanban';
var aoVivoTimer = null;
var aoVivoCarregando = false;
var ultimasAcoesCarregando = false;
var bugsCarregando = false;
var filtroAcoesDebounce = null;

// ============================================
// Dashboard - Variáveis globais
// ============================================

var dashFiltroAtual = { period: '7d', startDate: '', endDate: '' };
var dashboardCharts = {};

const INDICADORES_CONFIG = [
  { key: 'total', label: 'Total de tarefas', suffix: '' },
  { key: 'pendentes', label: 'Pendentes', suffix: '' },
  { key: 'em_desenvolvimento', label: 'Em desenvolvimento', suffix: '' },
  { key: 'em_revisao', label: 'Em revisão', suffix: '' },
  { key: 'concluidas', label: 'Concluídas', suffix: '' },
  { key: 'atrasadas', label: 'Atrasadas', suffix: '' },
  { key: 'urgentes', label: 'Urgentes', suffix: '' },
  { key: 'taxa_conclusao', label: 'Taxa de conclusão', suffix: '%' },
  { key: 'taxa_atraso', label: 'Taxa de atraso', suffix: '%' },
  { key: 'media_concluidas_por_dia', label: 'Média de tarefas concluídas por dia', suffix: '' },
  { key: 'tempo_medio_conclusao_horas', label: 'Tempo médio de conclusão', suffix: 'h' }
];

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
/* ---------- Sessão e API autenticada ---------- */
function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
}
function salvarSessao(token, usuario) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (usuario) localStorage.setItem(USUARIO_KEY, JSON.stringify(usuario));
  } catch (e) { /* armazenamento indisponível */ }
}
function limparSessao() {
  try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USUARIO_KEY); } catch (e) { /* noop */ }
}
function usuarioSalvo() {
  try {
    var bruto = localStorage.getItem(USUARIO_KEY);
    return bruto ? JSON.parse(bruto) : null;
  } catch (e) { return null; }
}
function inicialUsuario(nome) {
  var texto = String(nome || '?').trim();
  return texto ? texto.charAt(0).toUpperCase() : '?';
}
function papelLabel(papel) { return papel === 'admin' ? 'Administrador' : 'Usuário'; }

function esPapelAdminConfirmado() {
  return !!(usuarioAtual && usuarioAtual.papel === 'admin');
}

function exibirTela(nome) {
  if (nome === 'admin' && !esPapelAdminConfirmado()) {
    bloquearAcessoAdmin('Acesso negado. Apenas administradores.');
    nome = 'board';
  }
  var appShell = $('#appShell');
  var authScreen = $('#authScreen');
  var adminView = $('#adminView');
  var configView = $('#configView');
  var boardView = $('#boardView');
  var dashboardView = $('#dashboardView');
  if (appShell) appShell.style.display = nome === 'auth' ? 'none' : '';
  if (authScreen) authScreen.style.display = nome === 'auth' ? '' : 'none';
  if (adminView) adminView.style.display = nome === 'admin' ? '' : 'none';
  if (configView) configView.style.display = nome === 'config' ? '' : 'none';
  if (boardView) boardView.style.display = nome === 'board' ? '' : 'none';
  if (dashboardView) dashboardView.style.display = nome === 'dashboard' ? '' : 'none';
  document.querySelectorAll('[data-nav]').forEach(function (item) {
    var alvo = item.getAttribute('data-nav');
    item.classList.toggle('active', (nome === 'board' && alvo === 'board') || (nome === 'config' && alvo === 'config') || (nome === 'dashboard' && alvo === 'dashboard'));
  });
  var titulo = $('#pageTitle');
  if (titulo) titulo.textContent = nome === 'config' ? 'Configurações' : nome === 'admin' ? 'Painel Admin' : nome === 'dashboard' ? 'Dashboard' : 'Quadro Kanban';
  aplicarModoSidebar(nome === 'admin');
  sincronizarHeartbeatAoVivo(nome);
  if (nome !== 'auth') {
    var rotulo = nome === 'board' ? 'Quadro Kanban' : nome === 'config' ? 'Configurações' : nome === 'dashboard' ? 'Dashboard' : 'Painel Admin';
    enviarPresenca(rotulo);
  }
}

function aplicarModoSidebar(modoAdmin) {
  var navNormal = $('#navNormal');
  var navAdmin = $('#navAdmin');
  var btnVoltar = $('#btnVoltarKanban');
  if (!navNormal || !navAdmin) return;
  var permitido = !!modoAdmin && esPapelAdminConfirmado();
  navNormal.style.display = permitido ? 'none' : '';
  navAdmin.style.display = permitido ? '' : 'none';
  if (btnVoltar) btnVoltar.style.display = permitido ? '' : 'none';
}

function enviarPresenca(abaAtual) {
  if (abaAtual) abaAtualPresenca = abaAtual;
  if (!getToken() || !usuarioAtual) return;
  apiRequest('/api/presenca', { method: 'POST', body: { aba_atual: abaAtualPresenca }, semEncerrarSessao: true }).catch(function () { /* heartbeat silencioso */ });
}

function iniciarHeartbeatPresenca() {
  if (presencaTimer) return;
  presencaTimer = setInterval(function () { enviarPresenca(); }, 15000);
}

function pararHeartbeatPresenca() {
  if (presencaTimer) { clearInterval(presencaTimer); presencaTimer = null; }
}

// Qualquer 403 em rota administrativa (ou tentativa forcada) expulsa para o Kanban
function bloquearAcessoAdmin(mensagem) {
  if (bloqueandoAdmin) return;
  bloqueandoAdmin = true;
  adminUsuarios = [];
  adminTarefas = [];
  adminResumo = null;
  adminFiltroUsuario = '';
  if (typeof removerNosAdminDoDom === 'function') removerNosAdminDoDom();
  if (typeof pararAoVivo === 'function') pararAoVivo();
  aplicarModoSidebar(false);
  bloqueandoAdmin = false;
  exibirTela('board');
  mostrarToast(mensagem || 'Acesso negado. Apenas administradores.', 'error');
}

function encerrarSessao(mensagem) {
  if (encerrandoSessao) return;
  encerrandoSessao = true;
  usuarioAtual = null;
  tarefas = [];
  todasTarefas = [];
  pararHeartbeatPresenca();
  pararAoVivo();
  limparSessao();
  exibirTela('auth');
  encerrandoSessao = false;
  if (mensagem) mostrarToast(mensagem, 'warning');
}

function restaurarNosAdmin() {
  if (!adminNosRemovidos) return;
  if (adminNosRemovidos.secao && !document.getElementById('secaoAdministracao')) {
    adminNosRemovidos.paiSecao.insertBefore(adminNosRemovidos.secao, adminNosRemovidos.proximoSecao);
  }
  if (adminNosRemovidos.view && !document.getElementById('adminView')) {
    adminNosRemovidos.paiView.insertBefore(adminNosRemovidos.view, adminNosRemovidos.proximoView);
  }
  adminNosRemovidos = null;
}

function removerNosAdminDoDom() {
  if (adminNosRemovidos) return;
  var secao = $('#secaoAdministracao');
  var view = $('#adminView');
  adminNosRemovidos = {
    secao: secao,
    paiSecao: secao ? secao.parentNode : null,
    proximoSecao: secao ? secao.nextSibling : null,
    view: view,
    paiView: view ? view.parentNode : null,
    proximoView: view ? view.nextSibling : null
  };
  if (secao) secao.remove();
  if (view) view.remove();
}

function atualizarCabecalhoUsuario() {
  // Zero vazamento: sem papel admin confirmado no /me, o bloco administrativo sai do DOM
  if (esPapelAdminConfirmado()) restaurarNosAdmin();
  else removerNosAdminDoDom();
  document.querySelectorAll('.user-initial').forEach(function (el) { el.textContent = usuarioAtual ? inicialUsuario(usuarioAtual.nome) : '?'; });
  document.querySelectorAll('.user-name-text').forEach(function (el) { el.textContent = usuarioAtual ? (usuarioAtual.nome || '') : ''; });
  document.querySelectorAll('.user-role-text').forEach(function (el) { el.textContent = usuarioAtual ? papelLabel(usuarioAtual.papel) : ''; });
  var nomeConfig = $('#cfgNomeAtual');
  var emailConfig = $('#cfgEmailAtual');
  var nomeInput = $('#cfgNomeCompleto');
  var emailInput = $('#cfgEmail');
  if (usuarioAtual) {
    if (nomeConfig) nomeConfig.textContent = usuarioAtual.nome || '';
    if (emailConfig) emailConfig.textContent = usuarioAtual.email || '';
    if (nomeInput) nomeInput.value = usuarioAtual.nome || '';
    if (emailInput) emailInput.value = usuarioAtual.email || '';
  }
  var secaoAdmin = $('#secaoAdministracao');
  if (secaoAdmin) secaoAdmin.style.display = usuarioAtual && usuarioAtual.papel === 'admin' ? '' : 'none';
}

async function apiRequest(caminho, opcoes) {
  opcoes = opcoes || {};
  var headers = {};
  var token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (opcoes.body) headers['Content-Type'] = 'application/json';
  var resposta = await fetch(caminho, {
    method: opcoes.method || 'GET',
    headers: headers,
    body: opcoes.body ? JSON.stringify(opcoes.body) : undefined
  });
  var corpo = {};
  try { corpo = await resposta.json(); } catch (e) { corpo = {}; }
  if (resposta.status === 401 && opcoes.semEncerrarSessao) {
    var erroLogin = new Error((corpo && corpo.erro) || 'Credenciais inválidas');
    erroLogin.status = 401;
    erroLogin.body = corpo;
    throw erroLogin;
  }
  if (resposta.status === 401) {
    encerrarSessao('Sua sessão expirou. Faça login novamente.');
    var erro401 = new Error('Não autorizado');
    erro401.status = 401;
    throw erro401;
  }
  if (resposta.status === 403 && /desativad/i.test(String(corpo.erro || ''))) {
    encerrarSessao('Sua conta foi desativada. Acesso encerrado.');
    var erro403 = new Error('Conta desativada');
    erro403.status = 403;
    throw erro403;
  }
  if (resposta.status === 403 && String(caminho).indexOf('/api/admin/') === 0) {
    bloquearAcessoAdmin('Acesso negado ao Painel Admin.');
    var erroAdmin = new Error('Acesso negado');
    erroAdmin.status = 403;
    erroAdmin.body = corpo;
    throw erroAdmin;
  }
  return { status: resposta.status, ok: resposta.ok, body: corpo };
}
function mostrarErroAuth(mensagem) {
  var el = $('#authError');
  if (!el) return;
  el.textContent = mensagem || '';
  el.style.display = mensagem ? '' : 'none';
}
function definirCarregandoAuth(carregando) {
  var btn = $('#btnAuthSubmit');
  if (!btn) return;
  btn.disabled = carregando;
  var texto = $('.btn-text', btn);
  var loading = $('.btn-loading', btn);
  if (texto) texto.style.display = carregando ? 'none' : '';
  if (loading) loading.style.display = carregando ? 'inline-flex' : 'none';
}
function alternarModoAuth(modo) {
  var form = $('#authForm');
  var titulo = $('#authTitle');
  var subtitulo = $('#authSubtitle');
  var campoNome = $('#authNomeGroup');
  var btn = $('#btnAuthSubmit');
  var link = $('#authSwitchText');
  if (form) form.setAttribute('data-mode', modo);
  if (titulo) titulo.textContent = modo === 'cadastro' ? 'Criar sua conta' : 'Bem-vindo de volta';
  if (subtitulo) subtitulo.textContent = modo === 'cadastro' ? 'Cadastre-se para organizar suas tarefas.' : 'Entre para continuar no seu quadro.';
  if (campoNome) campoNome.style.display = modo === 'cadastro' ? '' : 'none';
  if (btn) {
    var t = $('.btn-text', btn);
    if (t) t.textContent = modo === 'cadastro' ? 'Criar conta' : 'Entrar';
  }
  if (link) link.innerHTML = modo === 'cadastro'
    ? 'Já tem uma conta? <button type="button" class="link-button" data-auth-mode="login">Entrar</button>'
    : 'Ainda não tem conta? <button type="button" class="link-button" data-auth-mode="cadastro">Criar conta</button>';
  mostrarErroAuth('');
}

async function aoSubmeterAuth(evento) {
  evento.preventDefault();
  var form = $('#authForm');
  var modo = form && form.getAttribute('data-mode') === 'cadastro' ? 'cadastro' : 'login';
  var nomeEl = $('#authNome');
  var nome = nomeEl ? nomeEl.value.trim() : '';
  var email = $('#authEmail').value.trim();
  var senha = $('#authSenha').value;
  if (modo === 'cadastro' && !nome) { mostrarErroAuth('Informe seu nome.'); return; }
  if (!email || !senha) { mostrarErroAuth('Informe e-mail e senha.'); return; }
  definirCarregandoAuth(true);
  mostrarErroAuth('');
  try {
    var caminho = modo === 'cadastro' ? '/api/auth/cadastro' : '/api/auth/login';
    var dados = modo === 'cadastro' ? { nome: nome, email: email, senha: senha } : { email: email, senha: senha };
    var resultado = await apiRequest(caminho, { method: 'POST', body: dados, semEncerrarSessao: true });
    if (!resultado.ok || !resultado.body.token) {
      var msg = (resultado.body.erros && resultado.body.erros.join('. ')) || resultado.body.erro || 'Não foi possível concluir. Tente novamente.';
      mostrarErroAuth(msg);
      return;
    }
    salvarSessao(resultado.body.token, resultado.body.usuario);
    usuarioAtual = resultado.body.usuario;
    await iniciarAreaLogada();
    mostrarToast(modo === 'cadastro' ? 'Conta criada com sucesso!' : 'Login realizado com sucesso!', 'success');
  } catch (erro) {
    if (erro.status === 401) {
      mostrarErroAuth((erro.body && erro.body.erro) || erro.message || 'Credenciais inválidas. Verifique e-mail e senha.');
    } else if (erro.status !== 403) {
      mostrarErroAuth(erro.message || 'Erro de conexão. Tente novamente.');
    }
  } finally {
    definirCarregandoAuth(false);
  }
}

async function validarSessaoInicial() {
  var token = getToken();
  if (!token) { exibirTela('auth'); return false; }
  usuarioAtual = usuarioSalvo();
  try {
    var resultado = await apiRequest('/api/auth/me');
    if (!resultado.ok || !resultado.body.usuario) { exibirTela('auth'); return false; }
    usuarioAtual = resultado.body.usuario;
    salvarSessao(token, usuarioAtual);
    await iniciarAreaLogada();
    return true;
  } catch (erro) {
    exibirTela('auth');
    return false;
  }
}

async function iniciarAreaLogada() {
  atualizarCabecalhoUsuario();
  aplicarModoSidebar(false);
  exibirTela('board');
  montarColunas();
  montarBarraFiltros();
  aplicarAcoesCards();
  iniciarHeartbeatPresenca();
  await carregarTarefas(true);
}

async function salvarPerfil(dados) {
  return apiRequest('/api/auth/perfil', { method: 'PUT', body: dados });
}
function aplicarUsuarioAtualizado(resultado) {
  if (resultado && resultado.body && resultado.body.usuario) {
    usuarioAtual = resultado.body.usuario;
    if (resultado.body.token) salvarSessao(resultado.body.token, usuarioAtual);
    atualizarCabecalhoUsuario();
  }
}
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

/* Filtros locais: busca, prioridade, categoria, status, intervalo de prazos e atrasadas */
function tarefaPassaNosFiltros(tarefa) {
  if (filtros.somenteAtrasadas && !isAtrasada(tarefa)) return false;
  if (filtros.status && tarefa.status !== filtros.status) return false;
  if (filtros.prioridade && (tarefa.prioridade || 'media') !== filtros.prioridade) return false;
  if (filtros.categoria && normalizarTexto(tarefa.categoria) !== normalizarTexto(filtros.categoria)) return false;
  var prazo = prazoISO(tarefa);
  if (filtros.dataInicio && (!prazo || prazo < filtros.dataInicio)) return false;
  if (filtros.dataFim && (!prazo || prazo > filtros.dataFim)) return false;
  if (filtros.busca) {
    var texto = normalizarTexto(tarefa.titulo + ' ' + (tarefa.descricao || '') + ' ' + (tarefa.categoria || ''));
    if (texto.indexOf(normalizarTexto(filtros.busca)) === -1) return false;
  }
  return true;
}

function montarQueryFiltrosBackend() {
  var partes = [];
  if (filtros.status) partes.push('status=' + encodeURIComponent(filtros.status));
  if (filtros.prioridade) partes.push('prioridade=' + encodeURIComponent(filtros.prioridade));
  if (filtros.categoria) partes.push('categoria=' + encodeURIComponent(filtros.categoria));
  if (filtros.busca) partes.push('busca=' + encodeURIComponent(filtros.busca));
  if (filtros.dataInicio) partes.push('data_inicio=' + encodeURIComponent(filtros.dataInicio));
  if (filtros.dataFim) partes.push('data_fim=' + encodeURIComponent(filtros.dataFim));
  return partes.length ? '?' + partes.join('&') : '';
}

function atualizarContadorFiltros() {
  var el = $('#filtroContador');
  if (!el) return;
  var ativos = 0;
  if (filtros.busca) ativos++;
  if (filtros.status) ativos++;
  if (filtros.prioridade) ativos++;
  if (filtros.categoria) ativos++;
  if (filtros.dataInicio || filtros.dataFim) ativos++;
  if (filtros.somenteAtrasadas) ativos++;
  el.textContent = ativos ? (tarefas.length + ' tarefa(s) exibida(s) · ' + ativos + ' filtro(s) ativo(s)') : (tarefas.length + ' tarefa(s) exibida(s)');
}

function aplicarFiltrosLocais() {
  var filtradas = todasTarefas.filter(tarefaPassaNosFiltros);
  tarefas = filtradas;
  renderizar();
}

function agendarCarregamentoComFiltros() {
  if (agendarCarregamentoComFiltros._timer) clearTimeout(agendarCarregamentoComFiltros._timer);
  agendarCarregamentoComFiltros._timer = setTimeout(function () { carregarTarefas(false); }, 250);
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

function atualizarContagemColuna(status) {
  var colunaEl = $('.kanban-column[data-status="' + status + '"]');
  if (!colunaEl) return;
  var container = $('.column-body', colunaEl);
  if (!container) return;
  var quantidade = container.querySelectorAll('.task-card').length;
  var contador = $('.column-count', colunaEl);
  if (contador) contador.textContent = quantidade;
  var vazio = $('.empty-state', container);
  if (quantidade === 0 && !vazio) {
    vazio = document.createElement('div');
    vazio.className = 'empty-state';
    vazio.innerHTML = ICON_VAZIO + '<span>Nenhuma tarefa</span>';
    container.appendChild(vazio);
  } else if (quantidade > 0 && vazio) {
    vazio.remove();
  }
}

function renderizarMovimentoTarefa(tarefa, statusAnterior) {
  var cards = document.querySelectorAll('.task-card');
  var cardAtual = null;
  cards.forEach(function (card) {
    if (String(card.getAttribute('data-id')) === String(tarefa.id)) cardAtual = card;
  });
  if (cardAtual && cardAtual.parentNode) cardAtual.parentNode.removeChild(cardAtual);

  tarefas = todasTarefas.filter(tarefaPassaNosFiltros);
  if (tarefaPassaNosFiltros(tarefa)) {
    var colunaDestino = $('.kanban-column[data-status="' + tarefa.status + '"]');
    var containerDestino = colunaDestino && $('.column-body', colunaDestino);
    if (containerDestino) containerDestino.appendChild(criarCard(tarefa));
  }

  atualizarContagemColuna(statusAnterior);
  atualizarContagemColuna(tarefa.status);
  atualizarEstatisticas();
  atualizarContadorFiltros();
  aplicarDragAndDrop();
}

/*__NEXT4__*/
/* ---------- API ---------- */
function sincronizarListasLocais() {
  tarefas = todasTarefas.filter(tarefaPassaNosFiltros);
  renderizar();
  popularCategorias();
  atualizarContadorFiltros();
}

async function carregarTarefas(mostrarCarregando) {
  var sequencia = ++carregamentoSeq;
  if (mostrarCarregando !== false) mostrarLoading(true);
  try {
    var resultado = await apiRequest(API_URL + montarQueryFiltrosBackend());
    if (sequencia !== carregamentoSeq) return;
    if (!resultado.ok) throw new Error('Erro ao carregar tarefas (HTTP ' + resultado.status + ')');
    todasTarefas = Array.isArray(resultado.body) ? resultado.body : [];
    sincronizarListasLocais();
  } catch (erro) {
    if (sequencia !== carregamentoSeq) return;
    if (erro.status === 401 || erro.status === 403) return;
    console.error(erro);
    mostrarToast('Não foi possível carregar as tarefas. Tente novamente.', 'error');
  } finally {
    if (sequencia === carregamentoSeq && mostrarCarregando !== false) mostrarLoading(false);
  }
}

async function criarTarefa(dados) {
  var resultado = await apiRequest(API_URL, { method: 'POST', body: dados });
  if (!resultado.ok) {
    var msgCriar = (resultado.body.erros && resultado.body.erros.join('. ')) || resultado.body.erro || 'Erro ao criar a tarefa.';
    throw new Error(msgCriar);
  }
  var corpo = resultado.body;
  todasTarefas.push(corpo);
  sincronizarListasLocais();
  return corpo;
}

async function atualizarTarefa(id, dados, opcoes) {
  var resultado = await apiRequest(API_URL + '/' + id, { method: 'PUT', body: dados });
  if (!resultado.ok) {
    var msgAtualizar = (resultado.body.erros && resultado.body.erros.join('. ')) || resultado.body.erro || 'Erro ao atualizar a tarefa.';
    var erroAtualizar = new Error(msgAtualizar);
    erroAtualizar.status = resultado.status;
    if (resultado.status === 404) await carregarTarefas(false);
    throw erroAtualizar;
  }
  var corpo = resultado.body;
  var achouCompleta = false;
  for (var i = 0; i < todasTarefas.length; i++) {
    if (String(todasTarefas[i].id) === String(id)) {
      var statusAtual = todasTarefas[i].status;
      Object.assign(todasTarefas[i], corpo);
      if (opcoes && opcoes.preservarStatus) todasTarefas[i].status = statusAtual;
      achouCompleta = true;
      break;
    }
  }
  if (!achouCompleta) todasTarefas.push(corpo);
  if (!opcoes || opcoes.atualizarTela !== false) sincronizarListasLocais();
  return corpo;
}

/* PUT com a tarefa completa, alterando apenas o status */
async function mudarStatus(id, novoStatus, silencioso) {
  var tarefa = buscarTarefa(id);
  if (!tarefa) return;
  var anterior = tarefa.status;
  if (anterior === novoStatus) return;
  tarefa.status = novoStatus;
  renderizarMovimentoTarefa(tarefa, anterior);
  var dadosAtualizacao = montarPayload(tarefa);
  var estado = statusUpdateStates[id];
  if (!estado) {
    estado = { promessa: Promise.resolve(), pendentes: 0, statusConfirmado: anterior };
    statusUpdateStates[id] = estado;
  }
  estado.pendentes++;
  var operacao = estado.promessa.catch(function () {}).then(function () {
    return atualizarTarefa(id, dadosAtualizacao, { atualizarTela: false, preservarStatus: true });
  }).then(function (resultado) {
    estado.statusConfirmado = novoStatus;
    return resultado;
  });
  estado.promessa = operacao;
  try {
    await operacao;
    if (estado.promessa === operacao && !silencioso) {
      mostrarToast('Tarefa movida para "' + (STATUS_LABELS[novoStatus] || novoStatus) + '".', 'success');
    }
  } catch (erro) {
    console.error(erro);
    if (estado.promessa !== operacao) return;
    if (erro.status === 404) {
      mostrarToast('A tarefa não está mais disponível. O quadro foi atualizado.', 'warning');
      return;
    }
    tarefa.status = estado.statusConfirmado;
    sincronizarListasLocais();
    mostrarToast(erro.message || 'Não foi possível salvar a mudança de status.', 'error');
  } finally {
    estado.pendentes--;
    if (estado.pendentes === 0 && estado.promessa === operacao) delete statusUpdateStates[id];
  }
}

async function excluirTarefa(id) {
  var resultado = await apiRequest(API_URL + '/' + id, { method: 'DELETE' });
  if (!resultado.ok) {
    var erroExcluir = new Error(resultado.body.erro || 'Erro ao excluir a tarefa.');
    erroExcluir.status = resultado.status;
    if (resultado.status === 404) await carregarTarefas(false);
    throw erroExcluir;
  }
  todasTarefas = todasTarefas.filter(function (t) { return String(t.id) !== String(id); });
  sincronizarListasLocais();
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
  var historicoSection = $('#modalHistorico');
  var historicoLista = $('#historicoLista');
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
    // Mostrar e carregar histórico apenas no modo edição
    if (historicoSection) historicoSection.style.display = '';
    if (historicoLista) {
      historicoLista.innerHTML = '<div class="historico-vazio">Carregando histórico...</div>';
      carregarHistoricoTarefa(tarefa.id, historicoLista);
    }
  } else {
    $('#prioridade').value = 'media';
    $('#status').value = 'a_fazer';
    if (historicoSection) historicoSection.style.display = 'none';
  }
  $('#modalTitle').textContent = modo === 'editar' ? 'Editar Tarefa' : 'Nova Tarefa';
  definirCarregandoSalvar(false);
  overlay.classList.add('open');
  setTimeout(function () { var t = $('#titulo'); if (t) t.focus(); }, 50);
}

async function carregarHistoricoTarefa(taskId, container) {
  try {
    var resultado = await apiRequest('/api/tarefas/' + taskId + '/historico');
    if (!resultado.ok) {
      throw new Error('Erro ao carregar histórico (HTTP ' + resultado.status + ')');
    }
    var historico = resultado.body;
    if (!historico || historico.length === 0) {
      container.innerHTML = '<div class="historico-vazio">Nenhuma movimentação registrada.</div>';
      return;
    }
    container.innerHTML = historico.map(function (item) {
      var actionLabel = formatarAcaoHistorico(item.action);
      var actionClass = 'historico-acao-' + (item.action || '').toLowerCase();
      var dataFormatada = formatarDataHora(item.created_at);
      var usuarioNome = item.usuario_nome || 'Usuário desconhecido';
      
      var html = '<div class="historico-item">';
      html += '<div class="historico-item-header">';
      html += '<span class="historico-acao ' + actionClass + '">' + escapeHTML(actionLabel) + '</span>';
      html += '<span class="historico-usuario">' + escapeHTML(usuarioNome) + '</span>';
      html += '<span class="historico-data">' + escapeHTML(dataFormatada) + '</span>';
      html += '</div>';
      
      // Mostrar detalhes da mudança se houver campo/valor
      if (item.field && (item.old_value !== null || item.new_value !== null)) {
        html += '<div class="historico-detalhes">';
        html += '<span class="historico-campo">Campo</span>';
        html += '<span class="historico-campo">Valor</span>';
        html += '<span class="historico-campo">' + escapeHTML(formatarCampo(item.field)) + '</span>';
        if (item.old_value !== null && item.old_value !== '') {
          html += '<span class="historico-valor antigo">' + escapeHTML(item.old_value) + '</span>';
        } else {
          html += '<span class="historico-valor antigo">—</span>';
        }
        if (item.new_value !== null && item.new_value !== '') {
          html += '<span class="historico-campo"></span>';
          html += '<span class="historico-valor novo">' + escapeHTML(item.new_value) + '</span>';
        } else {
          html += '<span class="historico-campo"></span>';
          html += '<span class="historico-valor novo">—</span>';
        }
        html += '</div>';
      }
      
      // Para ação de criação, mostrar o objeto completo
      if (item.action === 'criacao' && item.new_value) {
        try {
          var dados = JSON.parse(item.new_value);
          html += '<div class="historico-detalhes">';
          for (var key in dados) {
            if (dados[key] !== null && dados[key] !== undefined && dados[key] !== '') {
              html += '<span class="historico-campo">' + escapeHTML(formatarCampo(key)) + '</span>';
              html += '<span class="historico-valor novo">' + escapeHTML(String(dados[key])) + '</span>';
            }
          }
          html += '</div>';
        } catch (e) {
          // Ignorar erro de parsing
        }
      }
      
      html += '</div>';
      return html;
    }).join('');
  } catch (erro) {
    console.error('Erro ao carregar histórico:', erro);
    container.innerHTML = '<div class="historico-vazio">Erro ao carregar histórico.</div>';
  }
}

function formatarAcaoHistorico(action) {
  var map = {
    'criacao': 'Criação',
    'mudanca_status': 'Mudança de Status',
    'mudanca_prioridade': 'Mudança de Prioridade',
    'mudanca_prazo': 'Mudança de Prazo'
  };
  return map[action] || action;
}

function formatarCampo(campo) {
  var map = {
    'titulo': 'Título',
    'descricao': 'Descrição',
    'prazo': 'Prazo',
    'prioridade': 'Prioridade',
    'categoria': 'Categoria',
    'status': 'Status'
  };
  return map[campo] || campo;
}

function formatarDataHora(isoString) {
  if (!isoString) return '';
  var d = new Date(isoString);
  var dia = String(d.getDate()).padStart(2, '0');
  var mes = String(d.getMonth() + 1).padStart(2, '0');
  var ano = d.getFullYear();
  var hora = String(d.getHours()).padStart(2, '0');
  var min = String(d.getMinutes()).padStart(2, '0');
  return dia + '/' + mes + '/' + ano + ' ' + hora + ':' + min;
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
    if (erro.status === 404) {
      fecharModal();
      mostrarToast('A tarefa não está mais disponível. O quadro foi atualizado.', 'warning');
      return;
    }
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
            if (erro.status === 404) {
              mostrarToast('A tarefa já não estava disponível. O quadro foi atualizado.', 'warning');
              return;
            }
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
/* ---------- Barra de pesquisa e filtros ---------- */
function montarBarraFiltros() {
  if ($('#barraFiltros')) return;
  var boardView = $('#boardView');
  if (!boardView) return;

  var barra = document.createElement('div');
  barra.id = 'barraFiltros';
  barra.className = 'filters-bar';
  barra.innerHTML =
    '<div class="bf-busca">' + ICON_BUSCA +
    '<input type="search" id="filtroBusca" placeholder="Pesquisar por título, descrição ou categoria..." aria-label="Pesquisar tarefas">' +
    '</div>' +
    '<div class="bf-field"><label for="filtroStatus">Status</label>' +
    '<select id="filtroStatus" aria-label="Filtrar por status">' +
    '<option value="">Todos os status</option>' +
    '<option value="a_fazer">A Fazer</option>' +
    '<option value="em_desenvolvimento">Em Desenvolvimento</option>' +
    '<option value="em_revisao">Em Revisão</option>' +
    '<option value="concluido">Concluído</option>' +
    '</select></div>' +
    '<div class="bf-field"><label for="filtroPrioridade">Prioridade</label>' +
    '<select id="filtroPrioridade" aria-label="Filtrar por prioridade">' +
    '<option value="">Todas as prioridades</option>' +
    '<option value="baixa">Baixa</option>' +
    '<option value="media">Média</option>' +
    '<option value="alta">Alta</option>' +
    '<option value="urgente">Urgente</option>' +
    '</select></div>' +
    '<div class="bf-field"><label for="filtroCategoria">Categoria</label>' +
    '<select id="filtroCategoria" aria-label="Filtrar por categoria">' +
    '<option value="">Todas as categorias</option>' +
    '</select></div>' +
    '<div class="bf-field bf-datas"><span class="bf-label">Intervalo de datas</span>' +
    '<div class="bf-datas-inputs">' +
    '<input type="date" id="filtroDataInicio" aria-label="Data inicial">' +
    '<span aria-hidden="true">–</span>' +
    '<input type="date" id="filtroDataFim" aria-label="Data final">' +
    '</div></div>' +
    '<label class="bf-check"><input type="checkbox" id="filtroAtrasadas"> Somente atrasadas</label>' +
    '<button type="button" class="btn btn-secondary bf-limpar" id="filtroLimpar">Limpar filtros</button>' +
    '<p class="bf-contador" id="filtroContador" aria-live="polite"></p>';

  boardView.insertBefore(barra, $('#kanbanBoard'));

  $('#filtroBusca').addEventListener('input', function () {
    filtros.busca = this.value;
    agendarCarregamentoComFiltros();
  });
  $('#filtroStatus').addEventListener('change', function () {
    filtros.status = this.value || '';
    agendarCarregamentoComFiltros();
  });
  $('#filtroPrioridade').addEventListener('change', function () {
    filtros.prioridade = this.value || '';
    agendarCarregamentoComFiltros();
  });
  $('#filtroCategoria').addEventListener('change', function () {
    filtros.categoria = this.value || '';
    agendarCarregamentoComFiltros();
  });
  $('#filtroDataInicio').addEventListener('change', function () {
    filtros.dataInicio = this.value || '';
    agendarCarregamentoComFiltros();
  });
  $('#filtroDataFim').addEventListener('change', function () {
    filtros.dataFim = this.value || '';
    agendarCarregamentoComFiltros();
  });
  $('#filtroAtrasadas').addEventListener('change', function () {
    filtros.somenteAtrasadas = this.checked;
    aplicarFiltrosLocais();
  });
  $('#filtroLimpar').addEventListener('click', function () {
    filtros = { busca: '', prioridade: '', categoria: '', status: '', dataInicio: '', dataFim: '', somenteAtrasadas: false };
    $('#filtroBusca').value = '';
    $('#filtroStatus').value = '';
    $('#filtroPrioridade').value = '';
    $('#filtroCategoria').value = '';
    $('#filtroDataInicio').value = '';
    $('#filtroDataFim').value = '';
    $('#filtroAtrasadas').checked = false;
    carregarTarefas(false);
  });
}

function popularCategorias() {
  var select = $('#filtroCategoria');
  var datalist = $('#categoriasList');
  var lista = categoriasConhecidas.slice();
  todasTarefas.forEach(function (t) {
    var cat = (t.categoria || '').trim();
    if (cat && lista.indexOf(cat) === -1) lista.push(cat);
  });
  lista.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
  categoriasConhecidas = lista.slice();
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
/* ---------- Navegação e Configurações ---------- */
function abrirBoard() {
  atualizarCabecalhoUsuario();
  exibirTela('board');
}
function abrirConfiguracoes() {
  atualizarCabecalhoUsuario();
  exibirTela('config');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function abrirDashboard() {
  atualizarCabecalhoUsuario();
  exibirTela('dashboard');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  carregarDashboard();
}


async function salvarConta(evento) {
  evento.preventDefault();
  var nome = $('#cfgNomeCompleto').value.trim();
  var email = $('#cfgEmail').value.trim();
  if (!nome || !email) { mostrarToast('Nome e e-mail são obrigatórios.', 'warning'); return; }
  try {
    var resultado = await salvarPerfil({ nome: nome, email: email });
    if (!resultado.ok) {
      mostrarToast(resultado.body.erro || 'Não foi possível salvar a conta.', 'error');
      return;
    }
    aplicarUsuarioAtualizado(resultado);
    mostrarToast('Conta atualizada com sucesso!', 'success');
  } catch (erro) {
    if (erro.status !== 401 && erro.status !== 403) mostrarToast('Erro ao salvar a conta.', 'error');
  }
}

async function salvarSenha(evento) {
  evento.preventDefault();
  var nova = $('#cfgNovaSenha').value;
  var confirmar = $('#cfgConfirmarSenha').value;
  if (!nova || nova.length < 6) { mostrarToast('A nova senha deve ter pelo menos 6 caracteres.', 'warning'); return; }
  if (nova !== confirmar) { mostrarToast('As senhas não conferem.', 'warning'); return; }
  try {
    var resultado = await salvarPerfil({ senha: nova });
    if (!resultado.ok) {
      mostrarToast(resultado.body.erro || 'Não foi possível trocar a senha.', 'error');
      return;
    }
    aplicarUsuarioAtualizado(resultado);
    $('#cfgNovaSenha').value = '';
    $('#cfgConfirmarSenha').value = '';
    mostrarToast('Senha trocada com sucesso!', 'success');
  } catch (erro) {
    if (erro.status !== 401 && erro.status !== 403) mostrarToast('Erro ao trocar a senha.', 'error');
  }
}

function sairDaConta() {
  encerrarSessao('Você saiu da conta.');
  var form = $('#authForm');
  if (form) form.reset();
}
/* ---------- Painel Admin (Fatia 2) ---------- */
var ADMIN_ABAS = ['dashboard', 'usuarios', 'ao-vivo', 'ultimas-acoes', 'bugs'];

function aplicarVisibilidadeAdmin() {
  if (!esPapelAdminConfirmado()) return;
  restaurarNosAdmin();
  var secao = $('#secaoAdministracao');
  if (secao) secao.style.display = '';
  var adminView = $('#adminView');
  if (adminView) adminView.style.display = 'none';
}

async function revalidarAdmin() {
  var resultado = await apiRequest('/api/auth/me');
  if (resultado.ok && resultado.body && resultado.body.usuario) {
    usuarioAtual = resultado.body.usuario;
    var tokenAtual = getToken();
    if (tokenAtual) salvarSessao(tokenAtual, usuarioAtual);
    atualizarCabecalhoUsuario();
    return esPapelAdminConfirmado();
  }
  return false;
}

async function abrirAdmin() {
  if (!esPapelAdminConfirmado()) {
    bloquearAcessoAdmin('Acesso negado. Apenas administradores.');
    return;
  }
  // Tenta revalidar com o servidor, mas não bloqueia se falhar (ex: problemas de rede)
  // A validação real de permissão acontece nas chamadas de API administrativas
  try {
    await revalidarAdmin();
  } catch (erro) {
    // Ignora erros de revalidação (ex: 401, rede) - o servidor vai bloquear nas chamadas reais
    console.warn('Revalidação de admin falhou, prosseguindo com validação local:', erro.message);
  }
  aplicarVisibilidadeAdmin();
  adminAbaAtiva = 'dashboard';
  exibirTela('admin');
  aplicarAbaAdmin('dashboard');
  await carregarAdmin();
}

var ADMIN_TITULOS = {
  dashboard: 'Dashboard Geral', usuarios: 'Usuários Ativos',
  'ao-vivo': 'Atividade ao Vivo', 'ultimas-acoes': 'Últimas Ações', bugs: 'Bugs & Erros'
};
var ADMIN_ROTULOS_ABA = {
  dashboard: 'Painel Admin · Dashboard Geral', usuarios: 'Painel Admin · Usuários Ativos',
  'ao-vivo': 'Painel Admin · Atividade ao Vivo', 'ultimas-acoes': 'Painel Admin · Últimas Ações',
  bugs: 'Painel Admin · Bugs & Erros'
};

function aplicarAbaAdmin(aba) {
  adminAbaAtiva = ADMIN_ABAS.indexOf(aba) > -1 ? aba : 'dashboard';
  document.querySelectorAll('.admin-tab-btn').forEach(function (btn) {
    var alvo = btn.getAttribute('data-admin-tab');
    var ativo = alvo === adminAbaAtiva;
    btn.classList.toggle('active', ativo);
    btn.setAttribute('aria-selected', ativo ? 'true' : 'false');
  });
  document.querySelectorAll('.admin-tab-panel').forEach(function (painel) {
    var alvo = painel.getAttribute('data-admin-panel');
    painel.style.display = alvo === adminAbaAtiva ? '' : 'none';
  });
  var titulo = $('#pageTitle');
  if (titulo) titulo.textContent = ADMIN_TITULOS[adminAbaAtiva] || 'Painel Admin';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  enviarPresenca(ADMIN_ROTULOS_ABA[adminAbaAtiva] || 'Painel Admin');
  if (adminAbaAtiva === 'ao-vivo') {
    iniciarAoVivo();
    carregarAoVivo();
  } else {
    pararAoVivo();
  }
  if (adminAbaAtiva === 'ultimas-acoes') carregarUltimasAcoes();
  if (adminAbaAtiva === 'bugs') carregarBugs();
  if ((adminAbaAtiva === 'dashboard' || adminAbaAtiva === 'usuarios') && esPapelAdminConfirmado()) {
    carregarAdmin();
  }
}

function parseDataLog(valor) {
  if (!valor) return null;
  var d = new Date(valor);
  return isNaN(d.getTime()) ? null : d;
}
function horaLog(valor) {
  var d = parseDataLog(valor);
  if (!d) return '--:--';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function horaCompletaLog(valor) {
  var d = parseDataLog(valor);
  if (!d) return '—';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
}
function dataHoraLog(valor) {
  var d = parseDataLog(valor);
  if (!d) return '—';
  var dia = String(d.getDate()).padStart(2, '0');
  var mes = String(d.getMonth() + 1).padStart(2, '0');
  return dia + '/' + mes + '/' + d.getFullYear() + ' ' + horaCompletaLog(valor);
}
function diaLog(valor) {
  var d = parseDataLog(valor);
  if (!d) return 'Sem data';
  var hoje = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  var base = new Date();
  base.setHours(0, 0, 0, 0);
  var diffDias = Math.round((hoje - base) / 86400000);
  var dia = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  if (diffDias === 0) return 'Hoje · ' + dia;
  if (diffDias === -1) return 'Ontem · ' + dia;
  return dia;
}
function tempoDesdeTexto(segundos) {
  if (segundos === null || segundos === undefined) return '—';
  var s = Math.max(0, Number(segundos) || 0);
  if (s < 5) return 'agora';
  if (s < 60) return s + 's atrás';
  var m = Math.floor(s / 60);
  if (m < 60) return m + 'm atrás';
  var h = Math.floor(m / 60);
  if (h < 24) return h + 'h atrás';
  return Math.floor(h / 24) + 'd atrás';
}
function parseDetalhesLog(log) {
  if (!log || !log.detalhes) return {};
  if (typeof log.detalhes === 'object') return log.detalhes;
  try { return JSON.parse(log.detalhes) || {}; } catch (e) { return {}; }
}
function iconeAcaoLog(log) {
  var d = String((log && log.descricao) || '').toLowerCase();
  if (d.indexOf('moveu') > -1) return { rotulo: 'Mover', cls: 'acao-mover' };
  if (d.indexOf('exclui') > -1 || d.indexOf('excluiu') > -1) return { rotulo: 'Excluir', cls: 'acao-excluir' };
  if (d.indexOf('editou') > -1 || d.indexOf('atualizou') > -1) return { rotulo: 'Editar', cls: 'acao-editar' };
  if (d.indexOf('criou') > -1 || d.indexOf('fez login') > -1) return { rotulo: 'Criar', cls: 'acao-criar' };
  if (d.indexOf('ativou') > -1 || d.indexOf('desativou') > -1 || d.indexOf('alterou o papel') > -1) return { rotulo: 'Admin', cls: 'acao-admin' };
  if (log && log.tipo === 'erro') return { rotulo: 'Erro', cls: 'acao-erro' };
  return { rotulo: 'Ação', cls: 'acao-geral' };
}
function sincronizarHeartbeatAoVivo(tela) {
  if (tela !== 'admin' || adminAbaAtiva !== 'ao-vivo') pararAoVivo();
}

function formatarLinhaConsole(log) {
  var hora = horaCompletaLog(log.criado_em);
  var nome = log.usuario_nome || log.usuario_email || 'Sistema';
  var detalhe = parseDetalhesLog(log);
  var tarefa = detalhe.tarefa || detalhe;
  var extra = '';
  if (tarefa && tarefa.prioridade) extra += ' — Prioridade: ' + (PRIORIDADE_LABELS[tarefa.prioridade] || tarefa.prioridade);
  if (tarefa && tarefa.prazo) extra += ' | Prazo: ' + formatarData(tarefa.prazo);
  if (detalhe.rota) extra += ' | ' + detalhe.rota;
  var tipoCls = log.tipo === 'erro' ? 'log-erro' : 'log-acao';
  return '<div class="live-console-line"><span class="log-hora ' + tipoCls + '">[' + hora + ']</span> <strong>' +
    escapeHTML(nome) + '</strong> — ' + escapeHTML(log.descricao || '') + escapeHTML(extra) + '</div>';
}

async function carregarAoVivo() {
  if (aoVivoCarregando || !esPapelAdminConfirmado()) return;
  aoVivoCarregando = true;
  try {
    var resultado = await apiRequest('/api/admin/ao-vivo');
    if (!resultado.ok) throw new Error((resultado.body && resultado.body.erro) || 'Erro ao carregar ao vivo.');
    var usuarios = Array.isArray(resultado.body.usuarios) ? resultado.body.usuarios : [];
    var logs = Array.isArray(resultado.body.logs_recentes) ? resultado.body.logs_recentes : [];
    var tbody = $('#tabelaAoVivoUsuarios');
    if (tbody) {
      tbody.innerHTML = '';
      usuarios.forEach(function (u) {
        var tr = document.createElement('tr');
        tr.innerHTML =
          '<td><div class="admin-user-cell"><span class="avatar avatar-sm">' + escapeHTML(inicialUsuario(u.nome)) + '</span><strong>' + escapeHTML(u.nome || '') + '</strong></div></td>' +
          '<td>' + escapeHTML(u.email || '') + '</td>' +
          '<td>' + escapeHTML(u.aba_atual || '—') + '</td>' +
          '<td>' + escapeHTML(tempoDesdeTexto(u.segundos_desde_ultima_atividade)) + '</td>' +
          '<td>' + escapeHTML(String(u.req_por_minuto || 0)) + ' req/min</td>';
        tbody.appendChild(tr);
      });
      if (!usuarios.length) tbody.innerHTML = '<tr><td colspan="5" class="admin-empty">Nenhum usuário encontrado.</td></tr>';
    }
    var consoleEl = $('#consoleAoVivo');
    if (consoleEl) {
      consoleEl.innerHTML = logs.length ? logs.map(formatarLinhaConsole).join('') : '<div class="live-console-line log-vazio">Nenhum evento recente.</div>';
      consoleEl.scrollTop = 0;
    }
    var contador = $('#liveConsoleContador');
    if (contador) contador.textContent = logs.length + ' evento(s)';
    var atualizado = $('#liveAtualizadoEm');
    if (atualizado) atualizado.textContent = 'Atualizado às ' + horaCompletaLog(new Date().toISOString()) + ' · a cada 5 segundos';
  } catch (erro) {
    if (erro.status === 401 || erro.status === 403) return;
    console.error(erro);
  } finally {
    aoVivoCarregando = false;
  }
}

function iniciarAoVivo() {
  if (aoVivoTimer) return;
  aoVivoTimer = setInterval(function () { carregarAoVivo(); }, 5000);
}

function pararAoVivo() {
  if (aoVivoTimer) { clearInterval(aoVivoTimer); aoVivoTimer = null; }
}

async function carregarUltimasAcoes() {
  if (ultimasAcoesCarregando || !esPapelAdminConfirmado()) return;
  ultimasAcoesCarregando = true;
  try {
    var buscaEl = $('#filtroAcoesBusca');
    var periodoEl = $('#filtroAcoesPeriodo');
    var busca = buscaEl ? buscaEl.value.trim() : '';
    var periodo = periodoEl && periodoEl.value ? periodoEl.value : 'semana';
    var partes = ['periodo=' + encodeURIComponent(periodo)];
    if (busca) partes.push('busca=' + encodeURIComponent(busca));
    var resultado = await apiRequest('/api/admin/ultimas-acoes?' + partes.join('&'));
    if (!resultado.ok) throw new Error((resultado.body && resultado.body.erro) || 'Erro ao carregar últimas ações.');
    renderizarUltimasAcoes(Array.isArray(resultado.body) ? resultado.body : []);
  } catch (erro) {
    if (erro.status === 401 || erro.status === 403) return;
    console.error(erro);
    var listaEl = $('#listaUltimasAcoes');
    if (listaEl) listaEl.innerHTML = '<div class="admin-empty">Não foi possível carregar as últimas ações.</div>';
  } finally {
    ultimasAcoesCarregando = false;
  }
}

function renderizarUltimasAcoes(logs) {
  var container = $('#listaUltimasAcoes');
  if (!container) return;
  var grupos = {};
  var ordem = [];
  logs.forEach(function (log) {
    var chave = String(log.usuario_id || log.usuario_email || log.usuario_nome || 'sistema');
    if (!grupos[chave]) {
      grupos[chave] = { nome: log.usuario_nome || 'Sistema', email: log.usuario_email || '', dias: {}, ordemDias: [], total: 0 };
      ordem.push(chave);
    }
    var dia = diaLog(log.criado_em);
    if (!grupos[chave].dias[dia]) {
      grupos[chave].dias[dia] = [];
      grupos[chave].ordemDias.push(dia);
    }
    grupos[chave].dias[dia].push(log);
    grupos[chave].total++;
  });
  container.innerHTML = '';
  ordem.forEach(function (chave) {
    var grupo = grupos[chave];
    var card = document.createElement('div');
    card.className = 'acao-user-card';
    var html = '<div class="acao-user-head"><span class="avatar avatar-sm">' + escapeHTML(inicialUsuario(grupo.nome)) + '</span>' +
      '<span><strong>' + escapeHTML(grupo.nome) + '</strong>' + (grupo.email ? '<br><small>' + escapeHTML(grupo.email) + '</small>' : '') + '</span>' +
      '<span class="acao-user-total">' + grupo.total + ' ação(ões)</span></div>';
    grupo.ordemDias.forEach(function (dia) {
      html += '<div class="acao-day-label">' + escapeHTML(dia) + '</div>';
      grupo.dias[dia].forEach(function (log) {
        var icone = iconeAcaoLog(log);
        html += '<div class="acao-item"><span class="acao-hora">' + escapeHTML(horaLog(log.criado_em)) + '</span>' +
          '<span class="acao-dot ' + icone.cls + '" title="' + escapeHTML(icone.rotulo) + '"></span>' +
          '<span class="acao-descricao">' + escapeHTML(log.descricao || '') + '</span></div>';
      });
    });
    card.innerHTML = html;
    container.appendChild(card);
  });
  if (!logs.length) container.innerHTML = '<div class="admin-empty">Nenhuma ação encontrada para os filtros selecionados.</div>';
  var contador = $('#contadorAcoes');
  if (contador) contador.textContent = logs.length + ' ação(ões) encontrada(s)';
}

function severidadeBug(log) {
  var d = String((log && log.descricao) || '');
  if (/500|interno/i.test(d)) return { rotulo: 'Crítico', cls: 'sev-critico' };
  if (/\(403\)|desativad|negado/i.test(d)) return { rotulo: 'Alto', cls: 'sev-alto' };
  if (/\(409\)|duplicad/i.test(d)) return { rotulo: 'Médio', cls: 'sev-medio' };
  return { rotulo: 'Baixo', cls: 'sev-baixo' };
}

async function carregarBugs() {
  if (bugsCarregando || !esPapelAdminConfirmado()) return;
  bugsCarregando = true;
  try {
    var resultado = await apiRequest('/api/admin/bugs');
    if (!resultado.ok) throw new Error((resultado.body && resultado.body.erro) || 'Erro ao carregar bugs.');
    renderizarBugs(Array.isArray(resultado.body) ? resultado.body : []);
  } catch (erro) {
    if (erro.status === 401 || erro.status === 403) return;
    console.error(erro);
    var tbody = $('#tabelaBugs');
    if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="admin-empty">Não foi possível carregar os erros.</td></tr>';
  } finally {
    bugsCarregando = false;
  }
}

function renderizarBugs(logs) {
  var tbody = $('#tabelaBugs');
  if (!tbody) return;
  tbody.innerHTML = '';
  logs.forEach(function (log) {
    var sev = severidadeBug(log);
    var detalhe = parseDetalhesLog(log);
    var usuarioTxt = log.usuario_nome || log.usuario_email || '—';
    if (log.usuario_email && log.usuario_nome) usuarioTxt += ' (' + log.usuario_email + ')';
    var motivo = log.descricao || '';
    if (detalhe.rota) motivo += ' · ' + detalhe.rota;
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + escapeHTML(dataHoraLog(log.criado_em)) + '</td>' +
      '<td><span class="status-pill ' + sev.cls + '">' + escapeHTML(sev.rotulo) + '</span></td>' +
      '<td>' + escapeHTML(usuarioTxt) + '</td>' +
      '<td>' + escapeHTML(motivo) + '</td>';
    tbody.appendChild(tr);
  });
  if (!logs.length) tbody.innerHTML = '<tr><td colspan="4" class="admin-empty">Nenhum erro registrado.</td></tr>';
  var contador = $('#contadorBugs');
  if (contador) contador.textContent = logs.length + ' registro(s) de erro';
}

async function carregarAdmin() {
  if (!esPapelAdminConfirmado()) return;
  var erroEl = $('#adminError');
  if (erroEl) { erroEl.textContent = ''; erroEl.style.display = 'none'; }
  try {
    var resumoReq = apiRequest('/api/admin/resumo');
    var tarefasReq = apiRequest('/api/admin/tarefas');
    var usuariosReq = apiRequest('/api/admin/usuarios');
    var resumo = await resumoReq;
    var tarefasResp = await tarefasReq;
    var usuarios = await usuariosReq;
    if (!resumo.ok) throw new Error((resumo.body && resumo.body.erro) || 'Erro ao carregar resumo.');
    if (!tarefasResp.ok) throw new Error((tarefasResp.body && tarefasResp.body.erro) || 'Erro ao carregar tarefas.');
    if (!usuarios.ok) throw new Error((usuarios.body && usuarios.body.erro) || 'Erro ao carregar usuários.');
    adminResumo = resumo.body;
    adminTarefas = Array.isArray(tarefasResp.body) ? tarefasResp.body : [];
    adminUsuarios = Array.isArray(usuarios.body) ? usuarios.body : [];
    var totalTarefas = typeof adminResumo.total_tarefas === 'number' ? adminResumo.total_tarefas : adminTarefas.length;
    var concluidas = adminTarefas.filter(function (t) { return t.status === 'concluido'; }).length;
    var atrasadas = adminTarefas.filter(isAtrasada).length;
    var t1 = $('#dashTotalTarefas'); if (t1) t1.textContent = totalTarefas;
    var t2 = $('#dashConcluidas'); if (t2) t2.textContent = concluidas;
    var t3 = $('#dashAtrasadas'); if (t3) t3.textContent = atrasadas;
    var t4 = $('#dashTotalUsuarios'); if (t4) t4.textContent = adminResumo.total_usuarios;
    var ativos = adminUsuarios.filter(function (u) { return u.ativo !== false; }).length;
    var inativos = adminUsuarios.length - ativos;
    var u1 = $('#usuariosAtivosAgora'); if (u1) u1.textContent = ativos;
    var u2 = $('#usuariosTotalCadastrados'); if (u2) u2.textContent = adminUsuarios.length;
    var u3 = $('#usuariosInativos'); if (u3) u3.textContent = inativos;
    popularFiltroUsuariosAdmin();
    renderizarTarefasAdmin();
    renderizarUsuariosAdmin();
  } catch (erro) {
    if (erro.status === 401 || erro.status === 403) return;
    console.error(erro);
    if (erroEl) { erroEl.textContent = 'Não foi possível carregar o painel admin. Tente novamente.'; erroEl.style.display = ''; }
  }
}

function popularFiltroUsuariosAdmin() {
  var select = $('#filtroUsuarioAdmin');
  if (!select) return;
  var atual = adminFiltroUsuario || select.value || '';
  var opcoes = '<option value="">Todos os usuários</option>';
  adminUsuarios.forEach(function (u) {
    opcoes += '<option value="' + escapeHTML(String(u.id)) + '">' + escapeHTML((u.nome || '') + ' (' + (u.email || '') + ')') + '</option>';
  });
  select.innerHTML = opcoes;
  select.value = atual;
}

function statusPillHTML(status) {
  var label = STATUS_LABELS[status] || status || '—';
  var cls = 'status-pill status-' + String(status || '').replace(/[^a-z_]/g, '');
  return '<span class="' + cls + '">' + escapeHTML(label) + '</span>';
}

function prioridadePillHTML(prioridade) {
  var p = prioridade || 'media';
  return '<span class="badge badge-' + p + '" data-prioridade="' + p + '">' + (PRIORIDADE_LABELS[p] || 'Média') + '</span>';
}

function renderizarTarefasAdmin() {
  var tbody = $('#tabelaAdminTarefas');
  if (!tbody) return;
  var filtro = String(adminFiltroUsuario || '');
  var lista = adminTarefas.filter(function (t) {
    return !filtro || String(t.usuario_id) === filtro;
  });
  tbody.innerHTML = '';
  lista.forEach(function (t) {
    var tr = document.createElement('tr');
    var nomeDono = t.usuario_nome || '—';
    var emailDono = t.usuario_email || '';
    var prazoTxt = t.prazo ? formatarData(t.prazo) : '—';
    if (isAtrasada(t)) prazoTxt += ' · Atrasada';
    tr.innerHTML =
      '<td><strong>' + escapeHTML(t.titulo || '') + '</strong>' + (t.categoria ? '<br><small>' + escapeHTML(t.categoria) + '</small>' : '') + '</td>' +
      '<td><div class="admin-user-cell"><span class="avatar avatar-sm">' + escapeHTML(inicialUsuario(nomeDono)) + '</span><span><strong>' + escapeHTML(nomeDono) + '</strong><br><small>' + escapeHTML(emailDono) + '</small></span></div></td>' +
      '<td>' + statusPillHTML(t.status) + '</td>' +
      '<td>' + prioridadePillHTML(t.prioridade) + '</td>' +
      '<td>' + escapeHTML(prazoTxt) + '</td>';
    tbody.appendChild(tr);
  });
  if (!lista.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="admin-empty">Nenhuma tarefa encontrada.</td></tr>';
  }
  var contador = $('#contadorTarefasAdmin');
  if (contador) contador.textContent = lista.length + ' tarefa(s) exibida(s) de ' + adminTarefas.length;
}

function contarTarefasDoUsuario(usuarioId) {
  var total = 0;
  adminTarefas.forEach(function (t) {
    if (String(t.usuario_id) === String(usuarioId)) total++;
  });
  return total;
}

function renderizarUsuariosAdmin() {
  var tbody = $('#tabelaAdminUsuarios');
  if (!tbody) return;
  tbody.innerHTML = '';
  adminUsuarios.forEach(function (u) {
    var tr = document.createElement('tr');
    var ativo = u.ativo !== false;
    var ehAtual = usuarioAtual && String(u.id) === String(usuarioAtual.id);
    var statusCls = ativo ? 'status-ativo' : 'status-desativado';
    var statusTxt = ativo ? 'Ativo' : 'Inativo';
    var papelCls = u.papel === 'admin' ? 'papel-admin' : 'papel-usuario';
    var totalTarefas = typeof u.total_tarefas === 'number' ? u.total_tarefas : contarTarefasDoUsuario(u.id);
    var acoes;
    if (ehAtual) {
      acoes = '<span class="admin-self-note">Você</span>';
    } else {
      acoes = '<div class="admin-actions">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-admin-acao="status" data-id="' + u.id + '" data-ativo="' + (ativo ? 'true' : 'false') + '">' + (ativo ? 'Desativar' : 'Ativar') + '</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-admin-acao="papel" data-id="' + u.id + '" data-papel="' + escapeHTML(u.papel || 'usuario') + '">' + (u.papel === 'admin' ? 'Tornar usuário' : 'Tornar admin') + '</button>' +
        '</div>';
    }
    tr.innerHTML =
      '<td><div class="admin-user-cell"><span class="avatar avatar-sm">' + escapeHTML(inicialUsuario(u.nome)) + '</span>' +
      '<span><strong>' + escapeHTML(u.nome || '') + '</strong>' + (ehAtual ? ' <span class="badge-voce">Você</span>' : '') + '<br><small>' + escapeHTML(u.email || '') + '</small></span></div></td>' +
      '<td><span class="status-pill ' + statusCls + '">' + statusTxt + '</span></td>' +
      '<td><span class="papel-pill ' + papelCls + '">' + escapeHTML(papelLabel(u.papel)) + '</span></td>' +
      '<td>' + escapeHTML(String(totalTarefas)) + '</td>' +
      '<td>' + acoes + '</td>';
    tbody.appendChild(tr);
  });
  if (!adminUsuarios.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="admin-empty">Nenhum usuário encontrado.</td></tr>';
  }
}

function voltarAoKanban() {
  pararAoVivo();
  aplicarModoSidebar(false);
  exibirTela('board');
}

async function aoClicarAcaoAdmin(evento) {
  var botao = evento.target.closest('[data-admin-acao]');
  if (!botao) return;
  evento.preventDefault();
  var acao = botao.getAttribute('data-admin-acao');
  var id = botao.getAttribute('data-id');
  botao.disabled = true;
  try {
    var resultado;
    if (acao === 'status') {
      var ativoAtual = botao.getAttribute('data-ativo') === 'true';
      resultado = await apiRequest('/api/admin/usuarios/' + id + '/status', { method: 'PATCH', body: { ativo: !ativoAtual } });
    } else {
      var papelAtual = botao.getAttribute('data-papel');
      var novoPapel = papelAtual === 'admin' ? 'usuario' : 'admin';
      resultado = await apiRequest('/api/admin/usuarios/' + id + '/papel', { method: 'PATCH', body: { papel: novoPapel } });
    }
    if (!resultado.ok) {
      mostrarToast((resultado.body && resultado.body.erro) || 'Não foi possível concluir a ação.', 'error');
      return;
    }
    mostrarToast(resultado.body.mensagem || 'Usuário atualizado com sucesso!', 'success');
    if (resultado.body.usuario && usuarioAtual && String(resultado.body.usuario.id) === String(usuarioAtual.id)) {
      usuarioAtual = resultado.body.usuario;
      atualizarCabecalhoUsuario();
    }
    await carregarAdmin();
  } catch (erro) {
    if (erro.status !== 401 && erro.status !== 403) mostrarToast('Erro ao atualizar o usuário.', 'error');
  } finally {
    botao.disabled = false;
  }
}
function aplicarTema(tema) {
  document.documentElement.setAttribute('data-theme', tema);
  try { localStorage.setItem('kanban-tema', tema); } catch (e) { /* armazenamento indisponível */ }
}



/* ---------- Inicialização ---------- */

// Dashboard - Variáveis globais
var dashboardCarregando = false;

async function carregarDashboard() {
  if (dashboardCarregando) return;
  dashboardCarregando = true;

  var loadingEl = $('#dashboardLoading');
  var erroEl = $('#dashboardError');
  var emptyEl = $('#dashboardEmpty');
  var indicadoresEl = $('#dashboardIndicadores');
  var graficosEl = $('#dashboardGraficos');
  var gridEl = $('#indicadoresGrid');

  if (loadingEl) loadingEl.style.display = 'flex';
  if (erroEl) { erroEl.textContent = ''; erroEl.style.display = 'none'; }
  if (emptyEl) emptyEl.style.display = 'none';
  if (indicadoresEl) indicadoresEl.style.display = 'none';
  if (graficosEl) graficosEl.style.display = 'none';
  if (gridEl) gridEl.innerHTML = '';

  try {
    var url = montarURLDashboard(dashFiltroAtual);
    var resultado = await apiRequest(url);

    if (loadingEl) loadingEl.style.display = 'none';

    if (!resultado.ok) {
      throw new Error((resultado.body && resultado.body.erro) || 'Erro ao carregar dashboard (HTTP ' + resultado.status + ')');
    }

    var data = resultado.body;

    if (!data || !data.indicadores || !data.graficos) {
      throw new Error('Resposta do servidor inválida');
    }

    var temDados = data.indicadores.total > 0;
    if (!temDados) {
      if (emptyEl) emptyEl.style.display = 'flex';
      return;
    }

    INDICADORES_CONFIG.forEach(function (config) {
      var valor = data.indicadores[config.key];
      var card = criarCardIndicador(config, valor);
      if (gridEl) gridEl.appendChild(card);
    });

    if (indicadoresEl) indicadoresEl.style.display = '';
    if (graficosEl) graficosEl.style.display = '';

    renderizarGraficos(data.graficos, data.periodo);
  } catch (erro) {
    if (loadingEl) loadingEl.style.display = 'none';
    if (erroEl) {
      erroEl.textContent = erro.message || 'Não foi possível carregar o dashboard. Tente novamente.';
      erroEl.style.display = '';
    }
    console.error('Erro ao carregar dashboard:', erro);
  } finally {
    dashboardCarregando = false;
  }
}

function destruirGrafico(key) {
  if (dashboardCharts[key]) {
    dashboardCharts[key].destroy();
    dashboardCharts[key] = null;
  }
}

function getCoresBorda(qtd) {
  var cores = [
    '#fafafa', '#38bdf8', '#c084fc', '#22c55e', '#fbbf24',
    '#f87171', '#a855f7', '#14b8a6', '#f97316', '#ec4899'
  ];
  var result = [];
  for (var i = 0; i < qtd; i++) {
    result.push(cores[i % cores.length]);
  }
  return result;
}

function formatarValorIndicador(valor, suffix) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number') {
    if (suffix === '%' || suffix === 'h') {
      return Number(valor.toFixed(2));
    }
    return Number(valor.toFixed(0));
  }
  return valor;
}

function criarCardIndicador(config, valor) {
  var card = document.createElement('div');
  card.className = 'indicator-card ' + config.key;
  var valorFormatado = formatarValorIndicador(valor, config.suffix);
  var displayValor = valorFormatado !== null ? valorFormatado + (config.suffix || '') : 'Dados insuficientes';
  var clsValor = valorFormatado !== null ? 'indicator-value' : 'indicator-value insuficiente';
  card.innerHTML =
    '<span class="' + clsValor + '">' + escapeHTML(displayValor) + '</span>' +
    '<span class="indicator-label">' + escapeHTML(config.label) + '</span>';
  return card;
}

function montarURLDashboard(params) {
  var parts = ['periodo=' + encodeURIComponent(params.period)];
  if (params.period === 'custom' && params.startDate && params.endDate) {
    parts.push('startDate=' + encodeURIComponent(params.startDate));
    parts.push('endDate=' + encodeURIComponent(params.endDate));
  }
  return '/api/dashboard?' + parts.join('&');
}

// Adicional: renderizar indicadores (chamado dentro de carregarDashboard)
function renderizarIndicadores(indicadores) {
  var gridEl = $('#indicadoresGrid');
  if (!gridEl) return;
  gridEl.innerHTML = '';
  INDICADORES_CONFIG.forEach(function (config) {
    var valor = indicadores[config.key];
    var card = criarCardIndicador(config, valor);
    gridEl.appendChild(card);
  });
}

// Adicional: renderizar gráficos - Parte 1 (Evolução, Status, Prioridade)
function renderizarGraficos(graficos, periodo) {
  // Fallbacks para evitar erros de .map() em arrays undefined
  var graficosSafe = graficos || {};
  var evolucaoCriadasVsConcluidas = graficosSafe.evolucao_criadas_vs_concluidas || [];
  var distribuicaoStatus = graficosSafe.distribuicao_status || [];
  var distribuicaoPrioridade = graficosSafe.distribuicao_prioridade || [];
  var distribuicaoCategoria = graficosSafe.distribuicao_categoria || [];
  var evolucaoProdutividade = graficosSafe.evolucao_produtividade || [];
  var concluidaDentroVsForaPrazo = graficosSafe.concluidas_dentro_vs_fora_prazo || graficosSafe.concluida_dentro_vs_fora_prazo || [];

  // 1. Evolução: Criadas vs Concluídas (linha)
  var ctxEvolucao = $('#graficoEvolucao');
  if (ctxEvolucao) {
    destruirGrafico('evolucao');
    var labels = evolucaoCriadasVsConcluidas.map(function (d) { return d.data; });
    var criadas = evolucaoCriadasVsConcluidas.map(function (d) { return d.criadas; });
    var concluidas = evolucaoCriadasVsConcluidas.map(function (d) { return d.concluidas; });
    dashboardCharts.evolucao = new Chart(ctxEvolucao, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Criadas',
            data: criadas,
            borderColor: '#fafafa',
            backgroundColor: 'rgba(250,250,250,0.1)',
            fill: true,
            tension: 0.3,
            pointRadius: 4,
            pointHoverRadius: 6
          },
          {
            label: 'Concluídas',
            data: concluidas,
            borderColor: '#22c55e',
            backgroundColor: 'rgba(34,197,94,0.1)',
            fill: true,
            tension: 0.3,
            pointRadius: 4,
            pointHoverRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: true, labels: { color: '#a3a3a3', font: { size: 12 } } },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        },
        scales: {
          x: { grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 } } },
          y: { beginAtZero: true, grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 }, stepSize: 1 } }
        }
      }
    });
  }

  // 2. Distribuição por Status (doughnut)
  var ctxStatus = $('#graficoStatus');
  if (ctxStatus) {
    destruirGrafico('status');
    var statusData = distribuicaoStatus;
    var statusLabels = statusData.map(function (d) { return STATUS_LABELS[d.status] || d.status; });
    var statusValues = statusData.map(function (d) { return d.quantidade; });
    var statusColors = ['#737373', '#38bdf8', '#fbbf24', '#22c55e'];
    dashboardCharts.status = new Chart(ctxStatus, {
      type: 'doughnut',
      data: {
        labels: statusLabels.map(function (s) { return { 'a_fazer': 'A Fazer', 'em_desenvolvimento': 'Em Dev', 'em_revisao': 'Em Rev', 'concluido': 'Concluído' }[s] || s; }),
        datasets: [{
          data: statusValues,
          backgroundColor: statusColors,
          borderColor: statusColors,
          borderWidth: 0,
          borderRadius: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '60%',
        plugins: {
          legend: { display: true, position: 'right', labels: { color: '#a3a3a3', font: { size: 12 }, padding: 16, usePointStyle: true, pointStyle: 'circle' } },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        }
      }
    });
  }

  // 3. Distribuição por Prioridade (barra horizontal)
  var ctxPrioridade = $('#graficoPrioridade');
  if (ctxPrioridade) {
    destruirGrafico('prioridade');
    var priData = distribuicaoPrioridade.slice(0, 8);
    var priLabels = priData.map(function (d) { return PRIORIDADE_LABELS[d.prioridade] || d.prioridade; });
    var priValues = priData.map(function (d) { return d.quantidade; });
    var priColors = ['#38bdf8', '#fbbf24', '#c084fc', '#f87171'];
    dashboardCharts.prioridade = new Chart(ctxPrioridade, {
      type: 'bar',
      data: {
        labels: priLabels,
        datasets: [{
          label: 'Quantidade',
          data: priValues,
          backgroundColor: priColors,
          borderColor: priColors,
          borderWidth: 0,
          borderRadius: 8,
          maxBarThickness: 40
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        },
        scales: {
          x: { beginAtZero: true, grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 } } },
          y: { grid: { display: false }, ticks: { color: '#a3a3a3', font: { size: 11 } } }
        }
      }
    });
  }

  // 4. Distribuição por Categoria (barra)
  var ctxCategoria = $('#graficoCategoria');
  if (ctxCategoria) {
    destruirGrafico('categoria');
    var catData = distribuicaoCategoria.slice(0, 8);
    var catLabels = catData.map(function (d) { return d.categoria; });
    var catValues = catData.map(function (d) { return d.quantidade; });
    var catColors = getCoresBorda(catLabels.length);
    dashboardCharts.categoria = new Chart(ctxCategoria, {
      type: 'bar',
      data: {
        labels: catLabels,
        datasets: [{
          label: 'Quantidade',
          data: catValues,
          backgroundColor: catColors,
          borderColor: catColors,
          borderWidth: 0,
          borderRadius: 8,
          maxBarThickness: 50
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#a3a3a3', font: { size: 11 } } },
          y: { beginAtZero: true, grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 }, stepSize: 1 } }
        }
      }
    });
  }

  // 5. Evolução da Produtividade (linha simples)
  var ctxProdutividade = $('#graficoProdutividade');
  if (ctxProdutividade) {
    destruirGrafico('produtividade');
    var prodLabels = evolucaoProdutividade.map(function (d) { return d.data; });
    var prodValues = evolucaoProdutividade.map(function (d) { return d.concluidas; });
    dashboardCharts.produtividade = new Chart(ctxProdutividade, {
      type: 'line',
      data: {
        labels: prodLabels,
        datasets: [{
          label: 'Concluídas por dia',
          data: prodValues,
          borderColor: '#c084fc',
          backgroundColor: 'rgba(192,132,252,0.1)',
          fill: true,
          tension: 0.3,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: '#c084fc'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        },
        scales: {
          x: { grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 } } },
          y: { beginAtZero: true, grid: { color: '#262626' }, ticks: { color: '#737373', font: { size: 11 }, stepSize: 1 } }
        }
      }
    });
  }

  // 6. Concluídas: Dentro vs Fora do Prazo (doughnut)
  var ctxPrazo = $('#graficoPrazo');
  if (ctxPrazo) {
    destruirGrafico('prazo');
    var prazoData = concluidaDentroVsForaPrazo;
    var prazoLabels = prazoData.map(function (d) { return d.tipo === 'dentro_prazo' ? 'Dentro do prazo' : 'Fora do prazo'; });
    var prazoValues = prazoData.map(function (d) { return d.quantidade; });
    var prazoColors = ['#22c55e', '#f87171'];
    dashboardCharts.prazo = new Chart(ctxPrazo, {
      type: 'doughnut',
      data: {
        labels: prazoLabels,
        datasets: [{
          data: prazoValues,
          backgroundColor: prazoColors,
          borderColor: prazoColors,
          borderWidth: 0,
          borderRadius: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '60%',
        plugins: {
          legend: { position: 'right', labels: { color: '#a3a3a3', font: { size: 12 }, padding: 16, usePointStyle: true, pointStyle: 'circle' } },
          tooltip: { backgroundColor: '#141414', titleColor: '#fafafa', bodyColor: '#fafafa', borderColor: '#262626', borderWidth: 1 }
        }
      }
    });
  }
}

async function init() {
  aplicarTema('dark');
  window.addEventListener('tasks:changed', function () {
    if (!usuarioAtual) return;
    carregarTarefas(false);
    var dashboardView = $('#dashboardView');
    if (dashboardView && dashboardView.style.display !== 'none') carregarDashboard();
  });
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

  var authForm = $('#authForm');
  if (authForm) authForm.addEventListener('submit', aoSubmeterAuth);
  document.addEventListener('click', function (evento) {
    var modoBtn = evento.target.closest('[data-auth-mode]');
    if (modoBtn) { alternarModoAuth(modoBtn.getAttribute('data-auth-mode')); return; }
    var navBtn = evento.target.closest('[data-nav]');
    if (navBtn) {
      var alvo = navBtn.getAttribute('data-nav');
      if (alvo === 'board') abrirBoard();
      else if (alvo === 'config') abrirConfiguracoes();
      else if (alvo === 'dashboard') abrirDashboard();
    }
  });

  var cfgConta = $('#cfgFormConta');
  if (cfgConta) cfgConta.addEventListener('submit', salvarConta);
  var cfgSenha = $('#cfgFormSenha');
  if (cfgSenha) cfgSenha.addEventListener('submit', salvarSenha);
  var btnLogout = $('#btnLogout');
  if (btnLogout) btnLogout.addEventListener('click', sairDaConta);
  var btnAbrirAdmin = $('#btnAbrirAdmin');
  if (btnAbrirAdmin) btnAbrirAdmin.addEventListener('click', abrirAdmin);
  var btnVoltarKanban = $('#btnVoltarKanban');
  if (btnVoltarKanban) btnVoltarKanban.addEventListener('click', voltarAoKanban);
  document.querySelectorAll('.admin-tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () { aplicarAbaAdmin(btn.getAttribute('data-admin-tab')); });
  });

  // Dashboard event listeners
  var dashPeriodo = $('#dashPeriodo');
  if (dashPeriodo) {
    dashPeriodo.addEventListener('change', function () {
      dashFiltroAtual.period = this.value;
      var customDates = $('#dashCustomDates');
      if (customDates) customDates.style.display = this.value === 'custom' ? '' : 'none';
      carregarDashboard();
    });
  }
  var dashStartDate = $('#dashStartDate');
  if (dashStartDate) {
    dashStartDate.addEventListener('change', function () {
      dashFiltroAtual.startDate = this.value;
    });
  }
  var dashEndDate = $('#dashEndDate');
  if (dashEndDate) {
    dashEndDate.addEventListener('change', function () {
      dashFiltroAtual.endDate = this.value;
    });
  }
  var dashAtualizar = $('#dashAtualizar');
  if (dashAtualizar) {
    dashAtualizar.addEventListener('click', carregarDashboard);
  }

  var filtroUsuario = $('#filtroUsuarioAdmin');
  if (filtroUsuario) {
    filtroUsuario.addEventListener('change', function () {
      adminFiltroUsuario = this.value || '';
      renderizarTarefasAdmin();
    });
  }
  var filtroAcoesBusca = $('#filtroAcoesBusca');
  if (filtroAcoesBusca) {
    filtroAcoesBusca.addEventListener('input', function () {
      if (filtroAcoesDebounce) clearTimeout(filtroAcoesDebounce);
      filtroAcoesDebounce = setTimeout(function () { carregarUltimasAcoes(); }, 350);
    });
  }
  var filtroAcoesPeriodo = $('#filtroAcoesPeriodo');
  if (filtroAcoesPeriodo) {
    filtroAcoesPeriodo.addEventListener('change', function () { carregarUltimasAcoes(); });
  }
  var btnLimparAcoes = $('#btnLimparFiltrosAcoes');
  if (btnLimparAcoes) {
    btnLimparAcoes.addEventListener('click', function () {
      var b = $('#filtroAcoesBusca');
      var p = $('#filtroAcoesPeriodo');
      if (b) b.value = '';
      if (p) p.value = 'semana';
      carregarUltimasAcoes();
    });
  }
  var btnAtualizarAoVivo = $('#btnAtualizarAoVivo');
  if (btnAtualizarAoVivo) btnAtualizarAoVivo.addEventListener('click', function () { carregarAoVivo(); });
  var btnAtualizarAcoes = $('#btnAtualizarAcoes');
  if (btnAtualizarAcoes) btnAtualizarAcoes.addEventListener('click', function () { carregarUltimasAcoes(); });
  var tbody = $('#tabelaAdminUsuarios');
  if (tbody) tbody.addEventListener('click', aoClicarAcaoAdmin);

  await validarSessaoInicial();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}