-- Remove os dados que pertencem ao painel na mesma operação de exclusão.
ALTER TABLE public.sales
  DROP CONSTRAINT sales_workspace_id_fkey,
  ADD CONSTRAINT sales_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.campaigns
  DROP CONSTRAINT campaigns_workspace_id_fkey,
  ADD CONSTRAINT campaigns_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.ad_sets
  DROP CONSTRAINT ad_sets_workspace_id_fkey,
  ADD CONSTRAINT ad_sets_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.ads
  DROP CONSTRAINT ads_workspace_id_fkey,
  ADD CONSTRAINT ads_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.daily_ad_spend
  DROP CONSTRAINT daily_ad_spend_workspace_id_fkey,
  ADD CONSTRAINT daily_ad_spend_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.checkout_integrations
  DROP CONSTRAINT checkout_integrations_workspace_id_fkey,
  ADD CONSTRAINT checkout_integrations_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.facebook_connections
  DROP CONSTRAINT facebook_connections_workspace_id_fkey,
  ADD CONSTRAINT facebook_connections_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.company_costs
  DROP CONSTRAINT company_costs_workspace_id_fkey,
  ADD CONSTRAINT company_costs_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.sync_schedules
  DROP CONSTRAINT sync_schedules_workspace_id_fkey,
  ADD CONSTRAINT sync_schedules_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.sync_logs
  DROP CONSTRAINT sync_logs_workspace_id_fkey,
  ADD CONSTRAINT sync_logs_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.processing_jobs
  DROP CONSTRAINT processing_jobs_workspace_id_fkey,
  ADD CONSTRAINT processing_jobs_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

-- Mantém vendas que referenciam conjuntos ou anúncios removidos, como já ocorre para campanhas.
ALTER TABLE public.sales
  DROP CONSTRAINT sales_ad_set_id_fkey,
  ADD CONSTRAINT sales_ad_set_id_fkey
    FOREIGN KEY (ad_set_id) REFERENCES public.ad_sets(id) ON DELETE SET NULL,
  DROP CONSTRAINT sales_ad_internal_id_fkey,
  ADD CONSTRAINT sales_ad_internal_id_fkey
    FOREIGN KEY (ad_internal_id) REFERENCES public.ads(id) ON DELETE SET NULL;

-- Os IDs legados deixam de receber tracking quando o painel de destino é excluído.
ALTER TABLE public.workspaces
  DROP CONSTRAINT workspaces_redirect_same_owner_fk,
  ADD CONSTRAINT workspaces_redirect_same_owner_fk
    FOREIGN KEY (redirect_workspace_id, user_id) REFERENCES public.workspaces(id, user_id) ON DELETE CASCADE;
