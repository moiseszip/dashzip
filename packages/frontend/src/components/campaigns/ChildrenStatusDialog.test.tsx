import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChildrenStatusDialog } from './ChildrenStatusDialog';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/api', () => ({ api: { get, post } }));

it('lê os conjuntos da campanha, inclusive pausados sem entrega, e ativa só os pausados', async () => {
  get.mockResolvedValue({
    warnings: [],
    rows: [
      { id: '111111', name: 'A', campaignId: 'c1', status: 'ACTIVE' },
      { id: '222222', name: 'B', campaignId: 'c1', status: 'PAUSED' },
      { id: '333333', name: 'C', campaignId: 'c1', status: null },
    ],
  });
  post.mockResolvedValue({ validateOnly: false, results: [{ objectId: '222222', ok: true }] });
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChildrenStatusDialog dashboardId="painel" period={{ since: '2026-11-25', until: '2026-12-01' }}
        target={{ campaign: { id: 'c1', name: 'Campanha' }, level: 'adset', action: 'activate' }} onClose={onClose} />
    </QueryClientProvider>,
  );

  expect(await screen.findByText(/vai ser/)).toBeInTheDocument();
  expect(get.mock.calls[0][0]).toContain('level=adset');
  expect(get.mock.calls[0][0]).toContain('parentIds=c1&includeIdle=1');
  expect(screen.getByText(/1 já está ativo\./)).toBeInTheDocument();
  expect(screen.getByText(/1 arquivado ou excluído/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Ativar 1 na Meta' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(post).toHaveBeenCalledWith('/campaigns/painel/actions', {
    items: [{ objectId: '222222', level: 'adset', action: 'activate' }],
  });
});
