import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { UpdateNotice } from './UpdateNotice';
import { UpdatesCard } from './settings/UpdatesCard';
import { INSTALLED_UPDATES } from '@/lib/updates';

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => auth.admin }));

const entry = (id: string) => ({ id, title: `Versão ${id}`, highlights: ['Novidade'], migrations: ['20270101120000_a.sql'] });
const publish = (...ids: string[]) => vi.stubGlobal('fetch', vi.fn(async () => (
  { ok: true, json: async () => [...ids.map(entry), ...INSTALLED_UPDATES] })));
const show = (ui = <UpdateNotice />, path = '/finance') => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></QueryClientProvider>,
);
const settle = () => waitFor(() => expect(fetch).toHaveBeenCalled()).then(() => new Promise((done) => setTimeout(done, 20)));
const notice = () => screen.queryByRole('region', { name: 'Atualização disponível' });

describe('aviso de atualização', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    auth.admin = true;
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  });

  it('"Agora não" fecha até sair outra versão', async () => {
    publish('2027-01-01');
    const first = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Agora não' }));
    expect(notice()).toBeNull();
    first.unmount();

    const again = show();
    await settle();
    expect(notice()).toBeNull();
    again.unmount();

    publish('2027-01-02', '2027-01-01');
    show();
    expect(await screen.findByText('Versão 2027-01-02')).toBeTruthy();
    expect(screen.getByText('2 atualizações disponíveis')).toBeTruthy();
  });

  it('copia o prompt, confirma na tela e não insiste no próximo acesso', async () => {
    publish('2027-01-01');
    const first = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar prompt para atualizar' }));
    expect(await screen.findByRole('button', { name: 'Prompt copiado' })).toBeTruthy();
    expect(writeText.mock.calls[0][0]).toContain('supabase/migrations/20270101120000_a.sql');
    first.unmount();
    show();
    await settle();
    expect(notice()).toBeNull();
  });

  it('sem permissão de copiar, mostra o texto e não dispensa o aviso', async () => {
    publish('2027-01-01');
    writeText.mockRejectedValue(new Error('negado'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar prompt para atualizar' }));
    expect((await screen.findByLabelText('Prompt para atualizar') as HTMLTextAreaElement).value).toContain('git merge upstream/main');
    expect(localStorage.length).toBe(0);
  });

  it('não aparece atualizado, na aba Atualizações, nem para quem não é admin', async () => {
    publish();
    const current = show();
    await settle();
    expect(notice()).toBeNull();
    current.unmount();

    publish('2027-01-01');
    const tab = show(<UpdateNotice />, '/settings?tab=updates');
    await settle();
    expect(notice()).toBeNull();
    tab.unmount();

    auth.admin = false;
    publish('2027-01-01');
    show();
    expect(notice()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Configurações mostra a pendência mesmo depois de dispensada, e o erro de rede', async () => {
    localStorage.setItem('dashzip:update-dismissed:u1', '2027-01-01');
    publish('2027-01-01');
    const card = show(<UpdatesCard />);
    expect(await screen.findByText('Há 1 atualização disponível.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copiar prompt para atualizar' })).toBeTruthy();
    card.unmount();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    show(<UpdatesCard />);
    expect(await screen.findByText('Não foi possível verificar agora.')).toBeTruthy();
  });
});
