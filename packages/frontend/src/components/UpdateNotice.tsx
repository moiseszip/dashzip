import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CopyUpdatePrompt } from '@/components/CopyUpdatePrompt';
import { useAuth } from '@/contexts/AuthContext';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import { useUpdates } from '@/hooks/useUpdates';
import { dismissUpdate, readDismissedUpdate } from '@/lib/updates';

/**
 * Aviso de versão nova, só para quem administra a instância. Fechar ou copiar
 * o prompt guarda a versão neste aparelho: o aviso só volta na próxima, e a
 * pendência continua em Configurações → Atualizações.
 */
export function UpdateNotice() {
  const { user } = useAuth();
  const { pathname, search } = useLocation();
  const isAdmin = useIsAdmin();
  const { pending } = useUpdates(isAdmin);
  const [closed, setClosed] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const latest = pending[0];
  const onUpdatesTab = pathname === '/settings' && new URLSearchParams(search).get('tab') === 'updates';
  if (!isAdmin || !user?.id || !latest || closed === latest.id || onUpdatesTab) return null;
  if (copied !== latest.id && readDismissedUpdate(user.id) === latest.id) return null;

  const close = () => {
    dismissUpdate(user.id, latest.id);
    setClosed(latest.id);
  };
  const markCopied = () => {
    setCopied(latest.id);
    dismissUpdate(user.id, latest.id);
  };

  return (
    <section
      aria-label="Atualização disponível"
      className="fixed inset-x-3 bottom-[calc(var(--app-bottom-nav-h)+0.75rem)] z-30 space-y-3 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-xl animate-page-in sm:left-auto sm:right-4 sm:w-96 lg:bottom-4"
    >
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">
            {pending.length === 1 ? 'Atualização disponível' : `${pending.length} atualizações disponíveis`}
          </p>
          <h2 className="text-sm font-semibold">{latest.title}</h2>
          {latest.highlights[0] && <p className="line-clamp-3 text-sm text-muted-foreground">{latest.highlights[0]}</p>}
          <Link to="/settings?tab=updates" className="inline-block py-1 text-sm underline underline-offset-4">Ver o que mudou</Link>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <CopyUpdatePrompt key={latest.id} pending={pending} onCopied={markCopied} />
        <Button variant="ghost" className="min-h-11" onClick={close}>{copied === latest.id ? 'Fechar' : 'Agora não'}</Button>
      </div>
    </section>
  );
}
