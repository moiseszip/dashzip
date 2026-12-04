import { SupabaseService } from '../../shared/services/supabase.service';

export type ChangeLevel = 'campaign' | 'adset';

export const hasChangeColumn = (level: string): level is ChangeLevel => level === 'campaign' || level === 'adset';

/** Valores da linha que o operador usou para decidir, no período exibido. */
export interface ChangeContext {
  since: string;
  until: string;
  sales?: number | null;
  roi?: number | null;
  status?: string | null;
  dailyBudget?: number | null;
  lifetimeBudget?: number | null;
}

export interface CampaignLastChange {
  at: string;
  period: { since: string; until: string } | null;
  sales: number | null;
  roi: number | null;
  budget: { amount: number; kind: 'daily' | 'lifetime'; currency: string } | null;
}

export async function readCampaignLastChanges(db: ReturnType<SupabaseService['getClient']>, workspaceId: string, level: ChangeLevel) {
  const changes = new Map<string, CampaignLastChange>();
  const pageSize = 500;
  let after: string | null = null;
  for (;;) {
    const query = db.from('campaign_last_changes').select('object_id,snapshot')
      .eq('workspace_id', workspaceId).eq('level', level).order('object_id').limit(pageSize);
    if (after !== null) query.gt('object_id', after);
    const { data, error } = await query;
    if (error) throw error;
    for (const row of data) changes.set(row.object_id, row.snapshot as CampaignLastChange);
    if (data.length < pageSize) return changes;
    after = data[data.length - 1].object_id;
  }
}
