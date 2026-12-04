import { RulesService } from '../rules.service';

const definition = {
  level: 'ad', window: 'today', accountIds: ['act_123'], nameContains: null, targetStatus: 'active',
  conditions: [{ metric: 'sales', operator: 'lte', valueA: 0, valueB: null }, { metric: 'spend', operator: 'gte', valueA: 13, valueB: null }],
  action: { type: 'pause', value: null, valueType: null, limit: null },
  frequencyMinutes: 10, hourStart: 0, hourEnd: 22, dailyHour: null, maxRunsPerDay: null,
};

function build(accountErrors: { accountId: string; name: string; message: string }[]) {
  const objects = jest.fn().mockResolvedValue({ rows: [], warnings: [], accountErrors });
  const service = new RulesService({} as any, { objects } as any, {} as any, { get: jest.fn().mockResolvedValue('America/Sao_Paulo') } as any);
  return { objects, evaluate: () => (service as any).evaluateRule('painel', definition) };
}

describe('regra quando a Meta não devolve a conta', () => {
  it('pede os dados sem números antigos e devolve o erro da conta da regra', async () => {
    const { objects, evaluate } = build([{ accountId: 'act_123', name: 'CA - 02 USD', message: 'A Meta limitou as chamadas desta conta. Libera em cerca de 3 min.' }]);
    const result = await evaluate();
    expect(objects).toHaveBeenCalledWith('painel', expect.objectContaining({ level: 'ad' }), 'rules', ['sales', 'spend']);
    expect(result.evaluated).toBe(0);
    expect(result.accountErrors).toEqual(['CA - 02 USD: A Meta limitou as chamadas desta conta. Libera em cerca de 3 min.']);
  });

  it('ignora erro de conta que não está na regra', async () => {
    const { evaluate } = build([{ accountId: 'act_999', name: 'CA - 03 USD', message: 'A Meta limitou as chamadas desta conta.' }]);
    expect((await evaluate()).accountErrors).toEqual([]);
  });
});
