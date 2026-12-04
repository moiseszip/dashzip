import { useMemo, useState } from 'react';
import { ChevronDown, Loader2, Search } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { NoWorkspace } from '@/components/NoWorkspace';
import { RouteFallback } from '@/components/RouteFallback';
import { SaleJourney } from '@/components/sales/SaleJourney';
import { ResultDatePicker } from '@/components/summary/ResultDatePicker';
import { Segmented } from '@/components/ui/segmented';
import { useMask } from '@/contexts/StreamingModeContext';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';
import { useJourneys, type ContributionRow, type JourneyCustomer, type JourneyLevel } from '@/hooks/useSales';
import { presetSelection, type ResultDateSelection } from '@/lib/resultDates';
import { cn } from '@/lib/utils';

const LEVELS: { value: JourneyLevel; label: string }[] = [
  { value: 'ad', label: 'Anúncios' },
  { value: 'adset', label: 'Conjuntos' },
  { value: 'campaign', label: 'Campanhas' },
];
const ROWS = 30;

const money = (value: number, currency: string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value);
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** 4 → "4 min", 150 → "2,5 h", 4000 → "2,8 dias". */
export function duration(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const [value, unit] = minutes < 1440 ? [minutes / 60, 'h'] : [minutes / 1440, 'dias'];
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${unit}`;
}

/** De onde veio cada pedido antes do último clique, e quanto cada anúncio contribuiu. */
export default function Journey() {
  const { activeWorkspace } = useWorkspaceContext();
  const [date, setDate] = useState<ResultDateSelection>(() => presetSelection('last7'));
  const { data, loading, fetching, error } = useJourneys(date.range);
  const { scrub } = useMask();
  const s = data?.summary;
  const share = (n: number) => (s?.orders ? `${percent.format(n / s.orders)} dos pedidos` : undefined);

  return (
    <DashboardLayout wide>
      <div className="space-y-5 animate-dash-in">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Jornada do cliente</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              O caminho até a compra nos pedidos aprovados recebidos por webhook
              {fetching && !loading && <Loader2 className="ml-2 inline h-3 w-3 animate-spin" />}
            </p>
          </div>
          <div className="w-full min-w-[9rem] space-y-1 sm:w-auto">
            <p className="text-xs font-medium text-muted-foreground">Data</p>
            <ResultDatePicker value={date} onApply={setDate} showCompare={false} align="end" className="sm:w-56" />
          </div>
        </div>

        {!activeWorkspace ? (
          <NoWorkspace />
        ) : loading ? (
          <RouteFallback label="Carregando jornadas" />
        ) : error && !data ? (
          <p className="text-sm text-destructive">{scrub(error)}</p>
        ) : data && s ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Com jornada" value={`${s.tracked} de ${s.orders}`} detail={share(s.tracked)} hint="Pedidos aprovados ligados a pelo menos uma visita rastreada" />
              <Stat label="Mais de uma visita" value={String(s.multiVisit)} detail={share(s.multiVisit)} />
              <Stat label="Dois ou mais anúncios" value={String(s.multiAd)} detail={share(s.multiAd)} hint="Clicou em anúncios diferentes nos 7 dias antes da compra" />
              <Stat label="Anúncio sem o crédito" value={String(s.hiddenByLastClick)} detail={share(s.hiddenByLastClick)} hint="O último clique foi bio, DM ou direto, mas havia clique em anúncio nos 7 dias antes" />
              <Stat label="Tempo até comprar" value={duration(s.medianMinutes)} detail="Mediana desde a 1ª visita" hint="Conta as visitas de até 30 dias antes do período" />
            </div>
            {error && <p className="text-xs text-destructive">{scrub(error)}</p>}
            {data.truncated && <p className="text-xs text-muted-foreground">Período com muitas vendas: mostrando as 2000 linhas mais recentes.</p>}
            <Contribution data={data.contribution} currency={s.currency} />
            <Customers customers={data.customers} />
          </>
        ) : null}
      </div>
    </DashboardLayout>
  );
}

function Stat({ label, value, detail, hint }: { label: string; value: string; detail?: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-foreground/10 p-4" title={hint}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-xl font-semibold tabular-nums max-[420px]:text-base">{value}</p>
      {detail && <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{detail}</p>}
    </div>
  );
}

function Contribution({ data, currency }: { data: Record<JourneyLevel, ContributionRow[]>; currency: string }) {
  const [level, setLevel] = useState<JourneyLevel>('ad');
  const [all, setAll] = useState(false);
  const { mask } = useMask();
  const [onlyAssisted, setOnlyAssisted] = useState(false);
  const rows = onlyAssisted ? data[level].filter((r) => r.lastClick === 0) : data[level];
  const assistedCount = data[level].filter((r) => r.lastClick === 0).length;
  const th = 'px-3 py-2 text-right font-medium';
  const td = 'px-3 py-2.5 text-right tabular-nums';

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Contribuição para as vendas</h2>
          <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
            Assistida é a venda em que o anúncio foi clicado até 7 dias antes, mas o último clique foi de outra origem. A mesma venda
            pode aparecer em mais de uma linha: não some as assistidas.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Segmented<'all' | 'assisted'>
            label="Filtro de contribuição"
            fill
            value={onlyAssisted ? 'assisted' : 'all'}
            onChange={(v) => setOnlyAssisted(v === 'assisted')}
            options={[{ value: 'all', label: 'Todos' }, { value: 'assisted', label: `Só assistiram (${assistedCount})` }]}
          />
          <Segmented<JourneyLevel> label="Nível" fill value={level} onChange={setLevel} options={LEVELS} />
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-foreground/10">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">{onlyAssisted ? 'Nenhum só assistiu neste período.' : 'Nenhuma venda com clique em anúncio neste período.'}</p>
        ) : (
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="border-b border-foreground/10 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Nome</th>
                <th className={th}>Último clique</th>
                <th className={th}>Assistidas</th>
                <th className={th}>Primeiro clique</th>
                <th className={th}>Compradores</th>
                <th className={th}>Receita último clique</th>
                <th className={th}>Receita assistida</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/5">
              {(all ? rows : rows.slice(0, ROWS)).map((r) => (
                <tr key={r.id}>
                  <td className="max-w-[10rem] px-3 py-2.5 sm:max-w-[20rem]">
                    <span className="block truncate" title={mask(level, r.name)}>{mask(level, r.name)}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {level !== 'campaign' && mask('campaign', r.campaign)}
                    </span>
                    {r.lastClick === 0 && <span className="text-[11px] text-warning">Só assistiu: aparece com zero venda em Campanhas</span>}
                  </td>
                  <td className={td}>{r.lastClick}</td>
                  <td className={cn(td, r.assisted > 0 && 'font-medium')}>{r.assisted}</td>
                  <td className={td}>{r.firstClick}</td>
                  <td className={td}>{r.buyers}</td>
                  <td className={td}>{money(r.lastClickRevenue, currency)}</td>
                  <td className={td}>{money(r.assistedRevenue, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {rows.length > ROWS && !all && <MoreButton onClick={() => setAll(true)}>Mostrar todos ({rows.length})</MoreButton>}
    </section>
  );
}

function MoreButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="min-h-10 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      {children}
    </button>
  );
}

function Customers({ customers }: { customers: JourneyCustomer[] }) {
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(ROWS);
  const { enabled, mask } = useMask();
  const found = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return customers;
    // No modo streaming a busca acha só pelo apelido.
    return customers.filter((c) =>
      (enabled ? [mask('customer', c.name)] : [c.name, c.email, ...c.products, ...c.ads]).some((v) => v?.toLowerCase().includes(term)),
    );
  }, [customers, search, enabled, mask]);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Compradores</h2>
        <label className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Buscar cliente, produto ou anúncio"
            placeholder="Buscar cliente, produto ou anúncio"
            className="h-11 w-full rounded-md border border-foreground/10 bg-transparent pl-8 pr-3 text-base outline-none placeholder:text-muted-foreground focus:border-foreground/30 sm:h-8 sm:text-sm"
          />
        </label>
      </div>
      <div className="overflow-hidden rounded-lg border border-foreground/10">
        {found.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {customers.length ? 'Nenhum comprador com essa busca.' : 'Nenhuma venda aprovada neste período.'}
          </p>
        ) : (
          <ul className="divide-y divide-foreground/5">
            {found.slice(0, limit).map((c) => <CustomerRow key={c.id} customer={c} />)}
          </ul>
        )}
      </div>
      {found.length > limit && <MoreButton onClick={() => setLimit(limit + ROWS)}>Mostrar mais ({found.length - limit})</MoreButton>}
      <p className="text-xs text-muted-foreground">
        A jornada junta as visitas do mesmo navegador e os navegadores que compraram com o mesmo e-mail. Quem só viu o anúncio, sem
        abrir a página, não aparece: essa parte só o Gerenciador de Anúncios mede.
      </p>
    </section>
  );
}

function CustomerRow({ customer: c }: { customer: JourneyCustomer }) {
  const [open, setOpen] = useState(false);
  const { mask } = useMask();
  const who = c.name ? mask('customer', c.name) : c.email ? mask('email', c.email) : 'Sem nome';
  const ads = c.ads.map((ad) => mask('ad', ad.split('|')[0].trim()));
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-3 text-left text-sm transition-colors hover:bg-foreground/[0.03] sm:px-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_8rem_auto]"
      >
        <span className="min-w-0">
          <span className="block truncate">{who}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {shortDate.format(new Date(c.lastSoldAt))} · {c.products.map((p) => mask('product', p)).join(', ')}
          </span>
        </span>
        <span className="col-span-2 row-start-2 min-w-0 truncate text-xs text-muted-foreground md:col-span-1 md:row-start-auto">
          {ads.length ? ads.join(' → ') : c.visits ? 'Nenhum clique em anúncio nos 7 dias antes' : 'Sem visita rastreada'}
        </span>
        <span className="hidden text-xs tabular-nums text-muted-foreground md:block">
          {c.visits} {c.visits === 1 ? 'visita' : 'visitas'}
          <span className="block">{duration(c.minutesToBuy)}</span>
        </span>
        <span className="flex items-center gap-2 justify-self-end">
          <span className="flex flex-col items-end">
            <span className="font-medium tabular-nums">{money(c.revenue, c.currency)}</span>
            <span className="text-[11px] text-muted-foreground">{c.orders} {c.orders === 1 ? 'pedido' : 'pedidos'}</span>
          </span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </span>
      </button>
      {open && (
        <div className="border-t border-foreground/5 bg-foreground/[0.02] px-4 py-4">
          <SaleJourney lineIds={c.lineIds} />
        </div>
      )}
    </li>
  );
}
