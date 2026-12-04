import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

interface RouteFallbackProps {
  label?: string;
  scope?: 'content' | 'overlay' | 'screen';
  className?: string;
}

/** Por padrão, o indicador ocupa só o espaço reservado ao conteúdo em espera. */
export function RouteFallback({ label = 'Carregando tela', scope = 'content', className }: RouteFallbackProps) {
  const indicator = (
    <div
      className={cn(
        'animate-fallback-in grid place-items-center',
        scope === 'screen' && 'fixed inset-0 z-[100] bg-background/80 backdrop-blur-md',
        scope === 'content' && 'min-h-[45dvh]',
        scope === 'overlay' && 'absolute inset-0 z-10 rounded-lg bg-background/60 backdrop-blur-sm',
        className,
      )}
      role="status"
      aria-label={label}
    >
      <div className={cn(scope === 'overlay' && 'absolute left-1/2 top-[min(50%,35dvh)] -translate-x-1/2 -translate-y-1/2')} aria-hidden="true">
        <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin" />
      </div>
    </div>
  );
  return scope === 'screen' ? createPortal(indicator, document.body) : indicator;
}
