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
app.use(express.json());
app.use(express.static('public'));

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
  console.log('Tabelas usuarios e tarefas prontas no PostgreSQL');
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
    { id: usuario.id, email: usuario.email, papel: usuario.papel },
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

// Middleware de autenticação: exige token JWT válido (Bearer)
async function autenticar(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const partes = authHeader.split(' ');
    const token = partes.length === 2 && partes[0] === 'Bearer' ? partes[1] : null;

    if (!token) {
      return res.status(401).json({ erro: 'Não autorizado. Token não informado.' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (erroToken) {
      return res.status(401).json({ erro: 'Token inválido ou expirado.' });
    }

    const usuario = await dbGet(
      'SELECT id, nome, email, papel, ativo, criado_em FROM usuarios WHERE id = $1',
      [payload.id]
    );
    if (!usuario) {
      return res.status(401).json({ erro: 'Não autorizado. Usuário não encontrado.' });
    }
    if (!usuario.ativo) {
      return res.status(403).json({ erro: 'Usuário desativado. Acesso negado.' });
    }

    req.usuario = usuario;
    return next();
  } catch (error) {
    logError('Erro no middleware de autenticação:', error);
    return res.status(500).json({ erro: 'Erro interno do servidor' });
  }
}

// Middleware de administrador: exige papel = 'admin'
function somenteAdmin(req, res, next) {
  if (!req.usuario || req.usuario.papel !== 'admin') {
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
    return res.status(201).json({
      mensagem: 'Usuário cadastrado com sucesso',
      usuario: usuarioPublico(usuario),
      token: gerarToken(usuario)
    });
  } catch (error) {
    if (error && error.code === '23505') {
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

    if (!email || !senha) {
      return res.status(400).json({ erro: 'E-mail e senha são obrigatórios' });
    }

    const usuario = await dbGet('SELECT * FROM usuarios WHERE email = $1', [email]);
    if (!usuario) {
      return res.status(401).json({ erro: 'Credenciais inválidas' });
    }
    if (!usuario.ativo) {
      return res.status(403).json({ erro: 'Usuário desativado. Acesso negado.' });
    }

    const senhaConfere = await bcrypt.compare(String(senha), usuario.senha_hash);
    if (!senhaConfere) {
      return res.status(401).json({ erro: 'Credenciais inválidas' });
    }

    return res.json({
      token: gerarToken(usuario),
      usuario: usuarioPublico(usuario)
    });
  } catch (error) {
    logError('Erro ao fazer login:', error);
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
    const { nome, email, senha } = req.body || {};
    const usuarioAtual = req.usuario;

    const novoNome = nome !== undefined ? String(nome).trim() : usuarioAtual.nome;
    const novoEmail = email !== undefined ? String(email).trim().toLowerCase() : usuarioAtual.email;

    if (!novoNome) {
      return res.status(400).json({ erro: 'Nome é obrigatório' });
    }
    if (!emailValido(novoEmail)) {
      return res.status(400).json({ erro: 'E-mail inválido' });
    }
    if (senha !== undefined && senha !== null && String(senha).length < 6) {
      return res.status(400).json({ erro: 'A senha deve ter pelo menos 6 caracteres' });
    }

    const emailEmUso = await dbGet(
      'SELECT id FROM usuarios WHERE email = $1 AND id <> $2',
      [novoEmail, usuarioAtual.id]
    );
    if (emailEmUso) {
      return res.status(409).json({ erro: 'E-mail já cadastrado por outro usuário' });
    }

    let result;
    if (senha) {
      const senhaHash = await bcrypt.hash(String(senha), 10);
      result = await pool.query(
        `UPDATE usuarios SET nome = $1, email = $2, senha_hash = $3 WHERE id = $4
         RETURNING id, nome, email, papel, ativo, criado_em`,
        [novoNome, novoEmail, senhaHash, usuarioAtual.id]
      );
    } else {
      result = await pool.query(
        `UPDATE usuarios SET nome = $1, email = $2 WHERE id = $3
         RETURNING id, nome, email, papel, ativo, criado_em`,
        [novoNome, novoEmail, usuarioAtual.id]
      );
    }

    const atualizado = result.rows[0];
    return res.json({
      mensagem: 'Perfil atualizado com sucesso',
      usuario: usuarioPublico(atualizado),
      token: gerarToken(atualizado)
    });
  } catch (error) {
    if (error && error.code === '23505') {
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
    res.status(201).json(result.rows[0]);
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
    res.json({ mensagem: 'Tarefa deletada com sucesso' });
  } catch (error) {
    logError('Erro ao deletar tarefa:', error);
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

    res.json({ mensagem: 'Papel atualizado com sucesso', usuario: result.rows[0] });
  } catch (error) {
    logError('Erro ao alterar papel do usuário (admin):', error);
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

// Rota de health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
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
  app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
    console.log(`API disponível em http://localhost:${PORT}/api`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });
}

iniciarServidor().catch((error) => {
  logError('Erro ao iniciar o servidor/banco de dados:', error);
  process.exit(1);
});