require('dotenv').config();
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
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

// Inicialização do banco de dados SQLite
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    logError('Erro ao conectar ao banco de dados:', err);
  } else {
    console.log('Conectado ao banco de dados SQLite');
  }
});

// Criar tabela tarefas
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS tarefas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      descricao TEXT,
      prazo DATE,
      prioridade TEXT NOT NULL CHECK (prioridade IN ('baixa', 'media', 'alta', 'urgente')),
      categoria TEXT,
      status TEXT NOT NULL DEFAULT 'a_fazer' CHECK (status IN ('a_fazer', 'em_desenvolvimento', 'em_revisao', 'concluido')),
      data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
});

// Helper functions para promisificar operações do sqlite3
function dbAll(query, params = []) {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function dbGet(query, params = []) {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbRun(query, params = []) {
  return new Promise((resolve, reject) => {
    db.run(query, params, function(err) {
      if (err) reject(err);
      else resolve({ lastInsertRowid: this.lastID, changes: this.changes });
    });
  });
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
      conditions.push('status = ?');
      params.push(status);
    }
    if (prioridade) {
      conditions.push('prioridade = ?');
      params.push(prioridade);
    }
    if (categoria) {
      conditions.push('categoria = ?');
      params.push(categoria);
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
    const tarefa = await dbGet('SELECT * FROM tarefas WHERE id = ?', [id]);
    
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
    
    const result = await dbRun(`
      INSERT INTO tarefas (titulo, descricao, prazo, prioridade, categoria, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer']);
    
    const novaTarefa = await dbGet('SELECT * FROM tarefas WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json(novaTarefa);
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
    
    const tarefaExistente = await dbGet('SELECT * FROM tarefas WHERE id = ?', [id]);
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    
    const { titulo, descricao, prazo, prioridade, categoria, status } = req.body;
    
    await dbRun(`
      UPDATE tarefas 
      SET titulo = ?, descricao = ?, prazo = ?, prioridade = ?, categoria = ?, status = ?
      WHERE id = ?
    `, [titulo, descricao || null, prazo || null, prioridade || 'media', categoria || null, status || 'a_fazer', id]);
    
    const tarefaAtualizada = await dbGet('SELECT * FROM tarefas WHERE id = ?', [id]);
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
    
    const tarefaExistente = await dbGet('SELECT * FROM tarefas WHERE id = ?', [id]);
    if (!tarefaExistente) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    
    await dbRun('DELETE FROM tarefas WHERE id = ?', [id]);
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

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
  console.log(`API disponível em http://localhost:${PORT}/api`);
  console.log(`Health check: http://localhost:${PORT}/api/health`);
});