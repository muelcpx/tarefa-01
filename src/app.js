'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const { initializeDatabase, seedAdmin, getPool } = require('./config/database');
const { initializeAutomationDatabase } = require('../database');
const { errorHandler } = require('./middlewares/errorHandler');
const { sanitizeForLogs, sanitizeRequestForLogs } = require('./utils/logSanitizer');
const pool = getPool();

const app = express();

// Middleware
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Configuração de logs de erro
const logsDir = path.join(__dirname, '..', 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const errorLogStream = fs.createWriteStream(path.join(logsDir, 'erros.log'), { flags: 'a' });

function logError(message, error) {
  const timestamp = new Date().toISOString();
  const safeMessage = sanitizeForLogs(message);
  const safeError = sanitizeForLogs(error);
  const errorText = typeof safeError === 'string' ? safeError : JSON.stringify(safeError);
  const logEntry = `[${timestamp}] ${safeMessage}\n${errorText}\n\n`;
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

// Registra automaticamente qualquer resposta 5xx
app.use((req, res, next) => {
  const jsonOriginal = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      const { registrarLogErro } = require('./utils/logger');
      const safeRequest = sanitizeRequestForLogs(req);
      const safeMessage = sanitizeForLogs((body && body.erro) || 'Erro interno do servidor');
      registrarLogErro(safeRequest, safeMessage, {
        detalhes: sanitizeForLogs({
          rota: `${req.method} ${req.originalUrl || req.url}`,
          status: res.statusCode
        })
      });
    }
    return jsonOriginal(body);
  };
  next();
});

// Rate limit para login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas de login. Tente novamente em alguns minutos.' }
});

// Rotas
const authRoutes = require('./routes/auth.routes');
const tarefaRoutes = require('./routes/tarefa.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const adminRoutes = require('./routes/admin.routes');
const integrationRoutes = require('./routes/integrationRoutes');
const queueRoutes = require('./routes/queueRoutes');
const bulkTaskRoutes = require('./routes/bulkTaskRoutes');
const { recoverInterruptedJobs } = require('./services/queueService');
const automationRoutes = require('./routes/automationRoutes');
const {
  startAutomationEventListener,
  startAutomationScheduler
} = require('./services/automationService');
const { autenticar } = require('./middlewares/auth');
const { validatePresenca } = require('./validators');
const { postPresenca } = require('./controllers/auth.controller');

app.use('/api/auth', authRoutes);
app.use('/api/tarefas', tarefaRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/queues', queueRoutes);
app.use('/api/tasks', bulkTaskRoutes);
app.use('/api/automations', autenticar, automationRoutes);

// POST /api/presenca - Rota direta (não sob /api/auth)
app.post('/api/presenca', autenticar, (req, res, next) => {
  const resultado = validatePresenca(req.body);
  if (resultado.errors && resultado.errors.length > 0) {
    return res.status(400).json({ erros: resultado.errors });
  }
  next();
}, postPresenca);

async function healthCheck(req, res) {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ok', database: 'connected' });
  } catch (error) {
    logError('Health check database connection failed', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
}

app.get('/health', healthCheck);
app.get('/api/health', healthCheck);

// 404 para rotas /api não encontradas
app.use('/api', (req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada' });
});
app.use(errorHandler);

// Inicialização do banco de dados
async function inicializar() {
  await initializeDatabase();
  await initializeAutomationDatabase(pool);
  await seedAdmin();
  await recoverInterruptedJobs();
  if (process.env.NODE_ENV !== 'test') {
    startAutomationScheduler();
    await startAutomationEventListener();
  }
  console.log('Banco de dados inicializado e admin seed verificado');
}

module.exports = { app, inicializar };