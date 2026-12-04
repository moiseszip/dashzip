CREATE TABLE IF NOT EXISTS public.overview_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  summary_layout jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.overview_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.overview_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.overview_preferences TO service_role;
