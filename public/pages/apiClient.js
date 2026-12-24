/* ============================================
   Shared browser API client and utilities
   ============================================ */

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
