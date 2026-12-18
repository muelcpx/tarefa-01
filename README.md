# Kanban Tasks — Sistema Web de Gestão de Tarefas

> **Desafio 003** · Evolução do Desafio 002: Dashboard analítico com 11 indicadores + 6 gráficos, histórico de tarefas com auditoria completa, novos testes automatizados (44 no total). Node.js + Express no backend e HTML/CSS/JS puro no frontend.

![Status](https://img.shields.io/badge/status-conclu%C3%ADdo-brightgreen) ![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-green) ![Licença](https://img.shields.io/badge/licen%C3%A7a-ISC-blue)

---

## Sumário

- [Visão geral](#visão-geral)
- [Funcionalidades](#funcionalidades)
- [Tecnologias utilizadas](#tecnologias-utilizadas)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Diagrama da arquitetura](#diagrama-da-arquitetura)
- [Comparativo: estrutura anterior vs. nova](#comparativo-estrutura-anterior-vs-nova)
- [Como instalar, configurar e executar](#como-instalar-configurar-e-executar)
- [API REST](#api-rest)
- [Indicadores e gráficos do Dashboard](#indicadores-e-gráficos-do-dashboard)
- [Banco de dados](#banco-de-dados)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Segurança e validações](#segurança-e-validações)
- [Testes automatizados](#testes-automatizados)
- [Relatório de testes](#relatório-de-testes)
- [Dificuldades e decisões técnicas](#dificuldades-e-decisões-técnicas)
- [Scripts úteis](#scripts-úteis)
- [Solucionar problemas](#solucionar-problemas)

---

## Visão geral

O **Kanban Tasks** é uma aplicação web multiusuário de gestão de tarefas em quadro Kanban (A Fazer · Em Desenvolvimento · Em Revisão · Concluído), com arrastar-e-soltar persistido. Cada usuário vê **apenas as próprias tarefas**; administradores têm um painel completo com dashboards globais, gerenciamento de usuários, monitoramento ao vivo (presença + console de logs), histórico de ações auditadas e central de erros.

A arquitetura é *full-stack* enxuta: API REST em Node.js/Express servindo JSON e os arquivos estáticos do frontend (HTML/CSS/JS puro, sem framework), com dados em **PostgreSQL no Supabase** (tabelas criadas automaticamente ao iniciar).

### Novidades do Desafio 003

- **Dashboard analítico** (`GET /api/dashboard`): 11 indicadores calculados em tempo real + 6 gráficos SVG/Canvas
- **Filtros de período**: `today`, `7d`, `30d`, `this_month`, `last_month`, `custom` (startDate/endDate)
- **Histórico de tarefa** (`GET /api/tarefas/:id/historico`): auditoria completa de criações, mudanças de status, prioridade, prazo e reaberturas
- **Isolamento reforçado**: usuário comum não acessa métricas nem histórico de outro usuário (403/404)
- **Testes expandidos**: 44 testes no total (27 originais + 17 novos cobrindo dashboard, histórico e segurança)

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
├── src/                     → Backend (código-fonte modularizado)
│   ├── app.js               → Express app, rotas, middlewares globais
│   ├── config/database.js   → Pool PostgreSQL + inicialização de tabelas
│   ├── controllers/         → Controladores da API
│   │   ├── auth.controller.js
│   │   ├── dashboard.controller.js
│   │   ├── tarefa.controller.js
│   │   └── admin.controller.js
│   ├── middlewares/         → Middlewares (auth, rate-limit, validação)
│   ├── routes/              → Rotas da API
│   │   ├── auth.routes.js
│   │   ├── dashboard.routes.js
│   │   ├── tarefa.routes.js
│   │   └── admin.routes.js
│   ├── services/            → Lógica de negócio e acesso a dados
│   │   ├── auth.service.js
│   │   ├── dashboard.service.js
│   │   ├── tarefa.service.js
│   │   └── admin.service.js
│   ├── utils/               → Utilitários (logger, validação, helpers)
│   └── validators/          → Validadores de entrada
├── tests/
│   ├── api.test.js          → Suíte original (27 testes): auth, isolamento, permissões, Kanban
│   └── dashboard-historico.test.js → Novos testes (17): dashboard, histórico, segurança
├── server.js                → Entry point: sobe o servidor Express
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

## Diagrama da Nova Arquitetura

```mermaid
flowchart LR
    A[public/ <br/>Frontend estático] --> B[src/routes/ <br/>Definição de rotas + middlewares]
    B --> C[src/controllers/ <br/>Camada HTTP: req/res, status, serialização]
    C --> D[src/services/ <br/>Lógica de negócio, queries SQL, cálculos]
    D --> E[(PostgreSQL <br/>Supabase)]
    style A fill:#e8f5e9,stroke:#2e7d32
    style B fill:#e3f2fd,stroke:#1565c0
    style C fill:#fff3e0,stroke:#ef6c00
    style D fill:#fce4ec,stroke:#c2185b
    style E fill:#f3e5f5,stroke:#7b1fa2
```

## Comparativo: Estrutura Anterior vs. Nova Estrutura

| Aspecto | Antes (Desafio 001/002) | Agora (Desafio 003) |
|---------|------------------------|---------------------|
| **Arquitetura** | `server.js` monolítico (~600 linhas) misturando rotas, controllers, services, middlewares | Backend modularizado em `src/` com separação clara de responsabilidades |
| **Roteamento** | Rotas definidas inline no `server.js` | `src/routes/*.routes.js` — apenas definição de rotas + middlewares |
| **Controladores** | Lógica HTTP espalhada no `server.js` | `src/controllers/*.controller.js` — req/res, status codes, serialização |
| **Regras de negócio** | Queries SQL e cálculos no meio das rotas | `src/services/*.service.js` — lógica pura, queries, cálculos de dashboard/histórico |
| **Acesso a dados** | `pool.query()` direto nas rotas | Services usam `pool` via `config/database.js` (repository implícito) |
| **Middlewares** | Definidos no `server.js` | `src/middlewares/` (auth, rate-limit, validação) |
| **Validação** | Espalhada/in-line | `src/validators/` — validadores reutilizáveis (Joi-like manual, zero deps) |
| **Logs/Auditoria** | `console.log` + arquivo solto | `src/utils/logger.js` — centralizado (ações, erros, histórico de tarefas) |
| **Testes** | 27 testes (api.test.js) | 44 testes (27 originais + 17 novos: dashboard, histórico, segurança) |
| **Configuração** | Variáveis soltas | `src/config/database.js` — pool + init de tabelas |
| **Escalabilidade** | Difícil de estender | Fácil adicionar rotas/controllers/services sem tocar no entry point |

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
# ADMIN_INITIAL_EMAIL=admin@sistema.com
# ADMIN_INITIAL_PASSWORD=sua-senha-segura-aqui
# ADMIN_SEED_SENHA=sua-senha-segura-aqui
```

> O servidor **não sobe sem `JWT_SECRET`** (falha intencional, sem fallback inseguro). As tabelas são criadas automaticamente ao iniciar, e um administrador inicial é semeado apenas se ainda não existir nenhum admin: as credenciais são definidas via variáveis de ambiente (`ADMIN_INITIAL_EMAIL` e `ADMIN_INITIAL_PASSWORD` / `ADMIN_SEED_SENHA`) — **não há credencial fixa no código**. Configure essas variáveis no `.env` antes do primeiro deploy e troque a senha no primeiro acesso (Configurações → Segurança).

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

## Indicadores e gráficos do Dashboard

O endpoint `GET /api/dashboard` retorna 11 indicadores numéricos e 6 conjuntos de dados para gráficos, calculados em tempo real sobre as tarefas do usuário autenticado no período solicitado.

### Parâmetros de período

| Parâmetro | Valores | Descrição |
|-----------|---------|-----------|
| `period` | `today`, `7d`, `30d`, `this_month`, `last_month`, `custom` | Período pré-definido ou personalizado |
| `startDate` | `YYYY-MM-DD` | Início do período (apenas se `period=custom`) |
| `endDate` | `YYYY-MM-DD` | Fim do período (apenas se `period=custom`) |

### 11 Indicadores calculados

| Indicador | Chave JSON | Cálculo | Retorno quando sem dados |
|-----------|------------|---------|--------------------------|
| **Total de tarefas** | `total` | `COUNT(*)` tarefas no período | `0` |
| **Pendentes (A Fazer)** | `pendentes` | `COUNT` onde `status = 'a_fazer'` | `0` |
| **Em Desenvolvimento** | `em_desenvolvimento` | `COUNT` onde `status = 'em_desenvolvimento'` | `0` |
| **Em Revisão** | `em_revisao` | `COUNT` onde `status = 'em_revisao'` | `0` |
| **Concluídas** | `concluidas` | `COUNT` onde `status = 'concluido'` | `0` |
| **Atrasadas** | `atrasadas` | `COUNT` tarefas não concluídas com `prazo < hoje` | `0` |
| **Urgentes** | `urgentes` | `COUNT` onde `prioridade = 'urgente'` | `0` |
| **Taxa de conclusão (%)** | `taxa_conclusao` | `ROUND((concluidas / total) * 100)` | `null` |
| **Taxa de atraso (%)** | `taxa_atraso` | `ROUND((atrasadas / tarefas_com_prazo) * 100)` | `null` |
| **Média concluídas/dia** | `media_concluidas_por_dia` | `concluidas / dias_únicos_com_conclusão` | `null` |
| **Tempo médio conclusão (h)** | `tempo_medio_conclusao_horas` | `AVG((concluida_em - data_criacao) em horas)` | `null` |

> **Nota:** Taxas e médias retornam `null` (não zero) quando não há dados suficientes para cálculo (ex: nenhuma tarefa, nenhuma com prazo, nenhuma concluída no período).

### 6 Gráficos (dados para visualização)

| Gráfico | Chave JSON | Estrutura dos dados | Descrição |
|---------|------------|---------------------|-----------|
| **Evolução Criadas vs Concluídas** | `evolucao_criadas_vs_concluidas` | `[{data, criadas, concluidas}]` | Série temporal diária no período |
| **Distribuição por Status** | `distribuicao_status` | `[{status, quantidade}]` | 4 status: a_fazer, em_desenvolvimento, em_revisao, concluido |
| **Distribuição por Prioridade** | `distribuicao_prioridade` | `[{prioridade, quantidade}]` | 4 níveis: baixa, media, alta, urgente |
| **Distribuição por Categoria** | `distribuicao_categoria` | `[{categoria, quantidade}]` | Ordenado por quantidade desc; "Sem categoria" para nulos |
| **Evolução da Produtividade** | `evolucao_produtividade` | `[{data, concluidas}]` | Apenas conclusões por dia |
| **Concluídas Dentro vs Fora do Prazo** | `concluida_dentro_vs_fora_prazo` | `[{tipo, quantidade}]` | `dentro_prazo` vs `fora_prazo` (apenas tarefas com prazo) |

### Exemplo de resposta

```json
{
  "periodo": { "inicio": "2026-12-12", "fim": "2026-12-18", "period": "7d" },
  "indicadores": {
    "total": 15,
    "pendentes": 3,
    "em_desenvolvimento": 5,
    "em_revisao": 2,
    "concluidas": 5,
    "atrasadas": 1,
    "urgentes": 2,
    "taxa_conclusao": 33,
    "taxa_atraso": 10,
    "media_concluidas_por_dia": 1.25,
    "tempo_medio_conclusao_horas": 18.5
  },
  "graficos": {
    "evolucao_criadas_vs_concluidas": [
      {"data": "2026-12-12", "criadas": 2, "concluidas": 0},
      {"data": "2026-12-13", "criadas": 1, "concluidas": 1}
    ],
    "distribuicao_status": [
      {"status": "a_fazer", "quantidade": 3},
      {"status": "em_desenvolvimento", "quantidade": 5},
      {"status": "em_revisao", "quantidade": 2},
      {"status": "concluido", "quantidade": 5}
    ],
    "distribuicao_prioridade": [
      {"prioridade": "baixa", "quantidade": 2},
      {"prioridade": "media", "quantidade": 6},
      {"prioridade": "alta", "quantidade": 5},
      {"prioridade": "urgente", "quantidade": 2}
    ],
    "distribuicao_categoria": [
      {"categoria": "Backend", "quantidade": 6},
      {"categoria": "Frontend", "quantidade": 5},
      {"categoria": "Testes", "quantidade": 3},
      {"categoria": "Sem categoria", "quantidade": 1}
    ],
    "evolucao_produtividade": [
      {"data": "2026-12-12", "concluidas": 0},
      {"data": "2026-12-13", "concluidas": 1}
    ],
    "concluida_dentro_vs_fora_prazo": [
      {"tipo": "dentro_prazo", "quantidade": 4},
      {"tipo": "fora_prazo", "quantidade": 1}
    ]
  }
}
```

## Banco de dados

PostgreSQL (Supabase), pool `pg` com SSL. Tabelas criadas automaticamente (`CREATE TABLE IF NOT EXISTS`) ao iniciar:

| Tabela | Colunas principais |
|---|---|
| `usuarios` | `id` SERIAL PK · `nome` · `email` UNIQUE · `senha_hash` · `papel` (`admin`/`usuario`, padrão `usuario`) · `ativo` boolean · `criado_em` |
| `tarefas` | `id` · `titulo` · `descricao` · `prazo` DATE · `prioridade` (CHECK) · `categoria` · `status` (CHECK, padrão `a_fazer`) · `data_criacao` · **`usuario_id` REFERENCES `usuarios(id)` ON DELETE CASCADE** |
| `task_history` | `id` · `task_id` · `user_id` · `action` (`criacao`, `mudanca_status`, `mudanca_prioridade`, `mudanca_prazo`) · `field` · `old_value` · `new_value` · `created_at` |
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
| `ADMIN_INITIAL_EMAIL` | E-mail do administrador inicial (semeado se não existir admin) | Não |
| `ADMIN_INITIAL_PASSWORD` | Senha do administrador inicial (semeada se não existir admin) | Não |
| `ADMIN_SEED_SENHA` | Alias de `ADMIN_INITIAL_PASSWORD` (compatibilidade) | Não |
| `NODE_ENV` | Ambiente | Não |

> Segredos reais ficam **só** no `.env` local (ignorado pelo Git). Nunca commite o `.env` nem exponha senhas em documentação/código.

## Segurança e validações

- **Senhas com bcrypt** (custo 10); `senha_hash` nunca aparece nas respostas (seleções públicas listam colunas seguras).
- **JWT obrigatório nas rotas privadas** (401 sem/inválido; 403 desativado ou não-admin), com releitura do usuário no banco a cada requisição.
- **Isolamento de dados**: `WHERE id = $1 AND usuario_id = $2` em ler/editar/excluir → **404** para tarefa de outro usuário; `usuario_id` forçado no servidor (ignora valor enviado pelo client).
- **Dashboard isolado**: `/api/dashboard` retorna apenas métricas do usuário autenticado (token); outro usuário recebe seu próprio dashboard vazio.
- **Histórico isolado**: `GET /api/tarefas/:id/historico` retorna 404 se a tarefa pertence a outro usuário.
- **Trava do último admin**: ninguém rebaixa/desativa a si mesmo nem o último administrador ativo.
- **Rate-limit no login** (10 tentativas/15 min → 429) e **auditoria** de ações e erros (401/403/409/500) em `logs_sistema` — falha ao logar nunca derruba a requisição.
- **Validação de entrada**: título obrigatório, enums de prioridade/status/papel, e-mail válido, senha ≥ 6, `id` numérico (404 em vez de 500).
- **SQL parametrizado** em 100% das consultas e **escape de HTML** no frontend (anti-XSS).
- **Headers de segurança**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` e `X-Powered-By` removido.
- **Segredos fora do código**: `.env` ignorado pelo Git; sobem apenas placeholders em `.env.example`.
- **Admin no client**: painel/menu só existem no DOM com `papel === 'admin'` confirmado via `/api/auth/me` (zero vazamento).

## Testes automatizados

Suíte com o runner nativo **`node:test`** (sem framework), em dois arquivos:

1. **`tests/api.test.js`** (27 testes originais): auth, isolamento, permissões, Kanban CRUD, health, 404 JSON
2. **`tests/dashboard-historico.test.js`** (17 testes novos): dashboard indicadores/gráficos, filtros de período, dashboard vazio, histórico conclusão/reabertura, isolamento de segurança

```bash
npm test
```

Pré-requisito: `.env` válido (`DATABASE_URL` acessível). Saída esperada: **44 testes, 44 passando**.

## Relatório de testes

| Métrica | Valor |
|---------|-------|
| **Total de testes** | 44 |
| **Testes originais (api.test.js)** | 27 |
| **Testes novos (dashboard-historico.test.js)** | 17 |
| **Testes passando** | 44 |
| **Testes falhando** | 0 |
| **Taxa de sucesso** | 100% |

### Cenários cobertos (novos testes)

| Categoria | Testes | Descrição |
|-----------|--------|-----------|
| **Dashboard vazio** | 1 | Verifica indicadores zerados e taxas `null` sem tarefas |
| **Filtros de período** | 4 | `today`, `7d`, `custom` válido, `custom` inválido (400) |
| **Indicadores com dados reais** | 1 | Valida 11 indicadores calculados corretamente |
| **Gráficos com dados reais** | 1 | Valida 6 estruturas de gráficos populadas |
| **Histórico: conclusão + reabertura** | 1 | Fluxo `a_fazer` → `concluido` → `a_fazer` registra 2 `mudanca_status` |
| **Isolamento: dashboard** | 1 | Usuário B vê próprio dashboard (vazio), não de A |
| **Isolamento: histórico** | 1 | Usuário B recebe 404 ao acessar histórico de tarefa de A |
| **Isolamento: tarefas (GET/PUT/DELETE)** | 3 | 404 em ler, editar, excluir tarefa de outro usuário |
| **Isolamento: listagem** | 1 | Usuário B lista apenas próprias tarefas |

## Dificuldades e decisões técnicas

### 1. Cálculo de `tempo_medio_conclusao_horas` e período do histórico
**Dificuldade:** O histórico de conclusão (`task_history` com `action='mudanca_status'` e `new_value='concluido'`) pode cair fora do período consultado se a tarefa foi criada antes do período mas concluída dentro dele (ou vice-versa).
**Decisão:** A query `getTaskHistoryForCompletionTime` filtra pelo `created_at` do histórico (momento da conclusão), não pela `data_criacao` da tarefa. Isso garante que o tempo médio reflita apenas tarefas *concluídas no período*. Se nenhuma conclusão cair no período, retorna `null` (não zero), indicando "sem dados".

### 2. Taxas retornando `null` vs `0`
**Dificuldade:** Diferenciar "zero por cálculo" (ex: 0/10 = 0%) de "sem dados para calcular" (ex: 0/0).
**Decisão:** Retornar `null` quando o denominador for zero (sem tarefas, sem tarefas com prazo, sem conclusões). O frontend trata `null` como "—" (traço) e `0` como "0%". Isso evita mostrar "0%" enganoso quando não há dados.

### 3. Filtro `custom` com datas inválidas
**Dificuldade:** `new Date('invalida')` retorna `Invalid Date` mas não lança erro.
**Decisão:** Função `parseDate` valida e retorna `null` se inválido; `getPeriodRange` retorna `{start: null, end: null}` que o controller trata como 400 "Período inválido".

### 4. Histórico de reabertura (concluido → a_fazer)
**Dificuldade:** O sistema original só registrava `mudanca_status` para *qualquer* mudança, mas o dashboard filtra conclusões por `new_value='concluido'`. A reabertura gerava outro `mudanca_status` com `new_value='a_fazer'`.
**Decisão:** Manter o registro de *todas* mudanças de status no histórico (auditoria completa). O dashboard usa apenas as conclusões para métricas; o endpoint `/historico` mostra tudo. Testes verificam que ambas as transições existem.

### 5. Isolamento do dashboard (usuário comum)
**Dificuldade:** O dashboard é por usuário (baseado no `usuario_id` do token JWT). Não há parâmetro para "ver dashboard de outro usuário".
**Decisão:** `/api/dashboard` sempre usa `req.usuario.id` do token. Usuário B autenticado vê *apenas* suas métricas. Testes confirmam que B recebe 200 com dados zerados (seu dashboard), não 403/404 — pois a rota não é proibida, apenas filtrada por dono. O isolamento de *tarefas* e *histórico* permanece 404.

### 6. Modularização do backend (src/)
**Dificuldade:** O `server.js` original tinha ~600 linhas misturando rotas, controllers, services, middlewares.
**Decisão:** Separar em `src/` com padrão Controller → Service → Repository (via `pool` direto):
- `routes/`: apenas definição de rotas + middlewares
- `controllers/`: HTTP (req/res, status codes, serialização)
- `services/`: lógica de negócio, queries SQL, cálculos
- `utils/logger.js`: auditoria centralizada (ações, erros, histórico)
- `validators/`: validação de entrada (Joi-like manual, zero dependências)

### 7. Gráficos: dados zerados para dias sem atividade
**Dificuldade:** `evolucao_criadas_vs_concluidas` deve mostrar todos os dias do período, mesmo com zero.
**Decisão:** `generateChartData` pré-popula objeto `criadasPorDia` e `concluidasPorDia` com todas as datas do período (`start` a `end`) inicializadas em 0, depois incrementa baseado nos dados reais. Garante série temporal contínua para charts.

### 8. Testes com banco real (Supabase) e limpeza
**Dificuldade:** Testes criam usuários/tarefas reais; precisam limpar ao final sem afetar dados de outros testes.
**Decisão:** `after()` hook deleta tarefas criadas (via IDs salvos), depois `DELETE FROM usuarios WHERE email IN (...)` e `DELETE FROM logs_sistema WHERE usuario_email IN (...)`. Usa timestamps únicos nos e-mails (`TS = Date.now()`) para evitar colisão entre execuções paralelas.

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
| Dashboard mostra "Nenhuma tarefa neste período" | Usuário não tem tarefas no período selecionado | Crie tarefas ou mude o filtro de período (7d, 30d, custom) |
| Histórico não mostra reabertura | Tarefa foi criada já como concluída | Crie em `a_fazer`, mova para `concluido`, depois volte para `a_fazer` |


