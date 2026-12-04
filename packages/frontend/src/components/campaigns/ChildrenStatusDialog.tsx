import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMask } from '@/contexts/StreamingModeContext';
import { useToast } from '@/hooks/use-toast';
import {
  actionErrorMessage, campaignsApi, childStatusPlan, runCampaignBatch, type DateRange,
} from '@/lib/campaigns';

export interface ChildrenStatusTarget {
  campaign: { id: string; name: string };
  level: 'adset' | 'ad';
  action: 'pause' | 'activate';
}

const NOUN = {
  adset: { one: 'conjunto', many: 'conjuntos' },
  ad: { one: 'anúncio', many: 'anúncios' },
} as const;

/**
 * Ativa ou pausa todos os conjuntos (ou anúncios) de uma campanha. Lê os filhos
 * na hora pela listagem de Campanhas, mostra quantos mudam e sempre confirma,
 * mesmo com "não perguntar de novo" ligado: é uma ação em massa.
 */
export function ChildrenStatusDialog({ dashboardId, period, target, onClose, onDone }: {
  dashboardId: string;
  period: DateRange;
  target: ChildrenStatusTarget | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { toast } = useToast();
  const { mask, scrub } = useMask();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const children = useQuery({
    queryKey: ['campaign-children', dashboardId, target?.level, target?.campaign.id, period.since, period.until],
    queryFn: () => campaignsApi.children(dashboardId, target!.level, period, [target!.campaign.id]),
    enabled: target !== null,
    // Status muda fora do painel: sempre relê ao abrir.
    staleTime: 0,
    gcTime: 60_000,
  });

  const noun = target ? NOUN[target.level] : NOUN.adset;
  const verb = target?.action === 'pause' ? 'Pausar' : 'Ativar';
  const wanted = target?.action === 'pause' ? 'pausados' : 'ativos';
  const rows = (children.data?.rows ?? []).filter((row) => row.campaignId === target?.campaign.id);
  const plan = target ? childStatusPlan(rows, target.action) : { targets: [], unchanged: 0, locked: 0 };
  const warnings = children.data?.warnings ?? [];
  // Ao reabrir, o cache pode ter status antigos: espera a leitura nova antes de liberar.
  const ready = !!children.data && !children.isFetching;
  const running = progress !== null;

  const close = () => { if (!running) onClose(); };

  const run = async () => {
    if (!target || plan.targets.length === 0) return;
    const items = plan.targets.map((row) => ({ objectId: row.id, level: target.level, action: target.action }));
    setProgress({ done: 0, total: items.length });
    try {
      const results = await runCampaignBatch(dashboardId, items, (done) => setProgress({ done, total: items.length }));
      const failed = results.filter((result) => !result.ok);
      const ok = results.length - failed.length;
      const doneLabel = target.action === 'pause' ? 'pausados' : 'ativados';
      if (failed.length === 0) {
        toast({ title: `${ok} ${ok === 1 ? noun.one : noun.many} ${doneLabel} na Meta` });
      } else {
        toast({
          title: `${ok} de ${results.length} ${noun.many} ${doneLabel}`,
          description: `${failed.length} não ${failed.length === 1 ? 'mudou' : 'mudaram'}: ${actionErrorMessage(failed[0].code, failed[0].message)}`,
          variant: 'destructive',
        });
      }
      onDone?.();
      onClose();
    } finally {
      setProgress(null);
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{verb} todos os {noun.many}?</DialogTitle>
          <DialogDescription className="break-words">{target && mask('campaign', target.campaign.name)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          {children.isFetching && <p className="text-muted-foreground">Lendo os {noun.many} na Meta…</p>}
          {children.isError && !children.isFetching && <p className="text-destructive">Não foi possível ler os {noun.many} desta campanha. Tente de novo.</p>}
          {ready && (
            <>
              {plan.targets.length > 0 ? (
                <p>
                  <strong>{plan.targets.length}</strong> {plan.targets.length === 1 ? noun.one : noun.many} {plan.targets.length === 1 ? 'vai' : 'vão'} ser{' '}
                  {target?.action === 'pause' ? 'pausado' : 'ativado'}{plan.targets.length === 1 ? '' : 's'}.
                </p>
              ) : (
                <p className="text-muted-foreground">Nenhum {noun.one} para mudar: {plan.unchanged > 0 ? `os que podem mudar já estão ${wanted}.` : warnings.length ? 'a leitura veio incompleta.' : `a campanha não tem ${noun.many} ativos ou pausados.`}</p>
              )}
              {plan.unchanged > 0 && plan.targets.length > 0 && (
                <p className="text-muted-foreground">{plan.unchanged} já {plan.unchanged === 1 ? `está ${wanted.slice(0, -1)}` : `estão ${wanted}`}.</p>
              )}
              {plan.locked > 0 && (
                <p className="text-muted-foreground">{plan.locked} arquivado{plan.locked === 1 ? '' : 's'} ou excluído{plan.locked === 1 ? '' : 's'} {plan.locked === 1 ? 'fica' : 'ficam'} como {plan.locked === 1 ? 'está' : 'estão'}.</p>
              )}
              {target?.action === 'activate' && plan.targets.length > 0 && (
                <p className="text-muted-foreground">Só ativa os {noun.many}. Se a campanha{target.level === 'ad' ? ' ou o conjunto' : ''} estiver pausada, a veiculação continua parada.</p>
              )}
              {warnings.length > 0 && (
                <div className="rounded-md bg-warning/10 p-2 text-xs text-warning">
                  <p className="font-medium">Avisos da leitura</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">{warnings.map((warning) => <li key={warning} className="break-words">{scrub(warning)}</li>)}</ul>
                </div>
              )}
            </>
          )}
          {progress && <p className="tabular-nums text-muted-foreground">Aplicando {progress.done} de {progress.total}…</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={running} onClick={close}>Cancelar</Button>
          <Button type="button" variant={target?.action === 'pause' ? 'destructive' : 'default'}
            disabled={running || !ready || plan.targets.length === 0} onClick={() => void run()}>
            {running ? 'Aplicando…' : `${verb} ${plan.targets.length || ''} na Meta`.replace('  ', ' ')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
