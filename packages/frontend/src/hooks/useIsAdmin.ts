import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/api';
import { readCachedAdmin, writeCachedAdmin } from '@/lib/workspaceCache';

/**
 * A conta administra a instância? Só para decidir o que mostrar: o servidor
 * recusa as rotas de qualquer forma. A última resposta fica guardada no
 * aparelho: a tela aparece na hora e a consulta confirma em segundo plano.
 */
export function useIsAdmin(): boolean {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ['users-permissions', user?.id],
    queryFn: async () => {
      const result = await api.get<{ is_admin: boolean }>('/users/permissions');
      if (user?.id) writeCachedAdmin(user.id, result.is_admin);
      return result;
    },
    enabled: !!user?.id,
    staleTime: 10 * 60 * 1000,
    placeholderData: () => {
      const cached = readCachedAdmin(user?.id);
      return cached === undefined ? undefined : { is_admin: cached };
    },
  });
  return data?.is_admin ?? false;
}
