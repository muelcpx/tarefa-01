'use strict';
/**
 * Suíte de testes automatizados do Desafio 002 (node:test + node:assert).
 * Sobe o servidor em porta efêmera, exercita a API real (PostgreSQL/Supabase)
 * e apaga todos os dados fictícios criados ao final.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor } = require('../server');

let server;
let BASE;
let tokenA = null;
let tokenB = null;
let idA = null;
let idB = null;
let idTarefaA = null;
const TS = Date.now();
const emailA = 'teste-a-' + TS + '@exemplo.com';
const emailB = 'teste-b-' + TS + '@exemplo.com';
const senhaA = 'SenhaTeste@123';
const senhaB = 'SenhaTesteB@123';

before(async () => {
  server = await iniciarServidor();
  BASE = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  try {
    if (tokenA && idTarefaA) await req('DELETE', '/api/tarefas/' + idTarefaA, { token: tokenA });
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

test('health check responde 200', async () => {
  const r = await req('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'ok');
});

test('cadastro invalido com campos vazios retorna 400', async () => {
  const r = await req('POST', '/api/auth/cadastro', { body: { nome: '', email: '', senha: '' } });
  assert.equal(r.status, 400);
  assert.ok(Array.isArray(r.body.erros) && r.body.erros.length >= 2);
});

test('cadastro valido de A retorna 201, papel usuario e token (sem senha_hash)', async () => {
  const r = await req('POST', '/api/auth/cadastro', {
    body: { nome: 'Teste A', email: emailA, senha: senhaA, papel: 'admin' }
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.usuario.papel, 'usuario');
  assert.equal(r.body.usuario.email, emailA);
  assert.ok(!('senha_hash' in r.body.usuario));
  assert.ok(typeof r.body.token === 'string' && r.body.token.length > 10);
  idA = r.body.usuario.id;
  tokenA = r.body.token;
});

test('cadastro de B retorna 201', async () => {
  const r = await req('POST', '/api/auth/cadastro', {
    body: { nome: 'Teste B', email: emailB, senha: senhaB }
  });
  assert.equal(r.status, 201);
  idB = r.body.usuario.id;
  tokenB = r.body.token;
});

test('cadastro com e-mail duplicado retorna 409', async () => {
  const r = await req('POST', '/api/auth/cadastro', {
    body: { nome: 'Duplicado', email: emailA, senha: '123456' }
  });
  assert.equal(r.status, 409);
});

test('login com senha incorreta retorna 401', async () => {
  const r = await req('POST', '/api/auth/login', {
    body: { email: emailA, senha: 'senha-errada' }
  });
  assert.equal(r.status, 401);
});

test('login com senha correta retorna 200 e token', async () => {
  const r = await req('POST', '/api/auth/login', {
    body: { email: emailA, senha: senhaA }
  });
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  assert.equal(r.body.usuario.id, idA);
  tokenA = r.body.token;
});

test('GET /api/auth/me com token retorna o usuario', async () => {
  const r = await req('GET', '/api/auth/me', { token: tokenA });
  assert.equal(r.status, 200);
  assert.equal(r.body.usuario.email, emailA);
});

test('rotas privadas sem token retornam 401', async () => {
  const r1 = await req('GET', '/api/tarefas');
  assert.equal(r1.status, 401);
  const r2 = await req('GET', '/api/auth/me');
  assert.equal(r2.status, 401);
  const r3 = await req('POST', '/api/tarefas', { body: { titulo: 'x', prioridade: 'media' } });
  assert.equal(r3.status, 401);
});

test('rotas privadas com token invalido retornam 401', async () => {
  const r = await req('GET', '/api/tarefas', { token: 'token-invalido-qualquer' });
  assert.equal(r.status, 401);
});

test('criar tarefa de A retorna 201 com usuario_id de A', async () => {
  const r = await req('POST', '/api/tarefas', {
    token: tokenA,
    body: {
      titulo: 'Tarefa teste A',
      descricao: 'criada pela suite',
      prazo: '2026-12-20',
      prioridade: 'alta',
      categoria: 'Testes',
      status: 'a_fazer'
    }
  });
  assert.equal(r.status, 201);
  assert.equal(String(r.body.usuario_id), String(idA));
  idTarefaA = r.body.id;
});

test('criar tarefa invalida (sem titulo) retorna 400', async () => {
  const r = await req('POST', '/api/tarefas', {
    token: tokenA,
    body: { descricao: 'sem titulo', prioridade: 'media' }
  });
  assert.equal(r.status, 400);
});

test('listar tarefas de A mostra apenas as proprias', async () => {
  const r = await req('GET', '/api/tarefas', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.some((t) => t.id === idTarefaA));
  assert.ok(r.body.every((t) => String(t.usuario_id) === String(idA)));
});

test('filtro por status funciona', async () => {
  const r = await req('GET', '/api/tarefas?status=a_fazer', { token: tokenA });
  assert.equal(r.status, 200);
  assert.ok(r.body.some((t) => t.id === idTarefaA));
});

test('filtro por intervalo de datas inclui e exclui corretamente', async () => {
  const dentro = await req('GET', '/api/tarefas?data_inicio=2026-12-01&data_fim=2026-12-31', { token: tokenA });
  assert.equal(dentro.status, 200);
  assert.ok(dentro.body.some((t) => t.id === idTarefaA));
  const fora = await req('GET', '/api/tarefas?data_inicio=2027-01-01&data_fim=2027-01-31', { token: tokenA });
  assert.equal(fora.status, 200);
  assert.ok(!fora.body.some((t) => t.id === idTarefaA));
});

test('isolamento: B nao le tarefa de A (404)', async () => {
  const r = await req('GET', '/api/tarefas/' + idTarefaA, { token: tokenB });
  assert.equal(r.status, 404);
});

test('isolamento: B nao edita tarefa de A (404)', async () => {
  const r = await req('PUT', '/api/tarefas/' + idTarefaA, {
    token: tokenB,
    body: { titulo: 'Invadida', prioridade: 'media', status: 'concluido' }
  });
  assert.equal(r.status, 404);
});

test('isolamento: B nao exclui tarefa de A (404)', async () => {
  const r = await req('DELETE', '/api/tarefas/' + idTarefaA, { token: tokenB });
  assert.equal(r.status, 404);
});

test('usuario comum em rotas admin retorna 403', async () => {
  const rotas = ['/api/admin/resumo', '/api/admin/usuarios', '/api/admin/ao-vivo', '/api/admin/bugs'];
  for (const rota of rotas) {
    const r = await req('GET', rota, { token: tokenA });
    assert.equal(r.status, 403, rota);
  }
});

test('editar e mover tarefa propria funciona', async () => {
  const editada = await req('PUT', '/api/tarefas/' + idTarefaA, {
    token: tokenA,
    body: {
      titulo: 'Tarefa teste A editada',
      descricao: 'editada pela suite',
      prazo: '2026-12-20',
      prioridade: 'alta',
      categoria: 'Testes',
      status: 'em_desenvolvimento'
    }
  });
  assert.equal(editada.status, 200);
  assert.equal(editada.body.status, 'em_desenvolvimento');
  assert.equal(editada.body.titulo, 'Tarefa teste A editada');
});

test('id nao numerico em tarefa retorna 404 (nao 500)', async () => {
  const r = await req('GET', '/api/tarefas/abc', { token: tokenA });
  assert.equal(r.status, 404);
});

test('rota /api desconhecida retorna JSON 404', async () => {
  const r = await req('GET', '/api/rota-que-nao-existe', { token: tokenA });
  assert.equal(r.status, 404);
  assert.equal(r.body.erro, 'Rota não encontrada');
});

test('excluir tarefa propria funciona e some da listagem', async () => {
  const del = await req('DELETE', '/api/tarefas/' + idTarefaA, { token: tokenA });
  assert.equal(del.status, 200);
  const lista = await req('GET', '/api/tarefas', { token: tokenA });
  assert.equal(lista.status, 200);
  assert.ok(!lista.body.some((t) => t.id === idTarefaA));
  idTarefaA = null;
});

test('erro 400 ao tentar trocar senha sem senhaAtual ou com senhaAtual errada', async () => {
  // sem senhaAtual
  const r1 = await req('PUT', '/api/auth/perfil', {
    token: tokenA,
    body: { novaSenha: 'NovaSenha@123' }
  });
  assert.equal(r1.status, 400);
  // com senhaAtual errada
  const r2 = await req('PUT', '/api/auth/perfil', {
    token: tokenA,
    body: { senhaAtual: 'SenhaErrada', novaSenha: 'NovaSenha@123' }
  });
  assert.equal(r2.status, 400);
});

test('alterar senha com senha atual correta retorna 200', async () => {
  const r = await req('PUT', '/api/auth/perfil', {
    token: tokenA,
    body: { senhaAtual: senhaA, novaSenha: 'NovaSenhaTeste@123' }
  });
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  assert.equal(r.body.usuario.email, emailA);
  tokenA = r.body.token; // update token after password change
});

test('erro 401 ao usar token antigo apos logout', async () => {
  // fazer logout
  const rLogout = await req('POST', '/api/auth/logout', { token: tokenA });
  assert.equal(rLogout.status, 200);
  // tentar usar token antigo
  const r = await req('GET', '/api/auth/me', { token: tokenA });
  assert.equal(r.status, 401);
});

test('erro 400 ao enviar e-mail invalido ou senha curta', async () => {
  // e-mail inválido no cadastro
  const r1 = await req('POST', '/api/auth/cadastro', { body: { nome: 'Teste', email: 'invalido', senha: 'senha123' } });
  assert.equal(r1.status, 400);
  // senha curta no cadastro
  const r2 = await req('POST', '/api/auth/cadastro', { body: { nome: 'Teste', email: 'teste@exemplo.com', senha: '123' } });
  assert.equal(r2.status, 400);
  // e-mail inválido no login
  const r3 = await req('POST', '/api/auth/login', { body: { email: 'invalido', senha: 'senha123' } });
  assert.equal(r3.status, 400);
  // senha curta no login
  const r4 = await req('POST', '/api/auth/login', { body: { email: 'teste@exemplo.com', senha: '123' } });
  assert.equal(r4.status, 400);
  // e-mail inválido no perfil (precisa logar novamente pois tokenA foi invalidado no teste anterior)
  const login = await req('POST', '/api/auth/login', { body: { email: emailA, senha: 'NovaSenhaTeste@123' } });
  assert.equal(login.status, 200);
  const novoToken = login.body.token;
  const r5 = await req('PUT', '/api/auth/perfil', { token: novoToken, body: { email: 'invalido' } });
  assert.equal(r5.status, 400);
});

