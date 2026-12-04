import { describe, expect, it } from 'vitest';
import { timeline } from './journeyTimeline';
import type { JourneyStep } from '@/hooks/useSales';

const step = (sessionId: string, at: string): JourneyStep => ({
  sessionId, at, isAd: true, returned: false, referrer: null, pages: [],
  utm: { source: 'FB', medium: null, campaign: null, content: null, term: null },
});
const buy = (at: string, sessionId?: string | null) => ({ at, product: 'Pack', amount: 47, currency: 'BRL', sessionId });

describe('timeline', () => {
  it('a compra fica na visita do anúncio que a trouxe, não vira um passo a mais', () => {
    const items = timeline({ steps: [step('s1', '2026-12-01T10:00:00Z'), step('s2', '2026-12-02T10:00:00Z')], purchases: [buy('2026-12-02T10:05:00Z', 's2')] });
    expect(items).toHaveLength(2);
    expect(items[1].purchases).toHaveLength(1);
    expect(items[0].purchases).toHaveLength(0);
  });

  it('sem visita casada, vai para a última visita antes da compra; antes de qualquer visita, fica sozinha', () => {
    const items = timeline({
      steps: [step('s1', '2026-12-01T10:00:00Z'), step('s2', '2026-12-02T10:00:00Z')],
      purchases: [buy('2026-12-01T11:00:00Z'), buy('2026-11-30T10:00:00Z', 'outra')],
    });
    expect(items).toHaveLength(3);
    expect(items[0].step).toBeUndefined();
    expect(items[1].purchases).toHaveLength(1);
  });
});
