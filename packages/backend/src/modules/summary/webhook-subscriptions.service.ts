import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../../shared/services/cache.service';
import { SupabaseService } from '../../shared/services/supabase.service';
import { RecurringSale, subscriptionsFromSales, WebhookSubscriptions } from './webhook-subscriptions';

const PAGE_SIZE = 1000;
const TTL_MS = 60_000;

/** Lê as cobranças de assinatura que os webhooks gravaram. */
@Injectable()
export class WebhookSubscriptionsService {
  private readonly logger = new Logger('WebhookSubscriptions');

  constructor(
    private readonly supabase: SupabaseService,
    private readonly cache: CacheService,
  ) {}

  /** undefined = nenhuma cobrança de assinatura chegou por webhook; null = o banco falhou. */
  async list(workspaceId: string, platforms?: string[]): Promise<WebhookSubscriptions | null | undefined> {
    try {
      const wanted = platforms?.length ? new Set(platforms) : null;
      const sales = (await this.sales(workspaceId)).filter((sale) => !wanted || wanted.has(sale.recurring.platform));
      return sales.length ? subscriptionsFromSales(sales) : undefined;
    } catch (error) {
      this.logger.warn(`Assinaturas do webhook indisponíveis para o painel ${workspaceId}: ${(error as Error)?.message ?? error}`);
      return null;
    }
  }

  private async sales(workspaceId: string): Promise<RecurringSale[]> {
    const key = `webhook-subscriptions:${workspaceId}`;
    const cached = this.cache.get<RecurringSale[]>(key);
    if (cached) return cached;
    const rows: RecurringSale[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.supabase.getClient().from('sales')
        .select('amount,currency,customer_email,product_name,sold_at,recurring:metadata->recurring')
        .eq('workspace_id', workspaceId).eq('status', 'approved').not('metadata->recurring', 'is', null)
        .order('id').range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as unknown as RecurringSale[];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    this.cache.set(key, rows, TTL_MS);
    return rows;
  }
}
