-- Vários checkouts no mesmo painel (ex.: uma oferta na Wiapy e outra na Kiwify).
-- O tracker.js escolhe o parâmetro do indexador pelo domínio do link; num
-- checkout de domínio próprio usa os parâmetros de todas as plataformas da
-- lista. tracking_platform e tracking_param seguem com o primeiro da lista,
-- para quem ainda lê o checkout único.
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS tracking_platforms text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.workspaces DROP CONSTRAINT IF EXISTS workspaces_tracking_platforms_check;
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_tracking_platforms_check
  CHECK (cardinality(tracking_platforms) <= 10);

UPDATE public.workspaces
   SET tracking_platforms = ARRAY[tracking_platform]
 WHERE tracking_platform IS NOT NULL
   AND cardinality(tracking_platforms) = 0;
