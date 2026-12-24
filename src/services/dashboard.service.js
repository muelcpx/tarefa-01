'use strict';

const { getPool } = require('../config/database');
const pool = getPool();

function parseDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00.000Z');
  return isNaN(d.getTime()) ? null : d;
}

function formatDate(date) {
  return date.toISOString().split('T')[0];
}

function addDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function getPeriodRange(period, startDate, endDate) {
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  let start, end;

  if (period === 'custom' && startDate && endDate) {
    start = parseDate(startDate);
    end = parseDate(endDate);
    if (!start || !end) return { start: null, end: null };
    return { start, end };
  }

  switch (period) {
    case 'today':
      start = new Date(now);
      end = new Date(now);
      break;
    case 'yesterday':
      start = addDays(now, -1);
      end = addDays(now, -1);
      break;
    case '7d':
      start = addDays(now, -6);
      end = new Date(now);
      break;
    case '30d':
      start = addDays(now, -29);
      end = new Date(now);
      break;
    case 'this_month':
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      end = new Date(now);
      break;
    case 'last_month':
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      break;
    default:
      start = addDays(now, -6);
      end = new Date(now);
  }
  return { start, end };
}

async function getTasksInPeriod(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  const result = await pool.query(
    `SELECT * FROM tarefas
     WHERE usuario_id = $1
       AND data_criacao::date >= $2
       AND data_criacao::date < $3
     ORDER BY data_criacao ASC`,
    [userId, startStr, endStr]
  );
  return result.rows;
}

async function getCompletedTasksInPeriod(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  const result = await pool.query(
    `SELECT t.*, th.created_at as concluida_em
     FROM tarefas t
     JOIN task_history th ON th.task_id = t.id
     WHERE t.usuario_id = $1
       AND t.status = 'concluido'
       AND th.action = 'mudanca_status'
       AND th.new_value = 'concluido'
       AND th.created_at::date >= $2
       AND th.created_at::date < $3
     ORDER BY th.created_at ASC`,
    [userId, startStr, endStr]
  );
  return result.rows;
}

async function getTaskHistoryForCompletionTime(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  const result = await pool.query(
    `SELECT t.id, t.data_criacao, th.created_at as concluida_em
     FROM tarefas t
     JOIN task_history th ON th.task_id = t.id
     WHERE t.usuario_id = $1
       AND t.status = 'concluido'
       AND th.action = 'mudanca_status'
       AND th.new_value = 'concluido'
       AND th.created_at::date >= $2
       AND th.created_at::date < $3
     ORDER BY th.created_at ASC`,
    [userId, startStr, endStr]
  );
  return result.rows;
}

function calculateIndicators(tasks, completedTasks, completionTimes) {
  const total = tasks.length;
  const pendentes = tasks.filter(t => t.status === 'a_fazer').length;
  const emDesenvolvimento = tasks.filter(t => t.status === 'em_desenvolvimento').length;
  const emRevisao = tasks.filter(t => t.status === 'em_revisao').length;
  const concluidas = tasks.filter(t => t.status === 'concluido').length;
  const urgentes = tasks.filter(t => t.prioridade === 'urgente').length;

  const hoje = new Date();
  hoje.setUTCHours(0, 0, 0, 0);
  const atrasadas = tasks.filter(t =>
    t.status !== 'concluido' &&
    t.prazo &&
    new Date(t.prazo) < hoje
  ).length;

  const taxaConclusao = total > 0 ? Math.round((concluidas / total) * 100) : null;
  const tarefasComPrazo = tasks.filter(t => t.prazo).length;
  const taxaAtraso = tarefasComPrazo > 0 ? Math.round((atrasadas / tarefasComPrazo) * 100) : null;

  let mediaConcluidasPorDia = null;
  if (completedTasks.length > 0) {
    const diasUnicos = new Set(completedTasks.map(t => formatDate(new Date(t.concluida_em)))).size;
    mediaConcluidasPorDia = diasUnicos > 0 ? Number((completedTasks.length / diasUnicos).toFixed(2)) : null;
  }

  let tempoMedioConclusao = null;
  if (completionTimes.length > 0) {
    const somaHoras = completionTimes.reduce((acc, t) => {
      const inicio = new Date(t.data_criacao).getTime();
      const fim = new Date(t.concluida_em).getTime();
      return acc + (fim - inicio) / (1000 * 60 * 60);
    }, 0);
    tempoMedioConclusao = Number((somaHoras / completionTimes.length).toFixed(2));
  }

  return {
    total,
    pendentes,
    em_desenvolvimento: emDesenvolvimento,
    em_revisao: emRevisao,
    concluidas,
    atrasadas,
    urgentes,
    taxa_conclusao: taxaConclusao,
    taxa_atraso: taxaAtraso,
    media_concluidas_por_dia: mediaConcluidasPorDia,
    tempo_medio_conclusao_horas: tempoMedioConclusao
  };
}

function generateChartData(tasks, completedTasks, start, end) {
  const criadasPorDia = {};
  const concluidasPorDia = {};

  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    const dayStr = formatDate(d);
    criadasPorDia[dayStr] = 0;
    concluidasPorDia[dayStr] = 0;
  }

  tasks.forEach(t => {
    const day = formatDate(new Date(t.data_criacao));
    if (criadasPorDia[day] !== undefined) criadasPorDia[day]++;
  });

  completedTasks.forEach(t => {
    const day = formatDate(new Date(t.concluida_em));
    if (concluidasPorDia[day] !== undefined) concluidasPorDia[day]++;
  });

  const evolucaoCriadasVsConcluidas = Object.keys(criadasPorDia).map(day => ({
    data: day,
    criadas: criadasPorDia[day],
    concluidas: concluidasPorDia[day]
  }));

  const statusCounts = { a_fazer: 0, em_desenvolvimento: 0, em_revisao: 0, concluido: 0 };
  tasks.forEach(t => { if (statusCounts[t.status] !== undefined) statusCounts[t.status]++; });
  const distribuicaoStatus = Object.entries(statusCounts).map(([status, quantidade]) => ({ status, quantidade }));

  const prioridadeCounts = { baixa: 0, media: 0, alta: 0, urgente: 0 };
  tasks.forEach(t => { if (prioridadeCounts[t.prioridade] !== undefined) prioridadeCounts[t.prioridade]++; });
  const distribuicaoPrioridade = Object.entries(prioridadeCounts).map(([prioridade, quantidade]) => ({ prioridade, quantidade }));

  const categoriaMap = {};
  tasks.forEach(t => {
    const cat = t.categoria || 'Sem categoria';
    categoriaMap[cat] = (categoriaMap[cat] || 0) + 1;
  });
  const distribuicaoCategoria = Object.entries(categoriaMap)
    .map(([categoria, quantidade]) => ({ categoria, quantidade }))
    .sort((a, b) => b.quantidade - a.quantidade);

  const evolucaoProdutividade = Object.keys(concluidasPorDia).map(day => ({
    data: day,
    concluidas: concluidasPorDia[day]
  }));

  let dentroPrazo = 0;
  let foraPrazo = 0;
  completedTasks.forEach(t => {
    if (t.prazo) {
      const prazo = new Date(t.prazo);
      const concluida = new Date(t.concluida_em);
      if (concluida <= prazo) dentroPrazo++;
      else foraPrazo++;
    }
  });
  const concluidaDentroVsForaPrazo = [
    { tipo: 'dentro_prazo', quantidade: dentroPrazo },
    { tipo: 'fora_prazo', quantidade: foraPrazo }
  ];

  return {
    evolucao_criadas_vs_concluidas: evolucaoCriadasVsConcluidas,
    distribuicao_status: distribuicaoStatus,
    distribuicao_prioridade: distribuicaoPrioridade,
    distribuicao_categoria: distribuicaoCategoria,
    evolucao_produtividade: evolucaoProdutividade,
    concluida_dentro_vs_fora_prazo: concluidaDentroVsForaPrazo
  };
}

async function getDashboardAggregates(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  const todayCutoff = new Date();
  todayCutoff.setUTCHours(0, 0, 0, 0);
  const today = formatDate(todayCutoff);
  const todayIsOverdue = todayCutoff.getTime() > new Date(`${today}T00:00:00.000Z`).getTime();
  const taskRange = `usuario_id = $1 AND data_criacao >= $2::date AND data_criacao < $3::date`;
  const completedRange = `t.usuario_id = $1
       AND t.status = 'concluido'
       AND th.action = 'mudanca_status'
       AND th.new_value = 'concluido'
       AND th.created_at >= $2::date
       AND th.created_at < $3::date`;

  const [
    indicatorsResult,
    createdByDayResult,
    statusResult,
    priorityResult,
    categoryResult,
    completionsResult,
    completedByDayResult
  ] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(*)::INTEGER AS total,
         COUNT(*) FILTER (WHERE status = 'a_fazer')::INTEGER AS pendentes,
         COUNT(*) FILTER (WHERE status = 'em_desenvolvimento')::INTEGER AS em_desenvolvimento,
         COUNT(*) FILTER (WHERE status = 'em_revisao')::INTEGER AS em_revisao,
         COUNT(*) FILTER (WHERE status = 'concluido')::INTEGER AS concluidas,
         COUNT(*) FILTER (WHERE prioridade = 'urgente')::INTEGER AS urgentes,
         COUNT(*) FILTER (
           WHERE status <> 'concluido' AND prazo IS NOT NULL
             AND (prazo < $4::date OR ($5::BOOLEAN AND prazo = $4::date))
         )::INTEGER AS atrasadas,
         COUNT(*) FILTER (WHERE prazo IS NOT NULL)::INTEGER AS tarefas_com_prazo
       FROM tarefas WHERE ${taskRange}`,
      [userId, startStr, endStr, today, todayIsOverdue]
    ),
    pool.query(
      `SELECT to_char(data_criacao::date, 'YYYY-MM-DD') AS data,
              COUNT(*)::INTEGER AS quantidade
       FROM tarefas WHERE ${taskRange}
       GROUP BY data_criacao::date ORDER BY data_criacao::date`,
      [userId, startStr, endStr]
    ),
    pool.query(
      `SELECT status, COUNT(*)::INTEGER AS quantidade
       FROM tarefas WHERE ${taskRange}
       GROUP BY status`,
      [userId, startStr, endStr]
    ),
    pool.query(
      `SELECT prioridade, COUNT(*)::INTEGER AS quantidade
       FROM tarefas WHERE ${taskRange}
       GROUP BY prioridade`,
      [userId, startStr, endStr]
    ),
    pool.query(
      `SELECT COALESCE(categoria, 'Sem categoria') AS categoria,
              COUNT(*)::INTEGER AS quantidade,
              MIN(data_criacao) AS primeira_criacao
       FROM tarefas WHERE ${taskRange}
       GROUP BY COALESCE(categoria, 'Sem categoria')
       ORDER BY quantidade DESC, primeira_criacao ASC`,
      [userId, startStr, endStr]
    ),
    pool.query(
      `SELECT
         COUNT(*)::INTEGER AS total,
         COUNT(DISTINCT th.created_at::date)::INTEGER AS dias,
         AVG(EXTRACT(EPOCH FROM (th.created_at - t.data_criacao)) / 3600.0) AS media_horas,
         COUNT(*) FILTER (
           WHERE t.prazo IS NOT NULL AND th.created_at <= t.prazo
         )::INTEGER AS dentro_prazo,
         COUNT(*) FILTER (
           WHERE t.prazo IS NOT NULL AND th.created_at > t.prazo
         )::INTEGER AS fora_prazo
       FROM tarefas t
       JOIN task_history th ON th.task_id = t.id
       WHERE ${completedRange}`,
      [userId, startStr, endStr]
    ),
    pool.query(
      `SELECT to_char(th.created_at::date, 'YYYY-MM-DD') AS data,
              COUNT(*)::INTEGER AS quantidade
       FROM tarefas t
       JOIN task_history th ON th.task_id = t.id
       WHERE ${completedRange}
       GROUP BY th.created_at::date ORDER BY th.created_at::date`,
      [userId, startStr, endStr]
    )
  ]);

  const indicators = indicatorsResult.rows[0];
  const completion = completionsResult.rows[0];
  const total = Number(indicators.total);
  const deadlines = Number(indicators.tarefas_com_prazo);
  const completedCount = Number(completion.total);
  const completedDays = Number(completion.dias);

  const createdByDay = Object.fromEntries(
    createdByDayResult.rows.map((row) => [row.data, Number(row.quantidade)])
  );
  const completedByDay = Object.fromEntries(
    completedByDayResult.rows.map((row) => [row.data, Number(row.quantidade)])
  );
  const statusCounts = new Map(statusResult.rows.map((row) => [row.status, Number(row.quantidade)]));
  const priorityCounts = new Map(priorityResult.rows.map((row) => [row.prioridade, Number(row.quantidade)]));

  const criadasPorDia = {};
  const concluidasPorDia = {};
  for (let day = new Date(start); day <= end; day = addDays(day, 1)) {
    const key = formatDate(day);
    criadasPorDia[key] = createdByDay[key] || 0;
    concluidasPorDia[key] = completedByDay[key] || 0;
  }
  const evolucao = Object.keys(criadasPorDia).map((data) => ({
    data,
    criadas: criadasPorDia[data],
    concluidas: concluidasPorDia[data]
  }));
  const distribuicaoStatus = ['a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido']
    .map((status) => ({ status, quantidade: statusCounts.get(status) || 0 }));
  const distribuicaoPrioridade = ['baixa', 'media', 'alta', 'urgente']
    .map((prioridade) => ({ prioridade, quantidade: priorityCounts.get(prioridade) || 0 }));
  const distribuicaoCategoria = categoryResult.rows.map((row) => ({
    categoria: row.categoria,
    quantidade: Number(row.quantidade)
  }));

  return {
    indicadores: {
      total,
      pendentes: Number(indicators.pendentes),
      em_desenvolvimento: Number(indicators.em_desenvolvimento),
      em_revisao: Number(indicators.em_revisao),
      concluidas: Number(indicators.concluidas),
      atrasadas: Number(indicators.atrasadas),
      urgentes: Number(indicators.urgentes),
      taxa_conclusao: total > 0
        ? Math.round((Number(indicators.concluidas) / total) * 100)
        : null,
      taxa_atraso: deadlines > 0
        ? Math.round((Number(indicators.atrasadas) / deadlines) * 100)
        : null,
      media_concluidas_por_dia: completedCount > 0 && completedDays > 0
        ? Number((completedCount / completedDays).toFixed(2))
        : null,
      tempo_medio_conclusao_horas: completedCount > 0
        ? Number(Number(completion.media_horas).toFixed(2))
        : null
    },
    graficos: {
      evolucao_criadas_vs_concluidas: evolucao,
      distribuicao_status: distribuicaoStatus,
      distribuicao_prioridade: distribuicaoPrioridade,
      distribuicao_categoria: distribuicaoCategoria,
      evolucao_produtividade: evolucao.map(({ data, concluidas }) => ({ data, concluidas })),
      concluida_dentro_vs_fora_prazo: [
        { tipo: 'dentro_prazo', quantidade: Number(completion.dentro_prazo) },
        { tipo: 'fora_prazo', quantidade: Number(completion.fora_prazo) }
      ]
    }
  };
}

async function gerarDashboard(usuarioId, { period = '7d', startDate, endDate } = {}) {
  const { start, end } = getPeriodRange(period, startDate, endDate);
  if (!start || !end) {
    return { erro: 'Período inválido', status: 400 };
  }

  const { indicadores, graficos } = await getDashboardAggregates(usuarioId, start, end);

  return {
    status: 200,
    data: {
      periodo: { inicio: formatDate(start), fim: formatDate(end), period },
      indicadores,
      graficos
    }
  };
}

module.exports = { getPeriodRange, getTasksInPeriod, getCompletedTasksInPeriod, getTaskHistoryForCompletionTime, calculateIndicators, generateChartData, gerarDashboard };