# Asaas

Webhook em `/api/webhooks/asaas`. O token cadastrado na integração chega no header `asaas-access-token`. Processado pela tabela genérica (`processors/generic/checkout-specs.ts`).

| Evento | Venda |
|---|---|
| `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED` | aprovada, com id `payment.id` (conta uma vez) |
| `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED` | reembolsada |
| Os demais | ignorados |

O webhook não traz nome, e-mail, telefone nem UTM. Para ligar a venda à visita, crie a cobrança com `stl_<sessão>` em `externalReference`. Assinaturas e limites: [Assinaturas por checkout](../33-subscriptions/subscriptions.md#asaas).

Requer a migration `20261223150000_asaas.sql`.
