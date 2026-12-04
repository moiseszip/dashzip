# Jornada do cliente

> **Modulo:** `packages/backend/src/modules/sales` (`journey.ts`, `journey.service.ts`) | **Pagina:** `packages/frontend/src/pages/Journey.tsx` (rota `/journey`)
> **Ultima atualizacao:** 2026-12-03

## 1. Proposito

Campanhas credita cada venda ao último clique. Esta aba mostra o que veio antes: quais anúncios participaram de cada compra e quanto cada um contribuiu, para não pausar um criativo que abre ou sustenta o caminho. Só lê `sales`, `tracking_sessions` e `tracking_events`; não grava nada, não muda Campanhas, Resultado nem regras, e não envia eventos novos ao Meta (PageView, InitiateCheckout e Purchase continuam saindo pela CAPI).

## 2. Comportamento

1. **Cards**: pedidos com jornada, com mais de uma visita, com dois ou mais anúncios, com anúncio no caminho e último clique fora dele, e a mediana da primeira visita até a compra.
2. **Contribuição para as vendas**, por anúncio, conjunto ou campanha: último clique, assistidas, primeiro clique, compradores e receita. O filtro **Só assistiram** mostra o que aparece com zero venda em Campanhas.
3. **Compradores**: busca por cliente, produto ou anúncio. O detalhe abre **Último clique** e **Jornada**: visitas numeradas com data, UTMs, páginas e cliques no checkout. Cada compra aparece dentro da visita em que aconteceu (a visita ligada ao pedido ou, sem ela, a última antes da compra), não como um passo à parte. O mesmo bloco aparece no detalhe da venda em Vendas.

## 3. Regras

| # | Regra | Resultado |
|---|---|---|
| RN-01 | Pedidos | Aprovados gravados pelo webhook, no período de até 92 dias, com a chave de pedido do Resultado (checkout + número). Pedido lido só da Wiapy não tem visita e não entra. Até 2000 linhas; no corte, o pedido mais antigo sai inteiro |
| RN-02 | Último clique | Mesma ordem de fontes de Campanhas (`saleKeys`): visita casada, UTMs da venda, `ad_id`. Visita com o anúncio só no `ad_id` também conta como clique |
| RN-03 | Assistida | Clique no anúncio até 7 dias antes da venda, com o último clique em outro ID do mesmo nível. Uma venda pode ser assistida por vários: não some a coluna |
| RN-04 | Retorno | Visita com o mesmo `fbclid` de uma anterior é volta ao site com a UTM do cookie, não um clique novo. Sem `fbclid`, conta como clique |
| RN-05 | Mesma pessoa | Navegadores que compraram com o mesmo e-mail se juntam (upsell em outro domínio), sem diferença de maiúsculas |
| RN-06 | Compradores | Pessoas diferentes: três pedidos em minutos contam três pedidos e um comprador |
| RN-07 | Receita | Soma só os pedidos na moeda do pedido mais antigo do período |
| RN-08 | Alcance | Visitas de até 30 dias antes do período; o detalhe mostra as 50 mais recentes e olha 200 para reconhecer retornos. Eventos somem com 90 dias e vale a página de entrada |
| RN-09 | Anúncio antes (Vendas) | Só em venda sem crédito de anúncio pelas UTMs ou pelo `ad_id` |

## 4. Limites

- Quem viu o anúncio e não abriu a página não aparece (view-through). Isso só o Gerenciador de Anúncios mede.
- Trocar de aparelho ou do navegador do Instagram para o Safari cria outro visitante, que só se junta se também comprou com o mesmo e-mail.

## 5. Testes

- [x] `journey.spec.ts`, `journey.service.spec.ts` e `streamingMode.render.test.tsx`
- [x] Regras conferidas com 141 pedidos reais anonimizados; tela em 1440 px e 390 px
- [x] `JourneyService` contra o banco de produção (só leitura), antes de publicar
- [ ] Tela publicada, com login real
