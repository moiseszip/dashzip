import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutIntegrationsSection } from './CheckoutIntegrationsSection';
import { StreamingModeProvider } from '@/contexts/StreamingModeContext';

const fixtures = vi.hoisted(() => ({
  settings: {
    tracking_platform: 'wiapy',
    tracking_platforms: ['wiapy', 'kiwify'],
    tracking_param: 'utm_term',
    tracking_domain: 'track.fixture.test',
    meta_pixel_id: null,
    meta_test_event_code: null,
    meta_mirror_browser: false,
    has_capi_token: false,
  } as Record<string, unknown>,
  integrations: [] as Record<string, unknown>[],
  save: vi.fn(),
  saveIntegration: vi.fn(),
}));

vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspaceContext: () => ({ activeWorkspaceId: 'fixture-workspace' }),
}));
vi.mock('@/hooks/useCapi', () => ({
  useCapiSettings: () => ({ settings: fixtures.settings, save: fixtures.save, saving: false, loading: false, error: null }),
}));
vi.mock('@/hooks/useCheckoutIntegrations', () => ({
  useCheckoutIntegrations: () => ({
    integrations: fixtures.integrations,
    loading: false,
    saving: false,
    saveIntegration: fixtures.saveIntegration,
    toggleIntegration: vi.fn(),
    deleteIntegration: vi.fn(),
    generateWebhookUrl: (p: string) => `https://track.fixture.test/api/webhooks/${p}`,
  }),
}));

function renderSection() {
  return render(
    <MemoryRouter>
      <StreamingModeProvider>
        <CheckoutIntegrationsSection />
      </StreamingModeProvider>
    </MemoryRouter>,
  );
}

describe('Rastreio de Vendas com vários checkouts no painel', () => {
  const baseSettings = { ...fixtures.settings };
  beforeEach(() => {
    fixtures.settings = { ...baseSettings };
    fixtures.save.mockReset().mockResolvedValue(fixtures.settings);
    fixtures.saveIntegration.mockReset().mockResolvedValue(true);
    fixtures.integrations = [
      { id: 'int-1', platform: 'wiapy', name: 'Wiapy Loja', webhook_secret: 'segredo', is_active: true, last_webhook_at: null },
    ];
  });

  it('mostra os checkouts marcados, o parâmetro de cada um e o webhook que falta', () => {
    renderSection();
    expect(screen.getByRole('button', { name: 'Plataformas de checkout' })).toHaveTextContent('Wiapy, Kiwify');
    expect(screen.getByText(/Cada link de checkout recebe o indexador/)).toBeInTheDocument();
    expect(screen.getByText(/não diz de qual plataforma é/)).toBeInTheDocument();
    // Wiapy já tem webhook; só a Kiwify ganha o botão.
    expect(screen.getByRole('button', { name: /Criar webhook da Kiwify/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Criar webhook da Wiapy/ })).not.toBeInTheDocument();
    // Wiapy usa o utm_term, a Kiwify não: o padrão segue com ele, para o posicionamento da Kiwify.
    expect(screen.getByText(/utm_source=FB&utm_campaign/)).toHaveTextContent('utm_term={{placement}}');
    expect(screen.getByText(/ele guarda o posicionamento das outras/)).toBeInTheDocument();
  });

  it('só checkouts que usam o utm_term: o padrão sai sem ele', () => {
    fixtures.settings = { ...fixtures.settings, tracking_platforms: ['wiapy'] };
    renderSection();
    expect(screen.getByText(/utm_source=FB&utm_campaign/)).not.toHaveTextContent('utm_term');
  });

  it('webhook novo de um checkout fora da lista marca o checkout no painel', async () => {
    fixtures.settings = { ...fixtures.settings, tracking_platforms: ['wiapy'] };
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /Criar outro webhook/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Kiwify/ }));
    fireEvent.change(await screen.findByPlaceholderText('Ex: Produto Digital A'), { target: { value: 'Kiwify Loja' } });
    const [token] = screen.getAllByPlaceholderText(/token|aqui/i).filter((el) => (el as HTMLInputElement).value === '');
    fireEvent.change(token, { target: { value: 'segredo-kiwify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(fixtures.save).toHaveBeenCalledWith({ tracking_platforms: ['wiapy', 'kiwify'] }));
    expect(fixtures.saveIntegration).toHaveBeenCalledWith(expect.objectContaining({ platform: 'kiwify', name: 'Kiwify Loja' }));
  });

  it('editar um webhook existente não mexe na lista', async () => {
    fixtures.settings = { ...fixtures.settings, tracking_platforms: ['kiwify'] };
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(fixtures.saveIntegration).toHaveBeenCalled());
    expect(fixtures.save).not.toHaveBeenCalled();
  });
});
