-- Additive, non-destructive migration: allow 'vision' in public.ai_usage_logs.operation
-- Preserves all existing operations ('text', 'transcription', 'speech') and existing table data.

DO $$
DECLARE
  v_constraint_name text;
BEGIN
  IF to_regclass('public.ai_usage_logs') IS NULL THEN
    RETURN;
  END IF;

  -- Drop any existing single-column CHECK constraint on public.ai_usage_logs.operation
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'ai_usage_logs'
      AND c.contype = 'c'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'operation'
  LOOP
    EXECUTE format('ALTER TABLE public.ai_usage_logs DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.ai_usage_logs
    ADD CONSTRAINT ai_usage_logs_operation_check
    CHECK (operation IN ('text', 'transcription', 'speech', 'vision'));
END;
$$;
