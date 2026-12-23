import { BillingCycle, cycleBetween, cycleOf, cycleOfDays, parseCycle } from '../../shared/helpers/billing-cycle';
import type { RecurringCharge } from '../../shared/helpers/recurring-charge';
import { getPath, parseMoney } from './processors/generic/checkout-parser';

/**
 * Onde cada checkout informa a assinatura no webhook da venda. Um leitor por
 * plataforma, puro, conferido com a documentação oficial (a fonte de cada um
 * está em docs/features/33-subscriptions/subscriptions.md).
 *
 * O leitor só diz "esta cobrança é da assinatura X, com ciclo Y". Se ela foi
 * paga, recusada ou reembolsada quem decide é o processor. Compra avulsa,
 * parcelamento e período de teste devolvem null.
 */
type Reading = Omit<RecurringCharge, 'platform' | 'id'> & { id: unknown };
type Reader = (body: any) => Reading | null;

const at = (body: unknown, path: string): any => getPath(body, path);
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
/** Valor em reais. Outra moeda = null: vale o valor da venda, que o processor já tratou. */
const brl = (value: unknown, currency: unknown = 'BRL', cents = false): number | null =>
  String(currency ?? 'BRL').toUpperCase() === 'BRL' ? parseMoney(value, cents) : null;

/** Data em ms: número, ISO ou "AAAA-MM-DD HH:mm:ss" (horário de Brasília). */
function ms(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const text = value.trim();
  if (/^\d{13}$/.test(text)) return Number(text);
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(text)) return Date.parse(text);
  return Date.parse(text.length <= 10 ? `${text}T00:00:00-03:00` : `${text.replace(' ', 'T')}-03:00`);
}
const between = (from: unknown, to: unknown): BillingCycle | null => {
  const [start, end] = [ms(from), ms(to)];
  return Number.isNaN(start) || Number.isNaN(end) ? null : cycleBetween(start, end);
};

/** Hotmart e PagTrust (mesmo formato). O ciclo sai da próxima cobrança. */
const hotmart: Reader = (body) => {
  const { subscription, purchase, buyer, product } = body?.data ?? {};
  if (!subscription || purchase?.order_bump?.is_order_bump) return null;
  return {
    // Sem o código do assinante, a pessoa e o produto identificam a assinatura.
    id: subscription.subscriber?.code ?? (buyer?.email && product?.id ? `${String(buyer.email).toLowerCase()}:${product.id}` : null),
    cycle: between(purchase?.approved_date ?? purchase?.order_date, purchase?.date_next_charge),
    amount: brl(purchase?.price?.value, purchase?.price?.currency_value),
  };
};

const READERS: Record<string, Reader> = {
  hotmart,
  pagtrust: hotmart,

  kiwify: (body) => {
    const subscription = body?.Subscription ?? body?.subscription;
    const id = body?.subscription_id ?? subscription?.id;
    return id ? { id, cycle: parseCycle(subscription?.plan?.frequency), amount: null } : null;
  },

  cakto: (body) => {
    const subscription = at(body, 'data.subscription');
    if (!subscription || (at(body, 'data.offer_type') ?? 'main') === 'orderbump') return null;
    return {
      id: subscription.id,
      cycle: cycleOfDays(subscription.recurrence_period),
      amount: brl(subscription.amount, subscription.currency ?? at(body, 'data.currency')),
    };
  },

  abacatepay: (body) => {
    const subscription = at(body, 'data.subscription');
    return subscription && {
      id: subscription.id, cycle: parseCycle(subscription.frequency), amount: brl(subscription.amount, subscription.currency, true),
    };
  },

  // A cobrança não traz o ciclo: ele sai da distância entre as cobranças.
  asaas: (body) => {
    const payment = body?.payment;
    return payment?.subscription ? { id: payment.subscription, cycle: null, amount: brl(payment.value) } : null;
  },

  hubla: (body) => {
    const invoice = at(body, 'event.invoice');
    const subscription = list(at(body, 'event.subscriptions')).find((s) => s?.type === 'recurring');
    // O valor vem da linha do produto principal: o processor separa os bumps.
    return subscription && invoice && {
      id: subscription.id ?? invoice.subscriptionId, cycle: cycleOf(subscription.billingCycleMonths, 'month'), amount: null,
    };
  },

  // Recurrency é o ciclo em meses (0 na compra única); RecurrenceNumber, o número da cobrança.
  lastlink: (body) => {
    const data = body?.Data ?? body;
    const id = list(data?.Subscriptions)[0]?.Id;
    if (!id || data?.Purchase?.IsSmartInstallment) return null;
    return {
      id, cycle: cycleOf(data?.Plan?.Recurrency ?? data?.Purchase?.Recurrency, 'month'),
      amount: brl(data?.Plan?.Amount ?? data?.Purchase?.Price?.Value),
    };
  },

  // A Monetizze não informa o ciclo: a partir da 2ª parcela, ele sai do início da assinatura.
  monetizze: (body) => {
    const subscription = body?.assinatura;
    if (!subscription?.codigo) return null;
    const installments = Number(subscription.parcela) - 1;
    const start = ms(subscription.data_assinatura);
    const paid = ms(body?.venda?.dataFinalizada ?? body?.venda?.dataInicio);
    return {
      id: subscription.codigo,
      cycle: installments > 0 && paid > start ? cycleBetween(start, start + (paid - start) / installments) : null,
      amount: null,
    };
  },

  // O id da assinatura só vem em parte dos eventos: comprador e produto são os mesmos em todos.
  greenn: (body) => {
    const { product, client } = body ?? {};
    if (String(product?.type).toUpperCase() !== 'SUBSCRIPTION' || !product?.id) return null;
    const customer = client?.id || String(client?.email ?? '').toLowerCase();
    return { id: customer ? `${customer}:${product.id}` : null, cycle: cycleOfDays(product.period), amount: null };
  },

  ticto: (body) => {
    const subscription = list(body?.subscriptions).find((s) => s?.id && !Number(s.is_smart_installment ?? 0));
    return subscription
      ? { id: subscription.id, cycle: cycleOf(subscription.interval, 'month'), amount: brl(at(body, 'item.amount'), 'BRL', true) }
      : null;
  },

  guru: (body) => {
    const payload = body?.payload ?? body;
    const subscription = payload?.subscription;
    if (!subscription || Array.isArray(subscription)) return null;
    return {
      id: subscription.id ?? subscription.subscription_code ?? subscription.internal_id,
      cycle: cycleOfDays(subscription.charged_every_days) ?? between(payload.invoice?.period_start, payload.invoice?.period_end),
      amount: null,
    };
  },

  perfectpay: (body) => {
    const subscription = body?.subscription;
    return subscription?.code
      ? {
        id: subscription.code,
        cycle: between(body.date_approved ?? body.date_created, subscription.next_charge_date),
        amount: brl(body.sale_amount, body.currency_enum_key),
      }
      : null;
  },

  payt: (body) => {
    const subscription = body?.subscription;
    return subscription?.code
      ? { id: subscription.code, cycle: parseCycle(subscription.periodicity), amount: brl(at(body, 'product.price'), 'BRL', true) }
      : null;
  },

  // `contract` vem até em compra avulsa: quem diz que é assinatura é o item.
  eduzz: (body) => {
    const contract = at(body, 'data.contract');
    const items = at(body, 'data.items');
    const plan = (Array.isArray(items) ? items : [items]).find((item) => /^recorr|^recurr/i.test(String(item?.billingType ?? '')));
    if (!contract?.id || contract.isUnlimitedInstallments || !plan) return null;
    return { id: contract.id, cycle: null, amount: brl(plan.price?.value, plan.price?.currency) };
  },

  kirvano: (body) => {
    if (String(body?.type).toUpperCase() !== 'RECURRING') return null;
    return {
      id: body.sale_id,
      cycle: parseCycle(body.plan?.charge_frequency) ?? between(body.payment?.finished_at ?? body.created_at, body.plan?.next_charge_date),
      amount: null,
    };
  },

  mundpay: (body) => {
    const subscription = body?.subscription;
    return subscription?.public_id
      ? {
        id: subscription.public_id,
        cycle: cycleOf(subscription.interval_count ?? 1, subscription.interval),
        amount: brl(subscription.snapshot_price_cents ?? null, body.currency, true),
      }
      : null;
  },

  assiny: (body) => {
    const offer = at(body, 'data.offer');
    if (!offer?.subscription?.id || at(body, 'data.transaction.smart_installment') === true) return null;
    return {
      id: offer.subscription.id,
      cycle: parseCycle(offer.subscription.recurrence || offer.recurrence),
      amount: brl(offer.amount, at(body, 'data.transaction.currency'), true),
    };
  },
};

/** Checkouts cuja assinatura é lida pelo webhook. A Wiapy usa a API dela (wiapy-subscriptions). */
export const RECURRING_PLATFORMS: ReadonlySet<string> = new Set(Object.keys(READERS));

/** A assinatura desta cobrança, ou null (compra avulsa, checkout sem suporte). Nunca lança: a venda vale mais que o MRR. */
export function readRecurringCharge(platform: string, body: unknown): RecurringCharge | null {
  try {
    const reading = READERS[platform]?.(body);
    const id = reading?.id === undefined || reading?.id === null ? '' : String(reading.id).trim();
    if (!reading || !id) return null;
    return { platform, id, cycle: reading.cycle, amount: reading.amount && reading.amount > 0 ? reading.amount : null };
  } catch {
    return null;
  }
}

/**
 * Eventos que só existem na renovação. A venda entra no faturamento, mas não
 * vira Purchase: a Meta contaria de novo quem já comprou.
 */
const RENEWAL_EVENTS: Record<string, string> = {
  abacatepay: 'subscription.renewed',
  cakto: 'subscription_renewed',
  ggcheckout: 'subscription.renewed',
  kirvano: 'SUBSCRIPTION_RENEWED',
  lastlink: 'Recurrent_Payment',
  payt: 'subscription_renewed',
};

export function isRenewalEvent(platform: string, body: any): boolean {
  const expected = RENEWAL_EVENTS[platform]?.toLowerCase();
  const event = platform === 'payt' ? body?.status : platform === 'lastlink' ? body?.Event : body?.event;
  return !!expected && String(event ?? '').trim().toLowerCase() === expected;
}
