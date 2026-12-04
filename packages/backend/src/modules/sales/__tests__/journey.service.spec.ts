import { JourneyService } from '../journey.service';

type Call = [string, ...unknown[]];

/** Cliente mínimo do PostgREST: guarda os filtros e responde por tabela, com range e limit. */
function fakeClient(tables: Record<string, any[]>) {
  const calls: { table: string; filters: Call[] }[] = [];
  const from = (table: string) => {
    const entry = { table, filters: [] as Call[] };
    calls.push(entry);
    let rows = tables[table] ?? [];
    const builder: any = new Proxy({}, {
      get: (_t, name: string) => {
        if (name === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
        return (...args: any[]) => {
          entry.filters.push([name, ...args]);
          if (name === 'eq') rows = rows.filter((r) => !(args[0] in r) || r[args[0]] === args[1]);
          if (name === 'in') rows = rows.filter((r) => args[1].includes(r[args[0]]));
          if (name === 'lte') rows = rows.filter((r) => r[args[0]] <= args[1]);
          if (name === 'gte') rows = rows.filter((r) => r[args[0]] >= args[1]);
          if (name === 'lt') rows = rows.filter((r) => r[args[0]] < args[1]);
          if (name === 'range') rows = rows.slice(args[0], args[1] + 1);
          if (name === 'limit') rows = rows.slice(0, args[0]);
          return builder;
        };
      },
    });
    return builder;
  };
  return { service: new JourneyService({ getClient: () => ({ from }) } as any), calls };
}

const sale = (over = {}) => ({
  id: 'l1', workspace_id: 'w', status: 'approved', external_id: 'p1', amount: 47, currency: 'BRL', product_name: 'Pack', customer_email: 'a@x.com',
  utm_source: 'instagram', utm_medium: 'bio', utm_campaign: 'ig-bio', utm_content: null, utm_term: 'stl_x', session_id: 's1', visitor_id: 'v1',
  sold_at: '2026-12-03T10:50:00Z', ...over,
});
const session = (over = {}) => ({
  workspace_id: 'w', session_id: 's1', visitor_id: 'v1', started_at: '2026-12-03T10:40:00Z', utm_source: 'FB', utm_medium: 'cj|1111111',
  utm_campaign: 'c|2222222', utm_content: 'ad|3333333', utm_term: 'Instagram_Feed', landing_page: 'https://x.com/', ...over,
});

describe('JourneyService', () => {
  it('caminho: último clique da visita casada, compra anterior e navegador do mesmo e-mail', async () => {
    const { service, calls } = fakeClient({
      sales: [sale(), sale({ id: 'l0', external_id: 'p0', visitor_id: 'v2', session_id: 's2', sold_at: '2026-12-01T10:00:00Z' })],
      tracking_sessions: [session(), session({ session_id: 's2', visitor_id: 'v2', started_at: '2026-12-01T09:00:00Z' }), session({ session_id: 'sx', visitor_id: 'outro' })],
    });
    const result = await service.path('w', ['l1']);
    expect(result.lastClick).toMatchObject({ source: 'FB', term: 'Instagram_Feed' });
    expect(result.steps.map((s) => s.at)).toEqual(['2026-12-01T09:00:00Z', '2026-12-03T10:40:00Z']);
    expect(result.purchases).toEqual([
      { at: '2026-12-01T10:00:00Z', product: 'Pack', amount: 47, currency: 'BRL', sessionId: 's2' },
      { at: '2026-12-03T10:50:00Z', product: 'Pack', amount: 47, currency: 'BRL', sessionId: 's1' },
    ]);
    for (const call of calls) expect(call.filters).toContainEqual(['eq', 'workspace_id', 'w']);
  });

  it('pedido pendente não aparece como compra', async () => {
    const { service } = fakeClient({ sales: [sale({ status: 'pending' })], tracking_sessions: [session()] });
    const result = await service.path('w', ['l1']);
    expect(result.steps).toHaveLength(1);
    expect(result.purchases).toEqual([]);
  });

  it('acha a compra feita com o e-mail em outra caixa', async () => {
    const { service } = fakeClient({
      sales: [sale({ customer_email: 'A@X.com' }), sale({ id: 'l0', external_id: 'p0', customer_email: 'a@x.com', visitor_id: 'v2', session_id: 's2', sold_at: '2026-12-01T10:00:00Z' })],
      tracking_sessions: [session(), session({ session_id: 's2', visitor_id: 'v2', started_at: '2026-12-01T09:00:00Z' })],
    });
    expect((await service.path('w', ['l1'])).steps).toHaveLength(2);
  });

  it('volta ao site com um fbclid de visita mais antiga que as 50 mostradas', async () => {
    const visits = Array.from({ length: 60 }, (_, i) => session({ session_id: `s${i}`, started_at: new Date(Date.parse('2026-12-03T10:40:00Z') - (60 - i) * 60_000).toISOString(), fbclid: i === 0 ? 'abc' : `f${i}` }));
    visits.push(session({ session_id: 'back', fbclid: 'abc' }));
    const { service } = fakeClient({ sales: [sale()], tracking_sessions: visits });
    const result = await service.path('w', ['l1']);
    expect(result.steps).toHaveLength(50);
    expect(result.steps.find((s) => s.sessionId === 'back')?.returned).toBe(true);
    expect(result.truncated).toBe(true);
  });

  it('não expõe pedido de outro painel', async () => {
    const { service } = fakeClient({ sales: [sale({ workspace_id: 'outro' })], tracking_sessions: [session()] });
    expect(await service.path('w', ['l1'])).toEqual({ lastClick: null, steps: [], purchases: [], truncated: false });
  });

  it('sem visita casada, o último clique vem da venda e o indexador stl_ não aparece como termo', async () => {
    const { service } = fakeClient({ sales: [sale({ session_id: null, visitor_id: null })] });
    expect((await service.path('w', ['l1'])).lastClick).toEqual({ source: 'instagram', medium: 'bio', campaign: 'ig-bio', content: null, term: null });
  });

  it('visão geral lê além das 1000 linhas por resposta', async () => {
    const sales = Array.from({ length: 1200 }, (_, i) => sale({ id: `l${i}`, external_id: `p${i}`, customer_email: null }));
    const { service } = fakeClient({ sales, tracking_sessions: [session()] });
    const result = await service.overview('w', '2026-12-01T03:00:00Z', '2026-12-04T03:00:00Z');
    expect(result.summary.orders).toBe(1200);
    expect(result.truncated).toBe(false);
  });
});
