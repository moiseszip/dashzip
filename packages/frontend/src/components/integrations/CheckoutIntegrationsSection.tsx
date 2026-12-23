import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Plus, Clock, MoreHorizontal, Trash2 } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { CheckoutPlatform, CHECKOUT_PLATFORMS, CheckoutIntegration } from '@/types/checkout';
import { useCheckoutIntegrations } from '@/hooks/useCheckoutIntegrations';
import { CheckoutConfigModal } from './CheckoutConfigModal';
import { PlatformSelectorModal } from './PlatformSelectorModal';
import { TrackingSnippetCard } from './TrackingSnippetCard';
import { RouteFallback } from '@/components/RouteFallback';
import { useMask } from '@/contexts/StreamingModeContext';
import { useCapiSettings } from '@/hooks/useCapi';
import { findTrackingPlatform, panelPlatforms } from '@/lib/trackingPlatforms';

const PLATFORM_LOGOS: Partial<Record<CheckoutPlatform, { src: string; alt: string }>> = {
  hotmart: { src: '/hotmart-logo.png', alt: 'Hotmart' },
  kiwify: { src: '/kiwify-logo.jpg', alt: 'Kiwify' },
  kirvano: { src: '/kirvano-logo.png', alt: 'Kirvano' },
  guru: { src: '/guru-logo.jpg', alt: 'Guru Digital' },
  perfectpay: { src: '/perfectpay-logo.png', alt: 'Perfect Pay' },
  ticto: { src: '/ticto-logo.png', alt: 'Ticto' },
  payt: { src: '/payt-logo.png', alt: 'PayT' },
  cakto: { src: '/cakto-logo.jpg', alt: 'Cakto' },
  hubla: { src: '/hubla-logo.svg', alt: 'Hubla' },
  cartpanda: { src: '/cartpanda-logo.avif', alt: 'CartPanda' },
  ggcheckout: { src: '/ggcheckout-logo.png', alt: 'GG Checkout' },
  lastlink: { src: '/lastlink-logo.ico', alt: 'LastLink' },
  eduzz: { src: '/eduzz-logo.png', alt: 'Eduzz' },
  mundpay: { src: '/mundpay-logo.svg', alt: 'Mundpay' },
  monetizze: { src: '/monetizze-logo.svg', alt: 'Monetizze' },
  greenn: { src: '/greenn-logo.webp', alt: 'Greenn' },
};

export function CheckoutIntegrationsSection() {
  const [showPlatformSelector, setShowPlatformSelector] = useState(false);
  const [selectedIntegration, setSelectedIntegration] = useState<CheckoutIntegration | null>(null);
  const [selectedPlatformForNew, setSelectedPlatformForNew] = useState<CheckoutPlatform | null>(null);
  const [integrationToDelete, setIntegrationToDelete] = useState<CheckoutIntegration | null>(null);
  const { mask } = useMask();

  const {
    integrations,
    loading,
    saving,
    saveIntegration,
    toggleIntegration,
    deleteIntegration,
    generateWebhookUrl,
  } = useCheckoutIntegrations();
  const capi = useCapiSettings();


  const handleEdit = (integration: CheckoutIntegration) => {
    setSelectedIntegration(integration);
    setSelectedPlatformForNew(null);
  };

  const handlePlatformSelected = (platform: CheckoutPlatform) => {
    setSelectedPlatformForNew(platform);
    setSelectedIntegration(null);
  };

  const handleCloseConfig = () => {
    setSelectedIntegration(null);
    setSelectedPlatformForNew(null);
  };

  const isConfigOpen = !!(selectedIntegration || selectedPlatformForNew);
  const configPlatform = selectedIntegration?.platform || selectedPlatformForNew;
  const configIntegration = selectedIntegration || undefined;

  const handleSave = async (params: { name: string; token: string; useCommissionValue: boolean }) => {
    if (!configPlatform) return false;
    const saved = await saveIntegration({
      id: selectedIntegration?.id,
      platform: configPlatform,
      name: params.name,
      token: params.token,
      useCommissionValue: params.useCommissionValue,
    });
    if (saved && !selectedIntegration) await markPanelPlatform(configPlatform);
    return saved;
  };

  // Webhook novo de um checkout que não está no passo 1: o painel passa a
  // vender por ele, e o código da página precisa do parâmetro dele.
  const markPanelPlatform = async (platform: CheckoutPlatform) => {
    if (!capi.settings || !findTrackingPlatform(platform)) return;
    const ids = panelPlatforms(capi.settings).map((p) => p.id);
    if (ids.includes(platform)) return;
    try {
      await capi.save({ tracking_platforms: [...ids, platform] });
    } catch {
      // O webhook já foi salvo; o checkout pode ser marcado à mão no passo 1.
    }
  };

  const handleToggle = async (active: boolean) => {
    if (selectedIntegration) {
      await toggleIntegration(selectedIntegration.id, active);
    }
  };

  const handleDeleteFromModal = async () => {
    if (selectedIntegration) {
      await deleteIntegration(selectedIntegration.id);
    }
  };

  // Passo 4 do card de Rastreio de Vendas: cada checkout marcado no passo 1
  // que ainda não tem webhook ganha o botão dele; os já criados ficam listados.
  const renderAddButton = (platformIds: string[]) => {
    const chosen = platformIds.filter((id): id is CheckoutPlatform => id in CHECKOUT_PLATFORMS);
    if (chosen.length === 0) {
      return <p className="text-xs text-muted-foreground/70">Escolha o checkout no passo 1.</p>;
    }
    const missing = chosen.filter((id) => !integrations.some((i) => i.platform === id));
    if (missing.length === 0) {
      return (
        <Button variant="outline" size="sm" onClick={() => setShowPlatformSelector(true)}>
          <Plus className="mr-1.5 h-4 w-4" />
          Criar outro webhook
        </Button>
      );
    }
    return (
      <div className="flex flex-wrap gap-2">
        {missing.map((id) => (
          <Button key={id} size="sm" onClick={() => handlePlatformSelected(id)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Criar webhook da {CHECKOUT_PLATFORMS[id].name}
          </Button>
        ))}
      </div>
    );
  };

  const webhooks = (platformIds: string[]) => loading ? (
    <RouteFallback label="Carregando webhooks" className="min-h-32" />
  ) : (
    <div className="space-y-2">
      {integrations.map((integration) => {
        const config = CHECKOUT_PLATFORMS[integration.platform];
        const logo = PLATFORM_LOGOS[integration.platform];
        const isConnected = integration.is_active;

        return (
          <div
            key={integration.id}
            className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5"
          >
            {logo ? (
              <img src={logo.src} alt={logo.alt} className="h-8 w-8 shrink-0 rounded-md object-cover" />
            ) : (
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${config.color} text-xs font-bold text-foreground`}>
                {config.name.substring(0, 2)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">{mask('integration', integration.name)}</p>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{config.name}</span>
                {integration.last_webhook_at && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {format(new Date(integration.last_webhook_at), "dd/MM 'às' HH:mm", { locale: ptBR })}
                  </span>
                )}
              </p>
            </div>
            <span className="hidden items-center gap-1.5 text-xs sm:inline-flex">
              <span className={`h-1.5 w-1.5 rounded-full ${isConnected ? 'bg-green-500' : 'bg-muted-foreground/50'}`} aria-hidden />
              <span className={isConnected ? 'text-foreground' : 'text-muted-foreground'}>
                {isConnected ? 'Conectado' : 'Desativado'}
              </span>
            </span>
            <Button variant="ghost" size="sm" className="px-3" onClick={() => handleEdit(integration)}>
              Editar
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Mais opções">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => setIntegrationToDelete(integration)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remover
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      {renderAddButton(platformIds)}
    </div>
  );

  return (
    <>
      <TrackingSnippetCard webhooks={webhooks} />

      <AlertDialog open={!!integrationToDelete} onOpenChange={(open) => !open && setIntegrationToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover integração</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja remover a integração "{mask('integration', integrationToDelete?.name)}"? As vendas já registradas não serão afetadas, mas novos webhooks desta integração não serão mais processados.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (integrationToDelete) {
                  deleteIntegration(integrationToDelete.id);
                  setIntegrationToDelete(null);
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remover
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PlatformSelectorModal
        open={showPlatformSelector}
        onOpenChange={setShowPlatformSelector}
        onSelectPlatform={handlePlatformSelected}
      />

      {configPlatform && (
        <CheckoutConfigModal
          open={isConfigOpen}
          onOpenChange={(open) => !open && handleCloseConfig()}
          platform={configPlatform}
          integration={configIntegration}
          webhookUrl={generateWebhookUrl(configPlatform)}
          onSave={handleSave}
          onToggle={handleToggle}
          onDelete={handleDeleteFromModal}
          saving={saving}
        />
      )}
    </>
  );
}
