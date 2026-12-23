import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { CacheService } from '../../shared/services/cache.service';
import { EncryptionService } from '../../shared/services/encryption.service';
import { SupabaseService } from '../../shared/services/supabase.service';
import { WorkspaceTimezoneService } from '../../shared/services/workspace-timezone.service';
import { DEFAULT_TIMEZONE, dayInTimezone, dayRangeUtc, dayStartUtc } from '../../shared/helpers/timezone';
import {
  dashboardFinance, FinanceCheckout, FinanceSettings, mediaTaxPercentFor, roundMoney, shiftDay, usdRateForDay,
} from '../finance/finance-totals';
import { FinanceService } from '../finance/finance.service';
import { MetaSpendService } from '../finance/meta-spend.service';
import {
  accountStatusName, attribute, AttributableSale, buildMetrics, DeliveryMetrics, deliveryFromInsight,
  EMPTY_DELIVERY, fromMinor, Hierarchy, InsightRecord, Level, Metrics, PerformanceBasis, revenueOf, sumMetrics, UtmSource,
} from './campaign-attribution';
import { MetaGraphClient, MetaGraphError } from './meta-graph.client';
import { CampaignLastChange, hasChangeColumn, readCampaignLastChanges } from './campaign-last-change';
import { storedIds } from '../wiapy/wiapy-sales';
import { WiapySalesService } from '../wiapy/wiapy-sales.service';

/**
 * Tela de Campanhas: objetos da Meta (conta, campanha, conjunto, anúncio) com
 * as vendas do painel atribuídas pelo ID da UTM. Contrato em
 * docs/features/22-campaigns/campaigns.md.
 */

export interface ObjectsQuery {
  level: Level;
  days?: number;
  since?: string;
  until?: string;
  parentIds?: string[];
  /** Inclui pausados sem entrega no período (para ações em massa nos filhos de uma campanha). */
  includeIdle?: boolean;
  status?: string[];
  q?: string;
  /**
   * Une as vendas da Wiapy lidas na hora (com a origem/UTMs de cada uma) às do
   * webhook. Só a tela de Campanhas pede: Regras e o Resultado (gasto) seguem
   * com o banco.
   */
  liveSales?: boolean;
  includeLastChange?: boolean;
}

export interface AccountInfo {
  id: string;
  connectionId: string;
  name: string;
  currency: string;
  accountStatus: string | null;
  cycleSpend: number | null;
  totalSpend: number | null;
  spendCap: number | null;
}

export interface ObjectMeta {
  id: string;
  level: Level;
  name: string;
  parentId: string | null;
  accountId: string;
  campaignId: string | null;
  adsetId: string | null;
  accountCurrency: string;
  status: string | null;
  effectiveStatus: string | null;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  budgetLevel: 'campaign' | 'adset' | null;
  /** Data de criação na Meta (ISO), null para contas e objetos fora da lista. */
  createdTime: string | null;
}

export type CampaignRow = ObjectMeta & Metrics & { lastChange?: CampaignLastChange | null };

export interface TestCell {
  spendNative: number | null;
  spend: number | null;
  mediaTax: number | null;
  grossRevenue: number | null;
  netRevenue: number | null;
  salesTax: number | null;
  profit: number | null;
  sales: number;
  impressions: number | null;
  clicks: number | null;
  landingPageViews: number | null;
  initiateCheckouts: number | null;
}

export type TestCampaignRow = ObjectMeta & { accountName: string; byDay: Record<string, TestCell> };

export interface ActivityEvent {
  event_type?: string;
  translated_event_type?: string;
  event_time?: string;
  object_id?: string;
  object_name?: string;
  object_type?: string;
  extra_data?: unknown;
  actor_name?: string;
}

export interface CampaignChange {
  campaignId: string;
  kind: 'activated' | 'paused' | 'budget';
  level: 'campaign' | 'adset' | 'ad';
  objectId: string;
  objectName: string | null;
  at: string;
  actor: string;
  /** Orçamento antes e depois, na moeda da conta (unidade cheia). */
  from?: number;
  to?: number;
}

const parseExtra = (extra: unknown): Record<string, unknown> => {
  if (typeof extra === 'string') {
    try {
      const parsed: unknown = JSON.parse(extra);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return extra && typeof extra === 'object' && !Array.isArray(extra) ? extra as Record<string, unknown> : {};
};

const fieldValue = (extra: Record<string, unknown>, field: 'old_value' | 'new_value'): unknown => {
  const value = extra[field];
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const nested = value as Record<string, unknown>;
    return nested[field] ?? nested.value ?? nested.amount ?? value;
  }
  return value;
};

const statusChange = (value: unknown): 'activated' | 'paused' | null => {
  const text = String(value ?? '').trim().toLowerCase();
  if (/^(ativo|ativa|active|ligado|ligada|1)$/.test(text)) return 'activated';
  if (/^(inativo|inativa|inactive|pausado|pausada|paused|desligado|desligada|2|8|15)$/.test(text)) return 'paused';
  return null;
};

/**
 * Eventos do log de atividades → mudanças por campanha (porta do
 * painel-testes/src/lib/atividades.ts). Exportada para teste.
 */
export function parseActivities(
  events: ActivityEvent[], campaignIds: Set<string>, byAdset: Map<string, string>, byAd: Map<string, string>,
): CampaignChange[] {
  const result: CampaignChange[] = [];
  for (const event of events) {
    const type = event.event_type ?? '';
    const isBudget = /budget/i.test(type);
    const isStatus = /run_status/i.test(type);
    if (!isBudget && !isStatus) continue;
    const extra = parseExtra(event.extra_data);
    const objectId = String(event.object_id ?? '');
    const extraCampaign = String(extra.campaign_id ?? '');
    const campaignId = extraCampaign && campaignIds.has(extraCampaign) ? extraCampaign
      : campaignIds.has(objectId) ? objectId : byAdset.get(objectId) ?? byAd.get(objectId) ?? '';
    if (!campaignId) continue;
    const kind = isBudget ? 'budget' : statusChange(fieldValue(extra, 'new_value'));
    if (!kind || !event.event_time) continue;
    const at = new Date(event.event_time).toISOString();
    const lower = type.toLowerCase();
    const level = lower.startsWith('update_ad_run_status') || byAd.has(objectId) ? 'ad'
      : lower.startsWith('update_ad_set_') || byAdset.has(objectId) ? 'adset' : 'campaign';
    const actorName = (event.actor_name || 'Meta').trim();
    const change: CampaignChange = {
      campaignId, kind, level, objectId, objectName: event.object_name ?? null, at,
      actor: /system user/i.test(actorName) ? 'dash.zip' : actorName,
    };
    if (isBudget) {
      const from = Number(fieldValue(extra, 'old_value'));
      const to = Number(fieldValue(extra, 'new_value'));
      if (Number.isFinite(from)) change.from = roundMoney(from / 100);
      if (Number.isFinite(to)) change.to = roundMoney(to / 100);
    }
    result.push(change);
  }
  return result;
}

interface Connection {
  id: string;
  ad_account_id: string;
  account_name: string | null;
  account_currency: string | null;
  access_token: string;
}

interface ListedObject {
  id: string;
  name?: string;
  status?: string;
  effective_status?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  campaign_id?: string;
  adset_id?: string;
  created_time?: string;
}

interface Insight extends InsightRecord {
  account_id?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  date_start?: string;
}

/** O que uma conta devolveu da Meta para um nível e período. Vai para o cache. */
interface AccountSnapshot {
  campaignDays?: [string, [string, DeliveryMetrics][]][];
  info: AccountInfo;
  objects: ObjectMeta[];
  delivery: [string, DeliveryMetrics][];
  /** Gasto por objeto e dia, só em conta fora de BRL. */
  daily: [string, [string, number][]][] | null;
  hierarchy: {
    ads: [string, { adsetId: string; campaignId: string }][];
    adsets: [string, { campaignId: string }][];
    campaigns: string[];
  };
}

interface AccountBase {
  info: AccountInfo;
  campaigns: ListedObject[];
  adsets: ListedObject[];
}

interface AccountResult {
  connection: Connection;
  snapshot: AccountSnapshot | null;
  error: string | null;
  /** Aviso quando a tela recebe os últimos números porque a Meta limitou as chamadas. */
  notice?: string;
}

const METRIC_FIELDS = 'spend,impressions,reach,frequency,inline_link_clicks,actions,video_play_actions,video_p75_watched_actions';
const ID_FIELDS: Record<Level, string> = {
  account: 'account_id',
  campaign: 'campaign_id,campaign_name',
  adset: 'adset_id,adset_name,campaign_id',
  ad: 'ad_id,ad_name,adset_id,campaign_id',
};
const LIVE_STATUSES = {
  campaigns: ['ACTIVE', 'PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
  adsets: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
  ads: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'DISAPPROVED', 'PENDING_REVIEW',
    'PREAPPROVED', 'PENDING_BILLING_INFO', 'IN_PROCESS', 'WITH_ISSUES'],
};
const MAX_RANGE_DAYS = 92;
const CACHE_RECENT_MS = 5 * 60_000;
const CACHE_CLOSED_MS = 30 * 60_000;
/** Últimos números de cada conta, para mostrar nas telas enquanto a Meta limita as chamadas. */
const STALE_MS = 3 * 60 * 60_000;

/** Métricas aditivas de Insights diário; reach e frequência não somam entre dias. */
function addDailyDelivery(a: DeliveryMetrics, b: DeliveryMetrics): DeliveryMetrics {
  return {
    spendNative: a.spendNative + b.spendNative,
    impressions: a.impressions + b.impressions,
    reach: null,
    frequency: null,
    clicks: a.clicks + b.clicks,
    landingPageViews: a.landingPageViews + b.landingPageViews,
    initiateCheckouts: a.initiateCheckouts + b.initiateCheckouts,
    videoPlays: a.videoPlays + b.videoPlays,
    video3s: a.video3s + b.video3s,
    video75: a.video75 + b.video75,
  };
}

function usesLightRulesRead(basis: PerformanceBasis, ruleMetrics: readonly string[]): boolean {
  return basis === 'rules' && !ruleMetrics.some((metric) => metric === 'reach' || metric === 'frequency');
}

const statusFilter = (values: string[]) => JSON.stringify([{ field: 'effective_status', operator: 'IN', value: values }]);
const canonical = (accountId: string) => `act_${accountId.replace(/^act_/, '')}`;

@Injectable()
export class CampaignsService {
  private readonly inflight = new Map<string, Promise<AccountSnapshot>>();
  private readonly baseInflight = new Map<string, Promise<AccountBase>>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly encryption: EncryptionService,
    private readonly cache: CacheService,
    private readonly graph: MetaGraphClient,
    private readonly metaSpend: MetaSpendService,
    private readonly finance: FinanceService,
    private readonly timezones: WorkspaceTimezoneService,
    private readonly wiapySales: WiapySalesService,
  ) {}

  /**
   * Período em dias do fuso do painel. `days` tem prioridade sobre since/until.
   * Sem fuso (quem ainda não lê o do painel), "hoje" é São Paulo, mas o limite
   * de futuro aceita o dia mais adiantado do planeta: a tela pode estar num
   * fuso à frente de São Paulo e mandar o "hoje" dela.
   */
  resolvePeriod(query: Pick<ObjectsQuery, 'days' | 'since' | 'until'>, timeZone?: string) {
    const now = new Date();
    const today = dayInTimezone(now, timeZone ?? DEFAULT_TIMEZONE);
    const latest = timeZone ? today : dayInTimezone(now, 'Pacific/Kiritimati');
    if (query.days) return { since: shiftDay(today, 1 - query.days), until: today };
    if (!query.since || !query.until) return { since: shiftDay(today, -6), until: today };
    if (query.since > query.until) throw new BadRequestException('O início do período é depois do fim.');
    if (query.until > latest) throw new BadRequestException('O período não pode terminar no futuro.');
    const span = (Date.parse(query.until) - Date.parse(query.since)) / 86_400_000 + 1;
    if (span > MAX_RANGE_DAYS) throw new BadRequestException(`O período pode ter no máximo ${MAX_RANGE_DAYS} dias.`);
    return { since: query.since, until: query.until };
  }

  async objects(
    workspaceId: string, query: ObjectsQuery, basis: PerformanceBasis = 'dashboard',
    ruleMetrics: readonly string[] = [], overview?: { accountIds: ReadonlySet<string>; timeZone: string },
  ) {
    const { hierarchy: _hierarchy, ...response } = await this.objectsWithHierarchy(workspaceId, query, basis, ruleMetrics, overview);
    return response;
  }

  /**
   * Como objects(), mais o mapa anúncio → conjunto → campanha → conta das contas
   * que responderam. O Resultado usa esse mapa para separar as vendas de anúncio
   * das orgânicas sem chamar a Meta de novo.
   */
  async objectsWithHierarchy(
    workspaceId: string, query: ObjectsQuery, basis: PerformanceBasis = 'dashboard',
    ruleMetrics: readonly string[] = [], overview?: { accountIds: ReadonlySet<string>; timeZone: string },
  ) {
    const timeZone = overview?.timeZone ?? await this.timezones.get(workspaceId);
    const { since, until } = this.resolvePeriod(query, timeZone);
    const level = query.level;
    const warnings: string[] = [];
    const db = this.supabase.getClient();

    const [connections, settings, checkouts, merged, lastChanges] = await Promise.all([
      db.from('facebook_connections').select('id,ad_account_id,account_name,account_currency,access_token')
        .eq('workspace_id', workspaceId).eq('is_active', true).order('created_at'),
      this.finance.readSettings(workspaceId),
      db.from('checkout_integrations').select('id,platform,use_commission_value').eq('workspace_id', workspaceId),
      overview ? { rows: [], warnings: [] as string[] } : this.readSales(workspaceId, since, until, timeZone).then((stored) => (query.liveSales
        ? this.wiapySales.merge(workspaceId, since, until, timeZone, stored, { statuses: ['approved', 'refunded', 'chargeback'], origins: 'fetch' })
        : { rows: stored, warnings: [] as string[] })),
      query.includeLastChange && hasChangeColumn(level)
        ? readCampaignLastChanges(db, workspaceId, level).catch(() => {
          warnings.push('Não foi possível carregar a última mudança das campanhas.');
          return null;
        }) : null,
    ]);
    if (connections.error || checkouts.error) throw new InternalServerErrorException('Não foi possível carregar as contas do painel.');
    const sales = merged.rows;
    warnings.push(...merged.warnings);

    const accounts = ((connections.data ?? []) as Connection[])
      .filter((connection) => !overview || overview.accountIds.has(canonical(connection.ad_account_id)));
    const [sessions, results] = await Promise.all([
      this.readSessions(storedIds(sales.map((sale) => sale.id))),
      Promise.all(accounts.map((connection) => this.loadAccount(connection, level, since, until, timeZone, basis !== 'rules', basis, ruleMetrics))),
    ]);
    for (const result of results) {
      if (result.error) warnings.push(`${result.connection.account_name || result.connection.ad_account_id}: ${result.error}`);
      if (result.notice) warnings.push(result.notice);
    }

    const needsUSD = accounts.some((a) => a.account_currency === 'USD')
      || sales.some((sale) => sale.currency?.toUpperCase() === 'USD');
    let quotes = new Map<string, number>();
    // A PTAX vem sempre: além de converter o gasto em dólar, ela alimenta o seletor de moeda da tela.
    try {
      quotes = await this.metaSpend.ptax(since, until);
    } catch {
      if (needsUSD) warnings.push('PTAX indisponível: gasto e faturamento em dólar ficam sem conversão.');
    }
    const exchangeRate = (currency: string, day: string) => {
      if (currency === 'BRL') return 1;
      return currency === 'USD' ? usdRateForDay(quotes, day) : null;
    };

    const hierarchy = this.mergeHierarchy(results);
    const attribution = attribute(sales, sessions, hierarchy, level);

    const rows: CampaignRow[] = [];
    for (const result of results) {
      const snapshot = result.snapshot;
      if (!snapshot) {
        if (level === 'account') rows.push(this.failedAccountRow(result.connection, attribution.byObject, checkouts.data ?? [], settings, exchangeRate, basis));
        continue;
      }
      const delivery = new Map(snapshot.delivery);
      const daily = snapshot.daily ? new Map(snapshot.daily) : null;
      const currency = snapshot.info.currency;
      const mediaTaxPercent = mediaTaxPercentFor({ accountId: snapshot.info.id, currency }, settings.mediaTaxRules);
      for (const object of snapshot.objects) {
        const objectDelivery = delivery.get(object.id) ?? EMPTY_DELIVERY;
        const lines = attribution.byObject.get(object.id);
        const hasDelivery = objectDelivery.impressions > 0 || objectDelivery.spendNative > 0;
        if (level !== 'account' && !query.includeIdle && object.status !== 'ACTIVE' && !hasDelivery && !lines?.length) continue;

        let spend: number | null = currency === 'BRL' ? objectDelivery.spendNative : 0;
        if (currency !== 'BRL') {
          for (const [day, value] of daily?.get(object.id) ?? []) {
            if (value === 0) continue;
            const rate = exchangeRate(currency, day);
            if (rate === null) { spend = null; break; }
            spend! += value * rate;
          }
          if (spend !== null && !daily && objectDelivery.spendNative > 0) spend = null;
        }
        const mediaTax = spend === null ? null : spend * mediaTaxPercent / 100;
        const revenue = revenueOf(lines, (checkouts.data ?? []) as FinanceCheckout[], settings, exchangeRate);
        rows.push({
          ...object,
          ...buildMetrics(objectDelivery, spend, mediaTax, revenue, basis),
          ...(lastChanges && { lastChange: lastChanges.get(object.id) ?? null }),
        });
      }
    }

    const filtered = this.filterRows(rows, query);
    const untracked = revenueOf(attribution.untracked, (checkouts.data ?? []) as FinanceCheckout[], settings, exchangeRate);
    return {
      level, since, until, currency: 'BRL' as const,
      usdBrl: usdBrlFor(quotes, since, until),
      rows: filtered,
      totals: sumMetrics(filtered, basis),
      untrackedSales: { count: untracked.sales, grossRevenue: untracked.grossRevenue === null ? null : roundMoney(untracked.grossRevenue) },
      accounts: results.map((r) => r.snapshot?.info ?? this.basicInfo(r.connection)),
      warnings,
      hierarchy,
      /** Contas que a Meta não devolveu (a regra registra isso no histórico). */
      accountErrors: results.filter((r) => r.error).map((r) => ({
        accountId: canonical(r.connection.ad_account_id),
        name: r.connection.account_name || r.connection.ad_account_id,
        message: r.error as string,
      })),
    };
  }

  /**
   * Acompanhamento de testes: campanha × dia (docs/features/26-tests). Mesmas
   * fontes de objects(): Insights por dia, PTAX do dia, regras de custo sobre
   * mídia e vendas do painel atribuídas pela UTM, separadas pelo dia do pedido.
   */
  async campaignDays(workspaceId: string, query: Pick<ObjectsQuery, 'days' | 'since' | 'until'>) {
    const timeZone = await this.timezones.get(workspaceId);
    const { since, until } = this.resolvePeriod(query, timeZone);
    const warnings: string[] = [];
    const db = this.supabase.getClient();
    const [connections, settings, checkouts, merged] = await Promise.all([
      db.from('facebook_connections').select('id,ad_account_id,account_name,account_currency,access_token')
        .eq('workspace_id', workspaceId).eq('is_active', true).order('created_at'),
      this.finance.readSettings(workspaceId),
      db.from('checkout_integrations').select('id,platform,use_commission_value').eq('workspace_id', workspaceId),
      // Como em Campanhas: com a Wiapy conectada, o período vem dela (na hora)
      // unido ao webhook. Só o banco deixava de fora as vendas que o webhook não gravou.
      this.readSales(workspaceId, since, until, timeZone, true).then((stored) =>
        this.wiapySales.merge(workspaceId, since, until, timeZone, stored, { statuses: ['approved', 'refunded', 'chargeback'], origins: 'fetch' })),
    ]);
    if (connections.error || checkouts.error) throw new InternalServerErrorException('Não foi possível carregar as contas do painel.');
    const accounts = (connections.data ?? []) as Connection[];
    const checkoutList = (checkouts.data ?? []) as FinanceCheckout[];
    const sales = merged.rows;
    warnings.push(...merged.warnings);

    const [sessions, results] = await Promise.all([
      this.readSessions(storedIds(sales.map((sale) => sale.id))),
      Promise.all(accounts.map((connection) => this.loadAccount(connection, 'campaign', since, until, timeZone, true, 'dashboard', [], true))),
    ]);
    for (const { connection, error, notice } of results) {
      if (notice) warnings.push(notice);
      if (error) warnings.push(`${connection.account_name || connection.ad_account_id}: ${error}`);
    }

    let quotes = new Map<string, number>();
    if (results.some((r) => (r.snapshot?.info.currency ?? r.connection.account_currency)?.toUpperCase() === 'USD') || sales.some((sale) => sale.currency?.toUpperCase() === 'USD')) {
      try {
        quotes = await this.metaSpend.ptax(since, until);
      } catch {
        warnings.push('PTAX indisponível: gasto e faturamento em dólar ficam sem conversão.');
      }
    }
    const missingRates = new Set<string>();
    const exchangeRate = (currency: string, day: string) => {
      const rate = currency === 'BRL' ? 1 : currency === 'USD' ? usdRateForDay(quotes, day) : null;
      if (rate === null) missingRates.add(currency);
      return rate;
    };

    const attribution = attribute(sales, sessions, this.mergeHierarchy(results), 'campaign');
    const byDay = (lines: AttributableSale[]) => {
      const orders = new Map<string, AttributableSale[]>();
      for (const line of lines) {
        const key = JSON.stringify([line.checkout_integration_id, line.order_external_id || line.external_id || line.id]);
        orders.set(key, [...(orders.get(key) ?? []), line]);
      }
      const days = new Map<string, AttributableSale[]>();
      for (const group of orders.values()) {
        const first = group.reduce((a, b) => (b.sold_at < a.sold_at ? b : a));
        // O dia do pedido segue o fuso do painel; o da Meta (date_start) já vem no fuso da conta.
        const day = dayInTimezone(new Date(first.sold_at), timeZone);
        days.set(day, [...(days.get(day) ?? []), ...group]);
      }
      return days;
    };

    const days: string[] = [];
    for (let day = since; day <= until; day = shiftDay(day, 1)) days.push(day);

    const rows: TestCampaignRow[] = [];
    results.forEach((result) => {
      const snapshot = result.snapshot;
      if (!snapshot) return;
      const delivery = new Map(snapshot.campaignDays?.map(([id, list]) => [id, new Map(list)]));
      const currency = snapshot.info.currency;
      const taxPercent = mediaTaxPercentFor({ accountId: snapshot.info.id, currency }, settings.mediaTaxRules);
      for (const object of snapshot.objects) {
        const objectDays = delivery.get(object.id) ?? new Map<string, DeliveryMetrics>();
        const salesDays = byDay(attribution.byObject.get(object.id) ?? []);
        if (object.status !== 'ACTIVE' && objectDays.size === 0 && salesDays.size === 0) continue;
        const cells: Record<string, TestCell> = {};
        const cellDays = new Set([...objectDays.keys(), ...salesDays.keys()]);
        for (const day of cellDays) {
          const d = objectDays.get(day) ?? EMPTY_DELIVERY;
          const rate = d.spendNative === 0 ? 1 : exchangeRate(currency, day);
          const spend = rate === null ? null : d.spendNative * rate;
          const mediaTax = spend === null ? null : spend * taxPercent / 100;
          const revenue = revenueOf(salesDays.get(day), checkoutList, settings, exchangeRate);
          const ads = spend === null ? null : roundMoney(spend);
          const iof = mediaTax === null ? null : roundMoney(mediaTax);
          const { profit } = dashboardFinance(revenue.netRevenue, revenue.salesTax, revenue.productCost, ads, iof);
          cells[day] = {
            spendNative: roundMoney(d.spendNative),
            spend: ads,
            mediaTax: iof,
            grossRevenue: revenue.grossRevenue === null ? null : roundMoney(revenue.grossRevenue),
            netRevenue: revenue.netRevenue === null ? null : roundMoney(revenue.netRevenue),
            salesTax: revenue.salesTax === null ? null : roundMoney(revenue.salesTax),
            profit: profit === null ? null : roundMoney(profit),
            sales: revenue.sales,
            impressions: d.impressions,
            clicks: d.clicks,
            landingPageViews: d.landingPageViews,
            initiateCheckouts: d.initiateCheckouts,
          };
        }
        rows.push({ ...object, accountName: snapshot.info.name, byDay: cells });
      }
    });

    const untrackedByDay: Record<string, number> = {};
    for (const [day, lines] of byDay(attribution.untracked)) {
      untrackedByDay[day] = revenueOf(lines, checkoutList, settings, exchangeRate).sales;
    }
    if (missingRates.size && !warnings.some((warning) => warning.startsWith('PTAX indisponível'))) {
      warnings.push(`Cotação indisponível para valores em ${[...missingRates].join(', ')}.`);
    }
    return {
      since, until, days, currency: 'BRL' as const, rows,
      untrackedSales: { count: Object.values(untrackedByDay).reduce((a, b) => a + b, 0), byDay: untrackedByDay },
      accounts: results.map((r) => r.snapshot?.info ?? this.basicInfo(r.connection)),
      warnings,
    };
  }

  /**
   * Última mudança de status e orçamento por campanha, do log de atividades da
   * Meta (14 dias, cache de 10 min). Ação do System User aparece como "dash.zip".
   */
  async recentChanges(workspaceId: string) {
    const db = this.supabase.getClient();
    const { data, error } = await db.from('facebook_connections').select('id,ad_account_id,account_name,account_currency,access_token')
      .eq('workspace_id', workspaceId).eq('is_active', true);
    if (error) throw new InternalServerErrorException('Não foi possível carregar as contas do painel.');
    const timeZone = await this.timezones.get(workspaceId);
    const today = dayInTimezone(new Date(), timeZone);
    const since = shiftDay(today, -13);
    const warnings: string[] = [];
    const changes: Record<string, CampaignChange[]> = {};
    await Promise.all(((data ?? []) as Connection[]).map(async (connection) => {
      const name = connection.account_name || connection.ad_account_id;
      const result = await this.loadAccount(connection, 'campaign', since, today, timeZone);
      if (!result.snapshot) { warnings.push(`${name}: ${result.error}`); return; }
      const key = `campaigns:${connection.id}:activities:${Math.floor(Date.now() / 600_000)}`;
      let events = this.cache.get<ActivityEvent[]>(key);
      if (!events) {
        try {
          events = await this.graph.getAll<ActivityEvent>(`${canonical(connection.ad_account_id)}/activities`, this.encryption.decryptIfNeeded(connection.access_token), {
            fields: 'event_type,translated_event_type,event_time,object_id,object_name,object_type,extra_data,actor_name',
            since: String(Math.floor(dayStartUtc(since, timeZone).getTime() / 1000)),
          }, 10);
          events = events.filter((event) => /budget|run_status/i.test(event.event_type ?? ''));
          this.cache.set(key, events, 10 * 60_000);
        } catch (err) {
          warnings.push(`${name}: ${err instanceof MetaGraphError ? err.message : 'falha ao ler o log de atividades.'}`);
          return;
        }
      }
      const hierarchy = result.snapshot.hierarchy;
      const campaignIds = new Set([...hierarchy.campaigns, ...result.snapshot.objects.map((o) => o.id)]);
      const byAdset = new Map(hierarchy.adsets.map(([id, v]) => [id, v.campaignId]));
      const byAd = new Map(hierarchy.ads.map(([id, v]) => [id, v.campaignId]));
      for (const change of parseActivities(events, campaignIds, byAdset, byAd)) {
        (changes[change.campaignId] ??= []).push(change);
      }
    }));
    for (const list of Object.values(changes)) list.sort((a, b) => b.at.localeCompare(a.at));
    return { since, until: today, changes, warnings };
  }

  /** Limpa o cache das contas depois de uma ação, para a tela ler o estado novo. */
  invalidate(connectionId: string) {
    this.cache.invalidate(`campaign-base:${connectionId}`);
    this.baseInflight.delete(`campaign-base:${connectionId}`);
    for (const scope of ['campaigns', 'campaigns-rules-light', 'campaigns-matrix']) {
      const prefix = `${scope}:${connectionId}:`;
      this.cache.invalidateByPrefix(prefix);
      for (const key of this.inflight.keys()) if (key.startsWith(prefix)) this.inflight.delete(key);
    }
  }

  /** Vínculo observado na listagem da própria conta. */
  isListed(accountId: string, level: Level, objectId: string) {
    return this.cache.get<Set<string>>(`campaign-owner:${canonical(accountId)}:${level}`)?.has(objectId) ?? false;
  }

  recordAction(connectionId: string, level: Level, objectId: string,
    row: Partial<Pick<ObjectMeta, 'status' | 'effectiveStatus' | 'dailyBudget' | 'lifetimeBudget'>>,
  ) {
    this.invalidate(connectionId);
    const scopes = level === 'campaign' ? ['campaigns-stale', 'campaigns-matrix-stale'] : ['campaigns-stale'];
    for (const scope of scopes) this.cache.updateByPrefix<{ snapshot: AccountSnapshot; at: number }>(`${scope}:${connectionId}:${level}:`, (cached) => ({
      ...cached,
      snapshot: {
        ...cached.snapshot,
        objects: cached.snapshot.objects.map((object) => object.id === objectId ? { ...object, ...row } : object),
      },
    }));
  }

  private filterRows(rows: CampaignRow[], query: ObjectsQuery) {
    const parents = query.parentIds?.length ? new Set(query.parentIds) : null;
    const statuses = query.status?.length ? new Set(query.status) : null;
    const text = query.q?.trim().toLowerCase();
    return rows.filter((row) => {
      if (parents && ![row.accountId, row.campaignId, row.adsetId, row.accountId.slice(4)].some((id) => id && parents.has(id))) return false;
      if (statuses && !(row.status && statuses.has(row.status))) return false;
      if (text && !row.name.toLowerCase().includes(text)) return false;
      return true;
    });
  }

  private failedAccountRow(
    connection: Connection, byObject: Map<string, AttributableSale[]>, checkouts: FinanceCheckout[],
    settings: FinanceSettings, exchangeRate: (currency: string, day: string) => number | null, basis: PerformanceBasis,
  ): CampaignRow {
    const id = canonical(connection.ad_account_id);
    const revenue = revenueOf(byObject.get(id), checkouts, settings, exchangeRate);
    return {
      id, level: 'account', name: connection.account_name || id, parentId: null, accountId: id,
      campaignId: null, adsetId: null, accountCurrency: connection.account_currency || '—',
      status: null, effectiveStatus: null, dailyBudget: null, lifetimeBudget: null, budgetLevel: null, createdTime: null,
      ...buildMetrics(null, null, null, revenue, basis),
    };
  }

  private basicInfo(connection: Connection): AccountInfo {
    return {
      id: canonical(connection.ad_account_id), connectionId: connection.id,
      name: connection.account_name || connection.ad_account_id, currency: connection.account_currency || '—',
      accountStatus: null, cycleSpend: null, totalSpend: null, spendCap: null,
    };
  }

  private mergeHierarchy(results: AccountResult[]): Hierarchy {
    const hierarchy: Hierarchy = { ads: new Map(), adsets: new Map(), campaigns: new Map() };
    for (const { snapshot } of results) {
      if (!snapshot) continue;
      const accountId = snapshot.info.id;
      for (const id of snapshot.hierarchy.campaigns) hierarchy.campaigns.set(id, { accountId });
      for (const [id, value] of snapshot.hierarchy.adsets) hierarchy.adsets.set(id, { ...value, accountId });
      for (const [id, value] of snapshot.hierarchy.ads) hierarchy.ads.set(id, { ...value, accountId });
    }
    return hierarchy;
  }

  /**
   * Uma conta num nível e período. Pedidos iguais ao mesmo tempo (tela e regra,
   * duas abas) dividem a mesma consulta. Se a Meta limitar as chamadas, as telas
   * recebem os últimos números com aviso; a regra (`allowStale` falso) não age
   * sobre número velho e registra o erro.
   */
  private async loadAccount(
    connection: Connection, level: Level, since: string, until: string, timeZone: string,
    allowStale = true, basis: PerformanceBasis = 'dashboard', ruleMetrics: readonly string[] = [], matrix = false,
  ): Promise<AccountResult> {
    const today = dayInTimezone(new Date(), timeZone);
    // A leitura rápida de regras não contém reach/frequency; nunca reutilizar
    // esse snapshot na tela de Campanhas, que precisa das métricas agregadas.
    const cacheScope = matrix ? 'campaigns-matrix' : usesLightRulesRead(basis, ruleMetrics) ? 'campaigns-rules-light' : 'campaigns';
    const key = `${cacheScope}:${connection.id}:${level}:${since}:${until}`;
    const staleKey = `${cacheScope}-stale:${connection.id}:${level}:${since}:${until}`;
    const cached = this.cache.get<AccountSnapshot>(key);
    if (cached) return { connection, snapshot: cached, error: null };
    let pending = this.inflight.get(key);
    if (!pending) {
      const request = this.fetchAccount(connection, level, since, until, basis, ruleMetrics, matrix).then((snapshot) => {
        if (this.inflight.get(key) === request) {
          this.cache.set(key, snapshot, until >= today ? CACHE_RECENT_MS : CACHE_CLOSED_MS);
          this.cache.set(staleKey, { snapshot, at: Date.now() }, STALE_MS);
        }
        return snapshot;
      }).finally(() => {
        if (this.inflight.get(key) === request) this.inflight.delete(key);
      });
      this.inflight.set(key, request);
      pending = request;
    }
    try {
      return { connection, snapshot: await pending, error: null };
    } catch (error) {
      const message = error instanceof MetaGraphError ? error.message : 'falha ao consultar a Meta.';
      const stale = allowStale && error instanceof MetaGraphError && error.code === 'RATE_LIMITED'
        ? this.cache.get<{ snapshot: AccountSnapshot; at: number }>(staleKey) : null;
      if (stale) {
        const at = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(stale.at));
        const name = connection.account_name || connection.ad_account_id;
        return { connection, snapshot: stale.snapshot, error: null, notice: `${name}: a Meta limitou as chamadas; mostrando os números das ${at}.` };
      }
      return { connection, snapshot: null, error: message };
    }
  }

  private async fetchAccount(
    connection: Connection, level: Level, since: string, until: string,
    basis: PerformanceBasis = 'dashboard', ruleMetrics: readonly string[] = [], matrix = false,
  ): Promise<AccountSnapshot> {
    const token = this.encryption.decryptIfNeeded(connection.access_token);
    const accountId = canonical(connection.ad_account_id);
    const timeRange = JSON.stringify({ since, until });
    // Na avaliação rápida, contas USD pedem Insights por dia para converter cada
    // gasto pela PTAX correta. Alcance/frequência em janelas de vários dias
    // precisam do agregado nativo, então essas regras usam a rota completa.
    const lightRulesRead = usesLightRulesRead(basis, ruleMetrics);
    const dailyRuleRead = lightRulesRead && connection.account_currency?.toUpperCase() !== 'BRL';

    const baseCall = this.loadAccountBase(connection, accountId, token);
    const adsCall = level === 'ad'
      ? this.graph.getAll<ListedObject>(`${accountId}/ads`, token, {
        fields: 'id,name,status,effective_status,adset_id,campaign_id,created_time', filtering: statusFilter(LIVE_STATUSES.ads),
      })
      : Promise.resolve([] as ListedObject[]);
    const insightsCall = this.graph.getAll<Insight>(`${accountId}/insights`, token, {
      level, fields: `${ID_FIELDS[level]},${METRIC_FIELDS}${(dailyRuleRead || matrix) ? ',date_start' : ''}`,
      time_range: timeRange, ...((dailyRuleRead || matrix) ? { time_increment: '1' } : {}),
    }, matrix ? 60 : dailyRuleRead ? 40 : undefined);
    // Mapa anúncio → conjunto → campanha de quem entregou no período (para atribuir a venda pelo anúncio).
    const adMapCall = level === 'ad'
      ? Promise.resolve(null)
      : lightRulesRead
        ? this.graph.getAll<ListedObject>(`${accountId}/ads`, token, {
          fields: 'id,adset_id,campaign_id',
        })
        : this.graph.getAll<Insight>(`${accountId}/insights`, token, {
          level: 'ad', fields: 'ad_id,adset_id,campaign_id,campaign_name,adset_name', time_range: timeRange,
        });

    const [{ info, campaigns, adsets }, ads, insights, adMap] = await Promise.all([
      baseCall, adsCall, insightsCall, adMapCall,
    ]);
    const currency = info.currency;
    const daily = matrix || currency === 'BRL' ? null : dailyRuleRead
      ? this.dailySpendFromInsights(insights, level, accountId)
      : await this.dailySpend(accountId, token, level, timeRange);


    const campaignBudget = new Map(campaigns.map((c) => [c.id, !!(Number(c.daily_budget) || Number(c.lifetime_budget))]));
    const adsetById = new Map(adsets.map((a) => [a.id, a]));
    const budgetLevelFor = (campaignId: string | null) =>
      campaignId === null ? null : campaignBudget.get(campaignId) ? 'campaign' as const : 'adset' as const;

    const hierarchy: AccountSnapshot['hierarchy'] = { ads: [], adsets: [], campaigns: [] };
    const seenCampaigns = new Set<string>();
    const seenAdsets = new Map<string, string>();
    const seenAds = new Map<string, { adsetId: string; campaignId: string }>();
    for (const c of campaigns) seenCampaigns.add(c.id);
    for (const a of adsets) if (a.campaign_id) seenAdsets.set(a.id, a.campaign_id);
    for (const ad of ads) if (ad.adset_id && ad.campaign_id) seenAds.set(ad.id, { adsetId: ad.adset_id, campaignId: ad.campaign_id });
    for (const row of [...insights, ...(adMap ?? [])]) {
      if (row.campaign_id) seenCampaigns.add(row.campaign_id);
      if (row.adset_id && row.campaign_id) seenAdsets.set(row.adset_id, row.campaign_id);
      const adId = ('ad_id' in row ? row.ad_id : undefined) ?? ('id' in row ? row.id : undefined);
      if (adId && row.adset_id && row.campaign_id) seenAds.set(adId, { adsetId: row.adset_id, campaignId: row.campaign_id });
    }
    hierarchy.campaigns = [...seenCampaigns];
    hierarchy.adsets = [...seenAdsets].map(([id, campaignId]) => [id, { campaignId }]);
    hierarchy.ads = [...seenAds];

    const deliveryById = new Map<string, DeliveryMetrics>();
    const insightId = (row: Insight) =>
      level === 'account' ? accountId : level === 'campaign' ? row.campaign_id : level === 'adset' ? row.adset_id : row.ad_id;
    for (const row of insights) {
      const id = insightId(row);
      if (!id) continue;
      const next = deliveryFromInsight(row);
      const prev = deliveryById.get(id);
      deliveryById.set(id, dailyRuleRead && prev ? addDailyDelivery(prev, next) : next);
    }
    const delivery: [string, DeliveryMetrics][] = [...deliveryById];

    const objects: ObjectMeta[] = [];
    const objectBase = { accountId, accountCurrency: currency };
    if (level === 'account') {
      objects.push({
        ...objectBase, id: accountId, level, name: info.name, parentId: null, campaignId: null, adsetId: null,
        status: info.accountStatus, effectiveStatus: info.accountStatus,
        dailyBudget: null, lifetimeBudget: null, budgetLevel: null, createdTime: null,
      });
    } else {
      const listed: ListedObject[] = level === 'campaign' ? campaigns : level === 'adset' ? adsets : ads;
      this.cache.set(`campaign-owner:${accountId}:${level}`, new Set(listed.map((item) => item.id)), CACHE_CLOSED_MS);
      const byId = new Map<string, ObjectMeta>();
      for (const item of listed) {
        const campaignId = level === 'campaign' ? item.id : item.campaign_id ?? null;
        const adsetId = level === 'ad' ? item.adset_id ?? null : level === 'adset' ? item.id : null;
        const budgetLevel = budgetLevelFor(campaignId);
        const ownsBudget = level === 'campaign' ? budgetLevel === 'campaign' : level === 'adset' ? budgetLevel === 'adset' : false;
        byId.set(item.id, {
          ...objectBase, id: item.id, level, name: item.name || item.id,
          parentId: level === 'campaign' ? accountId : level === 'adset' ? campaignId : adsetId,
          campaignId, adsetId,
          status: item.status ?? null, effectiveStatus: item.effective_status ?? null,
          dailyBudget: ownsBudget ? fromMinor(item.daily_budget) : null,
          lifetimeBudget: ownsBudget ? fromMinor(item.lifetime_budget) : null,
          budgetLevel,
          createdTime: item.created_time ?? null,
        });
      }
      // Objetos que entregaram no período mas não estão na lista (arquivados ou excluídos).
      for (const row of matrix ? [...insights, ...(adMap ?? []) as Insight[]] : insights) {
        const id = insightId(row);
        if (!id || byId.has(id)) continue;
        const campaignId = row.campaign_id ?? null;
        const adsetId = level === 'ad' ? row.adset_id ?? null : level === 'adset' ? id : null;
        const name = level === 'campaign' ? row.campaign_name : level === 'adset' ? row.adset_name : row.ad_name;
        byId.set(id, {
          ...objectBase, id, level, name: name || id,
          parentId: level === 'campaign' ? accountId : level === 'adset' ? campaignId : adsetId,
          campaignId, adsetId, status: null, effectiveStatus: null,
          dailyBudget: null, lifetimeBudget: null, budgetLevel: budgetLevelFor(campaignId), createdTime: null,
        });
      }
      // Conjunto sem campanha conhecida ainda aparece com o nível de orçamento certo.
      for (const meta of byId.values()) {
        if (level === 'ad' && meta.adsetId && !meta.campaignId) meta.campaignId = adsetById.get(meta.adsetId)?.campaign_id ?? null;
      }
      objects.push(...byId.values());
    }

    const campaignDays = new Map<string, Map<string, DeliveryMetrics>>();
    if (matrix) {
      for (const row of insights) {
        const day = row.date_start;
        const spend = Number(row.spend);
        if (!row.campaign_id || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < since || day > until
          || typeof row.spend !== 'string' || !row.spend.trim() || !Number.isFinite(spend) || spend < 0) {
          throw new MetaGraphError('META_UNAVAILABLE', 'A Meta retornou uma linha inválida de campanha por dia.');
        }
        const days = campaignDays.get(row.campaign_id) ?? new Map<string, DeliveryMetrics>();
        if (days.has(day)) throw new MetaGraphError('META_UNAVAILABLE', 'A Meta retornou uma campanha duplicada no mesmo dia.');
        days.set(day, deliveryFromInsight(row));
        campaignDays.set(row.campaign_id, days);
      }
    }
    return {
      info, objects, delivery, daily, hierarchy,
      ...(matrix && { campaignDays: [...campaignDays].map(([id, days]): [string, [string, DeliveryMetrics][]] => [id, [...days]]) }),
    };
  }

  private loadAccountBase(connection: Connection, accountId: string, token: string): AccountBase | Promise<AccountBase> {
    const key = `campaign-base:${connection.id}`;
    const cached = this.cache.get<AccountBase>(key);
    if (cached) return cached;
    const pending = this.baseInflight.get(key);
    if (pending) return pending;

    const request = this.fetchAccountBase(connection, accountId, token).then((result) => {
      if (this.baseInflight.get(key) === request) this.cache.set(key, result, CACHE_RECENT_MS);
      return result;
    }).finally(() => {
      if (this.baseInflight.get(key) === request) this.baseInflight.delete(key);
    });
    this.baseInflight.set(key, request);
    return request;
  }

  private async fetchAccountBase(connection: Connection, accountId: string, token: string): Promise<AccountBase> {
    const [account, campaigns, adsets] = await Promise.all([
      this.graph.get<{
        name: string; currency: string; account_status?: number; amount_spent?: string; balance?: string; spend_cap?: string;
      }>(accountId, token, { fields: 'name,currency,account_status,amount_spent,balance,spend_cap' }),
      this.graph.getAll<ListedObject>(`${accountId}/campaigns`, token, {
        fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,created_time',
        filtering: statusFilter(LIVE_STATUSES.campaigns),
      }),
      this.graph.getAll<ListedObject>(`${accountId}/adsets`, token, {
        fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,campaign_id,created_time',
        filtering: statusFilter(LIVE_STATUSES.adsets),
      }),
    ]);
    return {
      info: {
        id: accountId, connectionId: connection.id, name: account.name || accountId, currency: account.currency,
        accountStatus: accountStatusName(account.account_status ?? null),
        cycleSpend: fromMinor(account.balance), totalSpend: fromMinor(account.amount_spent),
        spendCap: account.spend_cap && Number(account.spend_cap) > 0 ? fromMinor(account.spend_cap) : null,
      },
      campaigns,
      adsets,
    };
  }

  /** Gasto por objeto e dia, para converter pela PTAX do dia. */
  private async dailySpend(accountId: string, token: string, level: Level, timeRange: string) {
    const idField = level === 'account' ? 'account_id' : `${level}_id`;
    const rows = await this.graph.getAll<Insight>(`${accountId}/insights`, token, {
      level, fields: `${idField},spend,date_start`, time_range: timeRange, time_increment: '1',
    }, 40);
    return this.dailySpendFromInsights(rows, level, accountId);
  }

  /** Extrai o gasto diário, inclusive quando já veio na consulta de Insights das regras. */
  private dailySpendFromInsights(rows: Insight[], level: Level, accountId: string) {
    const byObject = new Map<string, [string, number][]>();
    for (const row of rows) {
      const id = level === 'account' ? accountId : (row as Record<string, string | undefined>)[`${level}_id`];
      const spend = Number(row.spend);
      if (!id || !row.date_start || !Number.isFinite(spend)) continue;
      const list = byObject.get(id) ?? [];
      list.push([row.date_start, spend]);
      byObject.set(id, list);
    }
    return [...byObject];
  }

  private async readSales(workspaceId: string, since: string, until: string, timeZone: string, includeUnpaid = false): Promise<AttributableSale[]> {
    const db = this.supabase.getClient();
    const { from, to } = dayRangeUtc(since, until, timeZone);
    const sales: AttributableSale[] = [];
    const size = 500;
    const maxRows = 25_000;
    for (let offset = 0; offset <= maxRows; offset += size) {
      const query = db.from('sales')
        .select('id,external_id,order_external_id,checkout_integration_id,amount,currency,status,sold_at,metadata,payment_method,product_name,utm_campaign,utm_medium,utm_content,ad_id')
        .eq('workspace_id', workspaceId);
      if (!includeUnpaid) query.in('status', ['approved', 'refunded', 'chargeback']);
      const { data, error } = await query.gte('sold_at', from).lt('sold_at', to)
        .order('sold_at', { ascending: true }).order('id', { ascending: true })
        .range(offset, offset + size - 1);
      if (error) throw new InternalServerErrorException('Não foi possível ler as vendas.');
      sales.push(...((data ?? []) as AttributableSale[]));
      if (sales.length > maxRows) break;
      if ((data ?? []).length < size) return sales;
    }
    throw new InternalServerErrorException('Há vendas demais neste período. Selecione um intervalo menor.');
  }

  /**
   * UTMs da chegada de cada venda casada. A busca é por sale_id, sem filtrar o
   * painel: sessões antigas podem ter ficado em painéis legados redirecionados.
   */
  private async readSessions(saleIds: string[]): Promise<Map<string, UtmSource>> {
    const result = new Map<string, UtmSource>();
    const db = this.supabase.getClient();
    for (let index = 0; index < saleIds.length; index += 200) {
      const chunk = saleIds.slice(index, index + 200);
      const { data, error } = await db.from('tracking_sessions')
        .select('sale_id,utm_campaign,utm_medium,utm_content,ad_id').in('sale_id', chunk);
      if (error) throw new InternalServerErrorException('Não foi possível ler as sessões das vendas.');
      for (const row of data ?? []) if (row.sale_id) result.set(row.sale_id, row);
    }
    return result;
  }
}

/**
 * Câmbio para o seletor de moeda da tela: a média da PTAX nos dias do período (para converter
 * métricas já somadas em BRL) e a do último dia (para orçamentos, que valem daqui pra frente).
 */
export function usdBrlFor(quotes: Map<string, number>, since: string, until: string) {
  const rates: number[] = [];
  for (let day = since; day <= until; day = shiftDay(day, 1)) {
    const rate = usdRateForDay(quotes, day);
    if (rate !== null) rates.push(rate);
  }
  const latest = usdRateForDay(quotes, until);
  return {
    period: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10000) / 10000 : latest,
    latest,
  };
}
