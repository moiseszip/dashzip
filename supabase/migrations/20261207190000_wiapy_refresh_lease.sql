-- Coordena a renovação OAuth da Wiapy entre instâncias do backend.
ALTER TABLE IF EXISTS public.wiapy_connections
  ADD COLUMN IF NOT EXISTS refresh_lease_until timestamptz;
