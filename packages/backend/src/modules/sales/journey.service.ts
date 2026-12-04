import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../../shared/services/supabase.service';
import {
  AD_WINDOW_MS,
  AdTouch,
  buildJourney,
  buildOverview,
  groupOrders,
  hasAdCredit,
  JourneyEvent,
  JourneySale,
  JourneySession,
  lastAdBefore,
  lastClickUtm,
  orderKeyOf,
  visitorsByEmail,
} from './journey';
import type { SaleRow } from './sales-list';

/** Valores por consulta: a lista vai na URL do PostgREST. */
const IDS_PER_QUERY = 100;
/** O PostgREST corta cada resposta em 1000 linhas. */
const PAGE = 1000;
/** Pedidos do período lidos pela aba. Passando disso, ela avisa que cortou. */
const MAX_ROWS = 2000;
/** Visitas lidas antes do período, para achar o primeiro contato. */
const LOOKBACK_MS = 30 * 86_400_000;
/** "Anúncio antes" na lista de Vendas: a janela do anúncio e mais 7 dias para reconhecer um fbclid repetido. */
const AD_LOOKBACK_MS = AD_WINDOW_MS + 7 * 86_400_000;
/** Visitas lidas no detalhe para saber se um fbclid já tinha aparecido antes. */
const HISTORY = 200;
const MAX_STEPS = 50;

const SESSION_COLUMNS =
  'session_id, visitor_id, started_at, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ad_id, fbclid, landing_page, referrer';
const SALE_COLUMNS =
  'id, external_id, order_external_id, checkout_integration_id, amount, currency, product_name, is_order_bump, customer_name, customer_email, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ad_id, session_id, visitor_id, status, sold_at';

type Page<T> = { data: T[] | null; error: { message: string } | null };

/** Lê a jornada do comprador: visitas, eventos e compras. Nada é gravado. */
@Injectable()
export class JourneyService {
  constructor(private readonly supabase: SupabaseService) {}

  private async all<T>(page: (from: number, to: number) => PromiseLike<unknown>, max = Infinity): Promise<T[]> {
    const rows: T[] = [];
    while (rows.length < max) {
      const size = Math.min(PAGE, max - rows.length);
      const { data, error } = (await page(rows.length, rows.length + size - 1)) as Page<T>;
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if ((data ?? []).length < size) break;
    }
    return rows;
  }

  private async chunked<T>(values: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
    const chunks: string[][] = [];
    for (let i = 0; i < values.length; i += IDS_PER_QUERY) chunks.push(values.slice(i, i + IDS_PER_QUERY));
    return (await Promise.all(chunks.map(read))).flat();
  }

  private sessions(workspaceId: string, visitors: string[], from: string, to: string): Promise<JourneySession[]> {
    return this.chunked(visitors, (chunk) =>
      this.all<JourneySession>((a, b) =>
        this.supabase.getClient()
          .from('tracking_sessions')
          .select(SESSION_COLUMNS)
          .eq('workspace_id', workspaceId)
          .in('visitor_id', chunk)
          .gte('started_at', from)
          .lte('started_at', to)
          .order('started_at', { ascending: false })
          .order('session_id')
          .range(a, b),
      ),
    );
  }

  /**
   * Compras aprovadas com os mesmos e-mails: é o que junta os navegadores da mesma pessoa.
   * Busca o e-mail como veio e em minúsculas (a comparação depois é sem diferença de caixa).
   */
  private salesByEmail(workspaceId: string, emails: string[], from?: string, to?: string): Promise<JourneySale[]> {
    const variants = [...new Set(emails.flatMap((e) => [e, e.trim().toLowerCase()]))];
    return this.chunked(variants, (chunk) =>
      this.all<JourneySale>((a, b) => {
        let query = this.supabase.getClient()
          .from('sales')
          .select(SALE_COLUMNS)
          .eq('workspace_id', workspaceId)
          .eq('status', 'approved')
          .in('customer_email', chunk);
        if (from) query = query.gte('sold_at', from);
        if (to) query = query.lt('sold_at', to);
        return query.order('sold_at').order('id').range(a, b);
      }),
    ).then((rows) => [...new Map(rows.map((r) => [r.id, r])).values()]);
  }

  /** Último anúncio antes de cada venda que chegou sem anúncio na UTM. Só informa: falha aqui não derruba a lista. */
  async adTouches(workspaceId: string, rows: SaleRow[]): Promise<Map<string, AdTouch>> {
    const touches = new Map<string, AdTouch>();
    const pending = rows.filter((r) => r.visitor_id && !hasAdCredit([r]));
    if (!pending.length) return touches;
    try {
      const times = pending.map((r) => Date.parse(r.sold_at));
      const sessions = await this.sessions(
        workspaceId,
        [...new Set(pending.map((r) => r.visitor_id!))],
        new Date(Math.min(...times) - AD_LOOKBACK_MS).toISOString(),
        new Date(Math.max(...times)).toISOString(),
      );
      const byVisitor = new Map<string, JourneySession[]>();
      for (const s of sessions) byVisitor.set(s.visitor_id, [...(byVisitor.get(s.visitor_id) ?? []), s]);
      for (const r of pending) {
        const touch = lastAdBefore(byVisitor.get(r.visitor_id!) ?? [], r.sold_at);
        if (touch) touches.set(r.id, touch);
      }
    } catch {
      return new Map();
    }
    return touches;
  }

  /** O caminho até um pedido: visitas, páginas, cliques no checkout e as compras da mesma pessoa até ele (inclusive). */
  async path(workspaceId: string, saleIds: string[]) {
    const client = this.supabase.getClient();
    const empty = { lastClick: null, steps: [], purchases: [], truncated: false };
    const sale = await client.from('sales').select(SALE_COLUMNS).eq('workspace_id', workspaceId).in('id', saleIds).order('sold_at');
    if (sale.error) throw new Error(sale.error.message);
    const lines = (sale.data ?? []) as JourneySale[];
    if (!lines.length) return empty;

    const soldAt = lines[0].sold_at;
    const emails = [...new Set(lines.flatMap((l) => (l.customer_email ? [l.customer_email] : [])))];
    const related = emails.length ? await this.salesByEmail(workspaceId, emails) : [];
    const visitors = [...new Set([...lines, ...related].flatMap((l) => (l.visitor_id ? [l.visitor_id] : [])))];
    const own = new Set(saleIds);
    const earlier = related.filter((l) => !own.has(l.id) && Date.parse(l.sold_at) <= Date.parse(soldAt));
    const purchases = groupOrders([...earlier, ...lines.filter((l) => l.status === 'approved')])
      .map((o) => ({ at: o.soldAt, product: o.product, amount: o.amount, currency: o.currency, sessionId: o.sessionId }));
    if (!visitors.length) return { ...empty, lastClick: lastClickUtm(lines, []), purchases };

    // As visitas mais recentes antes da venda, de todos os navegadores da pessoa.
    const history = (
      await this.chunked(visitors, async (chunk) => {
        const found = await client
          .from('tracking_sessions')
          .select(SESSION_COLUMNS)
          .eq('workspace_id', workspaceId)
          .in('visitor_id', chunk)
          .lte('started_at', soldAt)
          .order('started_at', { ascending: false })
          .limit(HISTORY);
        if (found.error) throw new Error(found.error.message);
        return (found.data ?? []) as JourneySession[];
      })
    )
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
      .slice(0, HISTORY);
    const list = history.slice(0, MAX_STEPS);
    if (!list.length) return { ...empty, lastClick: lastClickUtm(lines, []), purchases };

    const events = await client
      .from('tracking_events')
      .select('session_id, event_type, url, occurred_at')
      .eq('workspace_id', workspaceId)
      .in('session_id', list.map((s) => s.session_id))
      .in('event_type', ['pageview', 'checkout_click'])
      .lte('occurred_at', soldAt)
      .order('occurred_at', { ascending: false })
      .limit(500);
    if (events.error) throw new Error(events.error.message);
    return {
      lastClick: lastClickUtm(lines, list),
      steps: buildJourney(list, (events.data ?? []) as JourneyEvent[], soldAt, history),
      purchases,
      truncated: history.length > MAX_STEPS,
    };
  }

  /** A aba Jornada do cliente: pedidos aprovados dos webhooks no período. */
  async overview(workspaceId: string, from: string, to: string) {
    const rows = await this.all<JourneySale>(
      (a, b) =>
        this.supabase.getClient()
          .from('sales')
          .select(SALE_COLUMNS)
          .eq('workspace_id', workspaceId)
          .eq('status', 'approved')
          .gte('sold_at', from)
          .lt('sold_at', to)
          .order('sold_at', { ascending: false })
          .order('id')
          .range(a, b),
      MAX_ROWS,
    );
    const truncated = rows.length >= MAX_ROWS;
    if (truncated) {
      // O corte pode partir o pedido mais antigo (principal sem o order bump): ele sai inteiro.
      const oldest = orderKeyOf(rows[rows.length - 1]);
      rows.splice(0, rows.length, ...rows.filter((r) => orderKeyOf(r) !== oldest));
    }
    const lookback = new Date(Date.parse(from) - LOOKBACK_MS).toISOString();
    const emails = [...new Set(rows.flatMap((r) => (r.customer_email ? [r.customer_email] : [])))];
    const related = await this.salesByEmail(workspaceId, emails, lookback, to);
    const visitors = visitorsByEmail([...rows, ...related]);
    const ids = new Set([...rows.flatMap((r) => (r.visitor_id ? [r.visitor_id] : [])), ...[...visitors.values()].flatMap((v) => [...v])]);
    const sessions = await this.sessions(workspaceId, [...ids], lookback, to);
    return { ...buildOverview(groupOrders(rows), sessions, visitors), truncated };
  }
}
