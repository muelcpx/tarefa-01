require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configuração de logs de erro
const logsDir = path.join(__dirname, 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const errorLogStream = fs.createWriteStream(path.join(logsDir, 'erros.log'), { flags: 'a' });

function logError(message, error) {
  const timestamp = new Date().toISOString();
  const logEntry = `[${timestamp}] ${message}\n${error.stack || error}\n\n`;
  errorLogStream.write(logEntry);
  console.error(logEntry);
}

// Tratamento global de erros não capturados
process.on('uncaughtException', (error) => {
  logError('Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logError('Unhandled Rejection at:', { promise, reason });
});

// Inicialização do banco de dados PostgreSQL (Supabase)
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL não definida no .env');
}
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});
pool.on('error', (err) => {
  logError('Erro no pool de conexões com o PostgreSQL:', err);
});

// Criar/adaptar tabelas automaticamente ao iniciar
async function inicializarBanco() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      senha_hash TEXT NOT NULL,
      papel TEXT DEFAULT 'usuario' CHECK (papel IN ('admin', 'usuario')),
      ativo BOOLEAN DEFAULT true,
      criado_em TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tarefas (
      id SERIAL PRIMARY KEY,
      titulo TEXT NOT NULL,
      descricao TEXT,
      prazo DATE,
      prioridade TEXT NOT NULL CHECK (prioridade IN ('baixa', 'media', 'alta', 'urgente')),
      categoria TEXT,
      status TEXT NOT NULL DEFAULT 'a_fazer' CHECK (status IN ('a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido')),
      data_criacao TIMESTAMP DEFAULT NOW(),
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE
    )
  `);
  // Bancos já existentes: adiciona usuario_id caso a tabela tarefas seja anterior a esta etapa
  await pool.query(`
    ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS logs_sistema (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER,
      usuario_nome TEXT,
      usuario_email TEXT,
      tipo TEXT,
      descricao TEXT,
      detalhes TEXT,
      criado_em TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_logs_sistema_criado_em ON logs_sistema (criado_em DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_logs_sistema_tipo ON logs_sistema (tipo)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS task_history (
    id SERIAL PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tarefas(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    field TEXT,
    old_value TEXT,
    new_value TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_task_id ON task_history (task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_history_created_at ON task_history (created_at DESC)`);
  console.log('Tabelas usuarios, tarefas, logs_sistema e task_history prontas no PostgreSQL');
}

// Seed automático: garante um administrador inicial (primeiro acesso administrativo)
async function seedAdminInicial() {
  const existente = await dbGet("SELECT id FROM usuarios WHERE papel = 'admin' LIMIT 1");
  if (existente) return;

  const senhaPadrao = process.env.ADMIN_SEED_SENHA || 'Admin@123';
  const senhaHash = await bcrypt.hash(senhaPadrao, 10);
  await pool.query(
    `INSERT INTO usuarios (nome, email, senha_hash, papel, ativo)
     VALUES ($1, $2, $3, 'admin', true)
     ON CONFLICT (email) DO UPDATE SET papel = 'admin', ativo = true`,
    ['Administrador', 'admin@sistema.com', senhaHash]
  );
  console.log('Administrador inicial criado: admin@sistema.com (troque a senha no primeiro acesso)');
}

// Helper functions para operações com o PostgreSQL
async function dbAll(query, params = []) {
  const result = await pool.query(query, params);
  return result.rows;
}

async function dbGet(query, params = []) {
  const result = await pool.query(query, params);
  return result.rows[0];
}

async function dbRun(query, params = []) {
  const result = await pool.query(query, params);
  return {
    rows: result.rows,
    lastInsertRowid: result.rows[0] ? result.rows[0].id : undefined,
    changes: result.rowCount
  };
}

// Configuração do JWT
if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET não definida no .env — defina um segredo forte antes de iniciar.');
  process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

function gerarToken(usuario) {
  return jwt.sign(
    {
      id: usuario.id,
      email: usuario.email,
      papel: usuario.papel,
      token_version: usuario.token_version !== undefined && usuario.token_version !== null ? Number(usuario.token_version) : 0
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function usuarioPublico(usuario) {
  return {
    id: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    papel: usuario.papel,
    ativo: usuario.ativo,
    criado_em: usuario.criado_em
  };
}

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function idValido(id) {
  return Number.isInteger(Number(id)) && Number(id) > 0;
}

// ============================ AUDITORIA: logs_sistema ============================
function resumoTarefa(tarefa) {
  if (!tarefa) return null;
  return {
    id: tarefa.id,
    titulo: tarefa.titulo,
    descricao: tarefa.descricao || null,
    prazo: tarefa.prazo || null,
    prioridade: tarefa.prioridade,
    categoria: tarefa.categoria || null,
    status: tarefa.status,
    usuario_id: tarefa.usuario_id
  };
}

async function registrarLog({ usuarioId = null, usuarioNome = null, usuarioEmail = null, tipo, descricao, detalhes = null }) {
  try {
    await pool.query(
      `INSERT INTO logs_sistema (usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        usuarioId,
        usuarioNome,
        usuarioEmail,
        tipo,
        descricao,
        detalhes === null || detalhes === undefined ? null : (typeof detalhes === 'string' ? detalhes : JSON.stringify(detalhes))
      ]
    );
  } catch (error) {
    // Auditoria nunca deve derrubar a requisição principal
    console.error('Falha ao registrar log no sistema:', error.message);
  }
}

async function registrarHistoricoTarefa({ taskId, userId, action, field = null, oldValue = null, newValue = null }) {
  try {
    await pool.query(
      `INSERT INTO task_history (task_id, user_id, action, field, old_value, new_value)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [taskId, userId, action, field, oldValue, newValue]
    );
  } catch (error) {
    // Histórico de tarefa nunca deve derrubar a requisição principal
    console.error('Falha ao registrar histórico da tarefa:', error.message);
  }
}

async function registrarLogAcao(reqOuUsuario, descricao, detalhes) {
  const usuario = reqOuUsuario && reqOuUsuario.usuario ? reqOuUsuario.usuario : reqOuUsuario;
  if (!usuario) return;
  await registrarLog({
    usuarioId: usuario.id,
    usuarioNome: usuario.nome,
    usuarioEmail: usuario.email,
    tipo: 'acao',
    descricao,
    detalhes
  });
}

async function registrarLogErro(req, motivo, extra) {
  const usuario = req && req.usuario ? req.usuario : null;
  const emailTentativa = extra && extra.email ? extra.email : null;
  await registrarLog({
    usuarioId: extra && extra.usuarioId !== undefined ? extra.usuarioId : (usuario ? usuario.id : null),
    usuarioNome: usuario ? usuario.nome : (extra && extra.usuarioNome ? extra.usuarioNome : null),
    usuarioEmail: usuario ? usuario.email : emailTentativa,
    tipo: 'erro',
    descricao: motivo,
    detalhes: {
      rota: req ? `${req.method} ${req.originalUrl || req.url}` : null,
      ...(extra && extra.detalhes ? extra.detalhes : {})
    }
  });
}

// Registra automaticamente qualquer resposta 5xx (erros nao tratados nas rotas)
app.use((req, res, next) => {
  const jsonOriginal = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      const usuario = req.usuario || null;
      registrarLog({
        usuarioId: usuario ? usuario.id : null,
        usuarioNome: usuario ? usuario.nome : null,
        usuarioEmail: usuario ? usuario.email : null,
        tipo: 'erro',
        descricao: (body && body.erro) || 'Erro interno do servidor',
        detalhes: { rota: `${req.method} ${req.originalUrl || req.url}`, status: res.statusCode }
      });
    }
    return jsonOriginal(body);
  };
  next();
});

// ============================ PRESENÇA EM TEMPO REAL (em memória) ============================
const presenca = new Map(); // usuario_id -> { aba_atual, ultima_atividade, req_por_minuto, _janelaInicio, _contador }

function registrarAtividade(usuarioId) {
  if (!usuarioId) return;
  const agora = Date.now();
  let registro = presenca.get(usuarioId);
  if (!registro) {
    registro = { aba_atual: null, ultima_atividade: agora, req_por_minuto: 0, _janelaInicio: agora, _contador: 0 };
    presenca.set(usuarioId, registro);
  }
  if (agora - registro._janelaInicio >= 60000) {
    registro._janelaInicio = agora;
    registro._contador = 0;
  }
  registro._contador += 1;
  registro.req_por_minuto = registro._contador;
  registro.ultima_atividade = agora;
}

function atualizarPresenca(usuarioId, abaAtual) {
  registrarAtividade(usuarioId);
  const registro = presenca.get(usuarioId);
  if (registro && abaAtual !== undefined && abaAtual !== null) {
    registro.aba_atual = String(abaAtual);
  }
}

// Middleware de autenticação: exige token JWT válido (Bearer)
async function autenticar(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const partes = authHeader.split(' ');
    const token = partes.length === 2 && partes[0] === 'Bearer' ? partes[1] : null;

    if (!token) {
      await registrarLogErro(req, 'Tentativa sem token (401)');
      return res.status(401).json({ erro: 'Não autorizado. Token não informado.' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (erroToken) {
      await registrarLogErro(req, 'Token inválido ou expirado (401)');
      return res.status(401).json({ erro: 'Token inválido ou expirado.' });
    }

    const usuario = await dbGet(
      'SELECT id, nome, email, papel, ativo, token_version, criado_em FROM usuarios WHERE id = $1',
      [payload.id]
    );
    if (!usuario) {
      await registrarLogErro(req, 'Token de usuário inexistente (401)', { usuarioId: payload.id, email: payload.email });
      return res.status(401).json({ erro: 'Não autorizado. Usuário não encontrado.' });
    }
    if (!usuario.ativo) {
      req.usuario = usuario;
      await registrarLogErro(req, 'Usuário desativado tentou acessar (403)');
      return res.status(403).json({ erro: 'Usuário desativado. Acesso negado.' });
    }

    const tokenVer = payload.token_version !== undefined ? Number(payload.token_version) : 0;
    const dbVer = usuario.token_version !== undefined && usuario.token_version !== null ? Number(usuario.token_version) : 0;
    if (tokenVer !== dbVer) {
      await registrarLogErro(req, 'Token revogado por versão (401)', { usuarioId: payload.id });
      return res.status(401).json({ erro: 'Token inválido ou expirado.' });
    }

    req.usuario = usuario;
    registrarAtividade(usuario.id);
    return next();
  } catch (error) {
    logError('Erro no middleware de autenticação:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

// Middleware de administrador: exige papel = 'admin'
async function somenteAdmin(req, res, next) {
  if (!req.usuario || req.usuario.papel !== 'admin') {
    await registrarLogErro(req, 'Acesso negado a rota de admin (403)');
    return res.status(403).json({ erro: 'Acesso negado. Apenas administradores.' });
  }
  return next();
}

// Rate limit específico para o login (proteção contra força bruta)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas de login. Tente novamente em alguns minutos.' }
});

// Validação de campos obrigatórios
function validarTarefa(tarefa) {
  const erros = [];
  
  if (!tarefa.titulo || tarefa.titulo.trim() === '') {
    erros.push('Título é obrigatório');
  }
  
  if (tarefa.prioridade && !['baixa', 'media', 'alta', 'urgente'].includes(tarefa.prioridade)) {
    erros.push('Prioridade deve ser: baixa, media, alta ou urgente');
  }
  
  if (tarefa.status && !['a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido'].includes(tarefa.status)) {
    erros.push('Status deve ser: a_fazer, em_desenvolvimento, em_revisao ou concluido');
  }
  
  if (tarefa.prazo && isNaN(Date.parse(tarefa.prazo))) {
    erros.push('Prazo deve ser uma data válida (YYYY-MM-DD)');
  }
  
  return erros;
}

// ============================ AUTENTICAÇÃO ============================

// POST /api/auth/cadastro - Criar nova conta (papel = 'usuario' por padrão)
app.post('/api/auth/cadastro', async (req, res) => {
  try {
    const nome = String((req.body && req.body.nome) || '').trim();
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const senha = (req.body && req.body.senha) || '';

    const erros = [];
    if (!nome) erros.push('Nome é obrigatório');
    if (!email) erros.push('E-mail é obrigatório');
    else if (!emailValido(email)) erros.push('E-mail inválido');
    if (!senha) erros.push('Senha é obrigatória');
    else if (String(senha).length < 6) erros.push('A senha deve ter pelo menos 6 caracteres');
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const existente = await dbGet('SELECT id FROM usuarios WHERE email = $1', [email]);
    if (existente) {
      await registrarLogErro(req, 'Cadastro com e-mail duplicado (409)', { email, usuarioId: existente.id });
      return res.status(409).json({ erro: 'E-mail já cadastrado' });
    }

    const senhaHash = await bcrypt.hash(String(senha), 10);
    const result = await pool.query(
      `INSERT INTO usuarios (nome, email, senha_hash, papel, ativo)
       VALUES ($1, $2, $3, 'usuario', true)
       RETURNING id, nome, email, papel, ativo, criado_em`,
      [nome, email, senhaHash]
    );

    const usuario = result.rows[0];
    await registrarLogAcao(usuario, `Criou a conta: ${usuario.nome} (${usuario.email})`, usuarioPublico(usuario));
    return res.status(201).json({
      mensagem: 'Usuário cadastrado com sucesso',
      usuario: usuarioPublico(usuario),
      token: gerarToken(usuario)
    });
  } catch (error) {
    if (error && error.code === '23505') {
      await registrarLogErro(req, 'Cadastro com e-mail duplicado (409)', { email });
      return res.status(409).json({ erro: 'E-mail já cadastrado' });
    }
    logError('Erro ao cadastrar usuário:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// POST /api/auth/login - Autenticar (com rate limit contra força bruta)
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  try {
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const senha = (req.body && req.body.senha) || '';

    const erros = [];
    if (!email) erros.push('E-mail é obrigatório');
    else if (!emailValido(email)) erros.push('E-mail inválido');
    if (!senha) erros.push('Senha é obrigatória');
    else if (String(senha).length < 6) erros.push('A senha deve ter pelo menos 6 caracteres');
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const usuario = await dbGet('SELECT * FROM usuarios WHERE email = $1', [email]);
    if (!usuario) {
      await registrarLogErro(req, 'Login com e-mail inexistente (401)', { email });
      return res.status(401).json({ erro: 'Credenciais inválidas' });
    }
    if (!usuario.ativo) {
      await registrarLogErro(req, 'Login de usuário desativado (403)', { email, usuarioId: usuario.id, usuarioNome: usuario.nome });
      return res.status(403).json({ erro: 'Usuário desativado. Acesso negado.' });
    }

    const senhaConfere = await bcrypt.compare(String(senha), usuario.senha_hash);
    if (!senhaConfere) {
      await registrarLogErro(req, 'Login com senha incorreta (401)', { email, usuarioId: usuario.id, usuarioNome: usuario.nome });
      return res.status(401).json({ erro: 'Credenciais inválidas' });
    }

    await registrarLogAcao(usuario, `Fez login: ${usuario.nome} (${usuario.email})`, null);
    return res.json({
      token: gerarToken(usuario),
      usuario: usuarioPublico(usuario)
    });
  } catch (error) {
    logError('Erro ao fazer login:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// POST /api/auth/logout - Realizar logout (incrementa token_version para invalidar o token)
app.post('/api/auth/logout', autenticar, async (req, res) => {
  try {
    await pool.query(
      'UPDATE usuarios SET token_version = token_version + 1 WHERE id = $1',
      [req.usuario.id]
    );
    await registrarLogAcao(req, `Fez logout: ${req.usuario.nome} (${req.usuario.email})`, null);
    return res.json({ mensagem: 'Logout realizado com sucesso' });
  } catch (error) {
    logError('Erro ao realizar logout:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/auth/me - Dados do usuário autenticado
app.get('/api/auth/me', autenticar, async (req, res) => {
  return res.json({ usuario: usuarioPublico(req.usuario) });
});

// PUT /api/auth/perfil - Editar nome, e-mail e/ou senha do próprio usuário
app.put('/api/auth/perfil', autenticar, async (req, res) => {
  try {
    const { nome, email, senha, novaSenha, senhaAtual, currentPassword } = req.body || {};
    const usuarioAtual = req.usuario;

    const novoNome = nome !== undefined ? String(nome).trim() : usuarioAtual.nome;
    const novoEmail = email !== undefined ? String(email).trim().toLowerCase() : usuarioAtual.email;
    const passNova = novaSenha !== undefined ? novaSenha : senha;
    const passAtual = senhaAtual !== undefined ? senhaAtual : currentPassword;

    if (!novoNome) {
      return res.status(400).json({ erro: 'Nome é obrigatório' });
    }
    if (!emailValido(novoEmail)) {
      return res.status(400).json({ erro: 'E-mail inválido' });
    }

    if (passNova !== undefined && passNova !== null && String(passNova) !== '') {
      if (String(passNova).length < 6) {
        return res.status(400).json({ erro: 'A senha deve ter pelo menos 6 caracteres' });
      }
      if (!passAtual) {
        await registrarLogErro(req, 'Tentativa de alteração de senha sem informar a senha atual (400)', { usuarioId: usuarioAtual.id });
        return res.status(400).json({ erro: 'Informe a senha atual para alterar a senha' });
      }
      const usuarioCompleto = await dbGet('SELECT senha_hash FROM usuarios WHERE id = $1', [usuarioAtual.id]);
      const senhaConfere = await bcrypt.compare(String(passAtual), usuarioCompleto.senha_hash);
      if (!senhaConfere) {
        await registrarLogErro(req, 'Tentativa de alteração de senha com senha atual incorreta (400)', { usuarioId: usuarioAtual.id });
        return res.status(400).json({ erro: 'A senha atual está incorreta' });
      }
    }

    const emailEmUso = await dbGet(
      'SELECT id FROM usuarios WHERE email = $1 AND id <> $2',
      [novoEmail, usuarioAtual.id]
    );
    if (emailEmUso) {
      await registrarLogErro(req, 'Perfil: e-mail ja cadastrado por outro usuario (409)', { email: novoEmail, detalhes: { conflito_com_usuario_id: emailEmUso.id } });
      return res.status(409).json({ erro: 'E-mail já cadastrado por outro usuário' });
    }

    let result;
    if (passNova !== undefined && passNova !== null && String(passNova) !== '') {
      const senhaHash = await bcrypt.hash(String(passNova), 10);
      result = await pool.query(
        `UPDATE usuarios SET nome = $1, email = $2, senha_hash = $3, token_version = token_version + 1 WHERE id = $4
         RETURNING id, nome, email, papel, ativo, token_version, criado_em`,
        [novoNome, novoEmail, senhaHash, usuarioAtual.id]
      );
    } else {
      result = await pool.query(
        `UPDATE usuarios SET nome = $1, email = $2 WHERE id = $3
         RETURNING id, nome, email, papel, ativo, token_version, criado_em`,
        [novoNome, novoEmail, usuarioAtual.id]
      );
    }

    const atualizado = result.rows[0];
    const campos = [];
    if (nome !== undefined && String(nome).trim() !== usuarioAtual.nome) campos.push('nome');
    if (email !== undefined && String(email).trim().toLowerCase() !== usuarioAtual.email) campos.push('e-mail');
    if (passNova !== undefined && String(passNova) !== '') campos.push('senha');
    await registrarLogAcao(req, `Atualizou o perfil (${campos.length ? campos.join(', ') : 'sem alteracoes visiveis'})`, usuarioPublico(atualizado));
    return res.json({
      mensagem: 'Perfil atualizado com sucesso',
      usuario: usuarioPublico(atualizado),
      token: gerarToken(atualizado)
    });
  } catch (error) {
    if (error && error.code === '23505') {
      await registrarLogErro(req, 'Perfil: e-mail ja cadastrado por outro usuario (409)', { email: novoEmail });
      return res.status(409).json({ erro: 'E-mail já cadastrado por outro usuário' });
    }
    logError('Erro ao atualizar perfil:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// ============================ TAREFAS (AUTENTICADAS E ISOLADAS) ============================

// GET /api/tarefas - Listar apenas as tarefas do usuário autenticado
// Filtros (query params): status, prioridade, categoria, busca, data_inicio, data_fim
app.get('/api/tarefas', autenticar, async (req, res) => {
  try {
    const { status, prioridade, categoria, busca, data_inicio, data_fim } = req.query;
    const params = [req.usuario.id];
    const conditions = ['usuario_id = $1'];

    if (status) {
      params.push(status);
      conditions.push(`status = $${params.length}`);
    }
    if (prioridade) {
      params.push(prioridade);
      conditions.push(`prioridade = $${params.length}`);
    }
    if (categoria) {
      params.push(categoria);
      conditions.push(`categoria = $${params.length}`);
    }
    if (busca) {
      params.push(`%${String(busca)}%`);
      const p = `$${params.length}`;
      conditions.push(`(titulo ILIKE ${p} OR descricao ILIKE ${p} OR categoria ILIKE ${p})`);
    }
    if (data_inicio) {
      params.push(data_inicio);
      conditions.push(`prazo >= $${params.length}`);
    }
    if (data_fim) {
      params.push(data_fim);
      conditions.push(`prazo <= $${params.length}`);
    }

    const query = 'SELECT * FROM tarefas WHERE ' + conditions.join(' AND ') + ' ORDER BY data_criacao DESC';

    const tarefas = await dbAll(query, params);
    res.json(tarefas);
  } catch (error) {
    logError('Erro ao listar tarefas:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/tarefas/:id - Buscar tarefa do próprio usuário
app.get('/api/tarefas/:id', autenticar, async (req, res) => {
  try {
    const { id } = req.params;
    if (!idValido(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    const tarefa = await dbGet('SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, req.usuario.id]);

    if (!tarefa) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    res.json(tarefa);
  } catch (error) {
    logError('Erro ao buscar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// POST /api/tarefas - Criar tarefa vinculada ao usuário autenticado
app.post('/api/tarefas', autenticar, async (req, res) => {
  try {
    const erros = validarTarefa(req.body);
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const { titulo, descricao, prazo, prioridade, categoria, status } = req.body;

    const result = await pool.query(`
      INSERT INTO tarefas (titulo, descricao, prazo, prioridade, categoria, status, usuario_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer', req.usuario.id]);
    const criada = result.rows[0];
    await registrarLogAcao(req, `Criou a tarefa: ${criada.titulo}`, resumoTarefa(criada));
    await registrarHistoricoTarefa({ taskId: criada.id, userId: req.usuario.id, action: 'criacao', field: null, oldValue: null, newValue: JSON.stringify(resumoTarefa(criada)) });
    res.status(201).json(criada);
  } catch (error) {
    logError('Erro ao criar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// PUT /api/tarefas/:id - Atualizar tarefa (somente a própria)
app.put('/api/tarefas/:id', autenticar, async (req, res) => {
  try {
    const { id } = req.params;
    if (!idValido(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    const erros = validarTarefa(req.body);

    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }

    const tarefaExistente = await dbGet(
      'SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2',
      [id, req.usuario.id]
    );
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    const { titulo, descricao, prazo, prioridade, categoria, status } = req.body;

    await dbRun(`
      UPDATE tarefas
      SET titulo = $1, descricao = $2, prazo = $3, prioridade = $4, categoria = $5, status = $6
      WHERE id = $7 AND usuario_id = $8
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer', id, req.usuario.id]);

    const tarefaAtualizada = await dbGet(
      'SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2',
      [id, req.usuario.id]
    );
    
    // Registrar histórico para mudanças específicas
    if (tarefaExistente.status !== tarefaAtualizada.status) {
      await registrarHistoricoTarefa({ taskId: id, userId: req.usuario.id, action: 'mudanca_status', field: 'status', oldValue: tarefaExistente.status, newValue: tarefaAtualizada.status });
      await registrarLogAcao(req, `Moveu a tarefa para ${tarefaAtualizada.status}: ${tarefaAtualizada.titulo}`, {
        de: tarefaExistente.status,
        para: tarefaAtualizada.status,
        tarefa: resumoTarefa(tarefaAtualizada)
      });
    }
    if (tarefaExistente.prioridade !== tarefaAtualizada.prioridade) {
      await registrarHistoricoTarefa({ taskId: id, userId: req.usuario.id, action: 'mudanca_prioridade', field: 'prioridade', oldValue: tarefaExistente.prioridade, newValue: tarefaAtualizada.prioridade });
    }
    if (tarefaExistente.prazo !== tarefaAtualizada.prazo) {
      await registrarHistoricoTarefa({ taskId: id, userId: req.usuario.id, action: 'mudanca_prazo', field: 'prazo', oldValue: tarefaExistente.prazo, newValue: tarefaAtualizada.prazo });
    }
    
    if (tarefaExistente.status === tarefaAtualizada.status) {
      await registrarLogAcao(req, `Editou a tarefa: ${tarefaAtualizada.titulo}`, resumoTarefa(tarefaAtualizada));
    }
    res.json(tarefaAtualizada);
  } catch (error) {
    logError('Erro ao atualizar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// DELETE /api/tarefas/:id - Deletar tarefa (somente a própria)
app.delete('/api/tarefas/:id', autenticar, async (req, res) => {
  try {
    const { id } = req.params;
    if (!idValido(id)) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    const tarefaExistente = await dbGet(
      'SELECT * FROM tarefas WHERE id = $1 AND usuario_id = $2',
      [id, req.usuario.id]
    );
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    await dbRun('DELETE FROM tarefas WHERE id = $1 AND usuario_id = $2', [id, req.usuario.id]);
    await registrarLogAcao(req, `Excluiu a tarefa: ${tarefaExistente.titulo}`, resumoTarefa(tarefaExistente));
    res.json({ mensagem: 'Tarefa deletada com sucesso' });
  } catch (error) {
    logError('Erro ao deletar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// ============================ DASHBOARD (AUTENTICADO, ISOLADO POR USUÁRIO) ============================

function parseDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}

function formatDate(date) {
  return date.toISOString().split('T')[0];
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function getPeriodRange(period, startDate, endDate) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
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
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      end = new Date(now);
      break;
    case 'last_month':
      start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      end = new Date(now.getFullYear(), now.getMonth(), 0);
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
  return dbAll(
    `SELECT * FROM tarefas
     WHERE usuario_id = $1
       AND data_criacao::date >= $2
       AND data_criacao::date < $3
     ORDER BY data_criacao ASC`,
    [userId, startStr, endStr]
  );
}

async function getCompletedTasksInPeriod(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  return dbAll(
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
}

async function getTaskHistoryForCompletionTime(userId, start, end) {
  const startStr = formatDate(start);
  const endStr = formatDate(addDays(end, 1));
  return dbAll(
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
}

function calculateIndicators(tasks, completedTasks, completionTimes) {
  const total = tasks.length;
  const pendentes = tasks.filter(t => t.status === 'a_fazer').length;
  const emDesenvolvimento = tasks.filter(t => t.status === 'em_desenvolvimento').length;
  const emRevisao = tasks.filter(t => t.status === 'em_revisao').length;
  const concluidas = tasks.filter(t => t.status === 'concluido').length;
  const urgentes = tasks.filter(t => t.prioridade === 'urgente').length;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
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

// GET /api/dashboard - Dashboard do usuário autenticado com indicadores e gráficos
app.get('/api/dashboard', autenticar, async (req, res) => {
  try {
    const { period = '7d', startDate, endDate } = req.query;
    const userId = req.usuario.id;

    const { start, end } = getPeriodRange(period, startDate, endDate);
    if (!start || !end) {
      return res.status(400).json({ erro: 'Período inválido. Use period (today, yesterday, 7d, 30d, this_month, last_month, custom) ou startDate/endDate (YYYY-MM-DD).' });
    }

    const [tasks, completedTasks, completionTimes] = await Promise.all([
      getTasksInPeriod(userId, start, end),
      getCompletedTasksInPeriod(userId, start, end),
      getTaskHistoryForCompletionTime(userId, start, end)
    ]);

    const indicadores = calculateIndicators(tasks, completedTasks, completionTimes);
    const graficos = generateChartData(tasks, completedTasks, start, end);

    res.json({
      periodo: { inicio: formatDate(start), fim: formatDate(end), period },
      indicadores,
      graficos
    });
  } catch (error) {
    logError('Erro ao gerar dashboard:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// ============================ ADMINISTRAÇÃO ============================

// GET /api/admin/usuarios - Listar todos os usuários (sem senha_hash)
app.get('/api/admin/usuarios', autenticar, somenteAdmin, async (req, res) => {
  try {
    const usuarios = await dbAll(
      'SELECT id, nome, email, papel, ativo, criado_em FROM usuarios ORDER BY id ASC'
    );
    res.json(usuarios);
  } catch (error) {
    logError('Erro ao listar usuários (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// PATCH /api/admin/usuarios/:id/status - Ativar/desativar usuário
app.patch('/api/admin/usuarios/:id/status', autenticar, somenteAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!idValido(id)) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }
    const { ativo } = req.body || {};

    if (typeof ativo !== 'boolean') {
      return res.status(400).json({ erro: "O campo 'ativo' deve ser true ou false" });
    }

    const alvo = await dbGet('SELECT id, nome, email, papel, ativo FROM usuarios WHERE id = $1', [id]);
    if (!alvo) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }

    if (ativo === false && Number(id) === Number(req.usuario.id)) {
      return res.status(400).json({ erro: 'Você não pode desativar sua própria conta.' });
    }
    if (ativo === false && alvo.papel === 'admin') {
      const outrosAdmins = await dbGet("SELECT COUNT(*)::int AS total FROM usuarios WHERE papel = 'admin' AND ativo = true AND id <> $1", [id]);
      if (outrosAdmins.total === 0) {
        return res.status(400).json({ erro: 'Não é possível desativar o último administrador ativo do sistema.' });
      }
    }

    const result = await pool.query(
      `UPDATE usuarios SET ativo = $1 WHERE id = $2
       RETURNING id, nome, email, papel, ativo, criado_em`,
      [ativo, id]
    );

    await registrarLogAcao(req, `${ativo ? 'Ativou' : 'Desativou'} o usuário ${result.rows[0].nome} (${result.rows[0].email})`, usuarioPublico(result.rows[0]));
    res.json({ mensagem: ativo ? 'Usuário ativado com sucesso' : 'Usuário desativado com sucesso', usuario: result.rows[0] });
  } catch (error) {
    logError('Erro ao alterar status do usuário (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// PATCH /api/admin/usuarios/:id/papel - Alterar papel entre 'usuario' e 'admin'
app.patch('/api/admin/usuarios/:id/papel', autenticar, somenteAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!idValido(id)) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }
    const { papel } = req.body || {};

    if (!['usuario', 'admin'].includes(papel)) {
      return res.status(400).json({ erro: "Papel inválido. Use 'usuario' ou 'admin'." });
    }

    const alvo = await dbGet('SELECT id, nome, email, papel, ativo FROM usuarios WHERE id = $1', [id]);
    if (!alvo) {
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }

    if (papel === 'usuario' && alvo.papel === 'admin') {
      if (Number(id) === Number(req.usuario.id)) {
        return res.status(400).json({ erro: 'Você não pode rebaixar sua própria conta de administrador.' });
      }
      const outrosAdmins = await dbGet("SELECT COUNT(*)::int AS total FROM usuarios WHERE papel = 'admin' AND ativo = true AND id <> $1", [id]);
      if (outrosAdmins.total === 0) {
        return res.status(400).json({ erro: 'Não é possível rebaixar o último administrador ativo do sistema.' });
      }
    }

    const result = await pool.query(
      `UPDATE usuarios SET papel = $1 WHERE id = $2
       RETURNING id, nome, email, papel, ativo, criado_em`,
      [papel, id]
    );

    await registrarLogAcao(req, `Alterou o papel de ${result.rows[0].nome} (${result.rows[0].email}) para ${papel}`, usuarioPublico(result.rows[0]));
    res.json({ mensagem: 'Papel atualizado com sucesso', usuario: result.rows[0] });
  } catch (error) {
    logError('Erro ao alterar papel do usuário (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/admin/tarefas - Todas as tarefas de todos os usuarios (com nome/email do dono)
app.get('/api/admin/tarefas', autenticar, somenteAdmin, async (req, res) => {
  try {
    const tarefas = await dbAll(`
      SELECT
        t.id, t.titulo, t.descricao, t.prazo, t.prioridade, t.categoria, t.status, t.data_criacao, t.usuario_id,
        u.nome AS usuario_nome,
        u.email AS usuario_email
      FROM tarefas t
      LEFT JOIN usuarios u ON u.id = t.usuario_id
      ORDER BY t.data_criacao DESC, t.id DESC
      LIMIT 1000
    `);
    res.json(tarefas);
  } catch (error) {
    logError('Erro ao listar tarefas (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/admin/resumo - Indicadores gerais do sistema
app.get('/api/admin/resumo', autenticar, somenteAdmin, async (req, res) => {
  try {
    const resumo = await dbGet(`
      SELECT
        (SELECT COUNT(*) FROM usuarios) AS total_usuarios,
        (SELECT COUNT(*) FROM usuarios WHERE ativo = true) AS usuarios_ativos,
        (SELECT COUNT(*) FROM tarefas) AS total_tarefas
    `);
    res.json({
      total_usuarios: Number(resumo.total_usuarios),
      usuarios_ativos: Number(resumo.usuarios_ativos),
      total_tarefas: Number(resumo.total_tarefas)
    });
  } catch (error) {
    logError('Erro ao gerar resumo (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// POST /api/presenca - Atualiza aba atual e atividade do usuario (em memoria)
app.post('/api/presenca', autenticar, async (req, res) => {
  const abaAtual = req.body ? req.body.aba_atual : undefined;
  atualizarPresenca(req.usuario.id, abaAtual);
  const registro = presenca.get(req.usuario.id);
  return res.json({
    ok: true,
    usuario_id: req.usuario.id,
    aba_atual: registro ? registro.aba_atual : null,
    ultima_atividade: registro ? new Date(registro.ultima_atividade).toISOString() : null,
    req_por_minuto: registro ? registro.req_por_minuto : 0
  });
});

// GET /api/admin/ao-vivo - Presenca dos usuarios + feed recente de logs
app.get('/api/admin/ao-vivo', autenticar, somenteAdmin, async (req, res) => {
  try {
    const usuarios = await dbAll(
      'SELECT id, nome, email, papel, ativo, criado_em FROM usuarios ORDER BY id ASC'
    );
    const agora = Date.now();
    const usuariosComPresenca = usuarios.map((usuario) => {
      const registro = presenca.get(usuario.id);
      return {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        papel: usuario.papel,
        ativo: usuario.ativo,
        criado_em: usuario.criado_em,
        aba_atual: registro ? registro.aba_atual : null,
        ultima_atividade: registro ? new Date(registro.ultima_atividade).toISOString() : null,
        segundos_desde_ultima_atividade: registro ? Math.floor((agora - registro.ultima_atividade) / 1000) : null,
        req_por_minuto: registro ? registro.req_por_minuto : 0
      };
    });
    const logsRecentes = await dbAll(
      "SELECT id, usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes, criado_em FROM logs_sistema WHERE tipo IN ('acao', 'erro') ORDER BY id DESC LIMIT 30"
    );
    res.json({ usuarios: usuariosComPresenca, logs_recentes: logsRecentes });
  } catch (error) {
    logError('Erro ao listar ao vivo (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/admin/ultimas-acoes - Logs de acao com filtros opcionais
app.get('/api/admin/ultimas-acoes', autenticar, somenteAdmin, async (req, res) => {
  try {
    const { busca, periodo } = req.query;
    const params = [];
    const conditions = ["tipo = 'acao'"];

    if (periodo === 'dia') conditions.push("criado_em >= NOW() - INTERVAL '1 day'");
    else if (periodo === 'semana') conditions.push("criado_em >= NOW() - INTERVAL '7 days'");
    else if (periodo === 'mes') conditions.push("criado_em >= NOW() - INTERVAL '30 days'");

    if (busca) {
      params.push(`%${String(busca)}%`);
      const p = `$${params.length}`;
      conditions.push(`(usuario_nome ILIKE ${p} OR usuario_email ILIKE ${p} OR descricao ILIKE ${p})`);
    }

    const query = 'SELECT id, usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes, criado_em FROM logs_sistema WHERE ' + conditions.join(' AND ') + ' ORDER BY id DESC LIMIT 500';
    const logs = await dbAll(query, params);
    res.json(logs);
  } catch (error) {
    logError('Erro ao listar ultimas acoes (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/admin/bugs - Logs de erro para investigacao
app.get('/api/admin/bugs', autenticar, somenteAdmin, async (req, res) => {
  try {
    const logs = await dbAll(
      "SELECT id, usuario_id, usuario_nome, usuario_email, tipo, descricao, detalhes, criado_em FROM logs_sistema WHERE tipo = 'erro' ORDER BY id DESC LIMIT 500"
    );
    res.json(logs);
  } catch (error) {
    logError('Erro ao listar bugs (admin):', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// Rota de health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Rotas /api desconhecidas retornam JSON 404 (nunca o HTML do SPA)
app.use('/api', (req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada' });
});

// Rota catch-all para servir o index.html (SPA fallback)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Iniciar servidor (após conectar ao PostgreSQL, criar/adaptar as tabelas e rodar o seed)
async function iniciarServidor() {
  const client = await pool.connect();
  client.release();
  console.log('Conectado ao banco de dados PostgreSQL');
  await inicializarBanco();
  await seedAdminInicial();
  const server = app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
    console.log(`API disponível em http://localhost:${PORT}/api`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Porta ${PORT} já está em uso. Defina outra PORT no .env ou feche o outro processo.`);
    } else {
      console.error('Erro ao iniciar o servidor:', err.message);
    }
    process.exit(1);
  });
  return server;
}

if (require.main === module) {
  iniciarServidor().catch((error) => {
    logError('Erro ao iniciar o servidor/banco de dados:', error);
    process.exit(1);
  });
}

module.exports = { app, pool, iniciarServidor, inicializarBanco };