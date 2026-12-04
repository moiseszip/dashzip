import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import TestTracking from './TestTracking';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/api', () => ({ api: { get } }));
vi.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspaceContext: () => ({ activeWorkspace: { id: 'painel', name: 'Painel' } }),
}));

afterEach(() => localStorage.clear());

it('esconde a tabela parcial e volta a exibir o total após uma atualização completa', async () => {
  const day = '2026-11-25';
  const matrix = {
    since: day, until: day, days: [day], offers: [], accounts: [{ id: 'act_1', name: 'Conta' }],
    untrackedSales: { count: 0 },
    rows: [{
      id: 'c1', accountId: 'act_1', name: 'Campanha exemplo', offerId: null, accountCurrency: 'BRL',
      byDay: { [day]: { sales: 1, spend: 8, mediaTax: 0, grossRevenue: 20, netRevenue: 20, salesTax: 0,
        profit: 12, impressions: 90, clicks: 8, initiateCheckouts: 2 } },
    }],
  };
  let incomplete = true;
  get.mockImplementation(async (path: string) => path.includes('/changes')
    ? { changes: {}, warnings: [] }
    : { ...matrix, warnings: incomplete ? ['A Meta não respondeu.'] : [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><TestTracking /></QueryClientProvider>);

  expect(await screen.findByText('A Meta não respondeu.')).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();

  incomplete = false;
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
  expect(await screen.findByText('Campanha exemplo')).toBeInTheDocument();
  expect(screen.getByRole('table')).toBeInTheDocument();
});

it('consulta a saúde do checkout sem mídia e oculta os cards durante a falha da Wiapy', async () => {
  localStorage.setItem('dashzip:tests:filters:painel', JSON.stringify({ offers: ['oferta'] }));
  get.mockImplementation(async (path: string) => {
    if (path.includes('/changes')) return { changes: {}, warnings: [] };
    if (path.includes('/summary/')) return {
      salesSource: 'webhook', warnings: ['Wiapy indisponível.'],
      cards: [{ key: 'pendingSales', label: 'Vendas pendentes', value: 2, unit: 'int' }], charts: {},
    };
    return {
      since: '2026-11-25', until: '2026-11-25', days: [], rows: [], warnings: [],
      accounts: [{ id: 'act_1', name: 'Conta' }], untrackedSales: { count: 0 },
      offers: [{ id: 'oferta', name: 'Oferta exemplo', products: ['Produto'] }],
    };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><TestTracking /></QueryClientProvider>);

  expect(await screen.findByText('Wiapy indisponível.')).toBeInTheDocument();
  expect(screen.queryByText('Vendas pendentes')).not.toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(expect.stringMatching(/\/summary\/painel\?.*products=Produto&checkoutOnly=1/));
});
