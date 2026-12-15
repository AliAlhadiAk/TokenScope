DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tokenscope_reader') THEN
    CREATE ROLE tokenscope_reader NOLOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL;
END
$$;

GRANT SELECT ON api_requests, request_keys, collector_checkpoints, pending_refreshes,
  spend_1m, spend_1h, spend_1d TO tokenscope_reader;

DO $$
BEGIN
  EXECUTE format('GRANT tokenscope_reader TO %I', current_user);
END
$$;
