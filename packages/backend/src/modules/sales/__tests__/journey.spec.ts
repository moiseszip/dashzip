import { buildJourney, buildOverview, groupOrders, JourneySale, JourneySession, lastAdBefore, visitorsByEmail } from '../journey';

const session = (over: Partial<JourneySession> = {}): JourneySession => ({
  session_id: 's-ad',
  visitor_id: 'v1',
  started_at: '2026-12-03T10:48:29Z',
  utm_source: 'FB',
  utm_medium: 'CJ 01|120000000000003',
  utm_campaign: 'Campanha Teste|120000000000001',
  utm_content: 'Video Teste|120000000000002',
  landing_page: 'https://loja.exemplo.com/',
  referrer: 'https://instagram.com/',
  ...over,
});
const bio = session({
  session_id: 's-bio', started_at: '2026-12-03T10:48:51Z',
  utm_source: 'instagram', utm_medium: 'bio', utm_campaign: 'ig-bio', utm_content: 'link-bio',
});
const SOLD = '2026-12-03T10:50:08Z';

describe('lastAdBefore', () => {
  it('acha o anúncio visitado antes de uma compra pela bio', () => {
    expect(lastAdBefore([bio, session()], SOLD)).toEqual({
      at: '2026-12-03T10:48:29Z', campaign: 'Campanha Teste|120000000000001', ad: 'Video Teste|120000000000002',
    });
  });

  it('usa o mais recente e ignora visita depois da venda ou fora dos 7 dias', () => {
    const older = session({ started_at: '2026-12-01T10:00:00Z', utm_content: 'antigo|120000000000004' });
    const after = session({ started_at: '2026-12-03T11:00:00Z', utm_content: 'depois|120000000000005' });
    const expired = session({ started_at: '2026-11-20T10:00:00Z' });
    expect(lastAdBefore([after, older, session()], SOLD)?.ad).toBe('Video Teste|120000000000002');
    expect(lastAdBefore([after, expired, bio], SOLD)).toBeNull();
  });
});

describe('buildJourney', () => {
  it('ordena as visitas e corta o que aconteceu depois da venda', () => {
    const steps = buildJourney([bio, session()], [
      { session_id: 's-bio', event_type: 'checkout_click', url: 'https://loja.exemplo.com/', occurred_at: '2026-12-03T10:49:16Z' },
      { session_id: 's-bio', event_type: 'pageview', url: 'https://loja.exemplo.com/', occurred_at: '2026-12-03T10:48:51Z' },
      { session_id: 's-bio', event_type: 'page_exit', url: 'https://loja.exemplo.com/', occurred_at: '2026-12-03T10:49:17Z' },
      { session_id: 's-bio', event_type: 'pageview', url: 'https://outra.exemplo.com/', occurred_at: '2026-12-03T10:51:56Z' },
    ], SOLD);
    expect(steps.map((s) => s.isAd)).toEqual([true, false]);
    expect(steps[0].pages).toHaveLength(1);
    expect(steps[1].pages.map((p) => p.type)).toEqual(['pageview', 'checkout_click']);
  });
});

describe('retorno com a UTM do cookie', () => {
  it('fbclid repetido é volta ao site, não um clique novo', () => {
    const click = session({ fbclid: 'abc' });
    const back = session({ session_id: 's-back', started_at: '2026-12-03T10:49:30Z', fbclid: 'abc' });
    expect(buildJourney([back, click], [], SOLD).map((s) => s.returned)).toEqual([false, true]);
    // A janela conta do clique: voltar dentro dos 7 dias não renova um clique antigo.
    expect(lastAdBefore([session({ started_at: '2026-11-20T10:00:00Z', fbclid: 'abc' }), back], SOLD)).toBeNull();
  });
});

describe('buildOverview', () => {
  const sale = (over: Partial<JourneySale> = {}): JourneySale => ({
    id: 'l1', external_id: 'p1', order_external_id: null, checkout_integration_id: 'c', amount: 47, currency: 'BRL',
    product_name: 'Pack', is_order_bump: false, customer_name: 'Ana', customer_email: 'ana@x.com',
    utm_medium: 'bio', utm_campaign: 'ig-bio', utm_content: 'link-bio', ad_id: null,
    session_id: 's-bio', visitor_id: 'v1', sold_at: SOLD, ...over,
  });
  const run = (sales: JourneySale[], sessions: JourneySession[]) => buildOverview(groupOrders(sales), sessions, visitorsByEmail(sales));

  it('venda da bio conta como assistida do anúncio, e vários pedidos são um comprador só', () => {
    const { summary, contribution, customers } = run(
      [sale(), sale({ id: 'l2', external_id: 'p2', amount: 20, sold_at: '2026-12-03T10:52:00Z' })],
      [session({ fbclid: 'abc' }), bio],
    );
    expect(summary).toMatchObject({ orders: 2, tracked: 2, multiVisit: 2, multiAd: 0, hiddenByLastClick: 2, medianMinutes: 2 });
    expect(contribution.ad).toEqual([{
      id: '120000000000002', name: 'Video Teste', campaign: 'Campanha Teste',
      lastClick: 0, assisted: 2, firstClick: 2, buyers: 1, lastClickRevenue: 0, assistedRevenue: 67,
    }]);
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ orders: 2, revenue: 67, visits: 2, lineIds: ['l2'] });
  });

  it('separa o último clique do anúncio que abriu o caminho, e a campanha comum não é assistida', () => {
    const first = session({ session_id: 's-1', started_at: '2026-12-01T10:00:00Z', utm_content: 'abre|120000000000004', fbclid: 'a' });
    const last = session({ session_id: 's-2', fbclid: 'b' });
    const { contribution, summary } = run([sale({ session_id: 's-2', utm_content: null, utm_campaign: null, utm_medium: null })], [last, first]);
    const row = (id: string) => contribution.ad.find((r) => r.id === id);
    expect(row('120000000000002')).toMatchObject({ lastClick: 1, assisted: 0, firstClick: 0 });
    expect(row('120000000000004')).toMatchObject({ lastClick: 0, assisted: 1, firstClick: 1 });
    expect(contribution.campaign).toHaveLength(1);
    expect(contribution.campaign[0]).toMatchObject({ lastClick: 1, assisted: 0 });
    expect(summary).toMatchObject({ multiAd: 1, hiddenByLastClick: 0 });
  });

  it('junta os navegadores que compraram com o mesmo e-mail', () => {
    const { contribution } = run(
      [sale({ session_id: 's-2', utm_content: 'x|120000000000002' }), sale({ id: 'l2', external_id: 'p2', visitor_id: 'v2', session_id: 's-up', customer_email: 'Ana@x.com ', utm_medium: null, utm_campaign: null, utm_content: null, sold_at: '2026-12-03T10:55:00Z' })],
      [session({ session_id: 's-2' }), session({ session_id: 's-up', visitor_id: 'v2', started_at: '2026-12-03T10:54:00Z', utm_campaign: null, utm_content: null, utm_medium: null })],
    );
    expect(contribution.ad[0]).toMatchObject({ lastClick: 1, assisted: 1, buyers: 1 });
  });

  it('pedido sem visita entra no total e não inventa caminho', () => {
    const { summary, contribution } = run([sale({ visitor_id: null, session_id: null })], []);
    expect(summary).toMatchObject({ orders: 1, tracked: 0, medianMinutes: null });
    expect(contribution.ad).toEqual([]);
  });
});

describe('correções da revisão', () => {
  const sale = (over: Partial<JourneySale> = {}): JourneySale => ({
    id: 'l1', external_id: '1001', order_external_id: null, checkout_integration_id: 'A', amount: 47, currency: 'BRL',
    product_name: 'Pack', is_order_bump: false, customer_name: 'Ana', customer_email: 'ana@x.com',
    utm_medium: null, utm_campaign: null, utm_content: null, ad_id: null, session_id: null, visitor_id: 'v1', sold_at: SOLD, ...over,
  });

  it('mesmo número de pedido em dois checkouts são dois pedidos', () => {
    expect(groupOrders([sale(), sale({ id: 'l2', checkout_integration_id: 'B' })])).toHaveLength(2);
    expect(groupOrders([sale(), sale({ id: 'l2', is_order_bump: true })])).toHaveLength(1);
  });

  it('visita com o anúncio só no ad_id conta como clique e no último clique', () => {
    const onlyAdId = session({ utm_campaign: null, utm_medium: null, utm_content: 'criativo-x', ad_id: '120000000000002' });
    const orders = groupOrders([sale({ session_id: 's-ad' })]);
    const { contribution, summary } = buildOverview(orders, [onlyAdId], new Map());
    expect(contribution.ad[0]).toMatchObject({ id: '120000000000002', name: 'criativo-x', lastClick: 1 });
    expect(summary.hiddenByLastClick).toBe(0);
  });

  it('e-mail com caixa diferente junta os navegadores', () => {
    expect(visitorsByEmail([sale(), sale({ id: 'l2', visitor_id: 'v2', customer_email: 'Ana@X.com ' })]).get('ana@x.com')).toEqual(new Set(['v1', 'v2']));
  });
});
