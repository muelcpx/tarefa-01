'use strict';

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
