import type { Level } from '@/lib/campaigns';
import { dashboardSessionKey } from '@/lib/queryClient';
import { presetSelection, RESULT_DATE_PRESETS, type ResultDateSelection } from '@/lib/resultDates';

export type StatusFilter = 'all' | 'active' | 'paused';

interface CampaignView {
  level: Level;
  date: ResultDateSelection;
  search: string;
  statusFilter: StatusFilter;
}

const LEVELS: readonly Level[] = ['account', 'campaign', 'adset', 'ad'];
const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'active', 'paused'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function readCampaignView(workspaceId: string): CampaignView {
  const defaults: CampaignView = { level: 'campaign', date: presetSelection('today'), search: '', statusFilter: 'all' };
  const key = dashboardSessionKey(workspaceId);
  if (!key) return defaults;

  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<CampaignView> | null;
    if (!saved) return defaults;

    const selection = saved.date;
    let date = defaults.date;
    if (selection?.preset === 'custom'
      && ISO_DAY.test(selection.range?.since) && ISO_DAY.test(selection.range?.until)) {
      date = { range: selection.range, preset: 'custom', compare: false };
    } else {
      const preset = RESULT_DATE_PRESETS.find(({ id }) => id === selection?.preset);
      if (preset) date = presetSelection(preset.id);
    }
    return {
      date,
      level: saved.level && LEVELS.includes(saved.level) ? saved.level : defaults.level,
      search: typeof saved.search === 'string' ? saved.search.slice(0, 200) : '',
      statusFilter: saved.statusFilter && STATUS_FILTERS.includes(saved.statusFilter) ? saved.statusFilter : 'all',
    };
  } catch {
    return defaults;
  }
}

export function saveCampaignView(workspaceId: string, view: CampaignView) {
  const key = dashboardSessionKey(workspaceId);
  if (key) {
    try { sessionStorage.setItem(key, JSON.stringify(view)); } catch { /* sem armazenamento */ }
  }
}
