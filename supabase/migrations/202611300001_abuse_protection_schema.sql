-- Migration: 202611300001_abuse_protection_schema.sql
-- Task: T-00040 — Abuse Protection Schema (Blocklists, Reports, Moderation, Append-Only Audit Log, Batched Cleanup)
--
-- Security Model:
--   - All new tables have Row-Level Security (RLS) enabled and are deny-by-default.
--   - All privileges are revoked from PUBLIC, anon, and authenticated roles.
--   - Only service_role receives explicit least-privilege grants.
--   - audit_log is strictly append-only (no UPDATE/DELETE grants + mutation-blocking trigger).
--   - All SECURITY DEFINER functions pin `SET search_path = public` and revoke EXECUTE from anon/authenticated.
--
-- Rollback Notes (destructive — run in reverse dependency order only if rolling back T-00040):
--   DROP FUNCTION IF EXISTS public.cleanup_rate_limits_batch(int, int);
--   DROP TRIGGER IF EXISTS trg_audit_log_append_only ON public.audit_log;
--   DROP FUNCTION IF EXISTS public.prevent_audit_log_mutation();
--   DROP TABLE IF EXISTS public.audit_log;
--   DROP TABLE IF EXISTS public.moderation_actions;
--   DROP TABLE IF EXISTS public.abuse_reports;
--   DROP TABLE IF EXISTS public.blocklist_sync_runs;
--   DROP TABLE IF EXISTS public.blocklist_entries;
--   ALTER TABLE public.short_links
--     DROP COLUMN IF EXISTS report_count,
--     DROP COLUMN IF EXISTS blocked_at,
--     DROP COLUMN IF EXISTS blocked_reason;

-- ---------------------------------------------------------------------------
-- 1. Extend short_links with takedown & report-count metadata
-- ---------------------------------------------------------------------------

ALTER TABLE public.short_links
  ADD COLUMN IF NOT EXISTS blocked_reason text
    CHECK (blocked_reason IS NULL OR char_length(blocked_reason) <= 500),
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS report_count integer NOT NULL DEFAULT 0
    CHECK (report_count >= 0);

-- ---------------------------------------------------------------------------
-- 2. blocklist_entries — Known-bad domains, URLs, prefixes, IPs, CIDRs, hashes
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.blocklist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_type text NOT NULL
    CHECK (entry_type IN ('domain', 'domain_suffix', 'url_exact', 'url_prefix', 'ip', 'cidr', 'url_hash')),
  value_normalized text NOT NULL
    CHECK (char_length(value_normalized) BETWEEN 1 AND 2048),
  value_hash text NOT NULL
    CHECK (value_hash ~ '^[0-9a-f]{64}$'),
  source text NOT NULL
    CHECK (char_length(source) BETWEEN 1 AND 100),
  category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('phishing', 'malware', 'spam', 'scam', 'csam_report', 'manual', 'other')),
  severity text NOT NULL DEFAULT 'high'
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  added_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT blocklist_entries_type_val_source_unique UNIQUE (entry_type, value_normalized, source)
);

ALTER TABLE public.blocklist_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blocklist_entries FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.blocklist_entries FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.blocklist_entries FROM authenticated;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blocklist_entries TO service_role;

CREATE INDEX IF NOT EXISTS blocklist_entries_active_lookup_idx
  ON public.blocklist_entries (active, entry_type, value_normalized)
  WHERE active = true;

CREATE INDEX IF NOT EXISTS blocklist_entries_hash_lookup_idx
  ON public.blocklist_entries (active, value_hash)
  WHERE active = true;

CREATE INDEX IF NOT EXISTS blocklist_entries_expires_idx
  ON public.blocklist_entries (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS blocklist_entries_source_idx
  ON public.blocklist_entries (source);

-- Backfill any existing blocked_domains entries into blocklist_entries idempotently
INSERT INTO public.blocklist_entries (entry_type, value_normalized, value_hash, source, category, severity, added_at, active)
SELECT
  'domain_suffix',
  lower(trim(bd.domain)),
  encode(sha256(convert_to(lower(trim(bd.domain)), 'UTF8')), 'hex'),
  COALESCE(NULLIF(trim(bd.source), ''), 'manual'),
  'manual',
  'high',
  bd.added_at,
  true
FROM public.blocked_domains bd
ON CONFLICT (entry_type, value_normalized, source) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. blocklist_sync_runs — Audit trail for automated threat-feed ingestion
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.blocklist_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 100),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'success', 'failed', 'not_modified', 'skipped')),
  fetched integer NOT NULL DEFAULT 0 CHECK (fetched >= 0),
  inserted integer NOT NULL DEFAULT 0 CHECK (inserted >= 0),
  updated integer NOT NULL DEFAULT 0 CHECK (updated >= 0),
  removed integer NOT NULL DEFAULT 0 CHECK (removed >= 0),
  error text CHECK (error IS NULL OR char_length(error) <= 500),
  etag text CHECK (etag IS NULL OR char_length(etag) <= 255),
  last_modified text CHECK (last_modified IS NULL OR char_length(last_modified) <= 100)
);

ALTER TABLE public.blocklist_sync_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blocklist_sync_runs FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.blocklist_sync_runs FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.blocklist_sync_runs FROM authenticated;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON TABLE public.blocklist_sync_runs TO service_role;

CREATE INDEX IF NOT EXISTS blocklist_sync_runs_source_started_idx
  ON public.blocklist_sync_runs (source, started_at DESC);

-- ---------------------------------------------------------------------------
-- 4. abuse_reports — Public abuse submissions with per-day IP deduplication
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.abuse_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id text NOT NULL REFERENCES public.short_links(code) ON DELETE CASCADE,
  reason text NOT NULL
    CHECK (reason IN ('phishing', 'malware', 'spam', 'scam', 'csam', 'illegal', 'other')),
  details text CHECK (details IS NULL OR char_length(details) <= 1000),
  reporter_contact text CHECK (reporter_contact IS NULL OR char_length(reporter_contact) <= 254),
  reporter_ip_hash text NOT NULL CHECK (char_length(reporter_ip_hash) BETWEEN 8 AND 128),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'actioned', 'rejected', 'duplicate')),
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  resolved_at timestamptz,
  resolved_by text CHECK (resolved_by IS NULL OR char_length(resolved_by) <= 128),
  CONSTRAINT abuse_reports_dedupe_day_unique UNIQUE (link_id, reporter_ip_hash, created_day)
);

ALTER TABLE public.abuse_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.abuse_reports FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.abuse_reports FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.abuse_reports FROM authenticated;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON TABLE public.abuse_reports TO service_role;

CREATE INDEX IF NOT EXISTS abuse_reports_link_status_idx
  ON public.abuse_reports (link_id, status);

CREATE INDEX IF NOT EXISTS abuse_reports_status_created_idx
  ON public.abuse_reports (status, created_at DESC);

-- ---------------------------------------------------------------------------
-- 5. moderation_actions — Takedown and moderation decision ledger
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id text NOT NULL REFERENCES public.short_links(code) ON DELETE CASCADE,
  action text NOT NULL
    CHECK (action IN ('disable', 'block_domain', 'restore', 'delete', 'flag_review', 'block_link')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  actor text NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 128),
  report_id uuid REFERENCES public.abuse_reports(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.moderation_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.moderation_actions FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.moderation_actions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.moderation_actions FROM authenticated;
  END IF;
END $$;
GRANT SELECT, INSERT ON TABLE public.moderation_actions TO service_role;

CREATE INDEX IF NOT EXISTS moderation_actions_link_created_idx
  ON public.moderation_actions (link_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. audit_log — Strictly append-only security audit log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type text NOT NULL
    CHECK (actor_type IN ('anonymous', 'creator', 'admin', 'system', 'cron')),
  actor_id_hash text CHECK (actor_id_hash IS NULL OR char_length(actor_id_hash) <= 128),
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 100),
  link_id text,
  request_id text CHECK (request_id IS NULL OR char_length(request_id) <= 128),
  ip_hash text CHECK (ip_hash IS NULL OR char_length(ip_hash) <= 128),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (pg_column_size(metadata) <= 4096),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.audit_log FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.audit_log FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.audit_log FROM authenticated;
  END IF;
END $$;
-- Append-only: grant ONLY SELECT and INSERT (no UPDATE or DELETE)
GRANT SELECT, INSERT ON TABLE public.audit_log TO service_role;

CREATE INDEX IF NOT EXISTS audit_log_created_at_idx
  ON public.audit_log (created_at DESC);

CREATE INDEX IF NOT EXISTS audit_log_event_created_idx
  ON public.audit_log (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_log_link_created_idx
  ON public.audit_log (link_id, created_at DESC)
  WHERE link_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only; % operations are forbidden', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_append_only ON public.audit_log;
CREATE TRIGGER trg_audit_log_append_only
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- ---------------------------------------------------------------------------
-- 7. Batched atomic rate-limit cleanup function
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cleanup_rate_limits_batch(
  p_batch_size int DEFAULT 1000,
  p_retention_hours int DEFAULT 2
) RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted int;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 50000 THEN
    RAISE EXCEPTION 'p_batch_size must be between 1 and 50000';
  END IF;
  IF p_retention_hours IS NULL OR p_retention_hours < 1 OR p_retention_hours > 8760 THEN
    RAISE EXCEPTION 'p_retention_hours must be between 1 and 8760';
  END IF;

  WITH target AS (
    SELECT ctid
    FROM public.rate_limits
    WHERE window_start < now() - make_interval(hours => p_retention_hours)
    LIMIT p_batch_size
  ),
  deleted AS (
    DELETE FROM public.rate_limits rl
    USING target t
    WHERE rl.ctid = t.ctid
    RETURNING 1
  )
  SELECT count(*)::int INTO v_deleted FROM deleted;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM authenticated;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.cleanup_rate_limits_batch(int, int) TO service_role;
