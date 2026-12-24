# Filas e resiliência

## Reserva e processamento

Jobs são reivindicados com uma atualização condicional de `aguardando` para
`processando`; apenas um worker vence essa transição. Itens são reivindicados
por uma única instrução com `FOR UPDATE SKIP LOCKED`, que muda o estado de
`pendente` para `processando` e incrementa as tentativas.

Cada handler recebe `context.client`. Para operações internas, use esse client
para que a alteração de negócio, o histórico e a conclusão do item façam parte
da mesma transação. A transação só confirma depois de gravar `concluido`.
Qualquer erro antes do commit desfaz a alteração de negócio e permite uma nova
tentativa sem duplicar o efeito no banco.

Os contadores e o percentual são recalculados a partir de
`processing_job_items`. Itens `external_sent` não contam como concluídos e
impedem que o job seja finalizado enquanto o resultado externo ainda estiver
sendo tratado.

Workers atualizam `worker_heartbeat_at`. A recuperação periódica considera
interrompidos apenas jobs sem heartbeat por mais de 60 segundos e usa
`FOR UPDATE SKIP LOCKED` para não recuperar duas vezes o mesmo job. Itens que
estavam em `processando` voltam a `pendente`; os que estavam em
`external_sent` viram `falhou` com resultado incerto, sem reenvio automático.
Cada execução também recebe um `worker_token`; atualizações e conclusões de um
worker antigo são rejeitadas depois que recuperação ou cancelamento substitui
esse token.

O cancelamento bloqueia o job e ajusta itens ativos na mesma transação. Itens
`processando` são marcados como falha por cancelamento; itens `external_sent`
recebem erro de resultado incerto, pois o destino externo pode já ter aceitado
a solicitação.

## Chamadas externas

Um handler que vá chamar uma API externa deve primeiro executar:

```js
await context.markExternalSent({ idempotencySupported: false });
```

Isso confirma o estado `external_sent` antes do envio. Após uma resposta
definitiva, o handler retorna e a conclusão é gravada como `concluido` na
transação seguinte. Se o processo cair ou ocorrer timeout depois do marcador,
não é possível saber se o destino recebeu a chamada; a recuperação registra
falha incerta, sem reenviar automaticamente.

Somente informe `idempotencySupported: true` se a API aceitar uma chave
idempotente e o handler realmente enviar `context.idempotencyKey` usando o
mecanismo documentado pela API. Nesse caso, novas tentativas usam a mesma chave.
O marcador, por si só, não torna uma API idempotente.

### Falhas

- **Antes da chamada externa:** se o handler falhar sem marcar `external_sent`,
  a transação é desfeita e uma operação interna pode ser tentada novamente.
- **Durante a chamada ou em timeout:** com `external_sent`, o resultado é
  incerto. Sem idempotência explícita da API, não há repetição automática.
- **Depois do efeito externo e antes do commit local:** o destino pode já ter
  aplicado o efeito. A recuperação marca o item como falho/incerto para evitar
  uma repetição automática.
- **Depois do commit local:** o item já está `concluido`; uma repetição não
  executa novamente o handler.

## Repetições seguras e limites

- **Repetíveis com segurança:** operações exclusivamente internas ao banco
  executadas com `context.client`. A alteração de negócio e o estado final do
  item são atômicos; a `idempotency_key` única identifica o item e evita que
  uma retomada execute de novo um item já concluído.
- **Dependentes da API externa:** envios de webhook, notificações e outras
  chamadas com efeitos fora do banco. Só podem ser repetidos automaticamente
  quando o destino oferece idempotência e o handler usa a mesma
  `context.idempotencyKey`.
- **Discord:** webhooks do Discord não oferecem garantia de idempotência para
  impedir mensagens duplicadas. Um timeout pode ocorrer depois de a mensagem
  ter sido aceita; reprocessar manualmente um item incerto pode duplicá-la.
