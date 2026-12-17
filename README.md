# Kanban Tasks — Sistema Web de Gestão de Tarefas

> **Desafio 002** · Evolução do Desafio 001: PostgreSQL (Supabase), autenticação JWT com bcrypt, isolamento de dados por usuário, Painel Admin completo, auditoria/logs e monitoramento em tempo real. Node.js + Express no backend e HTML/CSS/JS puro no frontend.

![Status](https://img.shields.io/badge/status-conclu%C3%ADdo-brightgreen) ![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-green) ![Licença](https://img.shields.io/badge/licen%C3%A7a-ISC-blue)

---

## Sumário

- [Visão geral](#visão-geral)
- [Funcionalidades](#funcionalidades)
- [Tecnologias utilizadas](#tecnologias-utilizadas)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Como instalar, configurar e executar](#como-instalar-configurar-e-executar)
- [API REST](#api-rest)
- [Banco de dados](#banco-de-dados)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Segurança e validações](#segurança-e-validações)
- [Testes automatizados](#testes-automatizados)
- [Scripts úteis](#scripts-úteis)
- [Solucionar problemas](#solucionar-problemas)

---

## Visão geral

O **Kanban Tasks** é uma aplicação web multiusuário de gestão de tarefas em quadro Kanban (A Fazer · Em Desenvolvimento · Em Revisão · Concluído), com arrastar-e-soltar persistido. Cada usuário vê **apenas as próprias tarefas**; administradores têm um painel completo com dashboards globais, gerenciamento de usuários, monitoramento ao vivo (presença + console de logs), histórico de ações auditadas e central de erros.

A arquitetura é *full-stack* enxuta: API REST em Node.js/Express servindo JSON e os arquivos estáticos do frontend (HTML/CSS/JS puro, sem framework), com dados em **PostgreSQL no Supabase** (tabelas criadas automaticamente ao iniciar).

## Funcionalidades

- **Quadro Kanban** com as 4 colunas de status, contadores e estatísticas (total, atrasadas, concluídas, urgentes).
- **CRUD completo** de tarefas pelo modal, com título, descrição, categoria, prazo, prioridade e status.
- **Drag and drop** entre colunas (atualização otimista com reversão em caso de erro), concluir/reabrir pelo botão ✓ e identificação automática de **atrasadas** (tag + prazo em vermelho).
- **Filtros**: busca textual, status, prioridade, categoria, **intervalo de datas** (`data_inicio`/`data_fim`) e “somente atrasadas” — os filtros de negócio vão ao backend via query params.
- **Autenticação JWT + bcrypt**: cadastro, login com rate-limit, sessão persistida no `localStorage` e revalidada via `/api/auth/me` a cada carregamento; 401 encerra a sessão automaticamente.
- **Isolamento por usuário**: toda tarefa pertence a um `usuario_id`; outro usuário que tente ler/editar/excluir recebe **404**.
- **Configurações**: editar nome/e-mail, trocar senha e sair da conta.
- **Painel Admin** (apenas `papel === 'admin'`, validado no client e no servidor):
  - *Dashboard Geral*: cards globais + tabela de todas as tarefas do sistema com filtro por dono.
  - *Usuários Ativos*: cards de ativos/total/inativos + ativar/desativar e alterar papel (com trava contra rebaixar a si mesmo ou o último admin).
  - *Atividade ao Vivo*: usuários online com aba atual, tempo desde a última atividade e req/min (polling de 5s + botão Atualizar) e console de eventos em tempo real.
  - *Últimas Ações*: auditoria agrupada por dia/usuário, com busca e filtro de período (dia/semana/mês).
  - *Bugs & Erros*: falhas registradas (401/403/409/500) com severidade, usuário envolvido e motivo.
- **Presença em tempo real**: o frontend envia `POST /api/presenca` a cada navegação e a cada 15 segundos (heartbeat).
- **Notificações (toasts)**, layout **responsivo** (mobile com rolagem horizontal do quadro) e **tema dark SaaS** (`#0d0d0d`/`#141414`/`#262626`).
- **Logs de erro** em arquivo (`logs/erros.log`) + auditoria completa na tabela `logs_sistema`.

## Tecnologias utilizadas

| Tecnologia | Papel no projeto | Por que foi escolhida |
|---|---|---|
| **Node.js** (≥ 18) | Runtime do servidor | Executa JavaScript no servidor com modelo assíncrono orientado a eventos, ideal para uma API leve com muitas requisições curtas; dispensa troca de linguagem entre frontend e backend. |
| **Express 4.18** | Framework web/roteamento | Rotas declarativas, `express.json()` e `express.static()` para o frontend — tudo o que esta API precisa, sem camadas desnecessárias. |
| **PostgreSQL + Supabase** (`pg`) | Banco de dados | Persistência real em produção (o SQLite do Desafio 001 foi substituído na Etapa 1); pool com SSL `rejectUnauthorized: false` e tabelas criadas automaticamente ao iniciar. |
| **jsonwebtoken** | Autenticação JWT | Tokens assinados com `JWT_SECRET` (expiração configurável), verificados no middleware `autenticar` a cada requisição privada. |
| **bcryptjs** | Hash de senhas | Hash + `compare` com custo 10; o hash (`senha_hash`) nunca é retornado pela API. |
| **express-rate-limit** | Proteção do login | Máximo de 10 tentativas a cada 15 minutos por IP (resposta 429) contra força bruta. |
| **HTML5 semântico** | Estrutura da interface | `header`, `main`, `nav`, `article` e formulários com validação nativa. |
| **CSS3 moderno** | Estilização | Variáveis, Grid/Flexbox, `backdrop-filter`, media queries e `prefers-reduced-motion`, em um único arquivo dark SaaS. |
| **JavaScript puro** | Lógica do frontend | `fetch` autenticado, DOM, drag-and-drop HTML5, polling e presença — zero dependências no navegador. |
| **dotenv** | Configuração por ambiente | Carrega o `.env` (URL do banco, segredo JWT) mantendo segredos fora do código versionado. |
| **`node:test`** | Testes automatizados | Runner nativo do Node (sem framework): `tests/api.test.js` sobe o servidor em porta efêmera e valida a API ponta a ponta. |

## Estrutura do projeto

```
tarefa-01/
├── public/                  → Frontend (servido pelo Express)
│   ├── index.html           → Login/cadastro, sidebar, Kanban, Configurações, Painel Admin (5 abas), modal
│   ├── styles.css           → Visual dark SaaS: layout, cards, tabelas, console ao vivo, responsivo
│   └── app.js               → Sessão/token, API autenticada, Kanban, filtros, presença, painel admin
├── tests/
│   └── api.test.js          → Suíte automatizada (node:test): auth, isolamento, permissões, Kanban
├── server.js                → Backend: Express, PostgreSQL, JWT, auditoria, presença e rotas admin
├── logs/erros.log           → Log de erros do servidor (ignorado pelo Git)
├── node_modules/            → Dependências instaladas (ignorado pelo Git)
├── .env                     → Segredos locais (IGNORADO pelo Git — nunca versionar)
├── .env.example             → Modelo de variáveis de ambiente (copiar para .env)
├── .gitignore               → Ignora .env, bancos locais (*.db/*.sqlite/*.sql), logs e dependências
├── package.json             → Metadados, dependências e scripts (start/dev/test)
├── package-lock.json        → Versões exatas das dependências
├── README.md                → Este arquivo
└── RELATORIO_ENTREGA.md     → Relatório técnico de entrega do Desafio 001
```

## Como instalar, configurar e executar

### Pré-requisitos

- **Node.js 18 ou superior** — [nodejs.org](https://nodejs.org)
- **npm** (já vem junto com o Node.js)

### Passo 1 — Instalar as dependências

Na raiz do projeto (onde está o `package.json`):

```bash
npm install
```

Isso baixa Express, `pg`, `bcryptjs`, `jsonwebtoken`, `express-rate-limit` e `dotenv` para `node_modules/`.

### Passo 2 — Configurar o ambiente (obrigatório)

Crie um projeto no [Supabase](https://supabase.com), pegue a **connection string** do PostgreSQL (Settings → Database) e copie o modelo:

```bash
cp .env.example .env        # Linux/macOS
copy .env.example .env      # Windows (Prompt de Comando)
```

Conteúdo do `.env` (veja `.env.example` — **nunca versione o `.env` real**):

```ini
PORT=3000
DATABASE_URL=postgresql://usuario:senha@host:5432/postgres
JWT_SECRET=um-segredo-forte-e-unico
# JWT_EXPIRES_IN=7d
# ADMIN_SEED_SENHA=Admin@123
```

> O servidor **não sobe sem `JWT_SECRET`** (falha intencional, sem fallback inseguro). As tabelas são criadas automaticamente ao iniciar, e um administrador inicial é semeado apenas se ainda não existir nenhum admin: **`admin@sistema.com` / `Admin@123`** (ou o valor de `ADMIN_SEED_SENHA`) — troque a senha no primeiro acesso (Configurações → Segurança).

### Passo 3 — Executar o projeto

```bash
npm start
```

Saída esperada no terminal:

```
Conectado ao banco de dados PostgreSQL
Tabelas usuarios, tarefas e logs_sistema prontas no PostgreSQL
Servidor rodando na porta 3000
API disponível em http://localhost:3000/api
Health check: http://localhost:3000/api/health
```

### Passo 4 — Abrir no navegador

Acesse **http://localhost:3000**, faça login/cadastro e use o quadro. Para parar, pressione `Ctrl + C`.

## API REST

Base: `/api`. Rotas privadas exigem `Authorization: Bearer <token>` (sem/inválido → **401**; desativado → **403**). Rotas `/api/admin/*` exigem ainda `papel === 'admin'` (comum → **403**).

**Autenticação**

| Método | Rota                 | Descrição                                                              |
|--------|----------------------|------------------------------------------------------------------------|
| POST   | `/api/auth/cadastro` | Cria conta (senha ≥ 6) → `201` + token; e-mail duplicado → `409`       |
| POST   | `/api/auth/login`    | Login (rate-limit 10/15min → `429`) → `200` + token; inválido → `401`  |
| GET    | `/api/auth/me`       | Dados do usuário do token                                              |
| PUT    | `/api/auth/perfil`   | Edita nome, e-mail e/ou senha do próprio usuário                       |

**Tarefas do usuário (isoladas por `usuario_id`)**

| Método | Rota               | Descrição                                                              | Filtros (GET) |
|--------|--------------------|------------------------------------------------------------------------|---------------|
| GET    | `/api/tarefas`     | Lista **apenas** as tarefas do usuário                                 | `status`, `prioridade`, `categoria`, `busca`, `data_inicio`, `data_fim` |
| GET    | `/api/tarefas/:id` | Busca uma tarefa própria (`404` se de outro usuário)                   | —             |
| POST   | `/api/tarefas`     | Cria tarefa vinculada ao usuário (`201`)                               | —             |
| PUT    | `/api/tarefas/:id` | Atualiza/edita/move a própria tarefa (objeto completo)                 | —             |
| DELETE | `/api/tarefas/:id` | Exclui a própria tarefa (`404` se de outro usuário)                    | —             |

**Presença e administração**

| Método | Rota                             | Descrição                                                        |
|--------|----------------------------------|------------------------------------------------------------------|
| POST   | `/api/presenca`                  | Atualiza `{ aba_atual }` + atividade (memória)                   |
| GET    | `/api/admin/resumo`              | Totais de usuários, ativos e tarefas                             |
| GET    | `/api/admin/tarefas`             | Todas as tarefas do sistema com dono (nome/e-mail)               |
| GET    | `/api/admin/usuarios`            | Todos os usuários (sem `senha_hash`)                             |
| PATCH  | `/api/admin/usuarios/:id/status` | Ativa/desativa (trava si mesmo/último admin)                     |
| PATCH  | `/api/admin/usuarios/:id/papel`  | Altera papel `usuario`/`admin` (idem)                            |
| GET    | `/api/admin/ao-vivo`             | Presença + últimos 30 logs (feed em tempo real)                  |
| GET    | `/api/admin/ultimas-acoes`       | Logs `acao` com `?busca=` e `?periodo=dia\|semana\|mes`           |
| GET    | `/api/admin/bugs`                | Logs `erro` (data, usuário, rota e motivo)                       |
| GET    | `/api/health`                    | Health check público                                             |

Rotas `/api/*` desconhecidas retornam JSON `404`; demais GETs servem o SPA (`index.html`).

**Exemplo (autenticado):**

```bash
curl -X POST http://localhost:3000/api/tarefas \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer SEU_TOKEN" \
  -d '{"titulo":"Revisar layout","prioridade":"alta","prazo":"2026-12-20","status":"a_fazer"}'
```

**Valores permitidos** — `prioridade`: `baixa` · `media` · `alta` · `urgente`; `status`: `a_fazer` · `em_desenvolvimento` · `em_revisao` · `concluido`; `papel`: `usuario` · `admin`.
## Banco de dados

PostgreSQL (Supabase), pool `pg` com SSL. Tabelas criadas automaticamente (`CREATE TABLE IF NOT EXISTS`) ao iniciar:

| Tabela | Colunas principais |
|---|---|
| `usuarios` | `id` SERIAL PK · `nome` · `email` UNIQUE · `senha_hash` · `papel` (`admin`/`usuario`, padrão `usuario`) · `ativo` boolean · `criado_em` |
| `tarefas` | `id` · `titulo` · `descricao` · `prazo` DATE · `prioridade` (CHECK) · `categoria` · `status` (CHECK, padrão `a_fazer`) · `data_criacao` · **`usuario_id` REFERENCES `usuarios(id)` ON DELETE CASCADE** |
| `logs_sistema` | `id` · `usuario_id` (sem FK, preserva histórico) · `usuario_nome` · `usuario_email` · `tipo` (`acao`/`erro`) · `descricao` · `detalhes` (JSON) · `criado_em` + índices por data/tipo |

Todas as consultas usam **parâmetros** (`$1`, `$2`…), nunca concatenação de entrada do usuário — proteção contra SQL Injection.

## Variáveis de ambiente

Veja o **`.env.example`** (valores fictícios). Resumo:

| Variável | Descrição | Obrigatória |
|----------|-----------|-------------|
| `DATABASE_URL` | String de conexão do PostgreSQL/Supabase | Sim |
| `JWT_SECRET` | Segredo de assinatura dos tokens (servidor **não sobe** sem ele) | Sim |
| `PORT` | Porta HTTP | Não (padrão `3000`; `0` = efêmera, usada nos testes) |
| `JWT_EXPIRES_IN` | Expiração do token | Não (padrão `7d`) |
| `ADMIN_SEED_SENHA` | Senha do admin inicial semeado | Não (padrão `Admin@123`) |
| `NODE_ENV` | Ambiente | Não |

> Segredos reais ficam **só** no `.env` local (ignorado pelo Git). Nunca commite o `.env` nem exponha senhas em documentação/código.

## Segurança e validações

- **Senhas com bcrypt** (custo 10); `senha_hash` nunca aparece nas respostas (seleções públicas listam colunas seguras).
- **JWT obrigatório nas rotas privadas** (401 sem/inválido; 403 desativado ou não-admin), com releitura do usuário no banco a cada requisição.
- **Isolamento de dados**: `WHERE id = $1 AND usuario_id = $2` em ler/editar/excluir → **404** para tarefa de outro usuário; `usuario_id` forçado no servidor (ignora valor enviado pelo client).
- **Trava do último admin**: ninguém rebaixa/desativa a si mesmo nem o último administrador ativo.
- **Rate-limit no login** (10 tentativas/15 min → 429) e **auditoria** de ações e erros (401/403/409/500) em `logs_sistema` — falha ao logar nunca derruba a requisição.
- **Validação de entrada**: título obrigatório, enums de prioridade/status/papel, e-mail válido, senha ≥ 6, `id` numérico (404 em vez de 500).
- **SQL parametrizado** em 100% das consultas e **escape de HTML** no frontend (anti-XSS).
- **Headers de segurança**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` e `X-Powered-By` removido.
- **Segredos fora do código**: `.env` ignorado pelo Git; sobem apenas placeholders em `.env.example`.
- **Admin no client**: painel/menu só existem no DOM com `papel === 'admin'` confirmado via `/api/auth/me` (zero vazamento).

## Testes automatizados

Suíte com o runner nativo **`node:test`** (sem framework), em [`tests/api.test.js`](tests/api.test.js). Ela sobe o servidor em porta efêmera, exercita a API real contra o PostgreSQL configurado no `.env` e **apaga todos os dados fictícios ao final** (usuários, tarefas e logs). Cobertura: cadastro válido/inválido/duplicado (409), login certo (200+token) e errado (401), rotas privadas sem/com token inválido (401), isolamento A×B (404), permissão admin (403), fluxo completo do Kanban (criar, listar, filtrar por status/datas, editar/mover, excluir), health e 404 JSON.

```bash
npm test
```

Pré-requisito: `.env` válido (`DATABASE_URL` acessível). Saída esperada: **23 testes, 23 passando**.

## Scripts úteis

| Comando       | O que faz                                          |
|---------------|----------------------------------------------------|
| `npm install` | Instala as dependências do projeto                 |
| `npm start`   | Sobe o servidor (`node server.js`)                 |
| `npm run dev` | Mesmo que `npm start`                              |
| `npm test`    | Roda a suíte automatizada (`node --test tests/`)   |

## Solucionar problemas

| Sintoma | Causa provável | Solução |
|---|---|---|
| `Cannot find module 'express'` | Dependências não instaladas | Rode `npm install` na raiz do projeto |
| `EADDRINUSE: address already in use :::3000` | Outra instância/processo na porta 3000 | Feche o outro processo ou mude `PORT` no `.env` |
| Página abre mas o quadro fica vazio | Servidor antigo em cache / arquivo estático desatualizado | Recarregue com `Ctrl + F5`; confirme que `node server.js` está rodando |
| Erro ao conectar no PostgreSQL | `DATABASE_URL` ausente/incorreta ou projeto pausado no Supabase | Confira o `.env` (copie do `.env.example`) e se o projeto Supabase está ativo |
| `JWT_SECRET não definida` ao subir | Variável obrigatória ausente no `.env` | Defina um segredo forte em `JWT_SECRET` (o servidor não usa fallback) |
| Login retorna 429 | Rate-limit de tentativas (10/15min) | Aguarde alguns minutos e tente novamente |
| `npm test` falhando por conexão | `.env` sem acesso ao banco nos testes | Valide `DATABASE_URL`/`JWT_SECRET` antes de rodar `npm test` |
| Alterações de CSS/JS não aparecem | Cache do navegador | `Ctrl + F5` (forçar recarregamento) |


