ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.reorder_workspaces(p_user_id uuid, p_workspace_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  owned_count integer;
  requested_count integer;
BEGIN
  SELECT count(*) INTO owned_count
  FROM public.workspaces
  WHERE user_id = p_user_id AND redirect_workspace_id IS NULL;

  SELECT count(DISTINCT requested.id) INTO requested_count
  FROM unnest(p_workspace_ids) AS requested(id)
  JOIN public.workspaces AS workspace
    ON workspace.id = requested.id
   AND workspace.user_id = p_user_id
   AND workspace.redirect_workspace_id IS NULL;

  IF cardinality(p_workspace_ids) IS DISTINCT FROM owned_count
    OR requested_count IS DISTINCT FROM owned_count THEN
    RAISE EXCEPTION 'Workspace order must include every owned workspace exactly once';
  END IF;

  UPDATE public.workspaces AS workspace
  SET sort_order = requested.position - 1
  FROM unnest(p_workspace_ids) WITH ORDINALITY AS requested(id, position)
  WHERE workspace.id = requested.id
    AND workspace.user_id = p_user_id
    AND workspace.redirect_workspace_id IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_workspaces(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_workspaces(uuid, uuid[]) TO service_role;
