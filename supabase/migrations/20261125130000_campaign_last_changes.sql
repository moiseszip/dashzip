-- Última edição manual por painel e objeto. Os valores retratam a tela antes da ação.
CREATE TABLE IF NOT EXISTS public.campaign_last_changes (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('campaign', 'adset')),
  object_id text NOT NULL CHECK (object_id ~ '^[0-9]{5,25}$'),
  changed_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  PRIMARY KEY (workspace_id, level, object_id)
);

ALTER TABLE public.campaign_last_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaign_last_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.campaign_last_changes TO service_role;

CREATE OR REPLACE FUNCTION public.record_campaign_last_change(
  p_workspace_id uuid, p_level text, p_object_id text, p_changed_at timestamptz, p_snapshot jsonb
) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH written AS (
    INSERT INTO public.campaign_last_changes AS current_change (workspace_id, level, object_id, changed_at, snapshot)
    VALUES (p_workspace_id, p_level, p_object_id, p_changed_at, p_snapshot)
    ON CONFLICT (workspace_id, level, object_id) DO UPDATE
       SET changed_at = EXCLUDED.changed_at, snapshot = EXCLUDED.snapshot
     WHERE current_change.changed_at < EXCLUDED.changed_at
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM written);
$$;
REVOKE ALL ON FUNCTION public.record_campaign_last_change(uuid, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_campaign_last_change(uuid, text, text, timestamptz, jsonb) TO service_role;
