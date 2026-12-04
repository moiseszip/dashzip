import { idFromUtm, saleKeys, UtmSource } from '../campaigns/campaign-attribution';

/**
 * O caminho do comprador até a venda: as visitas dos navegadores dele antes da
 * compra. Só leitura: não muda a atribuição de nenhuma venda nem os números de
 * Campanhas e das regras.
 */

/** Anúncio conta como parte do caminho quando o clique dele foi até 7 dias antes da venda. */
export const AD_WINDOW_MS = 7 * 86_400_000;

export interface JourneySession {
  session_id: string;
  visitor_id: string;
  started_at: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term?: string | null;
  ad_id?: string | null;
  fbclid?: string | null;
  landing_page: string | null;
  referrer: string | null;
}

export interface JourneyEvent {
  session_id: string;
  event_type: string;
  url: string | null;
  occurred_at: string;
}

export interface AdTouch {
  at: string;
  campaign: string | null;
  ad: string | null;
}

export interface JourneyUtm {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
}

export interface JourneyStep {
  sessionId: string;
  at: string;
  isAd: boolean;
  /** Voltou ao site com a UTM guardada no cookie, sem clicar de novo no anúncio. */
  returned: boolean;
  utm: JourneyUtm;
  referrer: string | null;
  pages: { at: string; type: 'pageview' | 'checkout_click'; url: string }[];
}

/** Uma linha de `sales` aprovada, com o que a jornada precisa. */
export interface JourneySale {
  id: string;
  external_id: string | null;
  order_external_id: string | null;
  checkout_integration_id: string | null;
  amount: number | string | null;
  currency: string | null;
  product_name: string | null;
  is_order_bump: boolean | null;
  customer_name: string | null;
  customer_email: string | null;
  utm_source?: string | null;
  utm_term?: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  ad_id: string | null;
  session_id: string | null;
  visitor_id: string | null;
  status?: string;
  sold_at: string;
}

export interface JourneyOrder {
  id: string;
  lineIds: string[];
  soldAt: string;
  amount: number;
  currency: string;
  product: string;
  name: string | null;
  email: string | null;
  visitorIds: string[];
  sessionId: string | null;
  lines: JourneySale[];
}

export const JOURNEY_LEVELS = ['ad', 'adset', 'campaign'] as const;
export type JourneyLevel = (typeof JOURNEY_LEVELS)[number];

export interface ContributionRow {
  id: string;
  name: string;
  /** Nome da campanha, para achar o anúncio ou o conjunto. */
  campaign: string | null;
  /** Pedidos creditados a ele em Campanhas (último clique). */
  lastClick: number;
  /** Pedidos em que ele esteve no caminho, mas o último clique foi de outra origem. */
  assisted: number;
  /** Pedidos em que ele foi o primeiro anúncio do caminho. */
  firstClick: number;
  /** Pessoas diferentes com ele no caminho ou no último clique: uma pessoa pode fazer vários pedidos em minutos. */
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
  /** Linhas do último pedido: abrem o caminho completo em /sales/journey. */
  lineIds: string[];
  visits: number;
  /** Anúncios clicados antes do último pedido, em ordem. */
  ads: string[];
  /** Da primeira visita conhecida ao primeiro pedido do período. */
  minutesToBuy: number | null;
}

export interface JourneySummary {
  orders: number;
  tracked: number;
  multiVisit: number;
  multiAd: number;
  /** Último clique fora de anúncio (bio, DM, direto), com anúncio no caminho. */
  hiddenByLastClick: number;
  medianMinutes: number | null;
  currency: string;
}

const time = (iso: string) => Date.parse(iso);
const round = (n: number) => Math.round(n * 100) / 100;
const emailKey = (email: string | null) => email?.trim().toLowerCase() || null;

type AdFields = Pick<JourneySession, 'utm_campaign' | 'utm_medium' | 'utm_content'> & { ad_id?: string | null };

/** O ID de cada nível na visita ou na venda, com as mesmas fontes de Campanhas (o anúncio também pelo ad_id). */
export function idAt(level: JourneyLevel, s: AdFields): string | null {
  if (level === 'ad') return idFromUtm(s.utm_content) ?? idFromUtm(s.ad_id);
  return idFromUtm(level === 'adset' ? s.utm_medium : s.utm_campaign);
}

/** Visita vinda de anúncio: traz o ID da campanha ou do anúncio. */
export function isAdVisit(s: Pick<JourneySession, 'utm_campaign' | 'utm_content'> & { ad_id?: string | null }): boolean {
  return !!(idFromUtm(s.utm_campaign) || idFromUtm(s.utm_content) || idFromUtm(s.ad_id));
}

const byStart = (a: JourneySession, b: JourneySession) => time(a.started_at) - time(b.started_at);

/**
 * Visitas que só repetem um clique anterior. O tracker guarda UTM e fbclid por
 * 7 dias: voltar direto ao site reapresenta o mesmo fbclid, e isso não é um
 * clique novo. Sem fbclid não dá para saber, e a visita conta como clique.
 */
export function returnedSessions(sessions: JourneySession[]): Set<string> {
  const seen = new Set<string>();
  const returned = new Set<string>();
  for (const s of [...sessions].sort(byStart)) {
    if (!s.fbclid) continue;
    if (seen.has(s.fbclid)) returned.add(s.session_id);
    seen.add(s.fbclid);
  }
  return returned;
}

/** A venda já tem crédito de anúncio em Campanhas pelas UTMs ou pelo ad_id gravados nela. */
export function hasAdCredit(lines: UtmSource[]): boolean {
  const keys = saleKeys(lines);
  return !!(keys.adId || keys.adsetId || keys.campaignId);
}

/** Cliques em anúncio antes da venda e dentro da janela, do mais antigo ao mais novo. */
export function adClicks(sessions: JourneySession[], soldAt: string): JourneySession[] {
  const sold = time(soldAt);
  const returned = returnedSessions(sessions);
  return sessions
    .filter((s) => {
      const at = time(s.started_at);
      return isAdVisit(s) && !returned.has(s.session_id) && at <= sold && at >= sold - AD_WINDOW_MS;
    })
    .sort(byStart);
}

/** O último anúncio clicado antes da venda, dentro da janela. */
export function lastAdBefore(sessions: JourneySession[], soldAt: string): AdTouch | null {
  const last = adClicks(sessions, soldAt).pop();
  return last ? { at: last.started_at, campaign: last.utm_campaign, ad: last.utm_content } : null;
}

const utmOf = (s: Pick<JourneySession, 'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_content' | 'utm_term'>): JourneyUtm => ({
  source: s.utm_source,
  medium: s.utm_medium,
  campaign: s.utm_campaign,
  content: s.utm_content,
  // Na Wiapy, Yampi e Doppus o utm_term da venda leva o indexador da visita, não o posicionamento.
  term: s.utm_term && !s.utm_term.startsWith('stl_') ? s.utm_term : null,
});

/** O último clique do pedido: a visita casada com a venda e, sem ela, as UTMs que o checkout devolveu. */
export function lastClickUtm(lines: JourneySale[], sessions: JourneySession[]): JourneyUtm | null {
  const sessionId = lines.find((l) => l.session_id)?.session_id;
  const utm = [
    sessions.find((s) => s.session_id === sessionId),
    ...lines.map((l) => ({ ...l, utm_source: l.utm_source ?? null })),
  ].map((s) => (s ? utmOf(s) : null));
  return utm.find((u) => u && (u.source || u.medium || u.campaign || u.content)) ?? null;
}

/** As visitas em ordem, cada uma com as páginas abertas e os cliques no checkout até a venda. */
export function buildJourney(sessions: JourneySession[], events: JourneyEvent[], soldAt: string, history: JourneySession[] = sessions): JourneyStep[] {
  const sold = time(soldAt);
  // O histórico pode ser maior que as visitas mostradas: o primeiro clique de um fbclid fica de fora da lista.
  const returned = returnedSessions(history);
  const bySession = new Map<string, JourneyStep['pages']>();
  for (const e of [...events].sort((a, b) => time(a.occurred_at) - time(b.occurred_at))) {
    if ((e.event_type !== 'pageview' && e.event_type !== 'checkout_click') || time(e.occurred_at) > sold) continue;
    const pages = bySession.get(e.session_id) ?? [];
    pages.push({ at: e.occurred_at, type: e.event_type, url: e.url ?? '' });
    bySession.set(e.session_id, pages);
  }
  return sessions
    .filter((s) => time(s.started_at) <= sold)
    .sort(byStart)
    .map((s) => ({
      sessionId: s.session_id,
      at: s.started_at,
      isAd: isAdVisit(s),
      returned: returned.has(s.session_id),
      utm: utmOf(s),
      referrer: s.referrer,
      // Eventos são apagados com 90 dias: sem eles, vale a página de entrada.
      pages: bySession.get(s.session_id) ?? (s.landing_page ? [{ at: s.started_at, type: 'pageview' as const, url: s.landing_page }] : []),
    }));
}

/** Mesma chave de pedido do Resultado: o mesmo número em dois checkouts são pedidos diferentes. */
export function orderKeyOf(row: Pick<JourneySale, 'checkout_integration_id' | 'order_external_id' | 'external_id' | 'id'>): string {
  return JSON.stringify([row.checkout_integration_id, row.order_external_id || row.external_id || row.id]);
}

/** Linhas aprovadas viram pedidos (order bump junto), do mais antigo ao mais novo. */
export function groupOrders(rows: JourneySale[]): JourneyOrder[] {
  const groups = new Map<string, JourneySale[]>();
  for (const row of rows) {
    const key = orderKeyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .map((lines) => {
      lines.sort((a, b) => Number(!!a.is_order_bump) - Number(!!b.is_order_bump));
      return {
        id: lines[0].order_external_id || lines[0].external_id || lines[0].id,
        lineIds: lines.map((l) => l.id),
        soldAt: lines.reduce((min, l) => (time(l.sold_at) < time(min) ? l.sold_at : min), lines[0].sold_at),
        amount: round(lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0)),
        currency: lines[0].currency || 'BRL',
        product: lines[0].product_name || 'Sem produto',
        name: lines.find((l) => l.customer_name)?.customer_name ?? null,
        email: emailKey(lines.find((l) => l.customer_email)?.customer_email ?? null),
        visitorIds: [...new Set(lines.flatMap((l) => (l.visitor_id ? [l.visitor_id] : [])))],
        sessionId: lines.find((l) => l.session_id)?.session_id ?? null,
        lines,
      };
    })
    .sort((a, b) => time(a.soldAt) - time(b.soldAt));
}

/**
 * Navegadores de cada comprador. Dois navegadores são da mesma pessoa quando
 * compraram com o mesmo e-mail (upsell em outro domínio, celular e computador).
 */
export function visitorsByEmail(sales: Pick<JourneySale, 'customer_email' | 'visitor_id'>[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const s of sales) {
    const email = emailKey(s.customer_email);
    if (!email || !s.visitor_id) continue;
    map.set(email, (map.get(email) ?? new Set()).add(s.visitor_id));
  }
  return map;
}

const LEVEL_KEY = { ad: 'adId', adset: 'adsetId', campaign: 'campaignId' } as const;

function utmLabel(value: string | null | undefined): string | null {
  const name = value?.split('|')[0].trim();
  return name && !/^\d{6,25}$/.test(name) ? name : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Resumo, contribuição de cada anúncio e lista de compradores. O último clique
 * usa a mesma ordem de fontes de Campanhas (sessão casada, UTMs da venda, ad_id).
 */
export function buildOverview(orders: JourneyOrder[], sessions: JourneySession[], visitors: Map<string, Set<string>>) {
  const currency = orders[0]?.currency ?? 'BRL';
  const byVisitor = new Map<string, JourneySession[]>();
  const bySession = new Map<string, JourneySession>();
  for (const s of sessions) {
    byVisitor.set(s.visitor_id, [...(byVisitor.get(s.visitor_id) ?? []), s]);
    bySession.set(s.session_id, s);
  }

  const levels = Object.fromEntries(JOURNEY_LEVELS.map((l) => [l, new Map<string, ContributionRow>()])) as Record<JourneyLevel, Map<string, ContributionRow>>;
  const customers = new Map<string, JourneyCustomer>();
  const summary: JourneySummary = { orders: orders.length, tracked: 0, multiVisit: 0, multiAd: 0, hiddenByLastClick: 0, medianMinutes: null, currency };
  const durations: number[] = [];
  const buyers = new Map<string, Set<string>>();

  for (const order of orders) {
    const own = new Set([...order.visitorIds, ...((order.email && visitors.get(order.email)) || [])]);
    const visits = [...own].flatMap((v) => byVisitor.get(v) ?? []).filter((s) => time(s.started_at) <= time(order.soldAt)).sort(byStart);
    const clicks = adClicks(visits, order.soldAt);
    const matched = order.sessionId ? bySession.get(order.sessionId) : null;
    const last = saleKeys([matched, ...order.lines]);
    const minutes = visits.length ? Math.round((time(order.soldAt) - time(visits[0].started_at)) / 60_000) : null;

    const key = order.email ?? order.visitorIds[0] ?? order.id;
    const previous = customers.get(key);

    if (visits.length) summary.tracked++;
    if (minutes !== null && !previous) durations.push(minutes);
    if (visits.length > 1) summary.multiVisit++;
    if (new Set(clicks.map((c) => idAt('ad', c) ?? idAt('campaign', c))).size > 1) summary.multiAd++;
    if (clicks.length && !last.adId && !last.adsetId && !last.campaignId) summary.hiddenByLastClick++;

    for (const level of JOURNEY_LEVELS) {
      const field = level === 'ad' ? 'utm_content' : level === 'adset' ? 'utm_medium' : 'utm_campaign';
      const lastId = last[LEVEL_KEY[level]];
      const path = clicks.flatMap((c) => idAt(level, c) ?? []);
      const sources = [...clicks, ...(matched ? [matched] : []), ...order.lines];
      for (const id of new Set([...path, ...(lastId ? [lastId] : [])])) {
        const source = [...sources].reverse().find((s) => idAt(level, s) === id && utmLabel(s[field]));
        const row = levels[level].get(id) ?? {
          id, name: id, campaign: null, lastClick: 0, assisted: 0, firstClick: 0, buyers: 0, lastClickRevenue: 0, assistedRevenue: 0,
        };
        row.name = utmLabel(source?.[field]) ?? row.name;
        row.campaign = utmLabel(source?.utm_campaign) ?? row.campaign;
        const revenue = order.currency === currency ? order.amount : 0;
        if (id === lastId) {
          row.lastClick++;
          row.lastClickRevenue = round(row.lastClickRevenue + revenue);
        } else {
          row.assisted++;
          row.assistedRevenue = round(row.assistedRevenue + revenue);
        }
        if ((path[0] ?? lastId) === id) row.firstClick++;
        const people = (buyers.get(`${level}:${id}`) ?? new Set<string>()).add(key);
        buyers.set(`${level}:${id}`, people);
        row.buyers = people.size;
        levels[level].set(id, row);
      }
    }

    // Os pedidos vêm em ordem: o último é o que fica como referência do caminho.
    customers.set(key, {
      id: order.id,
      name: order.name ?? previous?.name ?? null,
      email: order.email,
      orders: (previous?.orders ?? 0) + 1,
      revenue: round((previous?.revenue ?? 0) + (order.currency === currency ? order.amount : 0)),
      currency,
      lastSoldAt: order.soldAt,
      products: [...new Set([...(previous?.products ?? []), order.product])],
      lineIds: order.lineIds,
      visits: visits.length,
      ads: [...new Set(clicks.map((c) => c.utm_content ?? c.utm_campaign ?? ''))].filter(Boolean),
      minutesToBuy: previous ? previous.minutesToBuy : minutes,
    });
  }

  summary.medianMinutes = median(durations);
  const contribution = Object.fromEntries(
    JOURNEY_LEVELS.map((l) => [
      l,
      [...levels[l].values()].sort((a, b) => b.lastClick + b.assisted - (a.lastClick + a.assisted) || b.lastClick - a.lastClick),
    ]),
  ) as Record<JourneyLevel, ContributionRow[]>;
  return {
    summary,
    contribution,
    customers: [...customers.values()].sort((a, b) => time(b.lastSoldAt) - time(a.lastSoldAt)),
  };
}
