import { CacheService } from '../../../shared/services/cache.service';
import { CampaignsService } from '../campaigns.service';

describe('leitura leve de Insights para regras', () => {
  it('isola o cache da regra leve para não esconder alcance/frequência em Campanhas', async () => {
    const service = new CampaignsService(
      {} as any, { decryptIfNeeded: (value: string) => value } as any, new CacheService(), {} as any,
      {} as any, {} as any, {} as any, {} as any,
    );
    const fastSnapshot = { delivery: [['c1', { reach: null, frequency: null }]] } as any;
    const dashboardSnapshot = { delivery: [['c1', { reach: 150, frequency: 1.5 }]] } as any;
    const fetchAccount = jest.spyOn(service as any, 'fetchAccount')
      .mockResolvedValueOnce(fastSnapshot)
      .mockResolvedValueOnce(dashboardSnapshot)
      .mockResolvedValueOnce(fastSnapshot);
    const connection = { id: 'connection-1', ad_account_id: 'act_123', account_name: 'CA - 02', access_token: 'token' };

    const rules = await (service as any).loadAccount(connection, 'campaign', '2026-11-25', '2026-11-25', 'UTC', false, 'rules', ['spend']);
    const dashboard = await (service as any).loadAccount(connection, 'campaign', '2026-11-25', '2026-11-25', 'UTC');

    expect(fetchAccount).toHaveBeenCalledTimes(2);
    expect(rules.snapshot.delivery[0][1].reach).toBeNull();
    expect(dashboard.snapshot.delivery[0][1]).toEqual({ reach: 150, frequency: 1.5 });

    service.invalidate(connection.id);
    await (service as any).loadAccount(connection, 'campaign', '2026-11-25', '2026-11-25', 'UTC', false, 'rules', ['spend']);
    expect(fetchAccount).toHaveBeenCalledTimes(3);
  });

  it('usa uma consulta de Insights em conta BRL e ainda monta a hierarquia dos anúncios', async () => {
    const graph = {
      get: jest.fn().mockResolvedValue({ name: 'CA - 02', currency: 'BRL' }),
      getAll: jest.fn(async (path: string) => {
        if (path.endsWith('/campaigns')) return [{ id: 'c1', name: 'Campanha', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '5000' }];
        if (path.endsWith('/adsets')) return [{ id: 's1', name: 'Conjunto', status: 'ACTIVE', effective_status: 'ACTIVE', campaign_id: 'c1' }];
        if (path.endsWith('/ads')) return [{ id: 'a1', adset_id: 's1', campaign_id: 'c1' }];
        if (path.endsWith('/insights')) return [{ campaign_id: 'c1', campaign_name: 'Campanha', spend: '13', impressions: '1000' }];
        return [];
      }),
    };
    const service = new CampaignsService(
      {} as any, { decryptIfNeeded: (value: string) => value } as any, new CacheService(), graph as any,
      {} as any, {} as any, {} as any, {} as any,
    );

    const snapshot = await (service as any).fetchAccount({
      id: 'connection-1', ad_account_id: 'act_123', account_name: 'CA - 02', account_currency: 'BRL', access_token: 'token',
    }, 'campaign', '2026-11-25', '2026-11-25', 'rules');

    expect(graph.getAll.mock.calls.filter(([path]) => path.endsWith('/insights'))).toHaveLength(1);
    expect(snapshot.hierarchy.ads).toEqual([['a1', { adsetId: 's1', campaignId: 'c1' }]]);
  });

  it('usa uma consulta diária em USD para preservar a conversão PTAX por dia', async () => {
    const graph = {
      get: jest.fn().mockResolvedValue({ name: 'CA - 02 USD', currency: 'USD' }),
      getAll: jest.fn(async (path: string) => {
        if (path.endsWith('/campaigns')) return [{ id: 'c1', name: 'Campanha', status: 'ACTIVE', effective_status: 'ACTIVE' }];
        if (path.endsWith('/adsets')) return [];
        if (path.endsWith('/ads')) return [{ id: 'a1', adset_id: 's1', campaign_id: 'c1' }];
        if (path.endsWith('/insights')) return [
          { campaign_id: 'c1', spend: '2', impressions: '100', reach: '80', frequency: '1.25', date_start: '2026-11-24' },
          { campaign_id: 'c1', spend: '3', impressions: '150', reach: '120', frequency: '1.25', date_start: '2026-11-25' },
        ];
        return [];
      }),
    };
    const service = new CampaignsService(
      {} as any, { decryptIfNeeded: (value: string) => value } as any, new CacheService(), graph as any,
      {} as any, {} as any, {} as any, {} as any,
    );

    const snapshot = await (service as any).fetchAccount({
      id: 'connection-1', ad_account_id: 'act_123', account_name: 'CA - 02 USD', account_currency: 'USD', access_token: 'token',
    }, 'campaign', '2026-11-24', '2026-11-25', 'rules', ['spend', 'sales']);

    expect(graph.getAll.mock.calls.filter(([path]) => path.endsWith('/insights'))).toHaveLength(1);
    expect(snapshot.delivery).toEqual([['c1', expect.objectContaining({ spendNative: 5, impressions: 250, reach: null, frequency: null })]]);
    expect(snapshot.daily).toEqual([['c1', [['2026-11-24', 2], ['2026-11-25', 3]]]]);
  });

  it('preserva alcance e frequência com a leitura completa quando a regra os usa', async () => {
    const graph = {
      get: jest.fn().mockResolvedValue({ name: 'CA - 02 USD', currency: 'USD' }),
      getAll: jest.fn(async (path: string) => {
        if (path.endsWith('/campaigns')) return [{ id: 'c1', name: 'Campanha', status: 'ACTIVE', effective_status: 'ACTIVE' }];
        if (path.endsWith('/adsets')) return [];
        if (path.endsWith('/ads')) return [{ id: 'a1', adset_id: 's1', campaign_id: 'c1' }];
        if (path.endsWith('/insights')) return [{ campaign_id: 'c1', spend: '5', impressions: '250', reach: '150', frequency: '1.67' }];
        return [];
      }),
    };
    const service = new CampaignsService(
      {} as any, { decryptIfNeeded: (value: string) => value } as any, new CacheService(), graph as any,
      {} as any, {} as any, {} as any, {} as any,
    );

    const snapshot = await (service as any).fetchAccount({
      id: 'connection-1', ad_account_id: 'act_123', account_name: 'CA - 02 USD', account_currency: 'USD', access_token: 'token',
    }, 'campaign', '2026-11-24', '2026-11-25', 'rules', ['reach']);

    expect(graph.getAll.mock.calls.filter(([path]) => path.endsWith('/insights'))).toHaveLength(3);
    expect(snapshot.delivery).toEqual([['c1', expect.objectContaining({ reach: 150, frequency: 1.67 })]]);
  });
});
