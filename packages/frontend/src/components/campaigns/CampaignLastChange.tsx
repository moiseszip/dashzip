import { displayDate } from '@/lib/costs';
import { formatCreated, formatCurrency, formatMetric, metricTone, type CampaignLastChange as LastChange } from '@/lib/campaigns';
import { dayInPanel, getActiveTimezone } from '@/lib/timezone';
import { cn } from '@/lib/utils';

export function CampaignLastChange({ change }: { change?: LastChange | null }) {
  if (!change) return <span className="text-muted-foreground" title="Sem alteração manual registrada">—</span>;

  const { at, budget, period, roi, sales } = change;
  const date = new Date(at);
  const hour = date.toLocaleTimeString('pt-BR', { timeZone: getActiveTimezone(), hour: '2-digit', minute: '2-digit' });
  const salesText = sales === null ? 'Vendas —' : `${formatMetric(sales, 'int')} ${sales === 1 ? 'venda' : 'vendas'}`;
  const budgetText = budget
    ? `${formatCurrency(budget.amount, budget.currency)}${budget.kind === 'daily' ? '/dia' : ' total'}`
    : 'Orçamento —';
  const tone = metricTone('roi', roi);
  const periodText = period && (period.since !== period.until
    ? `${displayDate(period.since)} a ${displayDate(period.until)}`
    : period.since !== dayInPanel(date) ? displayDate(period.since) : null);

  return (
    <div className="space-y-0.5 text-xs tabular-nums">
      <time dateTime={at} className="block font-medium text-foreground">{formatCreated(at)} às {hour}</time>
      <div className="text-muted-foreground">
        {salesText} · <span className={cn(tone === 'gain' && 'text-success', tone === 'loss' && 'text-destructive')}>ROI {formatMetric(roi, 'decimal')}</span>
      </div>
      <div className="text-muted-foreground" title="Orçamento anterior à mudança">{budgetText}</div>
      {periodText && <div className="text-[11px] text-muted-foreground">Período {periodText}</div>}
    </div>
  );
}
