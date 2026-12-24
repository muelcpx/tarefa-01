'use strict';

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
