import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));
vi.mock('@/lib/campaigns', () => ({ campaignsApi: {} }));
vi.mock('@/lib/summary', () => ({ summaryApi: {} }));
vi.mock('@/lib/testTracking', () => ({ testsApi: {} }));

const { keepOnRateLimit, metaStaleTime } = await import('@/lib/pageQueries');
const { queryClient } = await import('@/lib/queryClient');

const KEY = ['test-matrix', 'painel', '2026-11-01', '2026-11-25'] as const;
const LIMITED = 'CA - 02 USD: A Meta limitou as chamadas desta conta. Libera em cerca de 3 min.';

describe('keepOnRateLimit', () => {
  beforeEach(() => queryClient.clear());

  it('mantém os números da tela quando a Meta limita as chamadas', async () => {
    queryClient.setQueryData(KEY, { rows: [{ id: 'c1' }], warnings: [] });
    const result = await keepOnRateLimit(KEY, async () => ({ rows: [], warnings: [LIMITED, 'aviso da Wiapy'] }));
    expect(result.rows).toEqual([{ id: 'c1' }]);
    expect(result.warnings).toEqual(['aviso da Wiapy', 'CA - 02 USD: a Meta limitou as chamadas; mostrando os últimos números carregados nesta tela.']);
  });

  it('sem números anteriores, mostra a resposta como veio', async () => {
    const fresh = { rows: [], warnings: [LIMITED] };
    expect(await keepOnRateLimit(KEY, async () => fresh)).toBe(fresh);
  });

  it('sem limite da Meta, usa a resposta nova', async () => {
    queryClient.setQueryData(KEY, { rows: [{ id: 'velho' }], warnings: [] });
    const fresh = { rows: [{ id: 'novo' }], warnings: [] };
    expect(await keepOnRateLimit(KEY, async () => fresh)).toBe(fresh);
  });

  it('se o servidor já mandou os últimos números dele, não troca', async () => {
    queryClient.setQueryData(KEY, { rows: [{ id: 'velho' }], warnings: [] });
    const fresh = { rows: [{ id: 'servidor' }], warnings: ['CA - 02 USD: a Meta limitou as chamadas; mostrando os números das 01:40.'] };
    expect(await keepOnRateLimit(KEY, async () => fresh)).toBe(fresh);
  });
});

describe('metaStaleTime', () => {
  it('período com hoje fica 5 min; período fechado, 30 min', () => {
    expect(metaStaleTime('2026-11-25', '2026-11-25')).toBe(5 * 60_000);
    expect(metaStaleTime('2026-11-24', '2026-11-25')).toBe(30 * 60_000);
    expect(metaStaleTime('2026-11-25', '2026-11-25', 60_000)).toBe(60_000);
    expect(metaStaleTime('2026-11-24', '2026-11-25', 60_000)).toBe(30 * 60_000);
  });
});
