import type { PaidSpan, Subscription } from '../summary/recurrence';

/**
 * Assinaturas da Wiapy (subscriptions_list / subscriptions_get) → trechos pagos.
 * Tudo puro. A Wiapy não informa a data do cancelamento, então a assinatura
 * termina quando acaba o último período pago.
 */

const DAY_MS = 86_400_000;
/** Renovação paga com até 5 dias de atraso continua a mesma assinatura. */
export const RENEWAL_TOLERANCE_MS = 5 * DAY_MS;

/** Item de subscriptions_list. */
export interface WiapySubscriptionRow {
  id: string;
  status: string;
  started_at: string;
  next_billing?: string | null;
  product?: { id?: string | null; title?: string | null } | null;
  customer?: { email?: string | null } | null;
  first_charge?: { amount?: number | null; status?: string | null } | null;
}

/** O que interessa de subscriptions_get. */
export interface WiapySubscriptionDetail {
  price: number | null;
  interval: string;
  charges: { date: string; amount: number; status: string }[];
}

interface Cadence { days: number; months: number }
const CADENCE: Record<string, Cadence> = {};
const cadence = (names: string[], days: number, months: number) => names.forEach((name) => { CADENCE[name] = { days, months }; });
cadence(['semanal', 'weekly'], 7, 12 / 52);
cadence(['mensal', 'monthly'], 30, 1);
cadence(['bimestral', 'bimonthly'], 60, 2);
cadence(['trimestral', 'quarterly'], 90, 3);
cadence(['semestral', 'semiannual', 'semiannually', 'biannual'], 180, 6);
cadence(['anual', 'annual', 'annually', 'yearly'], 365, 12);

export function cadenceOf(interval: string): Cadence {
  const found = CADENCE[interval.trim().toLowerCase()];
  if (!found) throw new Error(`Periodicidade de assinatura desconhecida: ${interval}.`);
  return found;
}

export function parseSubscriptionPage(payload: unknown): { rows: WiapySubscriptionRow[]; pages: number; count: number } {
  const root = (payload ?? {}) as { result?: { subscriptions?: unknown }; pagination?: { pages?: unknown; count?: unknown } };
  const rows = root.result?.subscriptions;
  if (!Array.isArray(rows)) throw new Error('Lista de assinaturas da Wiapy em formato inesperado.');
  for (const row of rows as WiapySubscriptionRow[]) {
    if (typeof row?.id !== 'string' || typeof row.status !== 'string' || Number.isNaN(Date.parse(row.started_at))) {
      throw new Error('A Wiapy retornou uma assinatura sem ID, status ou data válida.');
    }
  }
  const pages = Number(root.pagination?.pages);
  const count = Number(root.pagination?.count);
  if (!Number.isInteger(pages) || !Number.isInteger(count)) throw new Error('A Wiapy não informou o total de assinaturas.');
  return { rows, pages, count };
}

export function parseSubscriptionDetail(payload: unknown): WiapySubscriptionDetail {
  const root = (payload ?? {}) as { product?: { price?: unknown; interval?: unknown }; charges?: unknown };
  if (typeof root.product?.interval !== 'string' || !Array.isArray(root.charges)) {
    throw new Error('Assinatura da Wiapy em formato inesperado.');
  }
  return {
    price: typeof root.product.price === 'number' ? root.product.price : null,
    interval: root.product.interval,
    charges: root.charges,
  };
}

const isActive = (row: WiapySubscriptionRow) => row.status === 'paid';

/** Já teve ao menos um pagamento: Pix gerado e nunca pago não é assinante. */
export const everPaid = (row: WiapySubscriptionRow) => isActive(row) || row.first_charge?.status === 'paid';

/** Só a assinatura que saiu do "em dia" precisa das cobranças: a ativa vai do início até agora. */
export const needsCharges = (row: WiapySubscriptionRow) => !isActive(row);

/**
 * `detail` é o da própria assinatura quando `needsCharges`; nas ativas basta o de
 * outra assinatura do mesmo produto, de onde saem preço e periodicidade.
 */
export function toSubscription(row: WiapySubscriptionRow, detail: WiapySubscriptionDetail): Subscription {
  const { days, months } = cadenceOf(detail.interval);
  // A primeira cobrança pode levar order bump junto: o plano não passa do preço do produto.
  const monthlyFirst = (amount: number) => Math.min(amount, detail.price ?? amount) / months;
  let spans: PaidSpan[];
  if (isActive(row)) {
    const amount = row.first_charge?.amount ?? detail.price;
    if (amount === null) throw new Error('A Wiapy retornou uma assinatura sem valor.');
    spans = [{ from: Date.parse(row.started_at), until: Infinity, monthly: monthlyFirst(amount) }];
  } else {
    const paid = detail.charges.filter((c) => c.status === 'paid')
      .map((c) => ({ at: Date.parse(c.date), amount: c.amount })).sort((a, b) => a.at - b.at);
    spans = paid.map(({ at, amount }, index) => {
      const ends = at + days * DAY_MS;
      const next = paid[index + 1]?.at;
      const renewed = next !== undefined && next <= ends + RENEWAL_TOLERANCE_MS;
      return { from: at, until: renewed ? next : ends, monthly: index === 0 ? monthlyFirst(amount) : amount / months };
    });
  }
  return {
    id: row.id,
    customer: row.customer?.email?.trim().toLowerCase() || row.id,
    productId: row.product?.id ?? null,
    spans,
  };
}
