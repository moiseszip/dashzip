import { recurrenceMetrics } from '../recurrence';
import { RecurringSale, subscriptionsFromSales } from '../webhook-subscriptions';

const TZ = 'America/Sao_Paulo';
const NOW = Date.parse('2026-12-20T15:00:00Z');
const charge = (day: string, over: Partial<RecurringSale> = {}, recurring: Partial<RecurringSale['recurring']> = {}): RecurringSale => ({
  amount: 50, currency: 'BRL', customer_email: 'Ana@X.com', product_name: 'Plano', sold_at: `${day}T12:00:00Z`,
  ...over, recurring: { platform: 'kiwify', id: 's1', cycle: '1 month', amount: null, ...recurring },
});
const metrics = (sales: RecurringSale[], since = '2026-12-01', until = '2026-12-20') =>
  recurrenceMetrics({ subscriptions: subscriptionsFromSales(sales).subscriptions, since, until, now: NOW }, TZ)!;

describe('assinaturas a partir das cobranças do webhook', () => {
  it('renovação emenda, e o MRR usa o valor do plano sem o bump', () => {
    const sales = [charge('2026-10-10', { amount: 97 }, { amount: 50 }), charge('2026-11-12'), charge('2026-12-11')];
    expect(subscriptionsFromSales(sales).subscriptions).toMatchObject([{ id: 'kiwify:s1', customer: 'ana@x.com', spans: [{ monthly: 50 }, {}, {}] }]);
    expect(metrics(sales)).toMatchObject({ mrr: 50, activeSubscribers: 1, newSubscribers: 0, churnLogo: 0 });
  });

  it('quem não renova sai no fim do período pago, sem precisar do aviso de cancelamento', () => {
    expect(metrics([charge('2026-11-10')])).toMatchObject({ mrr: 0, activeSubscribers: 0, churnLogo: 1, churnRate: 1, churnValue: 50 });
    expect(metrics([charge('2026-11-25')])).toMatchObject({ mrr: 50, churnLogo: 0 });
  });

  it('anual ÷ 12, trimestral ÷ 3', () => {
    expect(metrics([charge('2026-03-10', { amount: 1200 }, { cycle: '12 month' })]).mrr).toBeCloseTo(100);
    expect(metrics([charge('2026-11-10', { amount: 90 }, { cycle: '3 month' })]).mrr).toBeCloseTo(30);
  });

  it('checkout sem ciclo: mede pela distância e empresta para quem está na primeira cobrança do mesmo plano', () => {
    const unknown = { cycle: null };
    const sales = [
      charge('2026-11-10', {}, unknown), charge('2026-12-10', {}, unknown),
      charge('2026-12-15', { customer_email: 'bia@x.com' }, { ...unknown, id: 's2' }),
    ];
    expect(subscriptionsFromSales(sales).unmeasured).toBe(0);
    expect(metrics(sales)).toMatchObject({ mrr: 100, activeSubscribers: 2 });
  });

  it('sem como saber o ciclo ou o valor em reais, fica fora e é contada', () => {
    const sales = [
      charge('2026-12-10', {}, { cycle: null }),
      charge('2026-12-10', { currency: 'USD', product_name: 'Outro' }, { id: 's2' }),
      charge('2026-12-10', { product_name: 'Terceiro' }, { id: 's3' }),
    ];
    expect(subscriptionsFromSales(sales)).toMatchObject({ unmeasured: 2, subscriptions: [{ id: 'kiwify:s3' }] });
  });

  it('período de teste (cobrança de zero) não é assinante', () => {
    expect(subscriptionsFromSales([charge('2026-12-10', { amount: 0 })])).toEqual({ subscriptions: [], unmeasured: 0 });
  });
});
