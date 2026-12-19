'use strict';

require('dotenv').config();
const { app, inicializar, pool, seedAdmin } = require('./src/app');

const PORT = process.env.PORT || 3000;

async function iniciarServidor() {
  await inicializar();
  
  const server = app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
    console.log(`API disponível em http://localhost:${PORT}/api`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });

  // Graceful shutdown
  process.on('SIGTERM', async () => {
    console.log('SIGTERM recebido, encerrando servidor...');
    server.close(() => {
      console.log('Servidor encerrado');
      process.exit(0);
    });
  });

  process.on('SIGINT', async () => {
    console.log('SIGINT recebido, encerrando servidor...');
    server.close(() => {
      console.log('Servidor encerrado');
      process.exit(0);
    });
  });
  
  return server;
}

async function main() {
  await iniciarServidor();
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Erro ao iniciar servidor:', error);
    process.exit(1);
  });
}

module.exports = { app, pool, iniciarServidor, inicializar, seedAdmin };