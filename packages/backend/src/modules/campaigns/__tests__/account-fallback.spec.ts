import { CacheService } from '../../../shared/services/cache.service';
import { CampaignsService } from '../campaigns.service';
import { MetaGraphError } from '../meta-graph.client';

const connection = { id: 'c1', ad_account_id: 'act_123', account_name: 'CA - 02 USD', account_currency: 'USD', access_token: 't' };
const snapshot = { info: { id: 'act_123' }, objects: [], delivery: [], daily: null, hierarchy: { ads: [], adsets: [], campaigns: [] } };

function build() {
  const cache = new CacheService();
  const service = new CampaignsService({} as any, {} as any, cache, {} as any, {} as any, {} as any, {} as any, {} as any);
  const fetchAccount = jest.fn();
  (service as any).fetchAccount = fetchAccount;
  const load = (allowStale?: boolean) => (service as any).loadAccount(connection, 'campaign', '2026-11-25', '2026-11-25', 'America/Sao_Paulo', allowStale);
  return { cache, fetchAccount, load };
}

describe('conta de anúncios quando a Meta limita as chamadas', () => {
  it('pedidos iguais ao mesmo tempo fazem uma consulta só', async () => {
    const { fetchAccount, load } = build();
    fetchAccount.mockResolvedValue(snapshot);
    const [a, b] = await Promise.all([load(), load()]);
    expect(fetchAccount).toHaveBeenCalledTimes(1);
    expect(a.snapshot).toBe(snapshot);
    expect(b.snapshot).toBe(snapshot);
  });

  it('a tela recebe os últimos números com aviso; a regra recebe o erro', async () => {
    const { cache, fetchAccount, load } = build();
    fetchAccount.mockResolvedValueOnce(snapshot);
    await load();
    // O cache curto venceu e a Meta passou a limitar.
    cache.invalidateByPrefix('campaigns:c1:');
    fetchAccount.mockRejectedValue(new MetaGraphError('RATE_LIMITED', 'A Meta limitou as chamadas desta conta. Libera em cerca de 3 min.', 400));

    const screen = await load(true);
    expect(screen.snapshot).toBe(snapshot);
    expect(screen.error).toBeNull();
    expect(screen.notice).toMatch(/^CA - 02 USD: a Meta limitou as chamadas; mostrando os números das \d{2}:\d{2}\.$/);

    const rule = await load(false);
    expect(rule.snapshot).toBeNull();
    expect(rule.error).toContain('Libera em cerca de 3 min');
  });

  it('outro erro da Meta não usa número velho', async () => {
    const { cache, fetchAccount, load } = build();
    fetchAccount.mockResolvedValueOnce(snapshot);
    await load();
    cache.invalidateByPrefix('campaigns:c1:');
    fetchAccount.mockRejectedValue(new MetaGraphError('TOKEN_INVALID', 'O token da conta expirou ou foi revogado.', 400));
    const result = await load(true);
    expect(result.snapshot).toBeNull();
    expect(result.error).toContain('token');
  });
});
