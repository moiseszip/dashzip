import { BadRequestException, Controller, ForbiddenException, Get, InternalServerErrorException, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { AuthGuard } from '../../common/guards/auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SupabaseService } from '../../shared/services/supabase.service';
import { WorkspaceTimezoneService } from '../../shared/services/workspace-timezone.service';
import { DEFAULT_TIMEZONE, dayInTimezone } from '../../shared/helpers/timezone';
import { DebugService } from '../debug/debug.service';
import { FinanceService } from '../finance/finance.service';
import { FinanceCheckout, FinanceSale, roundMoney, salesTotals, sumKnown, usdRateForDay } from '../finance/finance-totals';
import { MetaSpendService } from '../finance/meta-spend.service';
import {
  buildOrders,
  dayRangeBounds,
  periodStart,
  PurchaseRow,
  SaleOrder,
  SaleRow,
  SALES_PERIODS,
  SalesPeriod,
  SalesSummary,
  summarize,
} from './sales-list';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { JourneyService } from './journey.service';
import { storedIds } from '../wiapy/wiapy-sales';
import { WiapySalesService } from '../wiapy/wiapy-sales.service';

/** Linhas lidas por consulta. Passando disso, a aba avisa que cortou. */
const MAX_ROWS = 2000;
/** sale_id por consulta do capi_events: a lista vai na URL do PostgREST. */
const IDS_PER_QUERY = 150;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

class SalesQueryDto {
  @IsUUID()
  workspace_id!: string;

  @IsOptional()
  @IsIn(SALES_PERIODS as unknown as string[])
  period?: SalesPeriod;

  /** Intervalo do seletor de datas, em dias do fuso do painel. Tem prioridade sobre `period`. */
  @IsOptional() @Matches(DAY)
  since?: string;

  @IsOptional() @Matches(DAY)
  until?: string;
}

class PurchaseQueryDto {
  @IsUUID()
  workspace_id!: string;

  /** Ids das linhas do pedido, separados por vírgula (até 20). */
  @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,19}$/i)
  sale_ids!: string;
}

class SalesDateRangeDto {
  @Matches(DAY)
  since!: string;

  @Matches(DAY)
  until!: string;
}

class JourneysQueryDto extends SalesDateRangeDto {
  @IsUUID()
  workspace_id!: string;
}

class OverviewSalesQueryDto extends SalesDateRangeDto {
  @IsOptional() @IsUUID() panel?: string;
  @IsOptional() @Matches(/^[1-9]\d{0,3}$/) page?: string;
  @IsOptional() @IsIn(['all', 'approved', 'pending', 'refunded']) status?: string;
  @IsOptional() @IsString() @MaxLength(150) search?: string;
}

const OVERVIEW_PAGE_SIZE = 50;
type SalesPeriodQuery = Omit<SalesQueryDto, 'workspace_id'>;

/** A aba "Vendas": os pedidos que chegaram pelos webhooks dos checkouts. */
@Controller('sales')
@UseGuards(AuthGuard)
export class SalesController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly debug: DebugService,
    private readonly finance: FinanceService,
    private readonly metaSpend: MetaSpendService,
    private readonly timezones: WorkspaceTimezoneService,
    private readonly wiapySales: WiapySalesService,
    private readonly journeys: JourneyService,
    private readonly workspaces: WorkspacesService,
  ) {}

  @Get()
  async list(
    @CurrentUser('id') userId: string,
    @Query() q: SalesQueryDto,
  ): Promise<{ summary: SalesSummary; orders: SaleOrder[]; truncated: boolean; source?: 'wiapy' | 'webhook'; warnings?: string[] }> {
    await this.debug.assertOwner(userId, q.workspace_id);
    const timeZone = await this.timezones.get(q.workspace_id);
    const panel = await this.readPanel(q.workspace_id, q, timeZone);
    return { ...panel.response, summary: summarize(panel.response.orders, panel.netRevenue) };
  }

  @Get('all')
  async overview(@CurrentUser('id') userId: string, @Query() q: OverviewSalesQueryDto) {
    const timeZone = DEFAULT_TIMEZONE;
    if (!dayRangeBounds(q.since, q.until, timeZone)) throw new BadRequestException('Escolha um intervalo válido de até 92 dias.');
    const panels = (await this.workspaces.list(userId) ?? []).filter(({ id }) => !q.panel || q.panel === id);
    if (q.panel && !panels.length) throw new ForbiddenException('Painel indisponível para este usuário.');
    const parts = await Promise.all(panels.map(({ id }) => this.readPanel(id, q, timeZone, true)));
    const amounts = new Map<SaleOrder, number | null>();
    const orders = parts.flatMap(({ response, amountOf }, index) => response.orders.map((order) => {
      const item = { ...order, workspaceId: panels[index].id, workspaceName: panels[index].name };
      amounts.set(item, amountOf(order));
      return item;
    }));
    const net = sumKnown(parts.map((p) => p.netRevenue));
    const summary = summarize(orders, net === null ? null : roundMoney(net), (o) => amounts.get(o) ?? null);
    summary.currency = 'BRL';
    const warnings = parts.flatMap(({ response }, index) => response.warnings.map((warning) => `${panels[index].name}: ${warning}`));
    if (summary.netRevenue === null || summary.revenue === null || summary.pendingAmount === null) {
      warnings.push('Alguns valores em reais estão indisponíveis por falta de cotação ou dados do checkout.');
    }

    const term = q.search?.trim().toLowerCase() ?? '';
    const filtered = orders.filter((order) => {
      const statusMatches = !q.status || q.status === 'all' || order.status === q.status
        || (q.status === 'refunded' && order.status === 'chargeback');
      return statusMatches && (!term || [
        order.customer.name, order.customer.email, order.customer.phone, order.orderId, ...order.products.map((product) => product.name),
      ].some((value) => value?.toLowerCase().includes(term)));
    });
    filtered.sort((a, b) => b.soldAt.localeCompare(a.soldAt) || a.workspaceId.localeCompare(b.workspaceId) || a.id.localeCompare(b.id));
    const pageCount = Math.max(1, Math.ceil(filtered.length / OVERVIEW_PAGE_SIZE));
    const page = Math.min(Number(q.page ?? 1), pageCount);
    const offset = (page - 1) * OVERVIEW_PAGE_SIZE;
    return {
      summary, warnings, page, pageCount,
      orders: filtered.slice(offset, offset + OVERVIEW_PAGE_SIZE),
      truncated: false,
      source: parts.some(({ response }) => response.source === 'wiapy') ? 'wiapy' : 'webhook',
    };
  }

  private async readPanel(workspaceId: string, q: SalesPeriodQuery, timeZone: string, overview = false) {
    const client = this.supabase.getClient();
    let query = client
      .from('sales')
      .select(
        'id, external_id, order_external_id, amount, currency, status, payment_method, product_name, is_order_bump, customer_name, customer_email, customer_phone, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ad_id, session_id, visitor_id, match_method, checkout_integration_id, sold_at, metadata',
      )
      .eq('workspace_id', workspaceId);
    // Dias do período (para a Wiapy) e o início exato (o período rápido conta N×24 h).
    let days: { since: string; until: string; from: string | null };
    if (q.since || q.until) {
      const bounds = q.since && q.until ? dayRangeBounds(q.since, q.until, timeZone) : null;
      if (!bounds) throw new BadRequestException('Escolha um intervalo válido de até 92 dias.');
      query = query.gte('sold_at', bounds.from).lt('sold_at', bounds.to);
      days = { since: q.since!, until: q.until!, from: null };
    } else {
      const start = periodStart(q.period ?? '7', Date.now(), timeZone);
      query = query.gte('sold_at', start);
      days = { since: dayInTimezone(new Date(start), timeZone), until: dayInTimezone(new Date(), timeZone), from: start };
    }

    const ordered = query.order('sold_at', { ascending: false }).order('id', { ascending: false });
    const readRows = async (): Promise<SaleRow[]> => {
      if (!overview) {
        const { data, error } = await ordered.limit(MAX_ROWS);
        if (error) throw new InternalServerErrorException('Não foi possível ler as vendas.');
        return (data ?? []) as SaleRow[];
      }
      const rows: SaleRow[] = [];
      const size = 500;
      for (let offset = 0; offset <= 25_000; offset += size) {
        const { data, error } = await ordered.range(offset, offset + size - 1);
        if (error) throw new InternalServerErrorException('Não foi possível ler as vendas.');
        rows.push(...((data ?? []) as SaleRow[]));
        if ((data ?? []).length < size) return rows;
      }
      throw new BadRequestException('Há vendas demais neste período. Selecione um intervalo menor.');
    };
    const [stored, integrations, settings] = await Promise.all([
      readRows(),
      client.from('checkout_integrations').select('id, platform, use_commission_value').eq('workspace_id', workspaceId),
      // Sem as regras de taxa o faturamento líquido fica vazio, mas a lista continua.
      this.finance.readSettings(workspaceId).catch(() => null),
    ]);
    if (overview && integrations.error) throw new InternalServerErrorException('Não foi possível ler os checkouts.');

    const live = await this.wiapySales.merge(workspaceId, days.since, days.until, timeZone, stored, { origins: 'cached' });
    const rows = live.rows
      .filter((r) => !days.from || r.sold_at >= days.from)
      .sort((a, b) => (a.sold_at < b.sold_at ? 1 : a.sold_at > b.sold_at ? -1 : 0));
    const checkouts = (integrations.data ?? []) as FinanceCheckout[];
    const platforms = new Map<string, string>(checkouts.map((i) => [i.id, i.platform]));

    const ids = storedIds(rows.map((r) => r.id));
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_QUERY) chunks.push(ids.slice(i, i + IDS_PER_QUERY));
    const touches = this.journeys.adTouches(workspaceId, rows);
    const purchases: PurchaseRow[] = [];
    for (let index = 0; index < chunks.length; index += 8) {
      const results = await Promise.all(chunks.slice(index, index + 8).map((chunk) =>
        client
          .from('capi_events')
          .select('sale_id, status, error')
          .eq('workspace_id', workspaceId)
          .eq('event_name', 'Purchase')
          .in('sale_id', chunk),
      ));
      // Sem o status do Purchase a lista ainda serve.
      purchases.push(...results.flatMap((r) => (r.data ?? []) as PurchaseRow[]));
    }

    const orders = buildOrders(rows, purchases, platforms, await touches, overview);
    const exchangeRate = await this.exchangeRate(rows, days.since, days.until);
    const netRevenue = settings
      ? salesTotals(rows as FinanceSale[], checkouts, settings, exchangeRate, timeZone).checkoutNetBRL
      : null;
    const rowsById = new Map(overview ? rows.map((row) => [row.id, row] as const) : []);
    const amountOf = (order: SaleOrder) => {
      const lines = order.lineIds.map((id) => rowsById.get(id)!);
      if (order.status === 'approved' && settings) {
        return salesTotals(lines as FinanceSale[], checkouts, settings, exchangeRate, timeZone).grossBRL;
      }
      if (order.status === 'approved') return null;
      const day = dayInTimezone(new Date(order.soldAt), timeZone);
      return sumKnown(lines.map((line) => {
        const rate = exchangeRate(line.currency?.toUpperCase() || 'BRL', day);
        return rate === null ? null : Number(line.amount) * rate;
      }));
    };
    return {
      response: {
        orders, truncated: !overview && stored.length >= MAX_ROWS, source: live.source, warnings: live.warnings,
      },
      netRevenue,
      amountOf,
    };
  }

  /** O caminho até a compra de um pedido. Só busca com o detalhe aberto. */
  @Get('journey')
  async journey(@CurrentUser('id') userId: string, @Query() q: PurchaseQueryDto) {
    await this.debug.assertOwner(userId, q.workspace_id);
    return this.journeys.path(q.workspace_id, q.sale_ids.split(','));
  }

  /** A aba Jornada do cliente: contribuição de cada anúncio e o caminho dos compradores do período. */
  @Get('journeys')
  async journeyOverview(@CurrentUser('id') userId: string, @Query() q: JourneysQueryDto) {
    await this.debug.assertOwner(userId, q.workspace_id);
    const bounds = dayRangeBounds(q.since, q.until, await this.timezones.get(q.workspace_id));
    if (!bounds) throw new BadRequestException('Escolha um intervalo válido de até 92 dias.');
    return this.journeys.overview(q.workspace_id, bounds.from, bounds.to);
  }

  private async exchangeRate(rows: SaleRow[], since: string, until: string) {
    const quotes = rows.some((row) => row.currency?.toUpperCase() === 'USD')
      ? await this.metaSpend.ptax(since, until).catch(() => new Map<string, number>())
      : new Map<string, number>();
    return (currency: string, day: string) =>
      currency === 'BRL' ? 1 : currency === 'USD' ? usdRateForDay(quotes, day) : null;
  }

  /**
   * O Purchase do pedido como foi enviado ao Meta: o evento (dados pessoais em
   * SHA-256, IP e user agent em claro, como o Meta exige) e a resposta dele.
   */
  @Get('purchase')
  async purchase(@CurrentUser('id') userId: string, @Query() q: PurchaseQueryDto) {
    await this.debug.assertOwner(userId, q.workspace_id);
    const { data, error } = await this.supabase
      .getClient()
      .from('capi_events')
      .select('id, event_id, sale_id, status, attempts, payload, response, fbtrace_id, error, created_at, sent_at')
      .eq('workspace_id', q.workspace_id)
      .eq('event_name', 'Purchase')
      .in('sale_id', q.sale_ids.split(','))
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return { events: data ?? [] };
  }
}
