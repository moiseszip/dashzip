import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { updatePrompt, type Update } from '@/lib/updates';

/** Botão principal da atualização. Sem permissão de copiar, mostra o texto para copiar à mão. */
export function CopyUpdatePrompt({ pending, onCopied }: { pending: Update[]; onCopied?: () => void }) {
  const [state, setState] = useState<'idle' | 'copied' | 'blocked'>('idle');
  const prompt = updatePrompt(pending);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setState('copied');
      onCopied?.();
    } catch {
      setState('blocked');
    }
  };

  return (
    <div className="space-y-2">
      <Button className="min-h-11 w-full gap-2 sm:w-auto" onClick={() => void copy()}>
        {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === 'copied' ? 'Prompt copiado' : 'Copiar prompt para atualizar'}
      </Button>
      <p role="status" className="text-xs text-muted-foreground">
        {state === 'copied' && 'Cole no Claude Code ou no Codex, aberto na pasta do seu Dash.zip.'}
        {state === 'blocked' && 'O navegador não deixou copiar. Selecione o texto abaixo.'}
      </p>
      {state === 'blocked' && (
        <textarea
          readOnly
          aria-label="Prompt para atualizar"
          value={prompt}
          onFocus={(event) => event.target.select()}
          className="h-32 w-full rounded-md border border-input bg-background p-2 text-base sm:text-xs"
        />
      )}
    </div>
  );
}
