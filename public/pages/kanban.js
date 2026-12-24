'use strict';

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
/* ---------- Navegação e Configurações ---------- */
