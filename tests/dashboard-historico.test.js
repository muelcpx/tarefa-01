'use strict';
/**
 * Testes do Desafio 003 - Dashboard e Histórico
 * Cobre:
 * a) Cálculos dos indicadores e gráficos do GET /api/dashboard com dados reais
 * b) Filtros de período (today, 7d, custom)
 * c) Dashboard vazio sem tarefas cadastradas (verificando que retorna null nas taxas/médias)
 * d) Fluxo de tarefa concluída e posteriormente reaberta registrando no GET /api/tarefas/:id/historico
 * e) Isolamento de segurança: usuário comum não acessa métricas ou histórico de outro usuário (403/404)
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { iniciarServidor } = require('../server');
const { getPool } = require('../src/config/database');
const pool = getPool();

let server;
let BASE;
let tokenA = null;
let tokenB = null;
let idA = null;
let idB = null;
let idTarefaA1 = null;
let idTarefaA2 = null;
let idTarefaB1 = null;
const TS = Date.now();
function prazoEmDias(dias) {
  const data = new Date();
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
}
const prazoConcluida = prazoEmDias(1);
const prazoEmDesenvolvimento = prazoEmDias(5);
const emailA = 'dash-a-' + TS + '@exemplo.com';
const emailB = 'dash-b-' + TS + '@exemplo.com';
const senhaA = 'SenhaTeste@123';
const senhaB = 'SenhaTesteB@123';

before(async () => {
  server = await iniciarServidor();
  BASE = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  // Cleanup: delete test users and their data
  try {
    if (tokenA && idTarefaA1) await req('DELETE', '/api/tarefas/' + idTarefaA1, { token: tokenA });
  } catch (e) { /* noop */ }
  try {
    if (tokenA && idTarefaA2) await req('DELETE', '/api/tarefas/' + idTarefaA2, { token: tokenA });
  } catch (e) { /* noop */ }
  try {
    if (tokenB && idTarefaB1) await req('DELETE', '/api/tarefas/' + idTarefaB1, { token: tokenB });
  } catch (e) { /* noop */ }
  try {
    await pool.query('DELETE FROM logs_sistema WHERE usuario_email = ANY($1)', [[emailA, emailB]]);
    await pool.query('DELETE FROM usuarios WHERE email = ANY($1)', [[emailA, emailB]]);
  } catch (e) { /* noop */ }
  if (server) {
    try {
      await new Promise((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    } catch (e) { /* server already closed */ }
  }
  try {
    await pool.end();
  } catch (e) { /* pool already closed */ }
});

async function req(method, path, opts) {
  opts = opts || {};
  const headers = {};
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  const resp = await fetch(BASE + path, {
    method,
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  let body = null;
  try { body = await resp.json(); } catch (e) { body = null; }
  return { status: resp.status, body };
}

// ===== SETUP: Create users A and B =====
test('cadastro de A para dashboard', async () => {
  const r = await req('POST', '/api/auth/cadastro', {
    body: { nome: 'Dash A', email: emailA, senha: senhaA }
  });
  assert.equal(r.status, 201);
  idA = r.body.usuario.id;
  tokenA = r.body.token;
});

test('cadastro de B para dashboard', async () => {
  const r = await req('POST', '/api/auth/cadastro', {
    body: { nome: 'Dash B', email: emailB, senha: senhaB }
  });
  assert.equal(r.status, 201);
  idB = r.body.usuario.id;
  tokenB = r.body.token;
});

// ===== TESTS: Dashboard - Período vazio (sem tarefas) =====
test('dashboard: periodo 7d sem tarefas retorna indicadores zerados e taxas null', async () => {
  const r = await req('GET', '/api/dashboard?period=7d', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.indicadores);
  assert.ok(r.body.graficos);
  assert.ok(r.body.periodo);
  
  const ind = r.body.indicadores;
  // Todos os contadores devem ser 0
  assert.equal(ind.total, 0);
  assert.equal(ind.pendentes, 0);
  assert.equal(ind.em_desenvolvimento, 0);
  assert.equal(ind.em_revisao, 0);
  assert.equal(ind.concluidas, 0);
  assert.equal(ind.atrasadas, 0);
  assert.equal(ind.urgentes, 0);
  // Taxas e médias devem ser null quando não há dados
  assert.equal(ind.taxa_conclusao, null);
  assert.equal(ind.taxa_atraso, null);
  assert.equal(ind.media_concluidas_por_dia, null);
  assert.equal(ind.tempo_medio_conclusao_horas, null);
  
  // Gráficos devem ser arrays vazios ou com zeros
  assert.ok(Array.isArray(r.body.graficos.evolucao_criadas_vs_concluidas));
  assert.ok(Array.isArray(r.body.graficos.distribuicao_status));
  assert.ok(Array.isArray(r.body.graficos.distribuicao_prioridade));
  assert.ok(Array.isArray(r.body.graficos.distribuicao_categoria));
  assert.ok(Array.isArray(r.body.graficos.evolucao_produtividade));
  assert.ok(Array.isArray(r.body.graficos.concluida_dentro_vs_fora_prazo));
});

// ===== TESTS: Dashboard - Filtros de período =====
test('dashboard: filtro today funciona', async () => {
  const r = await req('GET', '/api/dashboard?period=today', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.periodo.period === 'today');
  assert.ok(r.body.periodo.inicio === r.body.periodo.fim); // today: inicio === fim
});

test('dashboard: filtro 7d funciona', async () => {
  const r = await req('GET', '/api/dashboard?period=7d', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.periodo.period === '7d');
  // 7d = últimos 7 dias (incluindo hoje), então diferença de 6 dias
  const inicio = new Date(r.body.periodo.inicio);
  const fim = new Date(r.body.periodo.fim);
  const diffDias = Math.round((fim - inicio) / (1000 * 60 * 60 * 24));
  assert.equal(diffDias, 6);
});

test('dashboard: filtro custom com startDate e endDate funciona', async () => {
  const r = await req('GET', '/api/dashboard?period=custom&startDate=2026-12-01&endDate=2026-12-10', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.periodo.period === 'custom');
  assert.equal(r.body.periodo.inicio, '2026-12-01');
  assert.equal(r.body.periodo.fim, '2026-12-10');
});

test('dashboard: filtro custom com datas inválidas retorna 400', async () => {
  const r = await req('GET', '/api/dashboard?period=custom&startDate=invalida&endDate=2026-12-10', { token: tokenA });
  assert.equal(r.status, 400);
  assert.ok(r.body.erro);
});

// ===== TESTS: Dashboard - Com dados reais (indicadores e gráficos) =====
test('dashboard: cria tarefas de A para testar indicadores', async () => {
  // Tarefa 1: criar em a_fazer, depois mover para concluído (para gerar histórico)
  const r1 = await req('POST', '/api/tarefas', {
    token: tokenA,
    body: {
      titulo: 'Tarefa concluída A1',
      descricao: 'Para testar dashboard',
      prazo: prazoConcluida,
      prioridade: 'alta',
      categoria: 'Testes',
      status: 'a_fazer'
    }
  });
  assert.equal(r1.status, 201);
  idTarefaA1 = r1.body.id;
  
  // Mover para concluído
  const r1Complete = await req('PUT', '/api/tarefas/' + idTarefaA1, {
    token: tokenA,
    body: {
      titulo: 'Tarefa concluída A1',
      descricao: 'Para testar dashboard',
      prazo: prazoConcluida,
      prioridade: 'alta',
      categoria: 'Testes',
      status: 'concluido'
    }
  });
  assert.equal(r1Complete.status, 200);
  assert.equal(r1Complete.body.status, 'concluido');
  
  // Tarefa 2: em desenvolvimento, prioridade urgente, categoria "Desenvolvimento"
  const r2 = await req('POST', '/api/tarefas', {
    token: tokenA,
    body: {
      titulo: 'Tarefa em dev A2',
      descricao: 'Para testar dashboard',
      prazo: prazoEmDesenvolvimento,
      prioridade: 'urgente',
      categoria: 'Desenvolvimento',
      status: 'em_desenvolvimento'
    }
  });
  assert.equal(r2.status, 201);
  idTarefaA2 = r2.body.id;
});

test('dashboard: indicadores calculados corretamente com dados reais (period=7d)', async () => {
  const r = await req('GET', '/api/dashboard?period=7d', { token: tokenA });
  assert.equal(r.status, 200);
  
  const ind = r.body.indicadores;
  // Total: 2 tarefas
  assert.equal(ind.total, 2);
  // 1 pendente (a_fazer = 0), 1 em_desenvolvimento, 0 em_revisao, 1 concluida
  assert.equal(ind.pendentes, 0);
  assert.equal(ind.em_desenvolvimento, 1);
  assert.equal(ind.em_revisao, 0);
  assert.equal(ind.concluidas, 1);
  // 1 urgente
  assert.equal(ind.urgentes, 1);
  // taxa_conclusao = 1/2 * 100 = 50
  assert.equal(ind.taxa_conclusao, 50);
  // taxa_atraso: nenhuma tarefa tem prazo vencido (prazo futuros)
  assert.equal(ind.taxa_atraso, 0);
  // media_concluidas_por_dia: 1 concluída em 1 dia único = 1
  assert.ok(ind.media_concluidas_por_dia > 0);
  // tempo_medio_conclusao_horas: campo existe (pode ser null, número, etc. dependendo do histórico)
  assert.ok('tempo_medio_conclusao_horas' in ind);
});

test('dashboard: gráficos gerados corretamente com dados reais', async () => {
  const r = await req('GET', '/api/dashboard?period=7d', { token: tokenA });
  assert.equal(r.status, 200);
  
  const g = r.body.graficos;
  
  // evolucao_criadas_vs_concluidas: array com datas do período
  assert.ok(Array.isArray(g.evolucao_criadas_vs_concluidas));
  assert.ok(g.evolucao_criadas_vs_concluidas.length > 0);
  
  // distribuicao_status: 4 status possíveis
  assert.ok(Array.isArray(g.distribuicao_status));
  const statusMap = Object.fromEntries(g.distribuicao_status.map(s => [s.status, s.quantidade]));
  assert.equal(statusMap.concluido, 1);
  assert.equal(statusMap.em_desenvolvimento, 1);
  assert.equal(statusMap.a_fazer, 0);
  assert.equal(statusMap.em_revisao, 0);
  
  // distribuicao_prioridade: 4 prioridades
  assert.ok(Array.isArray(g.distribuicao_prioridade));
  const prioridadeMap = Object.fromEntries(g.distribuicao_prioridade.map(p => [p.prioridade, p.quantidade]));
  assert.equal(prioridadeMap.alta, 1);
  assert.equal(prioridadeMap.urgente, 1);
  assert.equal(prioridadeMap.media, 0);
  assert.equal(prioridadeMap.baixa, 0);
  
  // distribuicao_categoria: ordenado por quantidade desc
  assert.ok(Array.isArray(g.distribuicao_categoria));
  assert.ok(g.distribuicao_categoria.some(c => c.categoria === 'Testes' && c.quantidade === 1));
  assert.ok(g.distribuicao_categoria.some(c => c.categoria === 'Desenvolvimento' && c.quantidade === 1));
  
  // evolucao_produtividade: conclusões por dia
  assert.ok(Array.isArray(g.evolucao_produtividade));
  
  // concluida_dentro_vs_fora_prazo: 1 dentro do prazo (prazo futuro), 0 fora
  assert.ok(Array.isArray(g.concluida_dentro_vs_fora_prazo));
  const prazoMap = Object.fromEntries(g.concluida_dentro_vs_fora_prazo.map(p => [p.tipo, p.quantidade]));
  assert.equal(prazoMap.dentro_prazo, 1);
  assert.equal(prazoMap.fora_prazo, 0);
});

// ===== TESTS: Histórico de tarefa (fluxo concluída -> reaberta) =====
test('historico: tarefa concluída e reaberta registra histórico corretamente', async () => {
  // Primeiro, criar uma tarefa em a_fazer
  const rCreate = await req('POST', '/api/tarefas', {
    token: tokenA,
    body: {
      titulo: 'Tarefa para histórico',
      descricao: 'Teste de histórico conclusão/reabertura',
      prazo: '2026-12-30',
      prioridade: 'media',
      categoria: 'Histórico',
      status: 'a_fazer'
    }
  });
  assert.equal(rCreate.status, 201);
  const taskId = rCreate.body.id;
  
  // Mover para concluido
  const rComplete = await req('PUT', '/api/tarefas/' + taskId, {
    token: tokenA,
    body: {
      titulo: 'Tarefa para histórico',
      descricao: 'Teste de histórico conclusão/reabertura',
      prazo: '2026-12-30',
      prioridade: 'media',
      categoria: 'Histórico',
      status: 'concluido'
    }
  });
  assert.equal(rComplete.status, 200);
  assert.equal(rComplete.body.status, 'concluido');
  
  // Reabrir (voltar para a_fazer)
  const rReopen = await req('PUT', '/api/tarefas/' + taskId, {
    token: tokenA,
    body: {
      titulo: 'Tarefa para histórico',
      descricao: 'Teste de histórico conclusão/reabertura',
      prazo: '2026-12-30',
      prioridade: 'media',
      categoria: 'Histórico',
      status: 'a_fazer'
    }
  });
  assert.equal(rReopen.status, 200);
  assert.equal(rReopen.body.status, 'a_fazer');
  
  // Buscar histórico
  const rHist = await req('GET', '/api/tarefas/' + taskId + '/historico', { token: tokenA });
  assert.equal(rHist.status, 200);
  assert.ok(Array.isArray(rHist.body));
  
  // Deve ter pelo menos: criação, mudança para concluido, mudança para a_fazer
  assert.ok(rHist.body.length >= 3);
  
  // Verificar ações de mudança de status
  const statusChanges = rHist.body.filter(h => h.action === 'mudanca_status');
  assert.ok(statusChanges.length >= 2);
  
  // Uma deve ser para concluido
  const paraConcluido = statusChanges.find(h => h.new_value === 'concluido');
  assert.ok(paraConcluido);
  assert.equal(paraConcluido.field, 'status');
  assert.equal(paraConcluido.old_value, 'a_fazer');
  
  // Outra deve ser para a_fazer (reabertura)
  const paraAFazer = statusChanges.find(h => h.new_value === 'a_fazer' && h.old_value === 'concluido');
  assert.ok(paraAFazer);
  assert.equal(paraAFazer.field, 'status');
  assert.equal(paraAFazer.old_value, 'concluido');
  
  // Cleanup
  await req('DELETE', '/api/tarefas/' + taskId, { token: tokenA });
});

// ===== TESTS: Isolamento de segurança =====
test('isolamento: B não acessa dashboard de A (403/404)', async () => {
  // O dashboard é por usuário (baseado no token), então B vê o próprio dashboard vazio
  // Não deve conseguir ver métricas de A
  const r = await req('GET', '/api/dashboard?period=7d', { token: tokenB });
  assert.equal(r.status, 200); // B vê o próprio dashboard (vazio)
  assert.equal(r.body.indicadores.total, 0);
});

test('isolamento: B não acessa histórico de tarefa de A (404)', async () => {
  const r = await req('GET', '/api/tarefas/' + idTarefaA1 + '/historico', { token: tokenB });
  assert.equal(r.status, 404);
  assert.ok(r.body.erro);
});

test('isolamento: B não acessa tarefa de A via GET /api/tarefas/:id (404)', async () => {
  const r = await req('GET', '/api/tarefas/' + idTarefaA1, { token: tokenB });
  assert.equal(r.status, 404);
});

test('isolamento: B não edita tarefa de A (404)', async () => {
  const r = await req('PUT', '/api/tarefas/' + idTarefaA1, {
    token: tokenB,
    body: {
      titulo: 'Invadida',
      prioridade: 'media',
      status: 'concluido'
    }
  });
  assert.equal(r.status, 404);
});

test('isolamento: B não exclui tarefa de A (404)', async () => {
  const r = await req('DELETE', '/api/tarefas/' + idTarefaA1, { token: tokenB });
  assert.equal(r.status, 404);
});

test('isolamento: B não lista tarefas de A (lista apenas próprias)', async () => {
  // Criar uma tarefa para B
  const rCreate = await req('POST', '/api/tarefas', {
    token: tokenB,
    body: {
      titulo: 'Tarefa de B',
      prioridade: 'media',
      status: 'a_fazer'
    }
  });
  assert.equal(rCreate.status, 201);
  idTarefaB1 = rCreate.body.id;
  
  // B lista tarefas - deve ver apenas a própria
  const rList = await req('GET', '/api/tarefas', { token: tokenB });
  assert.equal(rList.status, 200);
  assert.ok(rList.body.some(t => t.id === idTarefaB1));
  assert.ok(!rList.body.some(t => t.id === idTarefaA1 || t.id === idTarefaA2));
  assert.ok(rList.body.every(t => String(t.usuario_id) === String(idB)));
});