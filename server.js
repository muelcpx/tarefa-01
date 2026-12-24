'use strict';

const path = require('path');
const dotenv = require('dotenv');
const environmentAtLaunch = process.env.NODE_ENV || 'development';
process.env.NODE_ENV = environmentAtLaunch;
const environmentFile = environmentAtLaunch === 'test' ? '.env.test' : '.env';
const loadedEnvironment = dotenv.config({
  path: path.join(__dirname, environmentFile),
  override: false,
  quiet: true
});
if (process.env.NODE_ENV === 'test' && loadedEnvironment.parsed) {
  const testUrl = loadedEnvironment.parsed.TEST_DATABASE_URL
    || loadedEnvironment.parsed.DATABASE_URL_TEST
    || loadedEnvironment.parsed.DATABASE_URL;
  if (!process.env.TEST_DATABASE_URL && !process.env.DATABASE_URL_TEST && testUrl) {
    process.env.TEST_DATABASE_URL = testUrl;
  }
}

const { validateEnvironment } = require('./src/config');
validateEnvironment();
const { app, inicializar, pool, seedAdmin } = require('./src/app');

const PORT = Number(process.env.PORT || 3000);

async function iniciarServidor() {
  await inicializar();
  
  const server = app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
    console.log(`API disponível em http://localhost:${PORT}/api`);
    console.log(`Health check: http://localhost:${PORT}/health`);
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