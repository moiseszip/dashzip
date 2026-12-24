-- Remove o agendamento 'gtm-events-retention': a tabela gtm_events saiu do
-- produto e a limpeza falhava toda madrugada. Pode rodar mais de uma vez.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'gtm-events-retention';
  END IF;
END;
$$;
