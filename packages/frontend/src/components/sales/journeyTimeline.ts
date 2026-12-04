import type { JourneyStep, SaleJourneyResponse } from '@/hooks/useSales';

type Purchase = SaleJourneyResponse['purchases'][number];
type Item = { at: string; step?: JourneyStep; purchases: Purchase[] };

/**
 * Cada compra entra na visita em que aconteceu: a visita casada com o pedido
 * (sessionId) ou, sem ela, a última visita antes da compra. Compra sem visita
 * antes vira uma linha própria.
 */
export function timeline({ steps, purchases }: Pick<SaleJourneyResponse, 'steps' | 'purchases'>): Item[] {
  const items: Item[] = steps.map((step) => ({ at: step.at, step, purchases: [] }));
  const loose: Item[] = [];
  for (const purchase of [...purchases].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const own = purchase.sessionId ? items.find((i) => i.step!.sessionId === purchase.sessionId) : undefined;
    const before = items.filter((i) => Date.parse(i.at) <= Date.parse(purchase.at)).pop();
    const target = own ?? before;
    if (target) target.purchases.push(purchase);
    else loose.push({ at: purchase.at, purchases: [purchase] });
  }
  return [...loose, ...items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

