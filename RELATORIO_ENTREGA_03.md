# Relatório de Entrega — Desafio 003
**Branch:** `feature/dashboard-arquitetura`

---

## 1. Diagrama da Nova Arquitetura

```mermaid
flowchart TD
    Client[Front-end: HTML / CSS / Vanilla JS + Chart.js] -->|Requisições HTTP + JWT| Server[Express App]
    Server --> AuthMW[Middleware de Autenticação & Permissões]
    AuthMW --> Routes[Camada de Rotas: auth, tarefas, admin, dashboard]
    Routes --> Val[Camada de Validação]
    Val --> Ctrl[Controllers: Requisição e Resposta HTTP]
    Ctrl --> Svc[Services: Regras de Negócio e Agregações]
    Svc --> Hist[Logger / Histórico de Movimentações]
    Svc --> DB[(Banco de Dados SQLite / PostgreSQL)]
    Hist --> DB
```

---

## 2. Comparativo da Estrutura Anterior vs. Nova Estrutura

| Aspecto | Estrutura Anterior (Desafio 001/002) | Nova Estrutura (Desafio 003) |
| :--- | :--- | :--- |
| **Back-end** | Lógica concentrada em um único arquivo (`server.js`), misturando rotas, SQL, regras e validações. | Separado em camadas (`src/config`, `src/middlewares`, `src/routes`, `src/controllers`, `src/services`, `src/validations`, `src/utils`). |
| **Front-end** | Lógica global misturada em um único script (`public/app.js`) sem separação clara de módulos. | Organizado por responsabilidades (Autenticação, Comunicação com API, Kanban, Dashboard, Admin e Utilitários). |
| **Rastreabilidade** | Apenas o estado atual da tarefa era salvo; sem registro de alterações anteriores. | Tabela `task_history` registrando criação, mudanças de status, prioridade, prazo, conclusão e reabertura por usuário. |
| **Análise de Dados** | Contadores simples no topo do Kanban sem filtros de período ou histórico. | Rota dedicada `GET /api/dashboard` com agregações no back-end, 11 indicadores, 6 gráficos e 7 filtros de período. |

---

## 3. Critérios de Cálculo do Dashboard

Todos os cálculos são processados no back-end filtrando estritamente pelo `user_id` do usuário autenticado e pelo intervalo de datas selecionado (`hoje`, `ontem`, `7dias`, `30dias`, `mes_atual`, `mes_anterior` ou `dataInicio`/`dataFim`):

* **Total de tarefas:** Contagem total de tarefas do usuário criadas/ativas no período filtrado.
* **Pendentes / Em desenvolvimento / Em revisão / Concluídas:** Contagem agrupada pelo campo `status` atual (`a_fazer`, `em_desenvolvimento`, `em_revisao`, `concluido`).
* **Tarefas atrasadas:** Tarefas com `prazo < data_atual` e `status != 'concluido'`.
* **Tarefas urgentes:** Tarefas com `prioridade == 'urgente'`.
* **Taxa de conclusão (%):** `(Tarefas Concluídas / Total de Tarefas) * 100` (retorna `0%` quando total é `0`).
* **Taxa de atraso (%):** `(Tarefas Atrasadas / Total de Tarefas) * 100`.
* **Média de tarefas concluídas por dia:** `Total de Concluídas no Período / Quantidade de Dias do Período`.
* **Tempo médio de conclusão:** Diferença média entre a data de criação e a última data de mudança para `status = 'concluido'` registrada na tabela `task_history`. Quando não há tarefas concluídas com histórico suficiente, o sistema retorna `null` e exibe aviso informativo na interface.
* **Gráficos (6 visões):**
  1. *Evolução criadas vs. concluídas:* Agrupamento diário por data de criação e data de conclusão no `task_history`.
  2. *Distribuição por status / prioridade / categoria:* Agrupamento por contagem em cada categoria.
  3. *Evolução da produtividade:* Volume acumulado/diário de conclusões ao longo do filtro.
  4. *Dentro vs. fora do prazo:* Comparação entre a data de conclusão no `task_history` e o campo `prazo` da tarefa.

---

## 4. Relatório de Testes Realizados

* **Suíte automatizada (Back-end):** Todos os testes unitários e de integração executados com 100% de aprovação (autenticação, CRUD de tarefas, histórico de movimentações e endpoints do dashboard).
* **Filtros de período:** Validados todos os presets (*Hoje*, *Ontem*, *7 dias*, *30 dias*, *Este mês*, *Mês anterior*) e intervalos personalizados.
* **Cenário sem tarefas (Estado Vazio):** Testado com usuário recém-criado (`0 tarefas`), garantindo ausência de erros `NaN` ou falhas de renderização e exibição adequada da mensagem de estado vazio.
* **Conclusão e Reabertura:** Testada a movimentação de uma tarefa para *Concluído* e posterior retorno para *Em Desenvolvimento*, confirmando o registro duplo no `task_history` e o recálculo imediato das taxas no dashboard.
* **Isolamento entre usuários:** Validado que requisições autenticadas com o token do Usuário A não retornam tarefas, históricos nem métricas pertencentes ao Usuário B.
* **Regressão:** Fluxos de Login, criação/edição/movimentação no Kanban e Painel Administrativo testados e operando sem erros no console.

---

## 5. Dificuldades Encontradas e Soluções

1. **Erro de validação ao mover cards no Kanban (`Título é obrigatório`):** Ao arrastar cards entre colunas, a requisição enviava apenas o novo status enquanto a validação exigia o payload completo. **Solução:** Ajuste no fluxo de atualização para preservar os dados existentes da tarefa durante a mudança de status.
2. **Conflito de refs no Git (`non-fast-forward`):** Existência de commits anteriores na branch remota durante a reorganização. **Solução:** Sincronização controlada da branch `feature/dashboard-arquitetura` mantendo o histórico limpo por etapas.
3. **Cálculo de tempo médio e reabertura de tarefas:** Tarefas reabertas poderiam gerar tempos inconsistentes se consideradas apenas pela primeira conclusão. **Solução:** Utilização da tabela `task_history` ordenando pelos eventos reais de transição de status.

---

## 6. Decisões Técnicas Tomadas

* **Agregação no Back-end:** Todos os indicadores e séries dos gráficos são calculados no servidor (`dashboard.service.js`), evitando múltiplas requisições do front-end e reduzindo tráfego de rede.
* **Histórico Auditável (`task_history`):** Criação de tabela dedicada para registrar cada alteração com autor e timestamp, garantindo fidelidade histórica sem dados fictícios.
* **Isolamento por Usuário e Middlewares:** Centralização da verificação de JWT e filtro obrigatório por `user_id` em todas as consultas de tarefas, histórico e dashboard.
