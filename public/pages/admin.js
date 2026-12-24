'use strict';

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




// Dashboard - Variáveis globais
