import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../../shared/services/cache.service';
import type { Subscription } from '../summary/recurrence';
import { WiapyConnectionService, WiapyDisconnectedError } from './wiapy-connection.service';
import { pool } from './wiapy-sales.service';
import {
  everPaid, needsCharges, parseSubscriptionDetail, parseSubscriptionPage, toSubscription, WiapySubscriptionDetail, WiapySubscriptionRow,
} from './wiapy-subscriptions';

const PAGE_SIZE = 100;
const PAGE_CONCURRENCY = 4;
const DETAIL_CONCURRENCY = 8;
const DETAILS_BUDGET_MS = 20_000;
const LIST_TTL_MS = 2 * 60_000;
const FAILURE_TTL_MS = 30_000;
const DETAIL_TTL_MS = 12 * 60 * 60_000;

/** Assinaturas da Wiapy lidas na hora, com cache em memória. Nunca grava. */
@Injectable()
export class WiapySubscriptionsService {
  private readonly logger = new Logger('WiapySubscriptions');
  private readonly inflight = new Map<string, Promise<Subscription[]>>();

  constructor(
    private readonly connections: WiapyConnectionService,
    private readonly cache: CacheService,
  ) {}

  /** undefined = painel sem Wiapy conectada; null = a Wiapy não respondeu. */
  async list(workspaceId: string): Promise<Subscription[] | null | undefined> {
    try {
      const productIds = await this.connections.productIds(workspaceId);
      const key = `wiapy:${workspaceId}:subscriptions`;
      const cached = this.cache.get<{ list: Subscription[] | null }>(key);
      if (cached) return cached.list;
      let pending = this.inflight.get(key);
      if (!pending) {
        pending = this.fetch(workspaceId, productIds)
          .then((list) => {
            this.cache.set(key, { list }, LIST_TTL_MS);
            return list;
          })
          .catch((error) => {
            if (!(error instanceof WiapyDisconnectedError)) this.cache.set(key, { list: null }, FAILURE_TTL_MS);
            throw error;
          })
          .finally(() => this.inflight.delete(key));
        this.inflight.set(key, pending);
      }
      return await pending;
    } catch (error) {
      if (error instanceof WiapyDisconnectedError) return undefined;
      this.logger.warn(`Assinaturas indisponíveis para o painel ${workspaceId}: ${(error as Error)?.message ?? error}`);
      return null;
    }
  }

  private async fetch(workspaceId: string, productIds: string[]): Promise<Subscription[]> {
    const rows = (await this.rows(workspaceId))
      .filter((row) => !productIds.length || productIds.includes(row.product?.id ?? ''))
      .filter(everPaid);

    // Uma chamada por assinatura encerrada (as cobranças dela) e uma por produto (preço e periodicidade).
    const sampleOf = new Map<string, WiapySubscriptionRow>();
    const productOf = (row: WiapySubscriptionRow) => row.product?.id ?? row.id;
    for (const row of rows) if (needsCharges(row) || !sampleOf.has(productOf(row))) sampleOf.set(productOf(row), row);
    const wanted = new Map([...sampleOf.values(), ...rows.filter(needsCharges)].map((row) => [row.id, row]));
    const details = new Map<string, WiapySubscriptionDetail>();
    const started = Date.now();
    await pool([...wanted.values()], DETAIL_CONCURRENCY, async (row) => {
      // O detalhe só muda quando a linha da lista muda.
      const key = `wiapy:${workspaceId}:subscription:${row.id}:${row.status}:${row.next_billing ?? ''}`;
      let detail = this.cache.get<WiapySubscriptionDetail>(key);
      if (!detail) {
        // O que já veio fica em cache: a próxima atualização continua daqui.
        if (Date.now() - started > DETAILS_BUDGET_MS) throw new Error('assinaturas demais para uma carga só');
        detail = parseSubscriptionDetail(await this.connections.callTool(workspaceId, 'subscriptions_get', { id: row.id }));
        this.cache.set(key, detail, DETAIL_TTL_MS);
      }
      details.set(row.id, detail);
    });
    return rows.map((row) => toSubscription(row, details.get(needsCharges(row) ? row.id : sampleOf.get(productOf(row))!.id)!));
  }

  private async rows(workspaceId: string): Promise<WiapySubscriptionRow[]> {
    const page = async (number: number) => parseSubscriptionPage(
      await this.connections.callTool(workspaceId, 'subscriptions_list', { period: 'alldays', limit: PAGE_SIZE, page: number }),
    );
    const first = await page(1);
    const byId = new Map(first.rows.map((row) => [row.id, row]));
    await pool(Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => i + 2), PAGE_CONCURRENCY, async (number) => {
      for (const row of (await page(number)).rows) byId.set(row.id, row);
    });
    if (byId.size < first.count) throw new Error('A Wiapy devolveu menos assinaturas do que informou.');
    return [...byId.values()];
  }
}
