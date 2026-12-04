import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { childStatusPlan } from '@/lib/campaigns';

const rows = [
  { id: '1', name: 'A', status: 'ACTIVE' },
  { id: '2', name: 'B', status: 'PAUSED' },
  { id: '3', name: 'C', status: 'PAUSED' },
  { id: '4', name: 'D', status: 'ARCHIVED' },
  { id: '5', name: 'E', status: null },
];

describe('childStatusPlan', () => {
  it('ativa só os pausados e conta os já ativos e os travados', () => {
    const plan = childStatusPlan(rows, 'activate');
    expect(plan.targets.map((row) => row.id)).toEqual(['2', '3']);
    expect(plan.unchanged).toBe(1);
    expect(plan.locked).toBe(2);
  });

  it('pausa só os ativos', () => {
    const plan = childStatusPlan(rows, 'pause');
    expect(plan.targets.map((row) => row.id)).toEqual(['1']);
    expect(plan.unchanged).toBe(2);
  });

  it('lista vazia não gera ação', () => {
    expect(childStatusPlan([], 'activate')).toEqual({ targets: [], unchanged: 0, locked: 0 });
  });
});
