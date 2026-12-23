import { cycleBetween, cycleOf, cycleOfDays, endOfCycle, monthsIn, parseCycle } from '../billing-cycle';

const at = (day: string) => Date.parse(`${day}T12:00:00Z`);

describe('ciclo de cobrança', () => {
  it('lê os nomes de cada checkout', () => {
    const names: Record<string, string> = {
      WEEKLY: '7 day', BIWEEKLY: '14 day', monthly: '1 month', MONTHLY: '1 month', bimonthly: '2 month', QUARTERLY: '3 month',
      'semi-annually': '6 month', SEMIANNUALLY: '6 month', SEMIANNUAL: '6 month', annually: '12 month', YEARLY: '12 month',
      '1 month': '1 month', '6 month': '6 month', '1 year': '12 month', '7 day': '7 day', '15 day': '15 day',
    };
    for (const [name, cycle] of Object.entries(names)) expect([name, parseCycle(name)]).toEqual([name, cycle]);
  });

  it('nome desconhecido é null, nunca mensal por palpite', () => {
    for (const value of ['', 'lifetime', 'vitalício', null, undefined, 12, '0 month']) expect(parseCycle(value)).toBeNull();
    expect(cycleOf(0, 'month')).toBeNull();
    expect(cycleOf(1, 'decade')).toBeNull();
    expect(cycleOfDays(0)).toBeNull();
  });

  it('dias viram meses quando é o caso, e a distância aceita atraso curto', () => {
    expect([30, 90, 180, 365, 45].map(cycleOfDays)).toEqual(['1 month', '3 month', '6 month', '12 month', '45 day']);
    expect(cycleBetween(at('2026-11-10'), at('2026-12-13'))).toBe('1 month');
    expect(cycleBetween(at('2025-12-10'), at('2026-12-10'))).toBe('12 month');
    expect(cycleBetween(at('2026-11-10'), at('2026-12-25'))).toBeNull();
  });

  it('o fim do ciclo segue o calendário', () => {
    expect(endOfCycle(at('2026-01-31'), '1 month')).toBe(at('2026-02-28'));
    expect(endOfCycle(at('2026-12-15'), '12 month')).toBe(at('2027-12-15'));
    expect(monthsIn('12 month')).toBe(12);
    expect(100 / monthsIn('7 day')).toBeCloseTo((100 * 52) / 12);
  });
});
