import type { BillingCycle } from './billing-cycle';

/**
 * A cobrança de assinatura que um webhook trouxe, no formato comum
 * (docs/features/33-subscriptions). Vai em `sales.metadata.recurring`.
 */
export interface RecurringCharge {
  platform: string;
  /** Id da assinatura no checkout: o mesmo em todas as cobranças dela. */
  id: string;
  /** null = o checkout não informa; sai da distância entre as cobranças. */
  cycle: BillingCycle | null;
  /** Valor do plano por ciclo, em reais, sem order bump. null = vale o valor da venda. */
  amount: number | null;
}
