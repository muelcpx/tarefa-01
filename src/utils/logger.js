'use strict';

const fs = require('fs');
const path = require('path');

const logsDir = path.join(__dirname, '..', '..', 'logs');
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
    const { getPool } = require('../config/database');
    const pool = getPool();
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
    console.error('Falha ao registrar log no sistema:', error.message);
  }
}

async function registrarHistoricoTarefa({ taskId, userId, action, field = null, oldValue = null, newValue = null }) {
  try {
    const { getPool } = require('../config/database');
    const pool = getPool();
    await pool.query(
      `INSERT INTO task_history (task_id, user_id, action, field, old_value, new_value)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [taskId, userId, action, field, oldValue, newValue]
    );
  } catch (error) {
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

module.exports = {
  logError,
  resumoTarefa,
  registrarLog,
  registrarHistoricoTarefa,
  registrarLogAcao,
  registrarLogErro
};