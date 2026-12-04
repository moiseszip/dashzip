import { readCampaignView } from '@/lib/campaignView';
import { dayInPanel } from '@/lib/timezone';
import { api } from '@/lib/api';
import { campaignsApi, type DateRange, type Level, type RowPatch } from '@/lib/campaigns';
import { queryClient } from '@/lib/queryClient';
import { registerDataPrefetch } from '@/lib/routes';
import { presetSelection } from '@/lib/resultDates';
import { summaryApi, type SummaryDateRange, type SummaryFilters } from '@/lib/summary';
import { testsApi } from '@/lib/testTracking';
import type { JourneysResponse, SalesResponse } from '@/hooks/useSales';

/**
 * Chave e busca de cada tela num lugar só. A tela usa estas definições e o menu
 * usa as mesmas para buscar os dados antes do toque: ao abrir, já estão no cache.
 */
const RATE_LIMITED = /a Meta limitou as chamadas/i;
const ALREADY_STALE = /mostrando os números/i;

/**
 * Se a Meta limitou as chamadas e a resposta nova veio sem os números de alguma
 * conta, a tela continua com o que já mostrava (mesma chave), com um aviso, em
 * vez de esvaziar. A próxima busca, depois do bloqueio, traz tudo de novo.
 */
export async function keepOnRateLimit<T extends { warnings?: string[]; rows?: unknown[] }>(
  key: readonly unknown[], fetch: () => Promise<T>,
): Promise<T> {
  const fresh = await fetch();
  const limited = (fresh.warnings ?? []).filter((w) => RATE_LIMITED.test(w) && !ALREADY_STALE.test(w));
  if (!limited.length) return fresh;
  const previous = queryClient.getQueryData<T>(key);
  if (!previous?.rows?.length) return fresh;
  const names = limited.map((w) => w.split(':')[0]).join(', ');
  const others = (fresh.warnings ?? []).filter((w) => !limited.includes(w));
  return { ...previous, warnings: [...others, `${names}: a Meta limitou as chamadas; mostrando os últimos números carregados nesta tela.`] };
}

/**
 * Tempo de cache das telas que consultam a Meta (Resultado, Campanhas, Testes).
 * Período que inclui hoje: 5 min em Campanhas e Testes (os números da Meta já chegam com atraso de
 * minutos). Período fechado: 30 min, porque o passado quase não muda. O botão
 * Atualizar de cada tela busca na hora. Fica 1 h na memória: voltar para a aba
 * mostra os números na hora, sem nova consulta enquanto estiverem frescos.
 * As respostas selecionadas também podem ser restauradas da sessão da aba.
 */
export function metaStaleTime(until: string, today = dayInPanel(), openMs = 5 * 60_000) {
  return until < today ? 30 * 60_000 : openMs;
}
const META_GC_TIME = 60 * 60_000;

export const ALL_PANELS = 'all';
export const ALL_PANELS_LABEL = 'Todos painéis';
export const isOverviewPage = (path: string) => ['/finance', '/sales'].includes(path.replace(/\/+$/, ''));

export const EMPTY_SUMMARY_FILTERS: SummaryFilters = { accountIds: [], products: [], platforms: [] };

export const summaryQuery = (id: string, range: SummaryDateRange, filters: SummaryFilters, compare: boolean) => ({
  queryKey: ['summary', id, range, filters, compare] as const,
  queryFn: () => summaryApi.get(id, range, filters, compare),
  // Resultado de hoje: 1 min, para a venda nova aparecer logo. O gasto da Meta
  // vem do cache de 5 min do servidor; só as vendas são buscadas de novo.
  staleTime: metaStaleTime(range.until, dayInPanel(), 60_000),
  gcTime: META_GC_TIME,
});

export const summaryLayoutQuery = (id: string) => ({
  queryKey: ['summary-layout', id] as const,
  queryFn: () => summaryApi.layout(id),
});

export const campaignsQuery = (id: string, level: Level, period: DateRange) => ({
  queryKey: ['campaigns', id, level, period.since, period.until] as const,
  queryFn: () => keepOnRateLimit(['campaigns', id, level, period.since, period.until], () => campaignsApi.objects(id, level, period)),
  staleTime: metaStaleTime(period.until),
  gcTime: META_GC_TIME,
});

export const campaignColumnsQuery = (id: string) => ({
  queryKey: ['campaign-columns', id] as const,
  queryFn: () => campaignsApi.columns(id),
  staleTime: Infinity,
});

export const salesQuery = (id: string, range: DateRange) => ({
  queryKey: ['sales', id, range.since, range.until] as const,
  queryFn: () => api.get<SalesResponse>(`/sales?workspace_id=${id}&since=${range.since}&until=${range.until}`),
});

export interface OverviewSalesFilters {
  panel: string;
  status: string;
  search: string;
  page: number;
}

export const DEFAULT_OVERVIEW_SALES_FILTERS: OverviewSalesFilters = { panel: '', status: 'all', search: '', page: 1 };

export const overviewSalesQuery = (range: DateRange, filters: OverviewSalesFilters) => ({
  queryKey: ['sales', ALL_PANELS, range.since, range.until, filters] as const,
  queryFn: () => {
    const params = new URLSearchParams({
      since: range.since, until: range.until, status: filters.status, page: String(filters.page),
    });
    if (filters.panel) params.set('panel', filters.panel);
    if (filters.search) params.set('search', filters.search);
    return api.get<SalesResponse>(`/sales/all?${params}`);
  },
});

export const journeysQuery = (id: string, range: DateRange) => ({
  queryKey: ['journeys', id, range.since, range.until] as const,
  queryFn: () => api.get<JourneysResponse>(`/sales/journeys?workspace_id=${id}&since=${range.since}&until=${range.until}`),
  staleTime: 60_000,
});

export const testMatrixQuery = (id: string, period: DateRange) => ({
  queryKey: ['test-matrix', id, period.since, period.until] as const,
  queryFn: () => testsApi.matrix(id, period),
  staleTime: (query: { state: { data?: Awaited<ReturnType<typeof testsApi.matrix>> } }) =>
    query.state.data?.warnings.length ? 0 : metaStaleTime(period.until, dayInPanel(), 60_000),
  gcTime: META_GC_TIME,
});

export const testChangesQuery = (id: string) => ({
  queryKey: ['test-changes', id] as const,
  queryFn: () => testsApi.changes(id),
  // O log de atividades da Meta fica 10 min em cache no servidor.
  staleTime: 10 * 60_000,
  gcTime: META_GC_TIME,
});

/** Aplica só os campos confirmados e deixa a atualização completa para a próxima consulta. */
export async function applyCampaignChanges(id: string, patches: ReadonlyMap<string, RowPatch>) {
  if (patches.size === 0) return;
  const update = <T extends { rows: { id: string }[] }>(current: T | undefined) => current && ({
    ...current,
    rows: current.rows.map((row) => patches.has(row.id) ? { ...row, ...patches.get(row.id) } : row),
  });
  const keys = [['campaigns', id], ['test-matrix', id]];
  await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({
    queryKey, predicate: (query) => query.state.data !== undefined,
  })));
  queryClient.setQueriesData<Awaited<ReturnType<typeof campaignsApi.objects>>>({ queryKey: keys[0] }, update);
  queryClient.setQueriesData<Awaited<ReturnType<typeof testsApi.matrix>>>({ queryKey: keys[1] }, update);
  await Promise.all([...keys, ['test-changes', id]].map((queryKey) => queryClient.invalidateQueries({
    queryKey, refetchType: 'none',
  })));
}

let activeWorkspace: string | null = null;

/** Painel ativo, definido pelo WorkspaceProvider (o menu não precisa conhecê-lo). */
export function setPrefetchWorkspace(id: string | null) {
  activeWorkspace = id;
}

/** Busca os dados da tela no período padrão dela. Se já estão frescos no cache, não faz nada. */
export function prefetchPageData(path: string, workspaceId: string | null = activeWorkspace) {
  if (!workspaceId || (workspaceId === ALL_PANELS && !isOverviewPage(path))) return;
  const prefetch = (options: { queryKey: readonly unknown[]; queryFn: () => Promise<unknown>; staleTime?: number }) =>
    void queryClient.prefetchQuery(options).catch(() => undefined);
  switch (path) {
    case '/finance':
      prefetch(summaryQuery(workspaceId, presetSelection('today').range, EMPTY_SUMMARY_FILTERS, false));
      prefetch(summaryLayoutQuery(workspaceId));
      break;
    case '/campaigns/meta': {
      const { level, date } = readCampaignView(workspaceId);
      prefetch(campaignsQuery(workspaceId, level, date.range));
      prefetch(campaignColumnsQuery(workspaceId));
      break;
    }
    case '/sales':
      if (workspaceId === ALL_PANELS) {
        prefetch(overviewSalesQuery(presetSelection('today').range, DEFAULT_OVERVIEW_SALES_FILTERS));
      } else {
        prefetch(salesQuery(workspaceId, presetSelection('last7').range));
      }
      break;
    case '/journey':
      prefetch(journeysQuery(workspaceId, presetSelection('last7').range));
      break;
    case '/tests':
      void queryClient.prefetchQuery(testMatrixQuery(workspaceId, presetSelection('last7').range)).catch(() => undefined);
      prefetch(testChangesQuery(workspaceId));
      break;
  }
}

registerDataPrefetch((path) => prefetchPageData(path));
