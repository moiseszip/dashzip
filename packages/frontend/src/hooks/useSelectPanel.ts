import { useLocation, useNavigate } from 'react-router-dom';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';
import { ALL_PANELS, isOverviewPage } from '@/lib/pageQueries';

/** Navegação disparada pelo seletor, inclusive quando ele é aberto em Configurações. */
export function useSelectPanel() {
  const { setActiveWorkspace } = useWorkspaceContext();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return (id: string) => {
    setActiveWorkspace(id);
    if (id === ALL_PANELS && !isOverviewPage(pathname)) navigate('/finance', { replace: true });
  };
}
