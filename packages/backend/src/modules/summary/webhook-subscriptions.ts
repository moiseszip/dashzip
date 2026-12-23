import { BillingCycle, cycleBetween, endOfCycle, monthsIn } from '../../shared/helpers/billing-cycle';
import type { RecurringCharge } from '../../shared/helpers/recurring-charge';
import { paidSpans, Subscription } from './recurrence';

/**
 * Assinaturas dos checkouts sem API conectada, montadas a partir das cobranças
 * aprovadas que o webhook gravou (`sales.metadata.recurring`). Puro.
 *
 * Só conhece quem pagou depois de o painel ser conectado, e não precisa do
 * aviso de cancelamento: quem não renova sai no fim do período pago.
 */
export interface RecurringSale {
  amount: number | null;
  currency: string | null;
  customer_email: string | null;
  product_name: string | null;
  sold_at: string;
  recurring: RecurringCharge;
}

export interface WebhookSubscriptions {
  subscriptions: Subscription[];
  /** Assinaturas que não dá para medir: ciclo desconhecido ou valor em outra moeda. */
  unmeasured: number;
}

interface Charge { at: number; cycle: BillingCycle | null; amount: number | null; sale: RecurringSale }

const planKey = ({ recurring, product_name }: RecurringSale) => `${recurring.platform}:${product_name?.trim().toLowerCase() ?? ''}`;

export function subscriptionsFromSales(sales: RecurringSale[]): WebhookSubscriptions {
  const groups = new Map<string, Charge[]>();
  for (const sale of sales) {
    const { platform, id, cycle, amount } = sale.recurring;
    // Período de teste chega como cobrança de valor zero.
    if (!(Number(sale.amount) > 0)) continue;
    const inReais = (sale.currency ?? 'BRL').toUpperCase() === 'BRL';
    const key = `${platform}:${id}`;
    groups.set(key, [...(groups.get(key) ?? []), {
      at: Date.parse(sale.sold_at), cycle, amount: amount ?? (inReais ? Number(sale.amount) : null), sale,
    }]);
  }

  // Quando o checkout não informa o ciclo: a distância até a cobrança vizinha.
  const cyclesOf = new Map<string, Set<BillingCycle>>();
  for (const charges of groups.values()) {
    charges.sort((a, b) => a.at - b.at);
    charges.forEach((charge, i) => {
      const [previous, next] = [charges[i - 1], charges[i + 1]];
      charge.cycle ??= (next && cycleBetween(charge.at, next.at)) ?? (previous && (previous.cycle ?? cycleBetween(previous.at, charge.at))) ?? null;
      if (!charge.cycle) return;
      const key = planKey(charge.sale);
      cyclesOf.set(key, (cyclesOf.get(key) ?? new Set()).add(charge.cycle));
    });
  }

  const subscriptions: Subscription[] = [];
  let unmeasured = 0;
  for (const [id, charges] of groups) {
    // A primeira cobrança não tem vizinha: vale o ciclo do plano, se todos os assinantes dele têm o mesmo.
    const measured = charges.map(({ at, cycle, amount, sale }) => {
      const known = cyclesOf.get(planKey(sale));
      return { at, amount, cycle: cycle ?? (known?.size === 1 ? [...known][0] : null) };
    });
    if (measured.some(({ cycle, amount }) => !cycle || amount === null)) {
      unmeasured++;
      continue;
    }
    const last = charges[charges.length - 1].sale;
    subscriptions.push({
      id,
      customer: last.customer_email?.trim().toLowerCase() || id,
      productId: null,
      spans: paidSpans(measured.map(({ at, cycle, amount }) => ({ at, ends: endOfCycle(at, cycle!), monthly: amount! / monthsIn(cycle!) }))),
    });
  }
  return { subscriptions, unmeasured };
}
