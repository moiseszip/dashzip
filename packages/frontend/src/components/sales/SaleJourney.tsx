import { Loader2, ShoppingBag } from 'lucide-react';
import { useMask } from '@/contexts/StreamingModeContext';
import { useSaleJourney, type JourneyStep, type JourneyUtm, type SaleJourneyResponse } from '@/hooks/useSales';
import { cn } from '@/lib/utils';
import { timeline } from './journeyTimeline';

const UTM_FIELDS = [
  ['source', 'origem'],
  ['medium', 'meio'],
  ['campaign', 'campanha'],
  ['content', 'conteúdo'],
  ['term', 'termo'],
] as const;

const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

/** "https://arch.loja.com/b?x=1" → "arch.loja.com/b". */
function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return url;
  }
}

function UtmLine({ utm, empty }: { utm: JourneyUtm | null; empty: string }) {
  const { maskUtm } = useMask();
  const fields = UTM_FIELDS.filter(([key]) => utm?.[key]);
  if (!utm || !fields.length) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5">
      {fields.map(([key, label]) => (
        <span key={key} className="min-w-0 break-all">
          <span className="text-muted-foreground">{label}: </span>
          <span className="font-medium text-foreground">{maskUtm(`utm_${key}`, utm[key])}</span>
        </span>
      ))}
    </span>
  );
}

function StepPages({ step }: { step: JourneyStep }) {
  if (!step.pages.length) return null;
  return (
    <ul className="space-y-0.5 text-muted-foreground">
      {step.pages.map((p, i) => (
        <li key={i} className={cn('break-all', p.type === 'checkout_click' && 'text-warning')}>
          {p.type === 'checkout_click' ? 'Clicou no checkout em' : 'Abriu'} {pagePath(p.url)}
        </li>
      ))}
    </ul>
  );
}

type Purchase = SaleJourneyResponse['purchases'][number];

function Bought({ purchase }: { purchase: Purchase }) {
  const { mask } = useMask();
  return (
    <p className="flex min-w-0 items-center gap-1.5 font-medium text-success">
      <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Comprou {mask('product', purchase.product)} · {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: purchase.currency }).format(purchase.amount)}
        <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{time.format(new Date(purchase.at))}</span>
      </span>
    </p>
  );
}

/** Último clique e a jornada numerada até o pedido. Usado em Vendas e em Jornada do cliente. */
/** `fallbackUtm`: UTMs do pedido, para o último clique de pedido sem linha gravada (lido só da Wiapy). */
export function SaleJourney({ lineIds, fallbackUtm = null, workspaceId }: { lineIds: string[]; fallbackUtm?: JourneyUtm | null; workspaceId?: string }) {
  const { journey, loading, error } = useSaleJourney(lineIds, true, workspaceId);
  const { enabled, scrub } = useMask();
  if (loading) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Carregando a jornada" />;
  if (error) return <p className="text-xs text-destructive">{scrub(error)}</p>;
  const items = journey ? timeline(journey) : [];

  return (
    <div className="space-y-3 text-xs">
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Último clique</h3>
        <UtmLine utm={journey ? journey.lastClick : fallbackUtm} empty="Sem UTM" />
      </div>
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Jornada</h3>
        {!items.length ? (
          <p className="text-muted-foreground">Nenhuma visita ligada a este pedido.</p>
        ) : (
          <ol className="space-y-3">
            {items.map((item, i) => (
              <li key={`${item.at}-${i}`} className="grid gap-x-4 gap-y-1 md:grid-cols-[10.5rem_minmax(0,1fr)]">
                <span className="tabular-nums text-muted-foreground">
                  {i + 1}. {dateTime.format(new Date(item.at))}
                </span>
                <div className="min-w-0 space-y-1">
                  {item.step && (
                    <>
                      <UtmLine
                        utm={item.step.utm}
                        empty={item.step.referrer && !enabled ? `Sem UTM, veio de ${pagePath(item.step.referrer)}` : enabled ? 'Sem UTM' : 'Direto, sem UTM'}
                      />
                      {item.step.returned && (
                        <p className="text-muted-foreground">Voltou ao site sem clicar de novo. A UTM é a do clique anterior.</p>
                      )}
                      {!enabled && <StepPages step={item.step} />}
                    </>
                  )}
                  {item.purchases.map((p, k) => <Bought key={k} purchase={p} />)}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
      {journey?.truncated && <p className="text-[11px] text-muted-foreground">Mostrando as 50 visitas mais recentes antes da compra.</p>}
    </div>
  );
}
