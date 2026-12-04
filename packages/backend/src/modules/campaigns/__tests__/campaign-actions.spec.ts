import { CampaignActionsService, type ActionItem } from '../campaign-actions.service';
import { MetaGraphError } from '../meta-graph.client';

const pause: ActionItem = { objectId: '12345', level: 'campaign', action: 'pause' };
const connection = { id: 'connection', ad_account_id: 'act_23456', account_currency: 'USD', access_token: 'token' };

function setup() {
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), data: [connection], error: null };
  const rpc = jest.fn().mockResolvedValue({ data: true, error: null });
  const graph = { get: jest.fn(), post: jest.fn().mockResolvedValue({ success: true }) };
  const campaigns = { isListed: jest.fn().mockReturnValue(false), recordAction: jest.fn() };
  const service = new CampaignActionsService(
    { getClient: () => ({ from: () => query, rpc }) } as any,
    { decryptIfNeeded: (token: string) => token } as any, graph as any, campaigns as any, {} as any,
  );
  return { service, graph, campaigns, rpc };
}

describe('ações de campanha com poucas chamadas', () => {
  it('pausa objeto listado na conta ativa com uma única escrita', async () => {
    const { service, graph, campaigns } = setup();
    campaigns.isListed.mockReturnValue(true);

    const { results } = await service.run('panel', [pause], false);

    const patch = { status: 'PAUSED', effectiveStatus: null };
    expect(campaigns.isListed).toHaveBeenCalledWith('act_23456', 'campaign', '12345');
    expect(graph.get).not.toHaveBeenCalled();
    expect(graph.post).toHaveBeenCalledWith('12345', 'token', { status: 'PAUSED' }, '23456');
    expect(campaigns.recordAction).toHaveBeenCalledWith('connection', 'campaign', '12345', patch);
    expect(results).toEqual([{ objectId: '12345', ok: true, row: patch }]);
  });

  it('protege o vínculo ao painel no caminho sem cache', async () => {
    const { service, graph } = setup();
    graph.get.mockResolvedValue({ id: '12345', account_id: '99999' });

    const { results } = await service.run('panel', [pause], false);

    expect(results[0]).toMatchObject({ ok: false, code: 'OBJECT_NOT_IN_DASHBOARD' });
    expect(graph.post).not.toHaveBeenCalled();
  });

  it('valida o orçamento atual antes de escrever e devolve só o valor confirmado', async () => {
    const { service, graph, campaigns } = setup();
    campaigns.isListed.mockReturnValue(true);
    graph.get.mockResolvedValue({ id: '12345', account_id: '23456', daily_budget: '5000' });
    const { results } = await service.run('panel', [{ ...pause, action: 'set_daily_budget', value: 60 }], false);

    expect(graph.get).toHaveBeenCalledTimes(1);
    expect(graph.post).toHaveBeenCalledWith('12345', 'token', { daily_budget: '6000' }, '23456');
    expect(results).toEqual([{ objectId: '12345', ok: true, row: { dailyBudget: 60 } }]);
  });

  it('guarda o período, o zero de vendas e o orçamento anterior à edição manual confirmada', async () => {
    const { service, graph, rpc } = setup();
    graph.get.mockResolvedValue({ id: '12345', account_id: '23456', daily_budget: '5000' });
    const period = { since: '2026-11-21', until: '2026-11-25' };
    const item: ActionItem = {
      ...pause, action: 'set_daily_budget', value: 60,
      changeContext: { ...period, sales: 0, roi: 0, dailyBudget: 40 },
    };

    const { results: [result] } = await service.run('panel', [item], false, { recordLastChange: true });

    const snapshot = {
      at: expect.any(String), period, sales: 0, roi: 0, budget: { amount: 50, kind: 'daily', currency: 'USD' },
    };
    expect(rpc).toHaveBeenCalledWith('record_campaign_last_change', {
      p_workspace_id: 'panel', p_level: 'campaign', p_object_id: '12345', p_changed_at: expect.any(String), p_snapshot: snapshot,
    });
    expect(result).toEqual({ objectId: '12345', ok: true, row: { dailyBudget: 60, lastChange: snapshot } });
  });

  it('preserva o registro existente em simulações, ações repetidas e alterações recusadas', async () => {
    const { service, graph, rpc } = setup();
    graph.get.mockResolvedValue({ id: '12345', account_id: '23456', status: 'PAUSED' });
    const manual = { recordLastChange: true };
    await service.run('panel', [pause], true, manual);
    await service.run('panel', [pause], false, manual);
    graph.post.mockResolvedValueOnce({ success: false });
    await service.run('panel', [{ ...pause, action: 'activate' }], false, manual);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('preserva a primeira confirmação se a conta for bloqueada no item seguinte', async () => {
    const { service, graph, campaigns } = setup();
    campaigns.isListed.mockReturnValue(true);
    graph.post.mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(new MetaGraphError('RATE_LIMITED', 'Aguarde.'));

    const items = [pause, { ...pause, objectId: '12346' }, { ...pause, objectId: '12347' }];
    const { results } = await service.run('panel', items, false);

    expect(results.map(({ ok, code }) => [ok, code])).toEqual([[true, undefined], [false, 'RATE_LIMITED'], [false, 'SKIPPED']]);
    expect(graph.post).toHaveBeenCalledTimes(2);
    expect(campaigns.recordAction).toHaveBeenCalledTimes(1);
  });
});
