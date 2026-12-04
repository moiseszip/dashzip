import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { adjustBudget, budgetConversionFactor, formatBudgetInput, formatCurrency, parseBudgetInput, type ObjectRow } from '@/lib/campaigns';
import { useMask } from '@/contexts/StreamingModeContext';

type BudgetRow = Pick<ObjectRow, 'id' | 'name' | 'dailyBudget' | 'lifetimeBudget' | 'accountCurrency'>;

interface BudgetDialogProps<T extends BudgetRow> {
  row: T | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (row: T, kind: 'daily' | 'lifetime', value: number) => void;
  /** Moeda escolhida no topo da tela. Sem ela, o diálogo usa a moeda da conta. */
  viewCurrency?: string;
  /** Cotação USD→BRL (PTAX do último dia) para converter entre a moeda da conta e a da tela. */
  usdBrl?: number | null;
}

const PRESETS = [-30, -20, 20, 30];

/**
 * O valor aparece e é digitado na moeda escolhida no topo da tela. A Meta só aceita
 * a moeda da conta, então o envio converte de volta (PTAX do último dia) e o
 * rodapé mostra quanto vai para a Meta, para não trocar R$ por US$ sem perceber.
 */
export function BudgetDialog<T extends BudgetRow>({ row, busy, onClose, onConfirm, viewCurrency, usdBrl }: BudgetDialogProps<T>) {
  const kind: 'daily' | 'lifetime' = row?.dailyBudget != null || row?.lifetimeBudget == null ? 'daily' : 'lifetime';
  const current = row ? (kind === 'daily' ? row.dailyBudget : row.lifetimeBudget) : null;
  const accountCurrency = row?.accountCurrency ?? 'BRL';
  const factor = budgetConversionFactor(accountCurrency, viewCurrency, usdBrl);
  // Sem cotação, cai para a moeda da conta em vez de mostrar valor errado.
  const shownCurrency = factor === null ? accountCurrency : viewCurrency ?? accountCurrency;
  const rate = factor ?? 1;
  const converted = shownCurrency !== accountCurrency;
  const shownCurrent = current != null ? Math.round(current * rate * 100) / 100 : null;
  const [value, setValue] = useState('');
  // Preset guarda o valor exato na moeda da conta, sem perder centavos na ida e volta.
  const [preset, setPreset] = useState<{ text: string; account: number } | null>(null);
  const { mask } = useMask();

  useEffect(() => {
    setValue(shownCurrent != null ? formatBudgetInput(shownCurrent) : '');
    setPreset(null);
  }, [row?.id, shownCurrent]);

  const parsedValue = parseBudgetInput(value);
  const valid = parsedValue !== null && parsedValue > 0;
  const accountValue = !valid
    ? NaN
    : preset && preset.text === value
      ? preset.account
      : parsedValue === shownCurrent && current != null
        ? current
        : Math.max(0.01, Math.round((parsedValue / rate) * 100) / 100);
  const changed = valid && accountValue !== current;

  const applyPreset = (pct: number) => {
    if (current == null) return;
    const account = adjustBudget(current, pct);
    const text = formatBudgetInput(account * rate);
    setPreset({ text, account });
    setValue(text);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (row && valid && changed) onConfirm(row, kind, accountValue);
  };

  return (
    <Dialog open={row !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        {row && (
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Orçamento {kind === 'daily' ? 'diário' : 'total'}</DialogTitle>
              <DialogDescription className="break-words">{mask((row as { level?: 'campaign' | 'adset' | 'ad' }).level ?? 'campaign', row.name)}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="budget-value">Novo valor ({shownCurrency})</Label>
              <Input
                id="budget-value"
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                autoFocus
                value={value}
                onChange={(event) => setValue(event.target.value)}
                aria-describedby="budget-hint"
                className="h-12 text-lg tabular-nums sm:h-10 sm:text-sm"
              />
              {current != null && current > 0 && (
                <div className="grid grid-cols-4 gap-2" role="group" aria-label="Ajuste rápido sobre o valor atual">
                  {PRESETS.map((pct) => (
                    <Button key={pct} type="button" variant="outline" className="h-11 px-0 tabular-nums sm:h-9"
                      onClick={() => applyPreset(pct)}>
                      {pct > 0 ? '+' : '−'}{Math.abs(pct)}%
                    </Button>
                  ))}
                </div>
              )}
              <p id="budget-hint" className="text-xs text-muted-foreground">
                Atual: {formatCurrency(shownCurrent, shownCurrency)}
                {valid && changed && <> · Novo: {formatCurrency(accountValue * rate, shownCurrency)}</>}
                {converted
                  ? <>. A conta é em {accountCurrency}: vai para a Meta como {formatCurrency(valid ? accountValue : current, accountCurrency)} (PTAX {formatCurrency(usdBrl ?? null, 'BRL')}).</>
                  : <>. O valor vai direto para a Meta, na moeda da conta.</>}
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
              <Button type="submit" disabled={busy || !valid || !changed}>{busy ? 'Salvando...' : 'Salvar orçamento'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
