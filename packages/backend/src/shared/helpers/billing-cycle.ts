/**
 * Ciclo de cobrança de uma assinatura, num formato só para todos os checkouts:
 * "1 month", "12 month", "7 day". Tudo puro.
 */
export type BillingCycle = `${number} ${'day' | 'month'}`;

const DAY_MS = 86_400_000;

const NAMES: Record<string, BillingCycle> = {};
const named = (cycle: BillingCycle, ...names: string[]) => names.forEach((name) => { NAMES[name] = cycle; });
named('7 day', 'weekly', 'week', 'semanal');
named('14 day', 'biweekly', 'fortnightly');
named('15 day', 'quinzenal');
named('1 month', 'monthly', 'month', 'mensal');
named('2 month', 'bimonthly', 'bimestral');
named('3 month', 'quarterly', 'trimestral');
named('4 month', 'quadrimestral');
named('6 month', 'semiannually', 'semiannual', 'biannual', 'semestral');
named('12 month', 'annually', 'annual', 'yearly', 'year', 'anual');

/** Nome do ciclo como o checkout escreve ("semi-annually", "MONTHLY", "1 year"). Desconhecido = null, nunca palpite. */
export function parseCycle(value: unknown): BillingCycle | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  const counted = /^(\d+)\s*(day|week|month|year)s?$/.exec(text);
  if (counted) return cycleOf(Number(counted[1]), counted[2]);
  return NAMES[text.replace(/[^a-z]/g, '')] ?? null;
}

/** Quantidade + unidade ("month", 3). */
export function cycleOf(count: unknown, unit: unknown): BillingCycle | null {
  const n = Number(count);
  if (!Number.isInteger(n) || n <= 0) return null;
  switch (String(unit).toLowerCase().replace(/s$/, '')) {
    case 'day': return cycleOfDays(n);
    case 'week': return `${n * 7} day`;
    case 'month': return `${n} month`;
    case 'year': return `${n * 12} month`;
    default: return null;
  }
}

/** Ciclo informado em dias pelo checkout: 30 é mensal, 365 é anual. */
export function cycleOfDays(value: unknown): BillingCycle | null {
  const days = Number(value);
  if (!Number.isInteger(days) || days <= 0) return null;
  const months: Record<number, number> = {
    28: 1, 30: 1, 31: 1, 60: 2, 61: 2, 62: 2, 90: 3, 91: 3, 92: 3, 120: 4, 180: 6, 182: 6, 183: 6, 360: 12, 365: 12, 366: 12, 730: 24,
  };
  return months[days] ? `${months[days]} month` : `${days} day`;
}

/**
 * Ciclo medido entre duas datas (cobrança e próxima cobrança). A folga cobre
 * o pagamento com alguns dias de atraso; distância fora do comum = null.
 */
export function cycleBetween(from: number, to: number): BillingCycle | null {
  const days = Math.round((to - from) / DAY_MS);
  const ranges: [number, number, BillingCycle][] = [
    [5, 9, '7 day'], [12, 17, '15 day'], [24, 36, '1 month'], [55, 67, '2 month'], [84, 98, '3 month'],
    [114, 128, '4 month'], [172, 190, '6 month'], [350, 380, '12 month'], [715, 745, '24 month'],
  ];
  return ranges.find(([min, max]) => days >= min && days <= max)?.[2] ?? null;
}

const parts = (cycle: BillingCycle) => {
  const [count, unit] = cycle.split(' ');
  return { count: Number(count), months: unit === 'month' };
};

/** Quantos meses o ciclo cobre: divide o valor cobrado para achar o MRR. Semanal × 52 ÷ 12. */
export function monthsIn(cycle: BillingCycle): number {
  const { count, months } = parts(cycle);
  return months ? count : ((count / 7) * 12) / 52;
}

/** Fim do período pago. Meses seguem o calendário: 31/01 + 1 mês = 28/02. */
export function endOfCycle(from: number, cycle: BillingCycle): number {
  const { count, months } = parts(cycle);
  if (!months) return from + count * DAY_MS;
  const end = new Date(from);
  const day = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + count);
  if (end.getUTCDate() !== day) end.setUTCDate(0);
  return end.getTime();
}
