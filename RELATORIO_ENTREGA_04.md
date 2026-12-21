# Relatório de Entrega — Desafio 004

**Escopo:** Integrações, processamento persistente em filas, automações e validação de carga/resiliência.

---

## 1. Documentação das Integrações

### Discord Webhook

Uma integração do tipo `discord` armazena o nome e a URL do webhook. Ao enviar uma notificação, o serviço faz uma requisição `POST` HTTPS com `Content-Type: application/json` e o corpo:

```json
{ "content": "Mensagem da notificação" }
```

O envio é usado pelas automações com ação `notify_discord`; também pode ser exercitado pelo botão **Testar conexão**, que envia uma mensagem de teste. A resposta HTTP determina o resultado registrado.

### API externa — BrasilAPI ou endpoint customizado

O tipo `externa` aceita uma URL HTTPS pública. A interface sugere, por exemplo, um endpoint de CEP da BrasilAPI, mas o serviço não possui um adaptador específico para a BrasilAPI: trata essa integração como uma chamada genérica de verificação `GET`. Uma chave é opcional e, quando informada, é enviada no cabeçalho `Authorization: Bearer ...`.

O serviço aplica timeout de 10 segundos e não segue redirecionamentos. O teste de conexão registra o status e o corpo retornados; não há transformação específica dos dados da BrasilAPI nem configuração de método ou corpo customizado.

### Endpoints

Todas as rotas abaixo são protegidas por JWT e limitadas ao usuário autenticado.

| Método | Endpoint | Finalidade |
| --- | --- | --- |
| `GET` | `/api/integrations` | Listar integrações do usuário |
| `POST` | `/api/integrations` | Criar integração Discord ou externa |
| `PUT` | `/api/integrations/:id` | Atualizar integração própria |
| `PATCH` | `/api/integrations/:id/toggle` | Ativar ou desativar |
| `DELETE` | `/api/integrations/:id` | Excluir a integração e seus logs |
| `POST` | `/api/integrations/:id/test` | Testar conexão e registrar o resultado |
| `GET` | `/api/integrations/:id/logs` | Consultar o histórico da integração própria |

Na criação, envie `tipo` e `nome`, além de `webhook_url` para Discord ou `api_url` para uma API externa. `api_key` é opcional para o tipo externo. Para manter uma credencial durante a edição, a interface deixa o campo secreto vazio e omite o campo do `PUT`.

### Proteção, mascaramento e auditoria

- As respostas da API mascaram URL de webhook e chave: exibem `****` e, quando aplicável, os quatro últimos caracteres. A interface também usa campo `password` para a chave e não preenche valores secretos ao editar.
- A validação exige HTTPS e host público, rejeita credenciais embutidas na URL, IPs e hosts locais/privados conhecidos. Para Discord, restringe os hosts e o caminho a webhooks oficiais.
- Integrações e logs são consultados por `user_id`; conhecer o ID de outro usuário não concede acesso.
- Erros e corpos registrados passam por sanitização das credenciais e limites de tamanho. O log `integration_logs` guarda usuário e integração, tipo, mensagem, resultado, status HTTP, payload, erro, indicação de teste e data. O estado da integração também recebe o último sucesso ou erro.
- As credenciais são mascaradas nas respostas e nos logs, mas são armazenadas nas colunas da integração; a aplicação não implementa criptografia própria em repouso. A proteção do banco, dos backups e das credenciais de conexão continua necessária.

---

## 2. Diagrama do Funcionamento das Filas

```mermaid
sequenceDiagram
    autonumber
    actor Cliente
    participant API as API Express autenticada
    participant Fila as queueService
    participant DB as PostgreSQL
    participant Worker as Workers limitados
    participant Externo as Handler/API externa

    Cliente->>API: Requisição de operação em lote
    API->>Fila: createJob(user_id, type, items)
    Fila->>DB: BEGIN; INSERT processing_jobs
    Fila->>DB: INSERT processing_job_items com idempotency_key
    Fila->>DB: COMMIT
    Fila-->>API: 202 Accepted + job
    API-->>Cliente: job ID para acompanhamento
    Fila-)Worker: Agendar job após o commit

    loop Até o job terminar, com concorrência configurada
        Worker->>DB: Reservar próximo item pendente (SKIP LOCKED)
        DB-->>Worker: Item e contador de tentativas
        Worker->>Externo: Executar handler do item
        alt Sucesso
            Externo-->>Worker: Resultado
            Worker->>DB: Item concluído; atualizar progresso e histórico
        else Falha transitória (429, 5xx ou rede)
            Externo-->>Worker: Erro e, opcionalmente, Retry-After
            Note over Worker: Backoff exponencial; espera o maior entre o backoff e Retry-After
            Worker->>DB: Registrar retry e delay_ms
            Worker->>Externo: Tentar novamente até o limite
        else Falha definitiva ou tentativas esgotadas
            Worker->>DB: Marcar item falho, guardar erro e atualizar progresso
        end
    end
    Worker->>DB: Finalizar job e calcular contadores/duração
    Cliente->>API: GET /api/queues/:id
    API->>DB: Ler job, itens e histórico
    API-->>Cliente: Status e progresso persistidos

    Note over API,DB: Reinicialização do servidor
    API->>Fila: recoverInterruptedJobs()
    Fila->>DB: Itens processando voltam a pendente; jobs processando voltam a aguardando
    Fila->>Worker: Retomar jobs com handler registrado
    Note over Worker,DB: Itens concluídos permanecem concluídos
```

### Persistência e ciclo de vida

O recebimento da operação só agenda o processamento depois de gravar o job e todos os itens em uma transação. `processing_jobs` armazena tipo, usuário, estado, progresso, contadores, duração e histórico; `processing_job_items` guarda dados, tentativas, erro e estado individual.

Os handlers definem sua concorrência. O `bulk_create` usa cinco workers; o mecanismo limita cada handler a no máximo 20. Itens são reservados atomicamente com `FOR UPDATE SKIP LOCKED`. Após cada item há atualização de contadores; um heartbeat também atualiza o progresso durante operações longas.

O retry padrão admite até três retries (quatro tentativas totais), com atraso inicial de 300 ms, crescimento exponencial e teto de 30 segundos. É configurável por handler. São considerados transitórios HTTP 429, HTTP 5xx e erros de rede/timeout suportados pelo mecanismo. Quando existe `Retry-After`, o atraso usado é o maior entre o backoff e o tempo indicado pelo servidor.

Falhas individuais são persistidas sem interromper os outros itens. Ao terminar, o job fica `concluido`, `concluido_parcialmente` ou `falhou`, conforme o resultado dos itens. Na inicialização, `recoverInterruptedJobs()` devolve itens que estavam `processando` a `pendente`, preserva itens já concluídos e retoma jobs interrompidos quando o handler está registrado.

---

## 3. Documentação das Automações

### Motor e gatilhos

O `automationService.js` mantém regras por usuário. Em produção, o scheduler consulta regras ativas vencidas a cada 30 segundos, processando até 100 por ciclo. O horário de resumo diário é interpretado em UTC. Em paralelo, um listener PostgreSQL recebe notificações de conclusão de tarefas; o trigger de banco publica o evento quando uma tarefa passa a `concluido`. O listener agenda nova tentativa de conexão se houver falha. Scheduler e listener não são iniciados em `NODE_ENV=test`.

| Gatilho | Condição avaliada |
| --- | --- |
| `task_overdue` | Tarefa não concluída com prazo anterior à data atual |
| `task_completed` | Tarefa concluída; também pode ser disparado pelo evento PostgreSQL |
| `task_due_soon` | Tarefa com prazo dentro da janela configurada; padrão de 24 horas |
| `task_stale` | Tarefa sem atualização pelo período configurado; padrão de 24 horas |
| `daily_summary` | Resumo diário no horário UTC configurado; padrão 09:00 |

### Ações disponíveis

| Ação | Comportamento |
| --- | --- |
| `set_priority_urgent` | Altera a prioridade da tarefa para `urgente` |
| `notify_discord` | Envia a mensagem por uma integração Discord ativa do mesmo usuário |
| `notify_alert` | Registra o texto do alerta no histórico da execução |

Tarefas concluídas exigem a ação `notify_discord`; resumos diários não aceitam `set_priority_urgent`. A frequência aceita valores de 1 a 10.080 minutos. A configuração de gatilho armazena parâmetros como `hours_before`, `hours` ou horário UTC.

### Endpoints

As rotas são protegidas por JWT e isoladas pelo `user_id` da sessão:

| Método | Endpoint | Finalidade |
| --- | --- | --- |
| `GET` | `/api/automations` | Listar regras próprias |
| `POST` | `/api/automations` | Criar regra |
| `PUT` | `/api/automations/:id` | Atualizar regra própria |
| `PATCH` | `/api/automations/:id/toggle` | Ativar/desativar |
| `DELETE` | `/api/automations/:id` | Excluir regra e histórico relacionado |
| `POST` | `/api/automations/:id/run` | Executar imediatamente para teste |
| `GET` | `/api/automations/:id/executions` | Consultar histórico próprio da regra |

### Deduplicação e prevenção de loops

Cada execução agendada ou disparada por evento recebe uma `dedup_key` única, com automação, tarefa (quando aplicável) e ciclo temporal. Conclusões e resumos usam o bucket da data; os outros gatilhos usam um bucket baseado na frequência da regra. O banco impõe unicidade global da chave e a tentativa de inserção usa `ON CONFLICT DO NOTHING`. Uma repetição é registrada como `skipped`, sem executar novamente a ação.

Execuções manuais recebem um sufixo UUID próprio, permitindo testes explícitos repetidos sem colidir com o ciclo automático. O histórico registra `success`, `skipped` ou `error`, detalhes e horário. A alteração de prioridade não muda o status da tarefa e, portanto, não emite o evento de conclusão.

---

## 4. Relatório dos Testes e Desempenho

`npm test` executado com o ambiente isolado `.env.test`, sem chamadas reais a serviços externos. O teste novo substitui `fetch` para simular Discord, API de fila e falhas de rede.

| Cenário | Resultado |
| --- | --- |
| Suíte completa | **54 aprovados, 0 falhas** |
| `bulk_create` — 100 tarefas | **32.936 ms**, todas processadas com sucesso |
| `bulk_create` — 1.000 tarefas | **303.941 ms**, todas processadas com sucesso |
| HTTP 429 | `Retry-After: 1` respeitado; nova tentativa aguardou pelo menos 850 ms e o histórico registrou delay mínimo de 900 ms |
| HTTP 500 | Backoff crescente e limite validado: 3 tentativas totais no cenário de teste |
| `ECONNREFUSED` e timeout | Repetições limitadas; job terminou como falho, sem loop infinito |
| Concorrência e idempotência | Limite configurado não foi excedido; chave duplicada recusada antes de executar o handler |
| Recuperação | Job retomado; item já concluído não foi executado novamente |
| Automações | Atraso, conclusão/Discord, resumo diário e deduplicação verificados |
| Isolamento | Usuário não acessa job, integração, logs ou automação de outro usuário; modo admin retornou indicadores globais da fila |
| Teste legado do dashboard | Gráfico de conclusão dentro/fora do prazo aprovado com prazo futuro dinâmico |

Os tempos são medições de ponta a ponta do teste local (criação do job até conclusão), em ambiente de teste; não representam SLA nem benchmark de produção. A execução completa levou aproximadamente **6 min 21 s**.

---

## 5. Decisões Técnicas

1. **Fila persistida no PostgreSQL:** um processo em memória perderia itens e progresso em reinicializações e não permitiria auditoria consistente. A persistência permite consulta posterior, retomada, cancelamento e reprocessamento.
2. **Transação antes do agendamento:** gravação do job e de seus itens é atômica; um worker só é agendado após o `COMMIT`. Isso evita aceitar trabalho parcialmente persistido.
3. **Backoff e limite de tentativas:** erros transitórios não causam repetição imediata nem loop infinito. O crescimento exponencial reduz pressão sobre dependências; `Retry-After` respeita a janela solicitada pelo serviço externo.
4. **Idempotência:** `idempotency_key` é única na tabela de itens; repetir uma chave já usada rejeita a gravação. Itens concluídos ficam concluídos na recuperação. Itens interrompidos podem ser executados novamente; integrações externas que exijam semântica exatamente-uma-vez também devem aceitar chave idempotente.
5. **Isolamento por usuário:** jobs, integrações, logs e automações são filtrados pelo `user_id` autenticado. O perfil `admin` amplia a visibilidade das filas e dos indicadores globais; não remove o isolamento das integrações e automações.
6. **Falha por item:** resultado e erro são registrados por item, permitindo que os demais continuem e que o job termine parcialmente concluído em vez de descartar o lote inteiro.

---

## 6. Dificuldades Encontradas e Soluções

1. **Compatibilidade de chaves estrangeiras:** as tabelas novas usam IDs `SERIAL` e `user_id INTEGER`, compatíveis com `usuarios.id`; `task_id` também é inteiro e referencia `tarefas.id`. A inicialização detecta tabelas legadas de integrações/logs com tipos ou colunas incompatíveis e as arquiva com sufixo `_legacy` antes de criar o esquema esperado, evitando falhas de FK por incompatibilidade como `UUID` versus `INTEGER`.
2. **Falha isolada em processamento em massa:** uma exceção por item poderia interromper todo o lote. O worker captura a falha daquele item, aplica retries quando transitória, grava `last_error` e continua processando os demais.
3. **Retomada sem repetir itens concluídos:** reinicializações podem deixar itens marcados como `processando`. A recuperação os devolve a `pendente`, mantendo os já concluídos intactos e registrando a recuperação no histórico do job.
4. **Loops e eventos duplicados nas automações:** eventos repetidos ou alterações feitas por uma regra poderiam causar ações repetidas. A chave temporal única, a restrição do banco e o registro de duplicatas como `skipped` limitam a execução por tarefa e ciclo.
5. **Testes determinísticos sem APIs reais:** cenários de conexão recusada, timeout, HTTP 429 e HTTP 500 poderiam depender de serviços externos. O teste substitui `fetch`, valida tempos e tentativas e mantém as requisições reais restritas ao servidor local de teste.
