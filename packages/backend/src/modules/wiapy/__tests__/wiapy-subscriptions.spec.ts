import { CacheService } from '../../../shared/services/cache.service';
import { recurrenceMetrics, Subscription } from '../../summary/recurrence';
import { mergeSales, toSaleRow } from '../wiapy-sales';
import { WiapyDisconnectedError } from '../wiapy-connection.service';
import { cadenceOf, toSubscription, WiapySubscriptionRow } from '../wiapy-subscriptions';
import { WiapySubscriptionsService } from '../wiapy-subscriptions.service';

const WS = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const row = (id: string, over: Partial<WiapySubscriptionRow> = {}): WiapySubscriptionRow => ({
  id, status: 'paid', started_at: '2026-12-23T11:50:18.000Z', next_billing: '2027-01-22T11:50:18.000Z',
  product: { id: 'plano', title: 'Acesso - Mensal' }, customer: { email: `${id}@X.com` },
  first_charge: { amount: 29.9, status: 'paid' }, ...over,
});
const charge = (date: string, amount = 29.9, status = 'paid') => ({ date, amount, status });

describe('Assinatura da Wiapy → trechos pagos', () => {
  it('ativa vai do início até agora, com o valor do plano mesmo se a primeira cobrança levou bump', () => {
    const sub = toSubscription(row('a', { first_charge: { amount: 49.8, status: 'paid' } }), { price: 29.9, interval: 'mensal', charges: [] });
    expect(sub).toMatchObject({ customer: 'a@x.com', productId: 'plano' });
    expect(sub.spans).toEqual([{ from: Date.parse('2026-12-23T11:50:18.000Z'), until: Infinity, monthly: 29.9 }]);
  });

  it('encerrada acaba no fim do último período pago; atraso de até 5 dias não quebra', () => {
    const { spans } = toSubscription(row('a', { status: 'canceled' }), {
      price: 30, interval: 'mensal',
      charges: [charge('2026-10-05T00:00:00Z', 30), charge('2026-09-01T00:00:00Z', 30), charge('2026-11-04T00:00:00Z', 30, 'unpaid')],
    });
    expect(spans.map((s) => [new Date(s.from).toISOString(), new Date(s.until).toISOString()])).toEqual([
      ['2026-09-01T00:00:00.000Z', '2026-10-05T00:00:00.000Z'],
      ['2026-10-05T00:00:00.000Z', '2026-11-04T00:00:00.000Z'],
    ]);
  });

  it('normaliza para o mês e recusa periodicidade desconhecida', () => {
    const monthly = (interval: string, price: number) =>
      toSubscription(row('a', { first_charge: { amount: price, status: 'paid' } }), { price, interval, charges: [] }).spans[0].monthly;
    expect(monthly('quarterly', 37.9)).toBeCloseTo(37.9 / 3);
    expect(monthly('anual', 120)).toBe(10);
    expect(() => cadenceOf('de vez em quando')).toThrow('desconhecida');
  });
});

describe('Métricas de assinatura', () => {
  const at = (iso: string) => Date.parse(iso);
  const sub = (id: string, from: string, until: string | null, monthly: number, customer = id): Subscription => ({
    id, customer, productId: 'plano', spans: [{ from: at(from), until: until ? at(until) : Infinity, monthly }],
  });
  const base = [
    sub('fica', '2026-11-01T12:00:00Z', null, 30),
    sub('sai', '2026-11-05T12:00:00Z', '2026-12-05T12:00:00Z', 20),
    // Trocou o plano de 50 pelo de 30: não é churn de cliente, perde 20 de MRR.
    sub('troca-1', '2026-11-10T12:00:00Z', '2026-12-10T12:00:00Z', 50, 'troca'),
    sub('troca-2', '2026-12-10T12:00:00Z', null, 30, 'troca'),
    sub('nova', '2026-12-23T12:00:00Z', null, 10),
  ];
  const now = at('2026-12-23T18:00:00Z');
  const run = (since: string, until: string, subscriptions: Subscription[] | null | undefined = base) =>
    recurrenceMetrics({ subscriptions, since, until, now }, 'America/Sao_Paulo');

  it('compara a base do início com a do fim do período', () => {
    const month = run('2026-12-01', '2026-12-31')!;
    expect(month).toMatchObject({ mrr: 70, mrrToday: 10, arr: 840, activeSubscribers: 3, newSubscribers: 1, churnLogo: 1, churnValue: 40 });
    expect(month.churnRate).toBeCloseTo(1 / 3);
    expect(month.recurrenceArpu).toBeCloseTo(70 / 3);
  });

  it('período fechado mostra a base daquela época, e MRR hoje continua sendo o de hoje', () => {
    expect(run('2026-11-01', '2026-11-30')).toMatchObject({ mrr: 100, mrrToday: 10, activeSubscribers: 3, newSubscribers: 3, churnRate: null, churnLogo: 0 });
  });

  it('Hoje mostra a base inteira, não só o que entrou no dia', () => {
    expect(run('2026-12-23', '2026-12-23')).toMatchObject({ mrr: 70, activeSubscribers: 3, newSubscribers: 1, churnRate: 0 });
  });

  it('sem resposta é indisponível; base vazia é zero', () => {
    expect(run('2026-12-01', '2026-12-31', null)).toBeNull();
    expect(recurrenceMetrics({ since: '2026-12-01', until: '2026-12-31', now }, 'America/Sao_Paulo')).toBeNull();
    expect(run('2026-12-01', '2026-12-31', [])).toMatchObject({ mrr: 0, activeSubscribers: 0, churnRate: null, recurrenceArpu: null });
  });
});

describe('WiapySubscriptionsService', () => {
  function setup(pages: WiapySubscriptionRow[][], over: { count?: number; productIds?: () => Promise<string[]> } = {}) {
    const callTool = jest.fn(async (_ws: string, name: string, args: any) => (name === 'subscriptions_get'
      ? { product: { price: 29.9, interval: 'mensal' }, charges: [charge('2026-11-01T00:00:00Z')] }
      : { result: { subscriptions: pages[args.page - 1] }, pagination: { pages: pages.length, count: over.count ?? pages.flat().length } }));
    const productIds = jest.fn(over.productIds ?? (async () => []));
    return { callTool, service: new WiapySubscriptionsService({ callTool, productIds } as any, new CacheService()) };
  }
  const details = (callTool: jest.Mock) => callTool.mock.calls.filter(([, name]) => name === 'subscriptions_get').map(([, , args]) => args.id);

  it('ignora Pix nunca pago e pede um detalhe por produto mais um por assinatura encerrada', async () => {
    const never = row('n', { status: 'unpaid', first_charge: { amount: 29.9, status: 'unpaid' } });
    const { service, callTool } = setup([[row('a'), row('b'), never], [row('c', { status: 'canceled' })]]);
    const list = await service.list(WS);
    expect(list?.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(details(callTool)).toEqual(['c']);
    await service.list(WS);
    expect(callTool).toHaveBeenCalledTimes(3);
  });

  it('respeita os produtos vinculados ao painel', async () => {
    const { service } = setup([[row('a'), row('b', { product: { id: 'outro' } })]], { productIds: async () => ['outro'] });
    expect((await service.list(WS))?.map((s) => s.id)).toEqual(['b']);
  });

  it('separa painel sem Wiapy de Wiapy com falha ou lista incompleta', async () => {
    expect(await setup([], { productIds: async () => { throw new WiapyDisconnectedError(); } }).service.list(WS)).toBeUndefined();
    expect(await setup([[row('a')]], { count: 2 }).service.list(WS)).toBeNull();
  });
});

it('a venda do webhook guarda o id do plano da Wiapy, que é o da assinatura', () => {
  const live = toSaleRow({ id: 'v1', date: '2026-12-23T11:50:17Z', status: 'paid', sale_amount: 29.9, product: { id: 'plano', title: 'Acesso - Mensal' } }, null);
  const [merged] = mergeSales([{ id: 'x', external_id: 'v1', status: 'approved', product_name: 'Acesso (app)', metadata: { product_id: 'outro' } }], [live]);
  expect(merged).toMatchObject({ product_name: 'Acesso (app)', metadata: { product_id: 'outro', wiapy_product_id: 'plano' } });
});
