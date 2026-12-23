import { dayInTimezone, dayRangeUtc } from '../../shared/helpers/timezone';

/**
 * Métricas de assinatura do Resultado (docs/features/24-summary/summary.md,
 * RN-22 a RN-25). Tudo puro: recebe as assinaturas já lidas do checkout e tira
 * duas fotos da base, no início e no fim do período.
 */

/** Trecho contínuo em que a assinatura esteve paga. */
export interface PaidSpan {
  /** Instantes em ms. `until` é exclusivo; Infinity = em dia agora. */
  from: number;
  until: number;
  /** Valor cobrado, normalizado para um mês (anual ÷ 12, trimestral ÷ 3). */
  monthly: number;
}

export interface Subscription {
  id: string;
  /** Quem assina: e-mail em minúsculas; sem e-mail, o id da assinatura. */
  customer: string;
  /** Id do plano no checkout: é ele que liga a venda à assinatura (o nome muda entre webhook e checkout). */
  productId: string | null;
  /** Em ordem, sem sobreposição. */
  spans: PaidSpan[];
}

export interface RecurrenceInput {
  /** null = o checkout não respondeu; ausente = painel sem fonte de assinaturas. */
  subscriptions?: Subscription[] | null;
  since: string;
  until: string;
  now: number;
}

export interface RecurrenceMetrics {
  mrr: number;
  mrrToday: number;
  arr: number;
  activeSubscribers: number;
  newSubscribers: number;
  churnRate: number | null;
  churnValue: number;
  churnLogo: number;
  recurrenceArpu: number | null;
}

/** Renovação paga com até 5 dias de atraso continua a mesma assinatura. */
const RENEWAL_TOLERANCE_MS = 5 * 86_400_000;

/** Cobranças pagas, em ordem → trechos pagos. A renovação emenda no trecho anterior. */
export function paidSpans(charges: { at: number; ends: number; monthly: number }[]): PaidSpan[] {
  return charges.map(({ at, ends, monthly }, index) => {
    const next = charges[index + 1]?.at;
    return { from: at, until: next !== undefined && next <= ends + RENEWAL_TOLERANCE_MS ? next : ends, monthly };
  });
}

/** MRR de cada assinante com assinatura paga no instante `at`. */
function baseAt(subscriptions: Subscription[], at: number): Map<string, number> {
  const base = new Map<string, number>();
  for (const { customer, spans } of subscriptions) {
    const span = spans.find((s) => s.from <= at && at < s.until);
    if (span) base.set(customer, (base.get(customer) ?? 0) + span.monthly);
  }
  return base;
}

const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

export function recurrenceMetrics(
  { subscriptions, since, until, now }: RecurrenceInput, timeZone: string,
): RecurrenceMetrics | null {
  if (!subscriptions) return null;
  const range = dayRangeUtc(since, until, timeZone);
  const start = Date.parse(range.from);
  // Período em aberto: a foto é a de agora, não a da meia-noite que ainda não chegou.
  const end = Math.min(Date.parse(range.to) - 1, now);
  const before = baseAt(subscriptions, start);
  const after = baseAt(subscriptions, end);

  const mrr = sum(after.values());
  const churnLogo = [...before.keys()].filter((customer) => !after.has(customer)).length;
  // Por assinante: trocar de plano não é churn, e baixar de plano perde só a diferença.
  const churnValue = sum([...before].map(([customer, value]) => Math.max(0, value - (after.get(customer) ?? 0))));

  const firstPaid = new Map<string, number>();
  for (const { customer, spans } of subscriptions) {
    if (spans.length) firstPaid.set(customer, Math.min(firstPaid.get(customer) ?? Infinity, spans[0].from));
  }
  const today = dayInTimezone(new Date(now), timeZone);
  const startedToday = subscriptions.filter(({ spans }) => spans.length && dayInTimezone(new Date(spans[0].from), timeZone) === today);

  return {
    mrr,
    mrrToday: sum(baseAt(startedToday, now).values()),
    arr: mrr * 12,
    activeSubscribers: after.size,
    newSubscribers: [...firstPaid.values()].filter((at) => at >= start && at <= end).length,
    churnRate: before.size ? churnLogo / before.size : null,
    churnValue,
    churnLogo,
    recurrenceArpu: after.size ? mrr / after.size : null,
  };
}
