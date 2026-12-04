import { CacheService } from '../../../shared/services/cache.service';
import { MetaGraphClient } from '../meta-graph.client';
import { CampaignsService } from '../campaigns.service';

/** Query do Supabase que aceita qualquer encadeamento e devolve lista vazia. */
function emptyQuery(data: unknown[] = []): any {
  const query: any = new Proxy(() => query, {
    get: (_target, prop) => (prop === 'then'
      ? (resolve: (value: unknown) => void) => resolve({ data, error: null })
      : () => query),
  });
  return query;
}

const settings = { salesTaxPercent: null, usdAdTaxPercent: null, checkoutRules: [], extraFees: [], mediaTaxRules: [], productCosts: [] };

describe('Acompanhamento de testes: vendas do período', () => {
  it('soma as vendas da Wiapy buscadas na hora, não só as gravadas pelo webhook', async () => {
    const liveSale = {
      id: 'wiapy:pedido-1', external_id: 'pedido-1', order_external_id: 'pedido-1', checkout_integration_id: 'ck', amount: 97,
      currency: 'BRL', status: 'approved', sold_at: '2026-11-20T15:00:00.000Z', metadata: null, payment_method: 'pix',
      product_name: 'Produto', utm_campaign: null, utm_medium: null, utm_content: null, ad_id: null,
    };
    const merge = jest.fn().mockResolvedValue({ rows: [liveSale], source: 'wiapy', warnings: ['aviso da Wiapy'] });
    const service = new CampaignsService(
      { getClient: () => ({ from: () => emptyQuery() }) } as any,
      {} as any, {} as any, {} as any, {} as any,
      { readSettings: jest.fn().mockResolvedValue(settings) } as any,
      { get: jest.fn().mockResolvedValue('America/Sao_Paulo') } as any,
      { merge } as any,
    );

    const result = await service.campaignDays('painel', { since: '2026-11-19', until: '2026-11-25' });

    expect(merge).toHaveBeenCalledWith('painel', '2026-11-19', '2026-11-25', 'America/Sao_Paulo', [],
      expect.objectContaining({ statuses: ['approved', 'refunded', 'chargeback'], origins: 'fetch' }));
    expect(result.untrackedSales.count).toBe(1);
    expect(result.warnings).toContain('aviso da Wiapy');
  });
});

describe('integridade da matriz de campanhas', () => {
  const range = { since: '2026-11-19', until: '2026-11-20' };

  function setup(duplicate = false) {
    const connection = { id: 'con', ad_account_id: 'act_12345', account_currency: 'USD', access_token: 'test' };
    const first = { campaign_id: 'c1', campaign_name: 'Arquivada', date_start: range.since, spend: '2' };
    const graph = {
      get: jest.fn().mockResolvedValue({ name: 'Conta USD', currency: 'USD' }),
      getAll: jest.fn(async (_path: string, _token: string, query: Record<string, string>) => {
        if (query.level !== 'campaign') return [];
        return [first, duplicate ? first : { ...first, date_start: range.until, spend: '3' }];
      }),
    };
    const service = new CampaignsService(
      { getClient: () => ({ from: (table: string) => emptyQuery(table === 'facebook_connections' ? [connection] : []) }) } as any,
      { decryptIfNeeded: (token: string) => token } as any, new CacheService(), graph as any,
      { ptax: async () => new Map([[range.since, 5], [range.until, 6]]) } as any,
      { readSettings: async () => settings } as any, { get: async () => 'America/Sao_Paulo' } as any,
      { merge: async () => ({ rows: [], source: 'webhook', warnings: [] }) } as any,
    );
    return { service, graph };
  }

  it('usa uma leitura por campanha e dia para identificar a entrega e converter o gasto em USD', async () => {
    const { service, graph } = setup();
    const result = await service.campaignDays('painel', range);
    const campaignCalls = graph.getAll.mock.calls.filter(([, , query]) => query.level === 'campaign');
    expect(campaignCalls).toHaveLength(1);
    expect(campaignCalls[0][2]).toMatchObject({ time_increment: '1' });
    expect(result.warnings).toEqual([]);
    expect(result.rows[0].name).toBe('Arquivada');
    expect(result.rows[0].byDay[range.since].spend).toBe(10);
    expect(result.rows[0].byDay[range.until].spend).toBe(18);
  });

  it('avisa quando a Meta retorna duas linhas para a mesma campanha e dia', async () => {
    const { service } = setup(true);
    const result = await service.campaignDays('painel', range);
    expect(result.rows).toEqual([]);
    expect(result.warnings[0]).toContain('duplicada');
  });
});

describe('paginação da Meta', () => {
  it.each([[undefined], ['A']])('rejeita resultados parciais com cursor interrompido (%s)', async (cursor) => {
    const client = new MetaGraphClient();
    const get = jest.spyOn(client, 'get')
      .mockResolvedValueOnce({ data: [1], paging: { next: 'page-2', cursors: { after: 'A' } } })
      .mockResolvedValueOnce({ data: [2], paging: { next: 'page-3', cursors: { after: cursor } } });
    await expect(client.getAll('act_12345/insights', 'test', {})).rejects.toMatchObject({ code: 'META_UNAVAILABLE' });
    expect(get).toHaveBeenCalledTimes(2);
  });
});
