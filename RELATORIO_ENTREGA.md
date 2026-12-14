# Relatório Técnico de Entrega — Desafio 001

## Sistema Web de Gestão de Tarefas (Kanban)

Relatório de entrega do Desafio 001: resumo arquitetural, dificuldades reais encontradas durante o desenvolvimento e sugestões de melhorias futuras.

---

## Sumário

- [1. Visão geral da entrega](#1-visão-geral-da-entrega)
- [2. Resumo arquitetural](#2-resumo-arquitetural)
- [3. Como frontend, backend e banco se comunicam](#3-como-frontend-backend-e-banco-se-comunicam)
- [4. Dificuldades encontradas e como foram resolvidas](#4-dificuldades-encontradas-e-como-foram-resolvidas)
- [5. Melhorias futuras](#5-melhorias-futuras)
- [6. Checklist de entrega](#6-checklist-de-entrega)

---

## 1. Visão geral da entrega

Foi entregue uma aplicação web completa de gestão de tarefas em formato Kanban, com backend em Node.js/Express, banco SQLite e frontend em HTML/CSS/JavaScript puro (sem frameworks).

**Funcionalidades entregues:**

- Quadro Kanban com 4 colunas de status (`a_fazer`, `em_desenvolvimento`, `em_revisao`, `concluido`).
- CRUD completo de tarefas (criar, listar, buscar por ID, editar e excluir) via API REST.
- Drag and drop entre colunas com persistência do novo status no banco (`PUT /api/tarefas/:id`).
- Identificação automática de tarefas atrasadas (prazo < hoje e status ≠ concluído), com tag **ATRASADA** e destaque visual.
- Modal de criação/edição, exclusão com confirmação, botão rápido de concluir/reabrir.
- Barra de pesquisa e filtros (texto, prioridade, categoria e “somente atrasadas”).
- Estatísticas (total, atrasadas, concluídas, urgentes), tema claro/escuro, toasts e layout responsivo.
- Validações no servidor, SQL parametrizado, escape de HTML no frontend e logs de erro.

## 2. Resumo arquitetural

A aplicação segue uma arquitetura clássica em três camadas, mas simplificada para rodar como um único processo Node.js:

```
┌─────────────────────────────┐      ┌──────────────────────────────┐      ┌─────────────────────┐
│  FRONTEND (no navegador)     │      │  BACKEND (Node.js / Express)  │      │  BANCO (SQLite)     │
│                              │      │                              │      │                     │
│  public/index.html           │      │  server.js                   │      │  database.sqlite    │
│  public/styles.css           │◀────▶│  • serve os arquivos         │◀────▶│  tabela `tarefas`   │
│  public/app.js               │ HTTP │    estáticos (public/)        │ SQL  │  (arquivo local)    │
│  • fetch() → /api/tarefas    │ JSON │  • rotas REST /api/tarefas    │ parametrizado       │
│  • drag and drop, filtros,   │      │  • validação + logs de erro   │                     │
│    modal, toasts, tema       │      │                              │                     │
└─────────────────────────────┘      └──────────────────────────────┘      └─────────────────────┘
```

- **Frontend** (`public/`): apenas arquivos estáticos, sem build. O `app.js` é o “cérebro” da tela: busca os dados, monta as colunas e os cards, controla o modal, os filtros, o drag and drop e os toasts.
- **Backend** (`server.js`): um único arquivo Express que (1) serve a pasta `public/` e (2) expõe a API REST `/api/tarefas`. Valida toda entrada antes de tocar no banco e registra erros em `logs/erros.log`.
- **Banco** (`database.sqlite`): um único arquivo SQLite com uma única tabela (`tarefas`). Nenhum servidor de banco para instalar — o arquivo e a tabela são criados automaticamente na primeira execução.

## 3. Como frontend, backend e banco se comunicam

O fluxo de dados é sempre o mesmo: **o frontend nunca fala direto com o banco**; tudo passa pela API REST em JSON.

| Ação na tela | Chamada HTTP | O que o servidor faz |
|---|---|---|
| Abrir a página | `GET /api/tarefas` | Lê todas as tarefas (`ORDER BY data_criacao DESC`) e devolve o JSON; o `app.js` distribui nos cards |
| Arrastar card para outra coluna | `PUT /api/tarefas/:id` com a tarefa completa e o novo `status` | Valida e faz `UPDATE`; se der erro, o frontend reverte a coluna e mostra um toast |
| Botão “Nova Tarefa” / Salvar | `POST /api/tarefas` | Insere e devolve a tarefa criada (`201`); o frontend adiciona o card à coluna |
| Editar (modal preenchido) | `PUT /api/tarefas/:id` | Mesmo `PUT` do drag and drop, com todos os campos |
| Excluir (com confirmação) | `DELETE /api/tarefas/:id` | Remove a linha e o card some da tela |
| Botão ✓ concluir/reabrir | `PUT .../status = concluido/a_fazer` | Alterna o status sem abrir o modal |
| Pesquisar/filtrar | *(sem rede)* | Filtro é local, sobre os dados já carregados em memória no `app.js` |

Exemplo do ciclo completo (arrastar para “Concluído”):

1. O usuário solta o card na coluna → `app.js` captura o `drop` e lê o `data-status` da coluna.
2. O frontend muda o status na tela (atualização otimista) e envia `PUT` com a tarefa completa.
3. O Express valida (título, prioridade, status, prazo) e executa um `UPDATE` parametrizado no SQLite.
4. O servidor responde com a tarefa atualizada; o frontend redesenha as colunas e os contadores.
5. Se qualquer passo falhar, o status volta ao valor anterior e um toast de erro explica o problema.

## Arquivos principais

| Arquivo | Responsabilidade |
|---|---|
| `server.js` | Servidor Express, rotas REST, validação, conexão SQLite, logs de erro e handlers globais |
| `public/index.html` | Estrutura estática: header, estatísticas, quadro, modal, toasts e overlay de loading |
| `public/app.js` | Toda a lógica de tela: fetch da API, montagem das colunas/cards, drag and drop, filtros, modal, toasts, estatísticas e tema |
| `public/styles.css` | Todo o visual: variáveis de tema, layout Kanban, cards, badges, modal, responsivo e acessibilidade |
## 4. Dificuldades encontradas e como foram resolvidas

### 4.1 Limites das APIs gratuitas de IA (taxa, timeout e tamanho de resposta)

**O que aconteceu:** durante o desenvolvimento, parte do código foi gerada com auxílio de IA em APIs gratuitas. Essas ferramentas impõem limites de requisições por minuto (rate limit — HTTP 429) e timeouts curtos, além de truncarem respostas longas. Arquivos grandes gerados numa única resposta (`app.js` e `styles.css` têm centenas de linhas) voltavam cortados ou nem vinham, quebrando o fluxo e gerando retrabalho: era preciso reler o arquivo, diagnosticar o que faltou e regerar em partes menores.

**Como foi diagnosticado:** textos de erro (“rate limit”, “timeout”, respostas cortadas no meio de uma string/função) e arquivos resultantes incompletos ou com sintaxe inválida, confirmados com `node --check` e leitura do arquivo no disco.

**Como foi resolvido:**

- Geração **incremental**: os arquivos foram escritos/colados em blocos pequenos (abaixo do limite por resposta), finalizando um trecho por vez e validando ao fim.
- **Retry com pausa** entre tentativas e redução do tamanho de cada geração (funções menores, um arquivo por vez).
- **Validação local após cada entrega**: `node --check` no JavaScript e conferência de chaves/linhas no CSS antes de continuar — assim, um erro era detectado na hora, e não em cascata.

**Lição:** com ferramentas externas sujeitas a limite, tratar a geração como um processo em etapas pequenas e verificáveis, nunca como “tudo ou nada”.

### 4.2 Sobreposição visual entre a data e a badge “ATRASADA”

**O que aconteceu:** ao arrastar uma tarefa atrasada para “A fazer” ou “Em revisão”, a data de entrega e a tag **ATRASADA** ficavam uma em cima da outra no rodapé do card, ilegíveis. Em “Concluído” o problema não aparecia (a tag não existe nesse status).

**Diagnóstico:** no rodapé do card, data, categoria e tag ficavam lado a lado numa única linha (`.task-meta` em `flex` horizontal) dentro de uma coluna estreita. Somava-se a isso o ícone do calendário da data sem tamanho definido (valia a regra genérica `svg { display: block }`), que podia esticar e empurrar/sobrepor o texto.

**Como foi diagnosticado:** inspeção direta do CSS (`.task-footer`, `.task-meta`, `.task-date`) e reprodução arrastando uma tarefa com prazo vencido para as colunas afetadas.

**Como foi resolvido (apenas CSS, sem mudar a lógica):**

- `.task-card.overdue .task-meta` passou a `flex-direction: column; align-items: flex-start; gap: 5px` — tag **ATRASADA** numa linha e a data logo abaixo, com respiro.
- `.task-date svg` com tamanho fixo (`13px × 13px`) e `white-space: nowrap` na data — nada mais estica ou quebra.
- Em “Concluído” nada muda: sem a classe `.overdue`, a data continua numa linha só, como antes.

### 4.3 Geração e edição de arquivos extensos

**O que aconteceu:** `styles.css` (≈850 linhas) e `app.js` (≈660 linhas) ultrapassam o tamanho prático de uma única escrita/edição por ferramenta. Tentativas de gravar o arquivo inteiro de uma vez falhavam ou sofriam cortes no meio, e edições incrementais deixavam **marcadores temporários** esquecidos, blocos duplicados e variáveis referenciadas mas não definidas (ex.: sombras usadas e não declaradas).

**Diagnóstico:** leitura completa do arquivo após cada etapa, contagem de chaves `{ }` do CSS, `node --check` no JS e `git diff` para enxergar exatamente o que mudou.

**Como foi resolvido:**

- Escrita em **pedaços numerados** (parte 1, 2, 3…), substituindo um marcador pelo bloco seguinte a cada passo.
- Antes de continuar, **remoção dos marcadores duplicados** e de blocos repetidos, com uma leitura final de conferência.
- Declaração das variáveis que faltavam (`--shadow-*` claras e escuras) e validação do backend com um **teste ponta a ponta real** (POST → GET → PUT do drag → DELETE + HTTP 200 nos arquivos estáticos).
- Arquivos auxiliares de geração (`write_html.js`, `write_html2.js`) e o script de teste (`teste-kanban.ps1`) foram **apagados** ao final, deixando a raiz do projeto limpa.
/*__EID2__*/

### 4.4 Contrato do `PUT` (objeto completo) ao arrastar

**O que aconteceu:** uma primeira versão do drag and drop enviava apenas `{ status }` no `PUT`, mas o servidor valida o objeto inteiro (título obrigatório etc.) e responderia `400`, “perdendo” o movimento.

**Diagnóstico:** leitura do `validarTarefa` e do handler de `PUT` no `server.js` antes de implementar o frontend.

**Como foi resolvido:** o `app.js` monta o payload completo (`montarPayload`) a partir da tarefa já carregada, alterando apenas o `status`; a atualização é otimista, com reversão automática se o servidor recusar.

### 4.5 Página sem barra de pesquisa/filtros no HTML

**O que aconteceu:** o `index.html` foi entregue sem os elementos de busca e filtros que o desafio pedia.

**Como foi resolvido:** a barra (busca com ícone, selects de prioridade e categoria, checkbox “somente atrasadas” e “Limpar filtros”) é **criada pelo próprio `app.js`** e inserida entre as estatísticas e o quadro, com um bloco de estilos escopado (`#barraFiltros`) reaproveitando as variáveis do tema — sem alterar o HTML nem o CSS existentes. A busca é tolerante a acentos/maiúsculas (normalização `NFD`) e as categorias do filtro e da `datalist` do modal são alimentadas a partir das tarefas carregadas.

## 5. Melhorias futuras

### Autenticação e usuários *(prioridade alta)*
- Login com e-mail/senha (hash seguro, ex.: bcrypt) e sessão/JWT (`express-session` ou `jsonwebtoken`), com a variável `JWT_SECRET` já prevista no `.env.example`.
- Tabela de `usuarios` e associação de tarefas ao dono (`tarefas.usuario_id`), para cada pessoa ver apenas o seu quadro.
- **Por que:** hoje qualquer pessoa com acesso à URL enxerga e edita tudo — aceitável num desafio local, insuficiente num produto real.

### Notificações automáticas de prazo *(prioridade alta)*
- Job agendado (ex.: `node-cron`) que verifica prazos vencendo em 24h/hoje e dispara alertas: toast dentro do app e, futuramente, e-mail (nodemailer) ou webhook.
- Contador/badge no título da aba (“(3) Kanban Tasks”) quando houver tarefas atrasadas.
- **Por que:** transforma o sistema de reativo (só avisa quem abre a página) em proativo.

### Subtarefas e checklist
- Tabela `subtarefas` (id, tarefa_id, titulo, concluida) com mini-checklist dentro do card e barra de progresso.
- **Por que:** tarefas reais raramente são atômicas; o card ganha detalhamento sem poluir o quadro.

### Anexos e comentários
- Upload de arquivos (multer) com armazenamento local/S3, e thread de comentários por tarefa (`comentarios` + `usuario_id`).
- **Por que:** contexto (prints, documentos, discussões) junto da tarefa elimina a troca de mensagens paralela.

### Outras melhorias naturais
- **Ordenação e reordenação dentro da coluna** (hoje a ordem é por criação; uma coluna `ordem` permitiria o drop *entre* cards, e não só entre colunas).
- **Histórico/auditoria** (`data_atualizacao`, log de mudanças de status) para entender gargalos do fluxo.
- **Banco mais robusto:** migrar para PostgreSQL quando houver múltiplos usuários/servidores (o SQLite de arquivo não escala horizontalmente); o SQL já parametrizado facilita a troca.
- **Testes automatizados** (Jest/Supertest para a API e Playwright para o drag and drop), hoje validados manualmente.
- **Deploy:** `Dockerfile` + publicação (Render/Railway) com `PORT` configurado por ambiente — o projeto já respeita a variável `PORT`, então o caminho está aberto.
- **Acessibilidade contínua:** foco visível, `prefers-reduced-motion` e navegação por teclado no drag and drop já existem no CSS; um próximo passo é suporte a leitores de tela nos toasts (`aria-live`).

## 6. Checklist de entrega

- [x] Backend Node.js/Express com API REST completa (`server.js`)
- [x] Banco SQLite com criação automática da tabela `tarefas`
- [x] Frontend Kanban responsivo (HTML5 + CSS3 + JavaScript puro)
- [x] Drag and drop entre as 4 colunas persistindo via `PUT`
- [x] Tarefas atrasadas identificadas automaticamente (tag ATRASADA, sem sobreposição)
- [x] Modal de criar/editar, exclusão confirmada e concluir/reabrir
- [x] Pesquisa e filtros funcionais (texto, prioridade, categoria, atrasadas)
- [x] Validações, SQL parametrizado, escape no frontend e logs de erro
- [x] `.gitignore` cobrindo `node_modules/`, `database.sqlite`, `.env` e `logs/`
- [x] Sem arquivos temporários na raiz do projeto
- [x] `README.md` com instalação (`npm install`) e execução (`node server.js`) documentadas

---

*Documentação gerada ao final do Desafio 001. Para instalar e executar, siga o `README.md`.*


