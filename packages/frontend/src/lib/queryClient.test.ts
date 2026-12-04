import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryClient, setQueryCacheUser } from '@/lib/queryClient';

const storageKey = 'dashzip:query-cache:v1';
const campaignKey = ['campaigns', 'painel', 'adset', '2026-11-21', '2026-11-27'];
const salesKey = ['sales', 'painel'];

afterEach(() => {
  setQueryCacheUser(queryClient, null);
  sessionStorage.clear();
  vi.useRealTimers();
});

describe('cache da sessão do painel', () => {
  it('restaura a consulta do usuário com a idade e a invalidação originais', () => {
    const updatedAt = Date.now() - 30_000;
    sessionStorage.setItem(storageKey, JSON.stringify({
      userId: 'usuário-a',
      queries: [
        { queryKey: campaignKey, data: { rows: [] }, updatedAt, invalidated: true },
        { queryKey: ['summary', 'painel'], data: {}, updatedAt: Date.now() - 3_600_001 },
      ],
    }));

    expect(queryClient.getQueryData(campaignKey)).toBeUndefined();
    setQueryCacheUser(queryClient, 'usuário-a');
    expect(queryClient.getQueryState(campaignKey)).toMatchObject({ dataUpdatedAt: updatedAt, isInvalidated: true });
    expect(queryClient.getQueryData(['summary', 'painel'])).toBeUndefined();
    setQueryCacheUser(queryClient, 'usuário-b');
    expect(queryClient.getQueryData(campaignKey)).toBeUndefined();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it('ignora dados de outro usuário e salva só as consultas de agregados', () => {
    vi.useFakeTimers();
    sessionStorage.setItem(storageKey, JSON.stringify({
      userId: 'usuário-a',
      queries: [{ queryKey: campaignKey, data: { rows: [] }, updatedAt: Date.now() }],
    }));
    setQueryCacheUser(queryClient, 'usuário-b');
    expect(queryClient.getQueryData(campaignKey)).toBeUndefined();

    queryClient.setQueryData(salesKey, [{ id: 'pedido' }]);
    queryClient.setQueryData(campaignKey, { rows: [] });
    vi.advanceTimersByTime(100);
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? '{}');
    expect(saved.userId).toBe('usuário-b');
    expect(saved.queries.map(({ queryKey }: { queryKey: unknown[] }) => queryKey)).toEqual([campaignKey]);

    setQueryCacheUser(queryClient, null);
    expect(queryClient.getQueryData(salesKey)).toBeUndefined();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });
});
