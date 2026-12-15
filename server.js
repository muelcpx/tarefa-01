require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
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

// Rotas da API

// GET /api/tarefas - Listar todas as tarefas
app.get('/api/tarefas', async (req, res) => {
  try {
    const { status, prioridade, categoria } = req.query;
    let query = 'SELECT * FROM tarefas';
    const params = [];
    const conditions = [];
    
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
    
    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    
    query += ' ORDER BY data_criacao DESC';
    
    const tarefas = await dbAll(query, params);
    res.json(tarefas);
  } catch (error) {
    logError('Erro ao listar tarefas:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// GET /api/tarefas/:id - Buscar tarefa por ID
app.get('/api/tarefas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const tarefa = await dbGet('SELECT * FROM tarefas WHERE id = $1', [id]);
    
    if (!tarefa) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    
    res.json(tarefa);
  } catch (error) {
    logError('Erro ao buscar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// POST /api/tarefas - Criar nova tarefa
app.post('/api/tarefas', async (req, res) => {
  try {
    const erros = validarTarefa(req.body);
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }
    
    const { titulo, descricao, prazo, prioridade, categoria, status } = req.body;
    
    const result = await pool.query(`
      INSERT INTO tarefas (titulo, descricao, prazo, prioridade, categoria, status)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer']);
    res.status(201).json(result.rows[0]);
  } catch (error) {
    logError('Erro ao criar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// PUT /api/tarefas/:id - Atualizar tarefa
app.put('/api/tarefas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const erros = validarTarefa(req.body);
    
    if (erros.length > 0) {
      return res.status(400).json({ erros });
    }
    
    const tarefaExistente = await dbGet('SELECT * FROM tarefas WHERE id = $1', [id]);
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    const { titulo, descricao, prazo, prioridade, categoria, status } = req.body;

    await dbRun(`
      UPDATE tarefas
      SET titulo = $1, descricao = $2, prazo = $3, prioridade = $4, categoria = $5, status = $6
      WHERE id = $7
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer', id]);

    const tarefaAtualizada = await dbGet('SELECT * FROM tarefas WHERE id = $1', [id]);
    res.json(tarefaAtualizada);
  } catch (error) {
    logError('Erro ao atualizar tarefa:', error);
    res.status(500).json({ erro: 'Erro interno do servidor' });
  }
});

// DELETE /api/tarefas/:id - Deletar tarefa
app.delete('/api/tarefas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const tarefaExistente = await dbGet('SELECT * FROM tarefas WHERE id = $1', [id]);
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }

    await dbRun('DELETE FROM tarefas WHERE id = $1', [id]);
    res.json({ mensagem: 'Tarefa deletada com sucesso' });
  } catch (error) {
    logError('Erro ao deletar tarefa:', error);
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

// Iniciar servidor (após conectar ao PostgreSQL e criar/adaptar as tabelas)
async function iniciarServidor() {
  const client = await pool.connect();
  client.release();
  console.log('Conectado ao banco de dados PostgreSQL');
  await inicializarBanco();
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