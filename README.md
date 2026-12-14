# Kanban — Sistema Web de Gestão de Tarefas

> **Desafio 001** · Painel Kanban completo (CRUD + arrastar e soltar + alertas de atraso) construído com Node.js, Express e SQLite, sem nenhum framework de frontend.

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
- [Scripts úteis](#scripts-úteis)
- [Solucionar problemas](#solucionar-problemas)

---

## Visão geral

O **Kanban Tasks** é uma aplicação web de gestão de tarefas em formato de quadro Kanban. As tarefas são organizadas em quatro colunas que representam o fluxo de trabalho — **A Fazer**, **Em Desenvolvimento**, **Em Revisão** e **Concluído** — e podem ser movidas entre elas arrastando e soltando, com a alteração persistida no banco de dados.

É um sistema *full-stack* simples e direto: uma API REST em Node.js/Express serve tanto os dados (JSON) quanto os arquivos estáticos do frontend (HTML, CSS e JavaScript puro), e todas as tarefas ficam gravadas em um banco **SQLite** em arquivo local — ou seja, não é preciso instalar nem configurar nenhum servidor de banco de dados separado.

## Funcionalidades

- **Quadro Kanban** com as 4 colunas de status e contadores de itens por coluna.
- **Criar tarefas** pelo modal “Nova Tarefa”, com título, descrição, categoria, prazo, prioridade e status.
- **Editar tarefas** clicando no botão de edição do card (o modal abre preenchido).
- **Excluir tarefas** com confirmação antes da remoção definitiva.
- **Arrastar e soltar (drag and drop)** entre colunas, salvando o novo status no banco via `PUT` (com atualização otimista e reversão em caso de erro).
- **Concluir/reabrir** rapidamente pelo botão ✓ do card.
- **Identificação automática de tarefas atrasadas**: prazo anterior a hoje e status diferente de *Concluído* recebem a classe `overdue`, a tag **ATRASADA** e a data destacada em vermelho.
- **Barra de estatísticas**: total de tarefas, atrasadas, concluídas e urgentes, atualizada a cada mudança.
- **Pesquisa e filtros**: busca por texto (título, descrição e categoria, ignorando maiúsculas e acentos), filtro por prioridade, por categoria, opção “somente atrasadas” e botão para limpar os filtros.
- **Tema claro/escuro** com alternância pelo botão no cabeçalho (preferência salva no navegador).
- **Notificações (toasts)** de sucesso, erro, aviso e informação para cada operação.
- **Layout responsivo**: no mobile o quadro vira uma rolagem horizontal com *snap*; o modal e os filtros se adaptam a telas pequenas.
- **Registro de erros** em arquivo de log no servidor, com *handlers* globais de exceção.

## Tecnologias utilizadas

| Tecnologia | Papel no projeto | Por que foi escolhida |
|---|---|---|
| **Node.js** (≥ 18) | Runtime do servidor | Executa JavaScript no servidor com modelo assíncrono orientado a eventos, ideal para uma API leve com muitas requisições curtas; dispensa troca de linguagem entre frontend e backend. |
| **Express 4.18** | Framework web/roteamento | É o framework mais simples e maduro do ecossistema: rotas declarativas, `express.json()` para o corpo JSON e `express.static()` para servir o frontend — tudo o que esta API precisa, sem camadas desnecessárias. |
| **SQLite 3** (`sqlite3`) | Banco de dados | Banco embutido em um único arquivo: zero instalação/configuração de servidor, perfeito para aplicações locais/monousuário e para um desafio técnico. Suporta perfeitamente o volume e o modelo relacional simples (uma única tabela) do sistema. |
| **HTML5 semântico** | Estrutura da interface | Tags como `header`, `main`, `nav` e `article` melhoram acessibilidade e SEO, e o formulário do modal usa validação nativa (`required`, `type="date"`). |
| **CSS3 moderno** | Estilização | Variáveis (`:root`/`[data-theme]`), Grid e Flexbox, `backdrop-filter`, media queries e `prefers-reduced-motion`: visual atual e responsivo em **um único arquivo**, sem pré-processadores ou frameworks CSS. |
| **JavaScript puro (Vanilla JS)** | Lógica do frontend | `fetch` para a API, manipulação de DOM e API nativa de *drag and drop* (HTML5). Zero dependências no navegador: a página carrega rápido e o comportamento é totalmente transparente para quem lê o código. |
| **dotenv** | Configuração por ambiente | Carrega variáveis do arquivo `.env` (ex.: porta do servidor) mantendo segredos fora do código-fonte versionado. |

> Decisão arquitetural registrada também no `RELATORIO_ENTREGA.md`.
## Estrutura do projeto

```
tarefa-011/
├── public/                 → Frontend (arquivos servidos pelo Express)
│   ├── index.html          → Estrutura da página: header, estatísticas, quadro, modal, toasts, loading
│   ├── styles.css          → Todo o visual: tema claro/escuro, layout Kanban, responsivo
│   └── app.js              → Lógica do frontend: API, drag and drop, filtros, modal, toasts
├── server.js               → Backend: servidor Express, API REST e acesso ao SQLite
├── database.sqlite         → Banco de dados (criado automaticamente; ignorado pelo Git)
├── logs/
│   └── erros.log           → Log de erros do servidor (ignorado pelo Git)
├── node_modules/           → Dependências instaladas (ignorado pelo Git)
├── .env.example            → Modelo de variáveis de ambiente (copiar para .env)
├── .gitignore              → Arquivos/pastas ignorados pelo Git
├── package.json            → Metadados, dependências e scripts npm
├── package-lock.json       → Versões exatas das dependências
├── README.md               → Este arquivo
└── RELATORIO_ENTREGA.md    → Relatório técnico de entrega do Desafio 001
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

Isso baixa Express, sqlite3 e dotenv para a pasta `node_modules/`.

### Passo 2 — Configurar o ambiente (opcional)

O projeto já funciona com os valores padrão. Para personalizar, copie o modelo e ajuste a porta:

```bash
cp .env.example .env        # Linux/macOS
copy .env.example .env      # Windows (Prompt de Comando)
```

Conteúdo do `.env`:

```ini
PORT=3000
NODE_ENV=development
```

> Sem o arquivo `.env`, o servidor usa a porta **3000** por padrão. O banco `database.sqlite` e a pasta `logs/` são criados **automaticamente** na primeira execução — não é preciso criar tabelas manualmente.

### Passo 3 — Executar o projeto

```bash
node server.js
```

ou, pelo script configurado no `package.json`:

```bash
npm start
```

Saída esperada no terminal:

```
Conectado ao banco de dados SQLite
Servidor rodando na porta 3000
API disponível em http://localhost:3000/api
Health check: http://localhost:3000/api/health
```

### Passo 4 — Abrir no navegador

Acesse **http://localhost:3000** para ver o quadro Kanban. Para parar o servidor, pressione `Ctrl + C` no terminal.

## API REST

Base: `/api/tarefas`

| Método | Rota               | Descrição                                                        | Corpo / Observações                                      |
|--------|--------------------|------------------------------------------------------------------|----------------------------------------------------------|
| GET    | `/api/tarefas`     | Lista todas as tarefas (mais recentes primeiro)                  | Filtros opcionais: `?status=&prioridade=&categoria=`     |
| GET    | `/api/tarefas/:id` | Busca uma tarefa pelo ID                                         | `404` se não existir                                     |
| POST   | `/api/tarefas`     | Cria uma nova tarefa                                             | Exige `titulo`; retorna `201` com a tarefa criada        |
| PUT    | `/api/tarefas/:id` | Atualiza uma tarefa (**objeto completo**)                        | `400` com `erros[]` se inválido; `404` se não existir    |
| DELETE | `/api/tarefas/:id` | Exclui uma tarefa                                                | Retorna `{ mensagem: "Tarefa deletada com sucesso" }`    |
| GET    | `/api/health`      | Verificação de disponibilidade                                   | `{ status: "ok", timestamp: ... }`                       |

**Exemplo de criação:**

```bash
curl -X POST http://localhost:3000/api/tarefas \
  -H "Content-Type: application/json" \
  -d '{"titulo":"Revisar layout","prioridade":"alta","prazo":"2026-12-20","status":"a_fazer"}'
```

**Exemplo de resposta (`POST`):**

```json
{
  "id": 1,
  "titulo": "Revisar layout",
  "descricao": null,
  "prazo": "2026-12-20",
  "prioridade": "alta",
  "categoria": null,
  "status": "a_fazer",
  "data_criacao": "2026-12-14 10:00:00"
}
```

**Valores permitidos**

- `prioridade`: `baixa` · `media` · `alta` · `urgente`
- `status`: `a_fazer` · `em_desenvolvimento` · `em_revisao` · `concluido`
/*__RID2__*/
## Banco de dados

Tabela única `tarefas`, criada automaticamente (`CREATE TABLE IF NOT EXISTS`) ao subir o servidor:

| Coluna         | Tipo       | Regras                                       |
|----------------|------------|----------------------------------------------|
| `id`           | INTEGER    | Chave primária autoincremental               |
| `titulo`       | TEXT       | Obrigatório (`NOT NULL`)                     |
| `descricao`    | TEXT       | Opcional                                     |
| `prazo`        | DATE       | Opcional, formato `YYYY-MM-DD`               |
| `prioridade`   | TEXT       | Obrigatória, CHECK (`baixa`…`urgente`)       |
| `categoria`    | TEXT       | Opcional (texto livre)                       |
| `status`       | TEXT       | Padrão `a_fazer`, CHECK com os 4 status      |
| `data_criacao` | DATETIME   | Preenchida automaticamente (`CURRENT_TIMESTAMP`) |

Todas as consultas usam **parâmetros preparados** (`?`), nunca concatenação de strings — proteção contra SQL Injection.

## Variáveis de ambiente

| Variável   | Descrição                       | Padrão       |
|------------|---------------------------------|--------------|
| `PORT`     | Porta HTTP do servidor          | `3000`       |
| `NODE_ENV` | Ambiente (`development`/`production`) | `development` |

Gerencie esses valores no arquivo `.env` (veja `.env.example`). O `.env` **nunca** deve ser versionado — ele já está no `.gitignore`.

## Segurança e validações

- **Validação no servidor** (`validarTarefa`): título obrigatório; prioridade e status restritos aos valores permitidos; prazo precisa ser uma data válida. Erros retornam `400` com a lista `erros[]`.
- **SQL parametrizado** em todas as consultas (sem concatenação de entrada do usuário).
- **Escape de HTML no frontend**: títulos, descrições e categorias são escapadas antes de ir ao DOM, prevenindo injeção de scripts (XSS) via texto das tarefas.
- **Dados sensíveis fora do código**: porta e segredos futuros ficam no `.env`; `database.sqlite`, `logs/`, `node_modules/` e `.env` estão no `.gitignore`.
- **Logs de erro** centralizados em `logs/erros.log`, com *handlers* globais `uncaughtException`/`unhandledRejection`.

## Scripts úteis

| Comando       | O que faz                                  |
|---------------|--------------------------------------------|
| `npm install` | Instala as dependências do projeto         |
| `node server.js` | Sobe o servidor na porta configurada    |
| `npm start`   | Mesmo que acima (atalho do `package.json`) |
| `npm run dev` | Mesmo que acima                            |

## Solucionar problemas

| Sintoma | Causa provável | Solução |
|---|---|---|
| `Cannot find module 'express'` | Dependências não instaladas | Rode `npm install` na raiz do projeto |
| `EADDRINUSE: address already in use :::3000` | Outra instância/processo na porta 3000 | Feche o outro processo ou mude `PORT` no `.env` |
| Página abre mas o quadro fica vazio | Servidor antigo em cache / arquivo estático desatualizado | Recarregue com `Ctrl + F5`; confirme que `node server.js` está rodando |
| `unable to open database file` | Pasta sem permissão de escrita | Verifique se o projeto está em pasta gravável; o `database.sqlite` é criado na raiz |
| Alterações de CSS/JS não aparecem | Cache do navegador | `Ctrl + F5` (forçar recarregamento) |


