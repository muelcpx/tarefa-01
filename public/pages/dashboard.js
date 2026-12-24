'use strict';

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
