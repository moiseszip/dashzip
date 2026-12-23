import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { CacheService } from '../../shared/services/cache.service';
import { EncryptionService } from '../../shared/services/encryption.service';
import { SupabaseService } from '../../shared/services/supabase.service';
import { WorkspaceTimezoneService } from '../../shared/services/workspace-timezone.service';
import { DEFAULT_TIMEZONE, dayRangeUtc, isValidTimezone } from '../../shared/helpers/timezone';
import { Hierarchy, sumMetrics } from '../campaigns/campaign-attribution';
import { CampaignsService } from '../campaigns/campaigns.service';
import { MetaGraphClient } from '../campaigns/meta-graph.client';
import { expenseOccurrences, sumOccurrences } from '../finance/expenses';
import { FinanceService } from '../finance/finance.service';
import { FinanceCheckout, salesTotals, sumKnown, usdRateForDay } from '../finance/finance-totals';
import { MetaSpendService } from '../finance/meta-spend.service';
import {
  buildSummary, CARD_CATALOG, CATEGORIES, CHART_CATALOG, DEFAULT_LAYOUT, MediaInput, previousPeriod, SessionUtms, SummarySale, TrackingInput,
} from './summary-metrics';
import { storedIds } from '../wiapy/wiapy-sales';
import { WiapySalesService } from '../wiapy/wiapy-sales.service';
import { WiapySubscriptionsService } from '../wiapy/wiapy-subscriptions.service';
import type { Subscription } from './recurrence';
import { WebhookSubscriptionsService } from './webhook-subscriptions.service';

export interface SummaryQuery {
  days?: number;
  since?: string;
  until?: string;
  accountIds?: string[];
  products?: string[];
  platforms?: string[];
  compare: boolean;
  checkoutOnly?: boolean;
}

interface Connection {
  id: string;
  ad_account_id: string;
  account_name: string | null;
  account_currency: string | null;
  account_timezone: string | null;
  access_token: string;
}
const accountIdOf = (id: string) => `act_${id.replace(/^act_/, '')}`;
const NO_MEDIA: MediaInput = {
  spend: null, mediaTax: null, impressions: null, clicks: null, landingPageViews: null,
  initiateCheckouts: null, spendByHour: null, spendByDay: null, hierarchy: null,
};

/** Só os objetos das contas pedidas (o filtro de conta do Resultado). */
function hierarchyFor(hierarchy: Hierarchy, accounts?: ReadonlySet<string>): Hierarchy {
  if (!accounts) return hierarchy;
  const keep = <V extends { accountId: string }>(map: Map<string, V>) =>
    new Map([...map].filter(([, value]) => accounts.has(value.accountId)));
  return { ads: keep(hierarchy.ads), adsets: keep(hierarchy.adsets), campaigns: keep(hierarchy.campaigns) };
}

/** Une as hierarquias dos painéis; basta uma indisponível para a união também ficar. */
function mergeHierarchies(parts: (Hierarchy | null | undefined)[]): Hierarchy | null | undefined {
  const known = parts.filter((part) => part !== undefined);
  if (!known.length) return undefined;
  if (known.some((part) => part === null)) return null;
  const merged: Hierarchy = { ads: new Map(), adsets: new Map(), campaigns: new Map() };
  for (const part of known as Hierarchy[]) {
    for (const [id, value] of part.ads) merged.ads.set(id, value);
    for (const [id, value] of part.adsets) merged.adsets.set(id, value);
    for (const [id, value] of part.campaigns) merged.campaigns.set(id, value);
  }
  return merged;
}

/** Une as assinaturas dos painéis (dois painéis podem usar a mesma conta); basta um indisponível para a união também ficar. */
function mergeSubscriptions(parts: (Subscription[] | null | undefined)[]): Subscription[] | null | undefined {
  if (parts.some((part) => part === null)) return null;
  const known = parts.filter((part): part is Subscription[] => !!part);
  return known.length ? [...new Map(known.flat().map((s) => [s.id, s])).values()] : undefined;
}

function combineMedia(parts: MediaInput[]): MediaInput {
  const daily = new Map<string, number>();
  for (const { spendByDay } of parts) {
    for (const [day, spend] of spendByDay ?? []) daily.set(day, (daily.get(day) ?? 0) + spend);
  }
  return {
    spend: sumKnown(parts.map((p) => p.spend)),
    mediaTax: sumKnown(parts.map((p) => p.mediaTax)),
    impressions: sumKnown(parts.map((p) => p.impressions)),
    clicks: sumKnown(parts.map((p) => p.clicks)),
    landingPageViews: sumKnown(parts.map((p) => p.landingPageViews)),
    initiateCheckouts: sumKnown(parts.map((p) => p.initiateCheckouts)),
    spendByDay: parts.every((p) => p.spendByDay !== null) ? daily : null,
    hierarchy: mergeHierarchies(parts.map((p) => p.hierarchy)),
    spendByHour: parts.every((p) => p.spendByHour !== null)
      ? Array.from({ length: 24 }, (_, hour) => parts.reduce((sum, p) => sum + (p.spendByHour?.[hour] ?? 0), 0))
      : null,
  };
}

const MAX_HOURLY_DAYS = 31;

@Injectable()
export class SummaryService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly encryption: EncryptionService,
    private readonly campaigns: CampaignsService,
    private readonly finance: FinanceService,
    private readonly metaSpend: MetaSpendService,
    private readonly graph: MetaGraphClient,
    private readonly timezones: WorkspaceTimezoneService,
    private readonly wiapySales: WiapySalesService,
    private readonly wiapySubscriptions: WiapySubscriptionsService,
    private readonly webhookSubscriptions: WebhookSubscriptionsService,
    private readonly cache: CacheService,
  ) {}

  async summary(workspaceId: string, query: SummaryQuery) {
    const timeZone = await this.timezones.get(workspaceId);
    return this.runSummary(query, timeZone, async (since, until, charts) => {
      const panel = await this.readPanel(workspaceId, since, until, query, charts, timeZone);
      const media = query.checkoutOnly ? NO_MEDIA : await this.media(
        workspaceId, since, until, query.accountIds, panel.connections, panel.exchangeRate, panel.warnings, charts,
      );
      return { ...panel, numbers: buildSummary({
        ...panel, media, timeZone, withCharts: charts,
        recurrence: { subscriptions: panel.subscriptions, since, until, now: Date.now() },
      }) };
    });
  }

  async summaryAll(panels: { id: string; name: string }[], query: SummaryQuery) {
    return this.runSummary(query, DEFAULT_TIMEZONE, (since, until, charts) => this.computeAll(panels, since, until, query, charts));
  }

  private async runSummary(
    query: SummaryQuery, timeZone: string,
    compute: (since: string, until: string, charts: boolean) => Promise<{
      numbers: ReturnType<typeof buildSummary>;
      filters: Awaited<ReturnType<SummaryService['readPanel']>>['filters'];
      warnings: string[];
      salesSource: 'wiapy' | 'webhook';
    }>,
  ) {
    const { since, until } = this.campaigns.resolvePeriod(query, timeZone);
    const prev = query.compare ? previousPeriod(since, until) : null;
    const current = await compute(since, until, true);
    const previous = prev ? await compute(prev.since, prev.until, false).catch(() => null) : null;
    const previousByKey = new Map(previous?.numbers.cards.map((card) => [card.key, card.value]) ?? []);
    return {
      since, until,
      previousPeriod: prev,
      currency: 'BRL' as const,
      // MRR hoje é sempre o de hoje: não tem período anterior para comparar.
      cards: current.numbers.cards.map((card) => (query.compare && card.key !== 'mrrToday' ? { ...card, previous: previousByKey.get(card.key) ?? null } : card)),
      charts: current.numbers.charts,
      catalog: { categories: CATEGORIES, cards: CARD_CATALOG, charts: CHART_CATALOG },
      filters: current.filters,
      warnings: previous?.warnings.length || (prev && !previous)
        ? [...current.warnings, 'Alguns dados do período anterior estão indisponíveis ou incompletos.']
        : current.warnings,
      /** Opcional (o app iOS ignora): 'wiapy' quando o período veio da Wiapy na hora, 'webhook' quando só do banco. */
      salesSource: current.salesSource,
    };
  }

  defaultLayout() {
    return DEFAULT_LAYOUT;
  }

  private async readPanel(workspaceId: string, since: string, until: string, query: SummaryQuery, withCharts: boolean, timeZone: string) {
    const db = this.supabase.getClient();
    const warnings: string[] = [];
    const checkoutOnly = query.checkoutOnly === true;
    const [settings, checkoutsResult, live, expenses, connectionsResult, fromWiapy, fromWebhook] = await Promise.all([
      this.finance.readSettings(workspaceId),
      db.from('checkout_integrations').select('id,platform,use_commission_value').eq('workspace_id', workspaceId),
      // Com a Wiapy conectada, o período vem dela (na hora) unido ao webhook.
      this.readSales(workspaceId, since, until, timeZone).then((stored) => this.wiapySales.merge(workspaceId, since, until, timeZone, stored, { origins: 'cached' })),
      checkoutOnly ? [] : this.finance.readExpenses(workspaceId),
      checkoutOnly ? { data: [], error: null } : db.from('facebook_connections').select('id,ad_account_id,account_name,account_currency,account_timezone,access_token')
        .eq('workspace_id', workspaceId).eq('is_active', true),
      // Como o gasto, não segue o filtro de produto: o webhook e a assinatura usam nomes diferentes para o mesmo plano.
      checkoutOnly || (query.platforms?.length && !query.platforms.includes('wiapy')) ? undefined : this.wiapySubscriptions.list(workspaceId),
      checkoutOnly ? undefined : this.webhookSubscriptions.list(workspaceId, query.platforms),
    ]);
    if (checkoutsResult.error || connectionsResult.error) throw new InternalServerErrorException('Não foi possível carregar o painel.');
    const salesAll = live.rows;
    warnings.push(...live.warnings);
    if (fromWiapy === null) warnings.push('Assinaturas da Wiapy indisponíveis agora: MRR, churn e assinantes ficam sem valor até a próxima atualização.');
    if (fromWebhook === null) warnings.push('Assinaturas recebidas por webhook indisponíveis agora: MRR, churn e assinantes ficam sem valor até a próxima atualização.');
    if (fromWebhook?.unmeasured) {
      warnings.push(`Assinaturas fora do MRR: ${fromWebhook.unmeasured}. O checkout não informou o ciclo ou cobrou em outra moeda. Sem o ciclo, elas entram a partir da segunda cobrança.`);
    }
    const subscriptions = mergeSubscriptions([fromWiapy, fromWebhook && fromWebhook.subscriptions]);
    const checkouts = (checkoutsResult.data ?? []) as FinanceCheckout[];
    const platformOf = new Map(checkouts.map((c) => [c.id, c.platform]));

    // Filtros de produto e plataforma valem para o pedido inteiro (o bump acompanha o principal).
    const orderKey = (s: SummarySale) => JSON.stringify([s.checkout_integration_id, s.order_external_id || s.external_id || s.id]);
    const products = query.products?.length ? new Set(query.products.map((p) => p.trim().toLowerCase())) : null;
    const platforms = query.platforms?.length ? new Set(query.platforms) : null;
    const keep = new Set<string>();
    for (const sale of salesAll) {
      const productOk = !products || products.has((sale.product_name ?? '').trim().toLowerCase());
      const platformOk = !platforms || platforms.has(platformOf.get(sale.checkout_integration_id ?? '') ?? '');
      if (productOk && platformOk) keep.add(orderKey(sale));
    }
    const sales = salesAll.filter((sale) => keep.has(orderKey(sale)));

    let quotes = new Map<string, number>();
    const linkedAccounts = (connectionsResult.data ?? []) as Connection[];
    const connections = linkedAccounts
      .filter((c) => !query.accountIds?.length || query.accountIds.some((id) => id.replace(/^act_/, '') === c.ad_account_id.replace(/^act_/, '')));
    if (connections.some((c) => c.account_currency === 'USD') || sales.some((s) => s.currency?.toUpperCase() === 'USD')) {
      quotes = await this.metaSpend.ptax(since, until).catch(() => {
        warnings.push('PTAX indisponível: valores em dólar ficam sem conversão.');
        return new Map<string, number>();
      });
    }
    const exchangeRate = (currency: string, day: string) => (currency === 'BRL' ? 1 : currency === 'USD' ? usdRateForDay(quotes, day) : null);

    const [sessions, tracking] = await Promise.all([
      // As sessões também atribuem o pedido a um anúncio (ROAS), então vêm mesmo sem gráficos.
      !checkoutOnly ? this.readSessions(storedIds(sales.map((s) => s.id))) : Promise.resolve(new Map<string, SessionUtms>()),
      checkoutOnly ? { sessions: null, checkoutClicks: null, matchedSales: null } : this.tracking(workspaceId, since, until, sales, timeZone),
    ]);
    const expensesBRL = sumOccurrences(expenseOccurrences(expenses, since, until));
    const filters = {
      accounts: linkedAccounts.map((c) => ({
        id: `act_${c.ad_account_id.replace(/^act_/, '')}`,
        name: c.account_name?.trim() || null,
        currency: c.account_currency,
      })),
      products: [...new Set(salesAll.map((s) => s.product_name?.trim()).filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b)),
      platforms: [...new Set(checkouts.map((c) => c.platform))].sort(),
    };
    return { sales, sessions, checkouts, settings, exchangeRate, expensesBRL, tracking, connections, warnings, filters, subscriptions, salesSource: live.source };
  }

  private async computeAll(
    panels: { id: string; name: string }[], since: string, until: string, query: SummaryQuery, withCharts: boolean,
  ) {
    const timeZone = DEFAULT_TIMEZONE;
    const inputs = await Promise.all(panels.map(({ id }) => this.readPanel(id, since, until, query, withCharts, timeZone)));
    const accountsSeen = new Set<string>();
    const media = await Promise.all(inputs.map((input, index) => {
      const connections = input.connections.filter((connection) => {
        const id = accountIdOf(connection.ad_account_id);
        if (accountsSeen.has(id)) return false;
        accountsSeen.add(id);
        return true;
      });
      const ids = connections.map((connection) => accountIdOf(connection.ad_account_id));
      if (!ids.length) return combineMedia([]);
      return this.media(panels[index].id, since, until, ids, connections, input.exchangeRate, input.warnings, withCharts, timeZone);
    }));
    const totals = inputs.map((p) => salesTotals(p.sales, p.checkouts, p.settings, p.exchangeRate, timeZone));
    const trackingTotal = (key: keyof TrackingInput) => sumKnown(inputs.map((p) => p.tracking[key]));
    const sales = inputs.flatMap((input, index) => input.sales.map((sale) => ({ ...sale, workspace_id: panels[index].id })));
    const warnings = [...new Set(inputs.flatMap((input, index) => input.warnings.map((warning) => `${panels[index].name}: ${warning}`)))];
    const exchangeRate = (currency: string, day: string) => {
      if (currency === 'BRL') return 1;
      for (const input of inputs) {
        const value = input.exchangeRate(currency, day);
        if (value !== null) return value;
      }
      return null;
    };
    const numbers = buildSummary({
      sales,
      sessions: new Map(inputs.flatMap((p) => [...p.sessions])),
      totals: {
        approvedOrders: totals.reduce((count, p) => count + p.approvedOrders, 0),
        grossBRL: sumKnown(totals.map((p) => p.grossBRL)),
        checkoutNetBRL: sumKnown(totals.map((p) => p.checkoutNetBRL)),
        feesBRL: sumKnown(totals.map((p) => p.feesBRL)),
        taxesBRL: sumKnown(totals.map((p) => p.taxesBRL)),
        productCostsBRL: sumKnown(totals.map((p) => p.productCostsBRL)),
      },
      expensesBRL: inputs.reduce((sum, p) => sum + p.expensesBRL, 0),
      media: query.checkoutOnly ? NO_MEDIA : combineMedia(media),
      tracking: {
        sessions: trackingTotal('sessions'),
        checkoutClicks: trackingTotal('checkoutClicks'),
        matchedSales: trackingTotal('matchedSales'),
      },
      recurrence: { subscriptions: mergeSubscriptions(inputs.map((p) => p.subscriptions)), since, until, now: Date.now() },
      exchangeRate,
      timeZone,
      withCharts,
    });
    const missingCurrency = totals.some((p) => p.unpricedOrders > 0);
    const missingGross = totals.some((p) => p.unknownGross > 0);
    if (missingCurrency) warnings.push('Há vendas sem cotação. Valores financeiros completos ficam indisponíveis.');
    if (missingGross) warnings.push('Há vendas sem valor bruto informado. O faturamento bruto completo fica indisponível.');
    if (missingCurrency || missingGross) {
      for (const points of Object.values(numbers.charts)) {
        for (const point of points) {
          for (const metric of ['revenue', 'revenueCum', 'profit', 'profitCum']) {
            if (metric in point) point[metric] = null;
          }
        }
      }
    }
    return {
      numbers, warnings,
      filters: {
        accounts: [...new Map(inputs.flatMap((p) => p.filters.accounts).map((account) => [account.id, account])).values()],
        products: [...new Set(inputs.flatMap((p) => p.filters.products))].sort((a, b) => a.localeCompare(b)),
        platforms: [...new Set(inputs.flatMap((p) => p.filters.platforms))].sort(),
      },
      salesSource: inputs.some((p) => p.salesSource === 'wiapy') ? 'wiapy' as const : 'webhook' as const,
    };
  }

  /** Mídia do período: totais da tela de Campanhas (nível conta) + gasto por dia e por hora. */
  private async media(
    workspaceId: string, since: string, until: string, accountIds: string[] | undefined, connections: Connection[],
    rate: (currency: string, day: string) => number | null, warnings: string[], withSeries: boolean, overviewTimezone?: string,
  ): Promise<MediaInput> {
    const wanted = accountIds?.length ? new Set(accountIds.map(accountIdOf)) : undefined;
    const objects = await this.campaigns.objectsWithHierarchy(
      workspaceId, { level: 'account', since, until }, 'dashboard', [],
      overviewTimezone && wanted ? { accountIds: wanted, timeZone: overviewTimezone } : undefined,
    );
    warnings.push(...objects.warnings);
    const rows = wanted ? objects.rows.filter((row) => wanted.has(row.accountId)) : objects.rows;
    const totals = sumMetrics(rows);
    const result: MediaInput = {
      spend: rows.length ? totals.spend : 0,
      mediaTax: rows.length ? totals.mediaTax : 0,
      impressions: rows.length ? totals.impressions : 0,
      clicks: rows.length ? totals.clicks : 0,
      landingPageViews: rows.length ? totals.landingPageViews : 0,
      initiateCheckouts: rows.length ? totals.initiateCheckouts : 0,
      spendByHour: null,
      spendByDay: null,
      // Conta pedida que a Meta não devolveu: não dá para saber quais vendas são de anúncio.
      hierarchy: objects.accountErrors.some((error) => !wanted || wanted.has(error.accountId))
        ? null : hierarchyFor(objects.hierarchy, wanted),
    };
    if (overviewTimezone && objects.accountErrors.length) return { ...NO_MEDIA };
    if (overviewTimezone && result.spend === null) warnings.push('Gasto em reais indisponível para alguma conta.');
    const differentTimezone = overviewTimezone && connections.some(({ account_timezone }) => {
      if (!isValidTimezone(account_timezone)) return true;
      const boundary = dayRangeUtc(since, until, account_timezone);
      const overview = dayRangeUtc(since, until, overviewTimezone);
      return boundary.from !== overview.from || boundary.to !== overview.to;
    });
    if (differentTimezone) warnings.push('A Meta usa o fuso de cada conta para o gasto diário. O gasto por hora fica indisponível com fusos diferentes.');
    if (!withSeries) return result;

    // Gasto por dia (cache do Resultado) e por hora (só em períodos de até 31 dias).
    const byDay = new Map<string, number>();
    const byHour = new Array(24).fill(0);
    let dayOk = true;
    let hourOk = !differentTimezone && Date.parse(until) - Date.parse(since) <= (MAX_HOURLY_DAYS - 1) * 86_400_000;
    await Promise.all(connections.map(async (connection) => {
      const currency = connection.account_currency ?? 'BRL';
      const accountId = `act_${connection.ad_account_id.replace(/^act_/, '')}`;
      const row = rows.find((r) => r.accountId === accountId);
      try {
        const days = await this.metaSpend.campaignDays(connection.id, accountId, connection.access_token, since, until);
        for (const day of days) {
          const value = rate(currency, day.day);
          if (value === null) { dayOk = false; continue; }
          byDay.set(day.day, (byDay.get(day.day) ?? 0) + day.spend * value);
        }
      } catch {
        dayOk = false;
      }
      if (!hourOk) return;
      try {
        // Cache de 5 min, como o resto da mídia: cada abertura do Resultado chamava a Meta de novo.
        type HourRow = { spend?: string; hourly_stats_aggregated_by_advertiser_time_zone?: string };
        const hourKey = `summary:hours:${connection.id}:${since}:${until}`;
        let hours = this.cache.get<HourRow[]>(hourKey);
        if (!hours) {
          const token = this.encryption.decryptIfNeeded(connection.access_token);
          hours = await this.graph.getAll<HourRow>(
            `${accountId}/insights`, token, {
              level: 'account', fields: 'spend', time_range: JSON.stringify({ since, until }),
              breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone',
            }, 5);
          this.cache.set(hourKey, hours, 5 * 60_000);
        }
        // Converte pela taxa média do período desta conta (gasto BRL ÷ gasto na moeda da conta).
        const average = row && row.spend !== null && row.spendNative ? row.spend / row.spendNative : currency === 'BRL' ? 1 : null;
        if (average === null) { hourOk = false; return; }
        for (const item of hours) {
          const hour = Number(item.hourly_stats_aggregated_by_advertiser_time_zone?.slice(0, 2));
          const spend = Number(item.spend);
          if (Number.isInteger(hour) && hour >= 0 && hour < 24 && Number.isFinite(spend)) byHour[hour] += spend * average;
        }
      } catch {
        hourOk = false;
      }
    }));
    result.spendByDay = dayOk ? byDay : null;
    result.spendByHour = hourOk && connections.length ? byHour : connections.length ? null : new Array(24).fill(0);
    if (!dayOk) warnings.push('Gasto por dia indisponível para alguma conta.');
    return result;
  }

  /** Sessões do rastreio first-party. Inclui os containers legados que redirecionam para este painel. */
  private async tracking(workspaceId: string, since: string, until: string, sales: SummarySale[], timeZone: string) {
    const db = this.supabase.getClient();
    const legacy = await db.from('workspaces').select('id').eq('redirect_workspace_id', workspaceId);
    const ids = [workspaceId, ...((legacy.data ?? []).map((row) => row.id as string))];
    const { from, to } = dayRangeUtc(since, until, timeZone);
    const [sessions, clicks] = await Promise.all([
      db.from('tracking_sessions').select('id', { count: 'exact', head: true }).in('workspace_id', ids).gte('started_at', from).lt('started_at', to),
      db.from('tracking_sessions').select('id', { count: 'exact', head: true }).in('workspace_id', ids).gte('started_at', from).lt('started_at', to)
        .eq('had_checkout_click', true),
    ]);
    const matched = new Set<string>();
    for (const sale of sales) {
      if (sale.status === 'approved' && (sale as SummarySale & { session_id?: string | null }).session_id) {
        matched.add(JSON.stringify([sale.checkout_integration_id, sale.order_external_id || sale.external_id || sale.id]));
      }
    }
    return {
      sessions: sessions.error ? null : sessions.count ?? 0,
      checkoutClicks: clicks.error ? null : clicks.count ?? 0,
      matchedSales: matched.size,
    };
  }

  private async readSales(workspaceId: string, since: string, until: string, timeZone: string): Promise<SummarySale[]> {
    const db = this.supabase.getClient();
    const range = dayRangeUtc(since, until, timeZone);
    const sales: SummarySale[] = [];
    const size = 500;
    for (let offset = 0; offset <= 25_000; offset += size) {
      const { data, error } = await db.from('sales')
        .select('id,external_id,order_external_id,checkout_integration_id,amount,currency,status,sold_at,metadata,payment_method,product_name,customer_country,customer_state,customer_email,customer_doc,customer_phone,utm_source,utm_medium,utm_campaign,utm_content,utm_term,ad_id,session_id')
        .eq('workspace_id', workspaceId)
        .gte('sold_at', range.from).lt('sold_at', range.to)
        .order('sold_at', { ascending: true }).order('id', { ascending: true })
        .range(offset, offset + size - 1);
      if (error) throw new InternalServerErrorException('Não foi possível ler as vendas.');
      sales.push(...((data ?? []) as SummarySale[]));
      if ((data ?? []).length < size) return sales;
    }
    throw new InternalServerErrorException('Há vendas demais neste período. Selecione um intervalo menor.');
  }

  private async readSessions(saleIds: string[]) {
    const result = new Map<string, SessionUtms>();
    const db = this.supabase.getClient();
    for (let index = 0; index < saleIds.length; index += 200) {
      const { data, error } = await db.from('tracking_sessions').select('sale_id,utm_source,utm_medium,utm_campaign,utm_content,utm_term,ad_id,gclid,referrer').in('sale_id', saleIds.slice(index, index + 200));
      if (error) throw new InternalServerErrorException('Não foi possível ler as sessões das vendas.');
      for (const row of data ?? []) if (row.sale_id) result.set(row.sale_id, row);
    }
    return result;
  }
}
