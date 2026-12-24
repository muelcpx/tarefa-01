# Infraestrutura e operação

## Ambientes

### Desenvolvimento

1. Copie `.env.example` para `.env`.
2. Defina `NODE_ENV=development`, `DATABASE_URL` para um PostgreSQL de desenvolvimento e `PORT` (padrão `3000`).
3. Defina `ADMIN_INITIAL_PASSWORD` se o banco ainda não tiver um administrador. Use uma senha com pelo menos 12 caracteres, letras e números.
4. Configure `INTEGRATION_ENCRYPTION_KEY` para testar integrações criptografadas.
5. Execute `npm ci` e `npm run dev`.

### Testes

1. Crie `.env.test` localmente com `TEST_DATABASE_URL` (ou `DATABASE_URL_TEST`) apontando para um banco de testes isolado. Não é necessário configurar `DATABASE_URL` nem credenciais de produção.
2. Execute `npm test`. O runner remove `DATABASE_URL` e injeta segredos efêmeros de teste.
3. Em todos os testes, o pool força `search_path=test`, cria esse schema se necessário e verifica que o caminho ativo contém somente `test` antes de criar tabelas. A inicialização falha se essa condição não for satisfeita.

Use um banco exclusivo para testes mesmo quando o schema é isolado: os registros de teste permanecem nesse schema entre execuções.

### Produção

Configure no provedor de execução:

- `NODE_ENV=production`
- `DATABASE_URL` para o PostgreSQL de produção, com TLS habilitado
- `INTEGRATION_ENCRYPTION_KEY` como chave AES de 32 bytes (Base64 ou 64 caracteres hexadecimais)
- `PORT`, normalmente fornecida pelo provedor
- `ADMIN_INITIAL_PASSWORD` somente quando for necessário criar o administrador inicial

O processo recusa ambientes `NODE_ENV` desconhecidos, URL de banco inválida e ausência da chave de criptografia em produção. `DB_SSL_DISABLE=true` é proibido em produção. O endpoint `GET /health` retorna somente o estado da aplicação e se o banco está acessível; falhas retornam HTTP 503 sem detalhes de conexão.

## Docker

O Dockerfile usa Node 20 Alpine, instalação reproduzível com `npm ci --omit=dev`, usuário não-root e health check em `/health`.

```sh
docker build -t tarefa-01:local .
docker run --rm -p 3000:3000 \
  --env-file .env.production \
  -e NODE_ENV=production \
  -e PORT=3000 \
  tarefa-01:local
```

Mantenha `.env.production` fora do repositório. O `.dockerignore` também exclui `.env*`, dependências locais, testes, documentação e logs do contexto da imagem.

## Deploy

### Render

1. Faça backup do banco antes de uma versão que altere o schema.
2. Crie ou selecione um Web Service ligado ao repositório e escolha Docker como runtime, usando o `Dockerfile` da raiz.
3. Configure `NODE_ENV=production`, `DATABASE_URL` e `INTEGRATION_ENCRYPTION_KEY` como variáveis secretas no painel. Defina `ADMIN_INITIAL_PASSWORD` apenas se ainda não existir um administrador.
4. Configure o health-check path como `/health`; deixe o Render fornecer `PORT`.
5. Inicie o deploy e aguarde o health check ficar saudável.
6. Faça smoke tests de login, listagem de tarefas e uma rota de leitura antes de anunciar a versão.

### Docker

1. Construa uma imagem versionada: `docker build -t tarefa-01:<versao> .`.
2. Publique a imagem no registry autorizado.
3. Configure as variáveis secretas no orquestrador; não as passe em argumentos de build nem as inclua na imagem.
4. Atualize o serviço para a nova tag, mantendo a versão anterior disponível para rollback.
5. Aguarde `/health` e execute os smoke tests antes de concluir o deploy.

## Rollback rápido

1. Interrompa novos deploys e registre a tag/imagem que apresentou o problema.
2. Reimplante a última tag conhecida como saudável (ou selecione o deploy anterior no Render).
3. Restaure as variáveis e a chave de criptografia correspondentes à versão anterior; não gere uma chave nova para tentar corrigir dados já criptografados.
4. Verifique `/health`, login e leitura de dados.
5. Se o deploy aplicou uma alteração incompatível no banco, não reverta schema às cegas: restaure primeiro em uma instância isolada, valide a integridade e só então execute o procedimento aprovado de recuperação.

## Backup e restauração PostgreSQL

Use `pg_dump` e `pg_restore` compatíveis com a versão do PostgreSQL do Supabase. Guarde os arquivos criptografados fora do repositório e teste restaurações periodicamente.

```sh
# Backup custom, adequado para pg_restore
pg_dump --format=custom --no-owner --no-acl \
  --dbname="$DATABASE_URL" \
  --file="tarefa-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Restauração em um banco-alvo explicitamente escolhido
pg_restore --verbose --no-owner --no-acl --clean --if-exists \
  --dbname="$RESTORE_DATABASE_URL" "tarefa-backup.dump"
```

Para dumps SQL simples:

```sh
pg_dump --format=plain --no-owner --no-acl --dbname="$DATABASE_URL" > tarefa-backup.sql
psql "$RESTORE_DATABASE_URL" --set ON_ERROR_STOP=1 --file=tarefa-backup.sql
```

**Atenção:** `--clean` remove objetos existentes no destino. Confirme cuidadosamente `RESTORE_DATABASE_URL` antes de restaurar; nunca aponte um teste de restauração para produção. Para credenciais com caracteres especiais, use um arquivo `.pgpass` protegido ou o gerenciador de segredos do provedor em vez de gravá-las no histórico do shell.

Execute `npm run backup-restore-test` para simular exportação, limpeza, restauração e verificação de integridade em uma tabela temporária, exclusivamente com `NODE_ENV=test` e `search_path=test`.
