import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CopyUpdatePrompt } from '@/components/CopyUpdatePrompt';
import { useUpdates } from '@/hooks/useUpdates';
import { INSTALLED_UPDATES, type Update } from '@/lib/updates';

const dateOf = (update: Update) => update.id.slice(0, 10).split('-').reverse().join('/');

function UpdateList({ updates }: { updates: Update[] }) {
  return (
    <ul className="space-y-4">
      {updates.map((update) => (
        <li key={update.id} className="space-y-1">
          <p className="text-sm font-medium">{update.title} <span className="font-normal text-muted-foreground">· {dateOf(update)}</span></p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {update.highlights.map((text) => <li key={text}>{text}</li>)}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function UpdatesCard() {
  const { pending, isPending, isError, isFetching, refetch } = useUpdates(true);
  const status = isPending
    ? 'Verificando se há versão nova…'
    : isError
      ? 'Não foi possível verificar agora.'
      : pending.length === 0
        ? 'O seu Dash.zip está atualizado.'
        : pending.length === 1 ? 'Há 1 atualização disponível.' : `Há ${pending.length} atualizações disponíveis.`;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Atualizações</CardTitle>
          <CardDescription role="status">{status}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {pending.length > 0 && (
            <>
              <UpdateList updates={pending} />
              <CopyUpdatePrompt key={pending[0].id} pending={pending} />
            </>
          )}
          <Button variant="outline" className="min-h-11 gap-2" disabled={isFetching} onClick={() => void refetch()}>
            {isFetching && <Loader2 className="animate-spin" aria-hidden="true" />}
            Verificar de novo
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Já instaladas</CardTitle>
        </CardHeader>
        <CardContent><UpdateList updates={INSTALLED_UPDATES} /></CardContent>
      </Card>
    </div>
  );
}
