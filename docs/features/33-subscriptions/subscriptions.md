# Assinaturas por checkout (MRR e churn)

> **Modulo:** `packages/backend/src/modules/summary/recurrence.ts` (cálculo), `webhooks/recurring-readers.ts` (um leitor por checkout) e `wiapy/wiapy-subscriptions*.ts` | **Pagina:** Resultado, categoria **Assinaturas**
> **Ultima atualizacao:** 2026-12-23
> **Status:** 19 checkouts prontos. Só a Wiapy foi conferida com dado real; os demais seguem a documentação oficial de cada um.

---

## 1. Proposito

Cada checkout informa assinatura de um jeito: uns têm API, outros só avisam por webhook, e os nomes de status, ciclo e cancelamento mudam. O cálculo de MRR e churn é um só. Cada checkout tem uma **fonte** que traduz os dados dele para o formato comum, e nenhuma regra de plataforma entra no cálculo.

As regras dos cards (RN-22 a RN-26) e a comparação com a UTMify estão no [Resumo](../24-summary/summary.md).

## 2. Situação por checkout

"Pronto" = a renovação vira venda e a assinatura entra no MRR. A base é o que foi lido para escrever o leitor. Nenhum foi conferido com renovação real, fora a Wiapy com uma assinatura ativa.

| Checkout | Estado | De onde sai o ciclo | Base |
|---|---|---|---|
| [Wiapy](#wiapy) | Pronto (API) | `product.interval` | Resposta real da conta |
| [AbacatePay](#abacatepay) | Pronto | `subscription.frequency` | Documentação oficial |
| [Asaas](#asaas) | Pronto, com limites | Distância entre cobranças | Documentação oficial |
| [Cakto](#cakto) | Pronto | `recurrence_period`, em dias | Documentação oficial e payload real |
| [Kiwify](#kiwify) | Pronto | `Subscription.plan.frequency` | Documentação oficial |
| [Hubla](#hubla) | Pronto | `billingCycleMonths` | Documentação oficial |
| [LastLink](#lastlink) | Pronto | `Plan.Recurrency`, em meses | Documentação oficial |
| [Assiny](#assiny) | Pronto | `subscription.recurrence` | Documentação oficial |
| [Mundpay](#mundpay) | Pronto | `interval` + `interval_count` | Documentação oficial |
| [Ticto](#ticto) | Pronto | `subscriptions[].interval`, em meses | Documentação oficial |
| [PerfectPay](#perfectpay) | Pronto | Até `next_charge_date` | Documentação oficial |
| [Greenn](#greenn) | Pronto | `product.period`, em dias | Documentação oficial (parcial) |
| [Monetizze](#monetizze) | Pronto, com limites | Data de início ÷ número da parcela | Documentação oficial |
| [Eduzz](#eduzz) | Pronto, com limites | Distância entre cobranças | Documentação oficial |
| [Hotmart](#hotmart) | Pronto, a confirmar | Até `date_next_charge` | Pacote de terceiros que segue a documentação oficial |
| [PayT](#payt) | Pronto, a confirmar | `periodicity` | Documentação de terceiros |
| [Guru](#guru) | Pronto, a confirmar | `charged_every_days` | Indícios em integrações de terceiros |
| [Kirvano](#kirvano) | Pronto, a confirmar | `plan.charge_frequency` | API oficial; o corpo do webhook não é público |
| [PagTrust](#pagtrust) | Pronto, a confirmar | Como a Hotmart | Mesmo formato da Hotmart |
| [GG Checkout](#gg-checkout) | Só faturamento | — | Documentação oficial: a renovação não traz o id da assinatura |
| [Herospark](#sem-suporte) | Sem suporte | — | O corpo do webhook é montado pelo usuário |
| [CartPanda, Yampi, Doppus, Wiven, Frendz e Kavoo](#sem-suporte) | Sem suporte | — | Sem documentação pública de assinatura |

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

1. **API, quando há conexão.** Traz a base inteira, inclusive quem assinou antes de conectar o painel. É lida na hora, com cache em memória, sem gravar histórico. Hoje só a [Wiapy](../07-integrations/wiapy.md).
2. **Webhook, nos demais.** `readRecurringCharge` lê a assinatura no corpo do webhook e a venda guarda o resultado em `sales.metadata.recurring`. O MRR sai das cobranças aprovadas (`summary/webhook-subscriptions.ts`).

```ts
interface RecurringCharge {
  platform: string;
  id: string;            // o mesmo em todas as cobranças da assinatura
  cycle: string | null;  // "1 month", "12 month", "7 day"; null = o checkout não informa
  amount: number | null; // valor do plano por ciclo, em reais; null = vale o valor da venda
}
```

Como a conta usa só cobranças pagas, **o aviso de cancelamento não é necessário**: quem não renova sai no fim do período pago (FA-03).

| # | Regra do webhook | Por quê |
|---|---|---|
| FW-01 | Só conhece quem pagou depois de o webhook ser conectado. Vendas antigas não têm `recurring` | O webhook não manda histórico |
| FW-02 | Ciclo não informado sai da distância até a cobrança vizinha. Na primeira cobrança, vale o ciclo dos outros assinantes do mesmo plano, se for um só | A primeira cobrança não tem vizinha |
| FW-03 | Sem como saber o ciclo, ou cobrada em outra moeda, a assinatura fica fora e a tela avisa quantas são | FA-06. Uma assinatura não pode apagar o MRR das outras |
| FW-04 | Evento próprio de renovação não manda Purchase para a Meta | A Meta contaria de novo quem já comprou. Vale para AbacatePay, Cakto, GG Checkout, Kirvano, LastLink e PayT |
| FW-05 | Cobrança de assinatura sem venda gravada nunca reembolsa "a última venda da pessoa" | A última venda é o mês anterior, que foi pago |
| FW-06 | Cancelamento e atraso não mudam a venda. Só reembolso e chargeback mudam | Cancelar não devolve dinheiro |
| FW-07 | Com "usar comissão" ligada, o MRR usa o valor do plano quando o checkout o informa. Kiwify, Hubla, Greenn, Guru, Kirvano e Monetizze não informam: o MRR fica líquido | FA-02 pede o valor antes das taxas |

Nos checkouts em que a renovação chega com o mesmo evento da compra (Hotmart, Kiwify, Hubla, Eduzz, Mundpay, Ticto, PerfectPay, Guru, Greenn, Monetizze, Asaas e Assiny), o Purchase continua saindo, como já saía.

## 4. Como incluir ou conferir um checkout

1. Consiga payloads reais, sem dado de cliente: primeira cobrança, renovação, atraso, cancelamento e reembolso.
2. Escreva o leitor em `webhooks/recurring-readers.ts`. Ele só diz "esta cobrança é da assinatura X, com ciclo Y"; compra avulsa, parcelamento e teste devolvem `null`.
3. Confira no processor se a renovação é aceita, com id de venda próprio, e se cancelar não vira reembolso.
4. Se a renovação tem evento próprio, inclua em `RENEWAL_EVENTS` (FW-04).
5. Acrescente o checkout em `__tests__/recurring-webhooks.spec.ts`, que passa os webhooks pelo caminho inteiro.
6. Compare os cards com a tela do checkout e atualize a tabela da seção 2.

Para um checkout com API, o modelo é `wiapy/wiapy-subscriptions*.ts`. Una em `SummaryService.readPanel` com `mergeSubscriptions` e tire a plataforma dos leitores, para não contar duas vezes.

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

| | |
|---|---|
| Cobrança | `subscription.completed` (primeira) e `subscription.renewed` (renovações, e a primeira depois do período de teste) |
| Assinatura | `data.subscription.id`; valor em `amount`, em centavos |
| Id da venda | `data.payment.id`. O `checkout.id` se repete em todas as renovações |

O webhook precisa dos dois eventos. Webhook da AbacatePay não se edita: numa loja que já tem um só com `subscription.completed`, crie outro com `subscription.renewed`, a mesma URL e o mesmo segredo. A assinatura só entra com `externalId` no formato `<produto>-<monthly|annual>-<uuid>`, que separa as ofertas da mesma loja. Cada cobrança também dispara `checkout.completed`, que é ignorado. Ambiente de teste (`devMode`) fica fora.

**Possível evolução:** a API `GET /subscriptions/list` traria quem assinou antes da conexão, e `GET /public-mrr/mrr` serve para conferir o número. Pedem chave com `SUBSCRIPTION:READ`.

Fontes: [eventos](https://docs.abacatepay.com/pages/webhooks/events/subscriptions), [lista](https://docs.abacatepay.com/pages/subscriptions/list), [MRR](https://docs.abacatepay.com/pages/trustMRR/mrr).

### Asaas

| | |
|---|---|
| Cobrança | `PAYMENT_CONFIRMED` e `PAYMENT_RECEIVED`, com o mesmo `payment.id`: contam uma vez |
| Assinatura | `payment.subscription` |
| Reembolso | `PAYMENT_REFUNDED` e `PAYMENT_CHARGEBACK_REQUESTED`. Estorno parcial, negado ou em andamento não mexe na venda |
| Token | Header `asaas-access-token` |

Limites do webhook do Asaas:

- **Não traz nome, e-mail nem telefone**, só o id do cliente. Cada assinatura conta como um assinante, e a venda chega sem contato para a Meta.
- **Não traz o ciclo.** Um plano só entra no MRR quando algum assinante dele paga a segunda cobrança (FW-02).
- **Não devolve UTM.** A venda só se liga ao anúncio se a cobrança for criada com `stl_<sessão>` em `externalReference`.
- Parcelas do mesmo parcelamento viram um pedido só (`payment.installment`).

Ler o cliente e o ciclo pela API resolve os dois primeiros. Exige guardar uma chave de API do Asaas.

Fontes: [cobranças](https://docs.asaas.com/docs/webhook-para-cobrancas), [assinaturas](https://docs.asaas.com/docs/eventos-para-assinaturas), [token](https://docs.asaas.com/docs/sobre-os-webhooks).

### Cakto

| | |
|---|---|
| Cobrança | `purchase_approved` (primeira) e `subscription_renewed`. Marque os dois |
| Assinatura | `data.subscription.id`; valor em `subscription.amount` |
| Id da venda | `data.refId`: cada renovação é um pedido novo |

Parcelas do Parcelamento Inteligente (`smart_installment_paid`) não são renovação e hoje não entram no faturamento. O webhook V2 da Cakto, com `data` em lista, não é aceito: use o V1.

Fonte: [webhooks](https://docs.cakto.com.br/conceitos/webhooks).

### Kiwify

Cada renovação gera um `order_id` novo e chega como `order_approved`; o `subscription_id` é o mesmo em todas. `subscription_renewed` repete o mesmo pedido e não duplica. `subscription_canceled` e `subscription_late` não mudam a venda paga.

Fonte: [eventos de assinatura](https://docs.kiwify.com.br/api-reference/webhooks/subscription-events).

### Hubla

Cada renovação é uma fatura nova em `invoice.payment_succeeded` (`invoice.type: "renewal"`). Só conta `subscriptions[]` com `type: "recurring"`. A venda com order bump vira uma linha por produto, e só a principal carrega a assinatura.

Use o modo **Integração recomendada** na regra. No modo de compatibilidade a Hubla não manda o valor por produto: a venda entra inteira, sem separar os bumps.

Fontes: [fatura](https://hubla.gitbook.io/docs/webhooks/eventos/fatura), [modo de envio](https://hubla.gitbook.io/docs/webhooks/como-enviar-seus-dados).

### LastLink

| | |
|---|---|
| Cobrança | `Purchase_Order_Confirmed` e `Recurrent_Payment`, dentro de `Data` |
| Assinatura | `Subscriptions[0].Id`; valor em `Plan.Amount` |
| Ciclo | `Recurrency` é o ciclo em meses (0 = compra única). O número da cobrança é `RecurrenceNumber` |
| Reembolso | `Payment_Refund` e `Payment_Chargeback`, pelo `PaymentId` |

O formato antigo, sem `Data` e sem `Event`, continua aceito. Nele, a remoção de acesso ainda vale como reembolso. **A confirmar:** em que header a LastLink manda o token, que a documentação não diz.

Fonte: [webhook](https://support.lastlink.com/pt-BR/articles/12587805-documentacao-de-webhook-da-lastlink).

### Assiny

A renovação chega como `approved_purchase`, com transação própria; `subscription_renew` é um segundo aviso da mesma cobrança e é ignorado. Assinatura em `data.offer.subscription.id`, valor em `offer.amount` (centavos). `chargedback_purchase` é reembolso.

Fonte: [assinatura renovada](https://docs.assiny.com.br/webhooks/payloads/assinatura-renovada).

### Mundpay

O dinheiro chega sempre em `order.paid`, inclusive na renovação, com o bloco `subscription` (`public_id`, `snapshot_price_cents`). Eventos `subscription.*` e `trial.*` não são cobrança.

Fonte: [webhooks de assinatura](https://docs.mundpay.com/guides/subscriptions/webhooks).

### Ticto

`status: authorized`, com `subscriptions[]`. Parcelamento inteligente (`is_smart_installment: 1`) fica fora. **A confirmar:** se `order.hash` muda a cada renovação. Se não mudar, a renovação é tratada como reentrega e não entra.

Fonte: [eventos de venda v2](https://docs.ticto.com.br/webhooks/v2).

### PerfectPay

Todo evento de assinatura usa o mesmo corpo da venda, com o bloco `subscription`. O ciclo é a distância entre a aprovação e `next_charge_date`. **A confirmar:** se `code` muda a cada renovação.

Fonte: [webhooks](https://app.perfectpay.com.br/docs/api/webhooks).

### Greenn

Assinatura é `product.type: "SUBSCRIPTION"`. A venda e o contrato avisam o mesmo pagamento: o contrato pago usa o id da venda (`currentSale.id`) e não duplica; contrato cancelado ou em atraso não muda nada. Como o id do contrato não vem em todos os eventos, a assinatura é identificada por comprador + produto.

Fonte: [webhook](https://ajuda.greenn.com.br/pt-br/article/documentacao-webhook-greenn-cbbxsl/).

### Monetizze

`assinatura.codigo` identifica; `parcela` e `data_assinatura` dão o ciclo a partir da 2ª cobrança. 101 é parcela paga. 102 (inadimplente), 103 (cancelada) e 104 (aguardando) não mudam a venda.

Fonte: [webhook](https://apidoc.monetizze.com.br/webhook/index.html).

### Eduzz

`invoice_paid` com `contract.id` e item `billingType: "recurrence"`. O `contract` vem também em compra avulsa, por isso o item decide. O ciclo só existe nos eventos `contract_*`, que não são cobrança: na fatura, vale a FW-02. Parcelamento sem limite fica fora.

Fonte: [OpenAPI](https://developers.eduzz.com/api/openapi).

### Hotmart

Cada renovação chega como `PURCHASE_APPROVED`. Assinatura em `data.subscription.subscriber.code`; `PURCHASE_COMPLETE` repete a transação e não duplica. **A confirmar com payload real:** `date_next_charge` na compra aprovada e se `transaction` muda a cada renovação.

Fonte: [compra](https://developers.hotmart.com/docs/en/2.0.0/webhook/purchase-webhook/), lida pelo pacote [hotmart-webhooks](https://github.com/trichains/hotmart-webhooks) porque a página não abre sem navegador.

### PayT

`status: subscription_renewed` com pagamento `paid`. Marque "Assinatura Renovada" no postback. `subscription.code` identifica e `periodicity` traz "1 month", "7 day", "1 year". O token é a chave única, que chega em `integration_key`.

Fonte: [payt-postback](https://github.com/ventuinha/payt-postback) (terceiros).

### Guru

A renovação chega como transação. Use o webhook de **vendas**: o de assinaturas e o de e-tickets são ignorados, porque o `id` deles não é de venda. **A confirmar:** os campos de `subscription`, que a central de ajuda não lista.

Fonte: [webhooks](https://docs.digitalmanager.guru/configuracoes-gerais/webhook).

### Kirvano

A renovação não vira venda nova na Kirvano, e o `sale_id` se repete. O painel separa as cobranças juntando a data ao id (`<sale_id>:<data>`). Assinatura cancelada, atrasada ou expirada não muda a compra. **A confirmar com payload real:** `type: "RECURRING"`, `plan.charge_frequency` e o corpo de `SUBSCRIPTION_RENEWED`.

Fonte: [API](https://docs.kirvano.com).

### PagTrust

Usa o leitor da Hotmart. **A confirmar** com payload real.

### GG Checkout

`subscription.renewed` pago entra no faturamento. A documentação não mostra id de assinatura nem ciclo, então não há MRR. O Secret chega em `x-secret` e em `Authorization: Bearer`.

Fonte: [payload](https://docs.ggcheckout.com/help/vendedor/integracoes/webhooks/estrutura-do-payload).

### Sem suporte

- **Herospark:** os gatilhos de recorrência têm `recurrencyId`, `recurrencyAmount` e `recurrencyPeriod`, mas o usuário monta o corpo. Falta um exemplo preenchido.
- **Doppus:** a API pública 4.0 não cita assinatura. **CartPanda** e **Yampi:** a documentação de webhook também não.
- **Wiven, Frendz e Kavoo:** não achei documentação pública do webhook.

Para qualquer um, basta um payload real de renovação.

## 6. Questões em aberto

- **Período de teste:** não conta no MRR. Um card de "em teste" pode vir quando algum checkout usar.
- **Cliente em dois checkouts:** com o mesmo e-mail, conta como um assinante e soma os dois valores.
- **Moeda estrangeira:** precisa de cotação por data (PTAX), como as vendas. Hoje a assinatura fica fora e a tela avisa.
- **Purchase na renovação:** os checkouts sem evento próprio ainda mandam. Parar em todos mudaria o que a Meta recebe hoje.

## 7. Checklist de testes de uma fonte

- [ ] Pix gerado e não pago fica fora
- [ ] Mensal, trimestral e anual viram o valor de um mês
- [ ] Primeira cobrança com order bump usa só o plano
- [ ] Cancelada segue até o fim do ciclo pago e depois conta no churn
- [ ] Renovação atrasada até 5 dias não vira duas assinaturas
- [ ] Reembolso e chargeback não geram trecho pago
- [ ] Período de teste e ambiente de teste ficam fora
- [ ] Ciclo desconhecido não vira palpite; lista de API incompleta devolve `null`
- [ ] Cancelamento e atraso não mudam a venda paga
- [ ] Painel sem a fonte devolve `undefined`
- [ ] Os números batem com a tela do checkout
