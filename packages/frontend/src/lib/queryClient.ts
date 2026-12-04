import { QueryClient } from '@tanstack/react-query';

const PERSISTED_QUERY_KEY = 'dashzip:query-cache:v1';
const PERSISTED_QUERY_MAX_AGE = 60 * 60_000;
const PERSISTED_QUERY_PREFIXES = new Set(['campaigns', 'summary', 'test-matrix']);

interface PersistedQuery {
  queryKey: readonly unknown[];
  data: unknown;
  updatedAt: number;
  invalidated?: boolean;
}

function readPersistedQueries(userId: string): PersistedQuery[] {
  try {
    const raw = sessionStorage.getItem(PERSISTED_QUERY_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw) as { userId?: string; queries?: PersistedQuery[] };
    if (saved.userId !== userId || !Array.isArray(saved.queries)) return [];
    return saved.queries.filter((query) => Array.isArray(query.queryKey)
      && typeof query.queryKey[0] === 'string' && PERSISTED_QUERY_PREFIXES.has(query.queryKey[0])
      && typeof query.updatedAt === 'number' && Date.now() - query.updatedAt <= PERSISTED_QUERY_MAX_AGE
      && query.data !== undefined);
  } catch {
    return [];
  }
}

/** Cache único do app: o menu usa para buscar os dados de uma tela antes de abri-la. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // As consultas selecionadas também podem ser restauradas desta aba por até 1 h.
      staleTime: 60_000,
      gcTime: 15 * 60_000,
    },
  },
});

for (const prefix of PERSISTED_QUERY_PREFIXES) {
  queryClient.setQueryDefaults([prefix], { gcTime: PERSISTED_QUERY_MAX_AGE });
}

let cacheUserId: string | null | undefined;
let persistTimer: ReturnType<typeof setTimeout> | undefined;

export function dashboardSessionKey(workspaceId: string) {
  return cacheUserId ? `dashzip:campaigns:view:${cacheUserId}:${workspaceId}` : null;
}

/** Só restaura os dados depois de identificar o usuário pela sessão do Supabase. */
export function setQueryCacheUser(client: QueryClient, userId: string | null) {
  if (cacheUserId === userId) return;
  const previousUser = cacheUserId;
  cacheUserId = userId;
  clearTimeout(persistTimer);
  if (previousUser) client.clear();
  if (!userId || previousUser) {
    try { sessionStorage.removeItem(PERSISTED_QUERY_KEY); } catch { /* sem armazenamento */ }
  }
  if (!userId) return;

  for (const query of readPersistedQueries(userId)) {
    client.setQueryData(query.queryKey, query.data, { updatedAt: query.updatedAt });
    if (query.invalidated) void client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' });
  }
}

queryClient.getQueryCache().subscribe((event) => {
  const userId = cacheUserId;
  if (!userId || !PERSISTED_QUERY_PREFIXES.has(String(event.query.queryKey[0]))) return;
  if (event.type !== 'removed' && (event.type !== 'updated'
    || !['success', 'invalidate', 'setState'].includes(event.action.type))) return;

  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (cacheUserId !== userId) return;
    try {
      const cutoff = Date.now() - PERSISTED_QUERY_MAX_AGE;
      const queries: PersistedQuery[] = queryClient.getQueryCache().getAll()
        .filter((query) => PERSISTED_QUERY_PREFIXES.has(String(query.queryKey[0]))
          && query.state.data !== undefined && query.state.dataUpdatedAt >= cutoff)
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
        .slice(0, 12)
        .map((query) => ({
          queryKey: query.queryKey, data: query.state.data, updatedAt: query.state.dataUpdatedAt,
          invalidated: query.state.isInvalidated,
        }));
      sessionStorage.setItem(PERSISTED_QUERY_KEY, JSON.stringify({ userId, queries }));
    } catch {
      // Navegação privada ou armazenamento indisponível: o cache continua em memória.
    }
  }, 100);
});
