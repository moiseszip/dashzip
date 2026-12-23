# AbacatePay (v2)

Webhook em `/api/webhooks/abacatepay`. O segredo da integração chega em `X-Webhook-Secret` ou `?webhookSecret=`, e o corpo é conferido por `X-Webhook-Signature`. Entregas em modo teste (`devMode`) são confirmadas e descartadas.

## Eventos

| Evento | Efeito |
| --- | --- |
| `subscription.completed` | Venda aprovada da primeira cobrança. Exige `externalId` no formato `<produto>-<monthly\|annual>-<uuid>`. |
| `subscription.renewed` | Venda aprovada da renovação, com o mesmo formato de `externalId` e o id em `data.payment.id`. Não manda Purchase para a Meta. |
| `transparent.completed` | Venda aprovada de Pix ou cartão avulso do checkout transparente. |
| `transparent.refunded` | Marca a mesma venda como reembolsada. |

## O que a cobrança do checkout transparente leva em `metadata`

| Campo | Uso |
| --- | --- |
| `oferta` | Slug da oferta. Filtro por painel (ver abaixo) e nome do produto, se faltar `produto`. |
| `produto` | Nome do produto na venda. |
| `sck` | Indexador da visita: liga a venda ao anúncio. |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` | Atribuição de reserva. |
| `nome`, `email`, `telefone` | Contato, quando a cobrança é criada sem `customer`. |

## Uma loja, várias ofertas

O webhook da AbacatePay vale para a loja inteira. Cadastre a URL com `?oferta=<slug>`: só entra no painel a cobrança com o mesmo valor em `metadata.oferta`. Sem o parâmetro, todo Pix pago da loja entra.
