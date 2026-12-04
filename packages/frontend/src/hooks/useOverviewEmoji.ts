import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import { api } from '@/lib/api';

const PATH = '/preferences/all/emoji';
type EmojiPreference = { emoji: string | null };

export function useOverviewEmoji() {
  const { user } = useAuth();
  const client = useQueryClient();
  const queryKey = ['overview-emoji', user?.id] as const;
  const { data, isPending } = useQuery({
    queryKey,
    enabled: !!user?.id,
    queryFn: () => api.get<EmojiPreference>(PATH),
  });
  const { mutate, isPending: saving } = useMutation({
    mutationFn: (emoji: string | null) => api.put<EmojiPreference>(PATH, { emoji }),
    onSuccess: (preference) => client.setQueryData(queryKey, preference),
    onError: () => toast({ title: 'Não foi possível salvar o emoji', variant: 'destructive' }),
  });
  return { emoji: data?.emoji ?? null, setEmoji: mutate, disabled: isPending || saving };
}
