# Assinaturas por checkout (MRR e churn)

> **Modulo:** `packages/backend/src/modules/summary/recurrence.ts` (cálculo) e uma fonte por checkout | **Pagina:** Resultado, categoria **Assinaturas**
> **Ultima atualizacao:** 2026-12-23
> **Status:** Em construção. Wiapy pronta; os demais checkouts entram um a um.

---

## 1. Proposito

Cada checkout informa assinatura de um jeito: uns têm API, outros só avisam por webhook, e os nomes de status, ciclo e cancelamento mudam. O cálculo de MRR e churn é um só. Cada checkout tem uma **fonte** que traduz os dados dele para o formato comum, e nenhuma regra de plataforma entra no cálculo.

As regras dos cards (RN-22 a RN-26) e a comparação com a UTMify estão no [Resumo](../24-summary/summary.md).

## 2. Situação por checkout

| Checkout | Fonte possível | Estado | Falta |
|---|---|---|---|
| [Wiapy](#wiapy) | API (MCP) | **Pronto** | Conferir com um cancelamento e uma renovação reais |
| [AbacatePay](#abacatepay) | API REST + webhook | Pesquisado | Chave com `SUBSCRIPTION:READ`; aceitar a renovação no webhook |
| [Cakto](#cakto) | API REST + webhook | Pesquisado | Credencial da API; aceitar os eventos de assinatura |
| [Hotmart](#hotmart) | Webhook (e API, a confirmar) | Pesquisa parcial | Payload real de assinatura |
| [Kiwify](#kiwify) | Webhook | Pesquisa parcial | Payload real de renovação e cancelamento |
| [Hubla](#hubla) | Webhook | Só payload | Payload real de renovação e cancelamento |
| [LastLink](#lastlink) | Webhook | Só código | Payload real; significado de `Recurrency` |
| [Monetizze](#monetizze) | Webhook | Só payload | Separar cancelamento de reembolso |
| [Greenn, Ticto, Guru e PerfectPay](#greenn-ticto-guru-e-perfectpay) | Webhook | Só indícios | Payload real de assinatura |
| Eduzz, Kirvano, PayT, CartPanda, GG Checkout, Mundpay, Wiven, Frendz, Herospark, Kavoo, PagTrust, Assiny, Yampi, Doppus | — | Não pesquisado | Tudo |

Sem fonte pronta, os cards mostram "—". Nunca zero, porque zero diria que não há assinantes.

## 3. O formato comum

Toda fonte devolve `Subscription[]` (`summary/recurrence.ts`):

```ts
interface Subscription {
  id: string;               // único no checkout
  customer: string;         // e-mail em minúsculas; sem e-mail, o id da assinatura
  productId: string | null; // o mesmo id que a venda guarda em metadata
  spans: PaidSpan[];        // trechos contínuos em que esteve paga
}
interface PaidSpan {
  from: number;    // ms
  until: number;   // ms, exclusivo; Infinity = em dia agora
  monthly: number; // valor cobrado do cliente, por mês, em reais
}
```

E a leitura tem três respostas:

| Resposta | Quando | Tela |
|---|---|---|
| `Subscription[]` | O checkout respondeu, mesmo com lista vazia | Os números |
| `null` | O checkout falhou ou veio incompleto | "—" e um aviso |
| `undefined` | O painel não usa essa fonte | "—", sem aviso |

### Regras que toda fonte cumpre

| # | Regra | Por quê |
|---|---|---|
| FA-01 | Só entra quem já pagou. Pix gerado, cobrança recusada e período de teste ficam fora | MRR é receita, não intenção |
| FA-02 | `monthly` é o valor do plano, antes das taxas, sem order bump. Semanal × 52 ÷ 12, trimestral ÷ 3, semestral ÷ 6, anual ÷ 12 | O bump é cobrado uma vez |
| FA-03 | Cancelou mas já pagou o ciclo: vale até o fim do ciclo pago. Cancelamento imediato com estorno: acaba na data do cancelamento | O cliente ainda é assinante até lá |
| FA-04 | Atraso tira da base; a renovação paga em até 5 dias depois emenda os trechos | Pix comum costuma ser pago com dias de atraso |
| FA-05 | Cobrança reembolsada ou com chargeback não gera trecho pago | O dinheiro voltou |
| FA-06 | Periodicidade ou status desconhecido é erro (`null`), não palpite | Um valor anual lido como mensal multiplica o MRR por 12 |
| FA-07 | A venda casa com o plano por id, nunca por nome | O nome muda entre webhook e checkout. Aconteceu na Wiapy |
| FA-08 | Ambiente de teste fica fora (`devMode` e equivalentes) | — |
| FA-09 | Valor em centavos é convertido na fonte. Outra moeda ainda não tem suporte: trate como FA-06 | O cálculo só soma reais |

### De onde ler: API ou webhook

1. **API, quando existe.** Traz a base inteira, inclusive quem assinou antes de conectar o painel. É lida na hora, com cache em memória, sem gravar histórico, como na [Wiapy](../07-integrations/wiapy.md).
2. **Webhook, quando não há API.** As cobranças já ficam em `sales`. A fonte agrupa as linhas pelo id da assinatura em `metadata` e monta os trechos (data da cobrança + ciclo). Limites: só conhece quem pagou depois da conexão, e o processor precisa gravar os campos abaixo.

Campos que o processor de um checkout do tipo 2 grava em `metadata`, sempre com estes nomes:

| Campo | Conteúdo |
|---|---|
| `subscription_id` | Id da assinatura no checkout |
| `subscription_interval` | `weekly`, `monthly`, `bimonthly`, `quarterly`, `semiannual` ou `yearly` |
| `product_id` | Id do plano |

`subscription_id` já é gravado por Hubla, LastLink e Greenn. `subscription_interval` ainda não existe em nenhum.

## 4. Como incluir um checkout

1. Consiga payloads reais (sem dado de cliente): primeira cobrança, renovação, atraso, cancelamento e reembolso. Documentação sem payload deixa a linha como "Pesquisado".
2. Complete a seção do checkout abaixo, com a tabela de tradução e o que ficou por confirmar.
3. Escreva a tradução como função pura, com testes para cada regra FA. O modelo é `wiapy/wiapy-subscriptions.ts`.
4. Escreva a leitura com as três respostas da seção 3. O modelo é `wiapy/wiapy-subscriptions.service.ts`.
5. Em `SummaryService.readPanel`, leia a nova fonte junto com a da Wiapy e una com `mergeSubscriptions`, que já trata falha e repetição. Cada fonte respeita o filtro de checkout. Prefixe o `id` com a plataforma para dois checkouts não colidirem.
6. Garanta que a venda guarde o id do plano, para o card Receita de assinaturas.
7. Confira os cards contra a tela do próprio checkout e atualize a tabela da seção 2.

## 5. Regras por checkout

### Wiapy

Fonte: `subscriptions_list` e `subscriptions_get` pelo MCP. Pronto.

| Comum | Wiapy |
|---|---|
| Em dia | `status: paid` |
| Fora | `unpaid`, `canceled`, `credit_card_declined` |
| Nunca pagou | Não está em dia e `first_charge.status` não é `paid` |
| Ciclo | `product.interval`. Vistos: `mensal` e `quarterly` (mistura português e inglês). O mensal renova em 30 dias |
| Valor | `first_charge.amount`, limitado a `product.price` |
| Cobranças | `charges[]`, buscadas só para quem saiu do "em dia" |
| Id do plano | `product.id`. O webhook manda outro id e outro nome, então a união com a Wiapy grava `metadata.wiapy_product_id` |

Particularidades:

- Não informa a data do cancelamento. Quem cancela sai no fim do último período pago, e até lá o MRR pode ficar acima do da tela da Wiapy.
- Quem está em dia é tratado como contínuo desde o início: uma interrupção antiga, já resolvida, não aparece no churn passado.

**A confirmar:** `ends_at` e as cobranças de uma assinatura cancelada; como a renovação paga aparece em `charges`; os nomes dos ciclos bimestral, semestral e anual.

### AbacatePay

Fonte recomendada: API v2, `GET /subscriptions/list` (cursor, 100 por página; chave com `SUBSCRIPTION:READ`). O webhook continua cuidando das vendas.

| Comum | API / webhook |
|---|---|
| Em dia | `status: ACTIVE` e fora do período de teste (`trialEndsAt`) |
| Fora | `CANCELLED`. `PENDING` não entra |
| Ciclo | `WEEKLY`, `MONTHLY`, `QUARTERLY`, `SEMIANNUALLY`, `ANNUALLY` (`subscription.frequency` no webhook) |
| Valor | `amount`, em centavos |
| Fim do ciclo pago | `currentPeriodEnd`; próxima cobrança em `nextChargeAt` |
| Cancelamento | No webhook: `canceledAt` e `cancelPolicy` (`NOW` ou `NEXT_CYCLE`). `NEXT_CYCLE` segue a FA-03 |
| Teste | `devMode: true` fica fora |

Eventos de webhook: `subscription.completed` (primeira cobrança), `trial_started`, `renewed`, `payment_failed`, `plan_changed` e `cancelled`.

**Lacunas no código de hoje:**

- `webhooks.controller.ts` ignora todo evento `subscription.*` que não seja `subscription.completed`. **A renovação paga não vira venda e não entra no faturamento.** Resolver antes do MRR.
- Ao aceitar `renewed`, use `payment.id` como id da venda: o `checkout.id` é o mesmo em todas as renovações. Cada cobrança paga também dispara `checkout.completed`; aceite um evento só.
- Com período de teste, `completed` não sai. A primeira cobrança chega como `renewed`.

**A confirmar:** a listagem traz `customerId`, não o e-mail; o esquema publicado não mostra `frequency` nem `canceledAt`, então talvez o ciclo precise vir do produto. O endpoint `GET /public-mrr/mrr` devolve o MRR e as assinaturas ativas da loja e serve para conferir o nosso número.

Documentação: [assinaturas](https://docs.abacatepay.com/pages/subscriptions/list), [eventos](https://docs.abacatepay.com/pages/webhooks/events/subscriptions), [MRR](https://docs.abacatepay.com/pages/trustMRR/mrr).

### Cakto

Fonte recomendada: API pública, `GET /public_api/subscriptions/` e `GET /public_api/subscriptions/{id}/billing-cycles/` (escopo `read subscriptions`).

| Comum | Cakto |
|---|---|
| Em dia | `active`, com ao menos um pagamento (`paid_payments_quantity`) |
| Fora | `inactive`, `canceled`, `expired`, `paused`, `late`; `trial` ainda não pagou |
| Ciclo | `recurrence_period`, em **dias** (365 = anual). Converter por faixa, não por igualdade |
| Valor | `amount`, decimal em texto; conferir `currency` |
| Cobranças | `billing-cycles`: `status: paid`, `completed_at`, `amount` |
| Cancelamento | `canceledAt`, com `canceledBy` e o motivo |

Eventos de webhook: `subscription_created`, `renewed`, `renewal_refused`, `renewal_pending`, `paused`, `resumed`, `late`, `late_recovered` e `canceled`, todos com o prefixo `subscription_`.

**Lacunas no código de hoje:** `cakto.processor.ts` só aceita `purchase_approved`, `refund` e `chargeback`, e não grava o bloco `subscription`. **`subscription_renewed` é descartado.** Falta confirmar se a renovação também chega como `purchase_approved`; se não chegar, ela não entra no faturamento.

**A confirmar:** `paid_payments_quantity` veio `0` num payload de assinatura ativa, então pode atualizar depois do evento. No Pix comum, a assinatura segue ativa por cerca de 10 dias com o Pix vencido: pela FA-04, ela sai da base antes disso.

Documentação: [listar](https://docs.cakto.com.br/api-reference/subscriptions/list), [ciclos](https://docs.cakto.com.br/api-reference/subscriptions/billing-cycles), [webhooks](https://docs.cakto.com.br/conceitos/webhooks).

### Hotmart

| Comum | Hotmart |
|---|---|
| Cobrança | `PURCHASE_APPROVED`, com `purchase.recurrence_number` e `purchase.date_next_charge` (ms) |
| Assinante | `subscriber.code`. A mesma pessoa tem um código por produto |
| Cancelamento | `SUBSCRIPTION_CANCELLATION`. O acesso segue até `date_next_charge` (FA-03) |
| Troca | Há evento de mudança de plano e de data de cobrança |

Hoje `metadata.subscription` guarda `purchase.subscription`. **A confirmar** com payload real: se esse é o caminho certo, onde fica o código do assinante na compra e de onde sai o ciclo. `PURCHASE_COMPLETE` chega depois do `APPROVED` da mesma cobrança e não pode contar duas vezes.

Documentação: [compra](https://developers.hotmart.com/docs/en/2.0.0/webhook/purchase-webhook/), [cancelamento](https://developers.hotmart.com/docs/en/2.0.0/webhook/cancel-subscription-webhook/).

### Kiwify

A documentação lista os gatilhos `subscription_renewed`, `subscription_late` e `subscription_canceled`, sem o corpo. Hoje o processor usa `subscription.id` como id da venda quando falta `order_id` e não grava dados de assinatura. **Cuidado:** sem `order_id`, renovações da mesma assinatura cairiam na mesma linha.

Documentação: [webhooks](https://docs.kiwify.com.br/api-reference/webhooks/create).

### Hubla

O payload v2 `subscription.activated` traz `event.subscription`: `id`, `status`, `billingCycleMonths` (12 = anual), `activatedAt`, `autoRenew`, `freeTrial` e `lastInvoice` com valores em centavos. É o que mais se aproxima do formato comum. O processor já grava `subscription_id`, mas não o ciclo. **A confirmar:** eventos de renovação e cancelamento.

### LastLink

O processor já grava `subscription_id` (`Subscriptions[0].Id`) e `recurrency` (`Purchase.Recurrency`). O evento com `Action: "Remove"` tira o acesso e hoje entra como reembolso. **A confirmar:** se `Recurrency` é o número da cobrança ou o ciclo, e se cancelar sem estorno também manda `Remove`.

### Monetizze

O payload traz `assinatura.codigo`, `status`, `data_assinatura` e `parcela`. Os eventos são 101 (ativa), 102 (inadimplente), 103 (cancelada) e 104 (aguardando pagamento).

**Lacuna no código de hoje:** 102 e 103 são gravados como `refunded`. Cancelar ou atrasar não é devolver dinheiro, e isso pode baixar o faturamento e inflar a taxa de reembolso. Resolver antes do MRR.

### Greenn, Ticto, Guru e PerfectPay

| Checkout | Indício |
|---|---|
| Greenn | `sale.subscription_id` (já gravado), `contract.id` (já gravado) e `product.period` em dias |
| Ticto | `offer.is_subscription`, `offer.interval`, `offer.first_charge_price`; `subscriptions` já é gravado |
| Guru | Só `dates.canceled_at` no payload que temos |
| PerfectPay | Meio de pagamento 4 = `credit_card_recurrent` |

Os payloads disponíveis são de venda avulsa, com esses campos vazios.

## 6. Questões em aberto

- **Período de teste:** não conta no MRR. Um card de "em teste" pode vir quando algum checkout usar.
- **Cliente em dois checkouts:** com o mesmo e-mail, conta como um assinante e soma os dois valores.
- **Moeda estrangeira:** precisa de cotação por data (PTAX), como as vendas.

## 7. Checklist de testes de uma fonte

- [ ] Pix gerado e não pago fica fora
- [ ] Mensal, trimestral e anual viram o valor de um mês
- [ ] Primeira cobrança com order bump usa só o plano
- [ ] Cancelada segue até o fim do ciclo pago e depois conta no churn
- [ ] Renovação atrasada até 5 dias não vira duas assinaturas
- [ ] Reembolso e chargeback não geram trecho pago
- [ ] Período de teste e ambiente de teste ficam fora
- [ ] Ciclo desconhecido e lista incompleta devolvem `null`
- [ ] Painel sem a fonte devolve `undefined`
- [ ] Os números batem com a tela do checkout
