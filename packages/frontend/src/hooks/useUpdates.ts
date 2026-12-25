import { useQuery } from '@tanstack/react-query';
import { fetchPublishedUpdates, pendingUpdates } from '@/lib/updates';

/** Atualizações publicadas que faltam aqui. Falha de rede não vira aviso: só a aba de Configurações mostra. */
export function useUpdates(enabled: boolean) {
  const query = useQuery({
    queryKey: ['dashzip-updates'],
    queryFn: fetchPublishedUpdates,
    enabled,
    retry: false,
    staleTime: 60 * 60_000,
    refetchInterval: 6 * 60 * 60_000,
  });
  return { ...query, pending: query.data ? pendingUpdates(query.data) : [] };
}
