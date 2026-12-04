import { useQuery } from '@tanstack/react-query';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';
import { api } from '@/lib/api';
import { ALL_PANELS, DEFAULT_OVERVIEW_SALES_FILTERS, journeysQuery, overviewSalesQuery, salesQuery, type OverviewSalesFilters } from '@/lib/pageQueries';

/** Intervalo do seletor de datas, em dias de São Paulo (YYYY-MM-DD). */
export interface SalesRange { since: string; until: string }
export type PurchaseStatus = 'sent' | 'failed' | 'pending' | null;

export interface SaleOrder {
  id: string;
  orderId: string;
  workspaceId?: string;
  workspaceName?: string;
  lineIds: string[];
  soldAt: string;
  status: string;
  amount: number;
  currency: string;
  paymentMethod: string | null;
  platform: string | null;
  products: { name: string; amount: number; isOrderBump: boolean }[];
  customer: { name: string | null; email: string | null; phone: string | null };
  utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null };
  adId: string | null;
  matched: boolean;
  matchMethod: string | null;
  /** Último anúncio visitado até 7 dias antes, quando a UTM da venda não é de anúncio. Ausente em API antiga. */
  adBefore?: { at: string; campaign: string | null; ad: string | null } | null;
  purchase: PurchaseStatus;
  purchaseError: string | null;
  /** 'wiapy': pedido lido na hora da Wiapy, sem webhook (sem visita nem Purchase no dash.zip). Ausente em API antiga. */
  source?: 'webhook' | 'wiapy';
}

export interface MethodSummary {
  approved: number;
  approvedAmount: number | null;
  generated: number;
  /** Pagos (inclui estornados depois) ÷ gerados. */
  approvalRate: number | null;
}

export interface SalesSummary {
  orders: number;
  revenue: number | null;
  /** Depois das taxas do checkout, como no Resultado. Ausente em API antiga. */
  netRevenue?: number | null;
  refunded: number;
  pending: number;
  pendingAmount?: number | null;
  matched: number;
  purchaseSent: number;
  pix?: MethodSummary;
  card?: MethodSummary;
  currency: string;
}

export interface SalesResponse {
  summary: SalesSummary;
  orders: SaleOrder[];
  truncated: boolean;
  page?: number;
  pageCount?: number;
  /** 'wiapy': o período veio da Wiapy (unido ao webhook). */
  source?: 'wiapy' | 'webhook';
  warnings?: string[];
}

export interface PurchaseEvent {
  id: string;
  event_id: string;
  sale_id: string | null;
  status: 'sent' | 'failed' | 'pending' | string;
  attempts: number;
  payload: unknown;
  response: unknown;
  fbtrace_id: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

/** O Purchase do pedido como saiu para o Meta. Só busca com o detalhe aberto. */
export function usePurchaseEvents(lineIds: string[], enabled: boolean, workspaceId?: string) {
  const { activeWorkspaceId } = useWorkspaceContext();
  const scopeId = workspaceId ?? activeWorkspaceId;
  // Só linhas gravadas (uuid): as lidas da Wiapy não têm Purchase no dash.zip.
  const ids = lineIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 20).join(',');
  const query = useQuery<{ events: PurchaseEvent[] }, Error>({
    queryKey: ['sale-purchase', scopeId, ids],
    enabled: enabled && !!scopeId && !!ids,
    retry: false,
    queryFn: () => api.get(`/sales/purchase?workspace_id=${scopeId}&sale_ids=${ids}`),
  });
  return { events: query.data?.events ?? null, loading: query.isLoading, error: query.error?.message ?? null };
}

export interface JourneyUtm {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
}

export interface JourneyStep {
  /** Ausente em API antiga. */
  sessionId?: string;
  at: string;
  isAd: boolean;
  /** Voltou ao site com a UTM guardada no cookie, sem clicar de novo no anúncio. */
  returned: boolean;
  utm: JourneyUtm;
  referrer: string | null;
  pages: { at: string; type: 'pageview' | 'checkout_click'; url: string }[];
}

export interface SaleJourneyResponse {
  lastClick: JourneyUtm | null;
  steps: JourneyStep[];
  /** Compras aprovadas com o mesmo e-mail, até este pedido (inclusive). */
  purchases: { at: string; product: string; amount: number; currency: string; sessionId?: string | null }[];
  truncated: boolean;
}

/** As visitas do comprador antes da venda. Só busca com o detalhe aberto. */
export function useSaleJourney(lineIds: string[], enabled: boolean, workspaceId?: string) {
  const { activeWorkspaceId } = useWorkspaceContext();
  const scopeId = workspaceId ?? activeWorkspaceId;
  const ids = lineIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 20).join(',');
  const query = useQuery<SaleJourneyResponse, Error>({
    queryKey: ['sale-journey', scopeId, ids],
    enabled: enabled && !!scopeId && !!ids,
    retry: false,
    queryFn: () => api.get(`/sales/journey?workspace_id=${scopeId}&sale_ids=${ids}`),
  });
  return { journey: query.data ?? null, loading: query.isLoading, error: query.error?.message ?? null };
}

export type JourneyLevel = 'ad' | 'adset' | 'campaign';

export interface ContributionRow {
  id: string;
  name: string;
  campaign: string | null;
  lastClick: number;
  assisted: number;
  firstClick: number;
  buyers: number;
  lastClickRevenue: number;
  assistedRevenue: number;
}

export interface JourneyCustomer {
  id: string;
  name: string | null;
  email: string | null;
  orders: number;
  revenue: number;
  currency: string;
  lastSoldAt: string;
  products: string[];
  lineIds: string[];
  visits: number;
  ads: string[];
  minutesToBuy: number | null;
}

export interface JourneysResponse {
  summary: {
    orders: number;
    tracked: number;
    multiVisit: number;
    multiAd: number;
    hiddenByLastClick: number;
    medianMinutes: number | null;
    currency: string;
  };
  contribution: Record<JourneyLevel, ContributionRow[]>;
  customers: JourneyCustomer[];
  truncated: boolean;
}

/** A aba Jornada do cliente no período. */
export function useJourneys(range: SalesRange) {
  const { activeWorkspaceId } = useWorkspaceContext();
  const query = useQuery<JourneysResponse, Error>({
    ...journeysQuery(activeWorkspaceId ?? '', range),
    enabled: !!activeWorkspaceId,
    retry: false,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === activeWorkspaceId ? previous : undefined),
  });
  return { data: query.data ?? null, loading: query.isLoading, fetching: query.isFetching, error: query.error?.message ?? null };
}

/** Vendas da área no período. Atualiza sozinho a cada 30 segundos. */
export function useSales(range: SalesRange, filters: OverviewSalesFilters = DEFAULT_OVERVIEW_SALES_FILTERS) {
  const { activeWorkspaceId, isOverview } = useWorkspaceContext();
  const scopeId = isOverview ? ALL_PANELS : activeWorkspaceId;
  const query = useQuery<SalesResponse, Error>({
    ...(isOverview ? overviewSalesQuery(range, filters) : salesQuery(activeWorkspaceId ?? '', range)),
    enabled: !!scopeId,
    retry: false,
    refetchInterval: 30_000,
    // Trocar o período mantém a lista na tela enquanto chega a nova (no mesmo painel).
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === scopeId ? previous : undefined),
  });
  return {
    data: query.data ?? null,
    loading: query.isLoading,
    fetching: query.isFetching,
    error: query.error?.message ?? null,
  };
}
