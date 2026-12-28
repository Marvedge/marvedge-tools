-- Non-destructive PostgreSQL migration for Neon + Prisma
-- Covers: short_links, link_reports, blocked_domains, rate_limits,
--         ai_daily_budgets, ai_budget_settlements, ai_usage_logs,
--         plus atomic stored helper functions (no Supabase-specific roles).

-- Ensure pgcrypto is available for gen_random_uuid() on older Postgres setups
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Link Shortener Tables & Constraints
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.short_links (
  code text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{3,40}$'),
  url text NOT NULL,
  password_hash text,
  expires_at timestamptz,
  clicks integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled', 'blocked', 'pending_review')),
  creator_token_hash text,
  updated_at timestamptz DEFAULT now(),
  last_clicked_at timestamptz,
  target_host text
);

ALTER TABLE public.short_links
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS creator_token_hash text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_clicked_at timestamptz,
  ADD COLUMN IF NOT EXISTS target_host text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'short_links_url_length') THEN
    ALTER TABLE public.short_links
      ADD CONSTRAINT short_links_url_length CHECK (char_length(url) <= 2048) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'short_links_expiry_order') THEN
    ALTER TABLE public.short_links
      ADD CONSTRAINT short_links_expiry_order CHECK (expires_at IS NULL OR expires_at > created_at) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS short_links_status_idx ON public.short_links (status);
CREATE INDEX IF NOT EXISTS short_links_expires_at_idx ON public.short_links (expires_at)
  WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS short_links_target_host_idx ON public.short_links (target_host);

UPDATE public.short_links
   SET target_host = substring(url from '^https?://([^/:]+)')
 WHERE target_host IS NULL AND url ~ '^https?://';

CREATE TABLE IF NOT EXISTS public.link_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL REFERENCES public.short_links(code) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('phishing', 'malware', 'spam', 'illegal', 'other')),
  details text CHECK (char_length(details) <= 1000),
  reporter_hash text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT link_reports_code_reporter_unique UNIQUE (code, reporter_hash)
);

CREATE INDEX IF NOT EXISTS link_reports_code_status_idx ON public.link_reports (code, status);

CREATE TABLE IF NOT EXISTS public.blocked_domains (
  domain text PRIMARY KEY,
  source text NOT NULL DEFAULT 'manual',
  added_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.blocked_domains (domain, source) VALUES
  ('malware-example.test', 'seed'),
  ('phishing-example.test', 'seed')
ON CONFLICT (domain) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Fixed-Window Rate Limiting Table & Atomic Function
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE OR REPLACE FUNCTION public.rate_limit_hit(
  p_key text,
  p_window_seconds int,
  p_limit int
) RETURNS TABLE(allowed bool, remaining int, retry_after int)
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_window timestamptz;
  v_count int;
  v_elapsed int;
BEGIN
  IF p_window_seconds IS NULL OR p_window_seconds <= 0 THEN
    RAISE EXCEPTION 'p_window_seconds must be a positive integer';
  END IF;
  IF p_limit IS NULL OR p_limit <= 0 THEN
    RAISE EXCEPTION 'p_limit must be a positive integer';
  END IF;
  IF p_key IS NULL OR length(trim(p_key)) = 0 THEN
    RAISE EXCEPTION 'p_key cannot be empty';
  END IF;

  v_window := to_timestamp(
    (floor(EXTRACT(EPOCH FROM now()))::bigint / p_window_seconds) * p_window_seconds
  );

  INSERT INTO public.rate_limits (key, window_start, count)
    VALUES (p_key, v_window, 1)
    ON CONFLICT (key, window_start)
    DO UPDATE SET count = public.rate_limits.count + 1
    RETURNING count INTO v_count;

  v_elapsed := EXTRACT(EPOCH FROM (now() - v_window))::int;

  RETURN QUERY SELECT
    (v_count <= p_limit) AS allowed,
    GREATEST(0, p_limit - v_count)::int AS remaining,
    CASE WHEN v_count > p_limit
      THEN GREATEST(1, p_window_seconds - v_elapsed)::int
      ELSE 0::int
    END AS retry_after;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_rate_limits()
RETURNS int LANGUAGE sql SET search_path = public
AS $$
  WITH deleted AS (
    DELETE FROM public.rate_limits WHERE window_start < now() - interval '2 hours'
    RETURNING 1
  )
  SELECT count(*)::int FROM deleted;
$$;

-- ---------------------------------------------------------------------------
-- 3. AI Gateway Daily Spend Cap, Idempotent Settlement & Usage Logs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ai_daily_budgets (
  day date PRIMARY KEY,
  spent_microusd bigint NOT NULL DEFAULT 0 CHECK (spent_microusd >= 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0),
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_budget_settlements (
  request_id text PRIMARY KEY,
  day date NOT NULL,
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0),
  actual_microusd bigint NOT NULL DEFAULT 0 CHECK (actual_microusd >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_budget_settlements_day_idx ON public.ai_budget_settlements (day);

CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  operation text NOT NULL CHECK (operation IN ('text', 'transcription', 'speech')),
  tool text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  outcome text NOT NULL CHECK (
    outcome IN (
      'success',
      'validation_error',
      'rate_limited',
      'bot_blocked',
      'budget_exceeded',
      'provider_error',
      'timeout',
      'misconfigured',
      'mock'
    )
  ),
  usage_source text NOT NULL CHECK (usage_source IN ('provider_reported', 'estimated', 'unavailable', 'mock')),
  input_tokens integer CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens integer CHECK (output_tokens IS NULL OR output_tokens >= 0),
  audio_seconds numeric(10, 3) CHECK (audio_seconds IS NULL OR audio_seconds >= 0),
  character_count integer CHECK (character_count IS NULL OR character_count >= 0),
  estimated_cost_microusd bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_microusd >= 0),
  cost_status text NOT NULL CHECK (
    cost_status IN (
      'actual_usage_priced',
      'estimated_only',
      'unknown_pricing',
      'zero_mock',
      'zero_not_executed'
    )
  ),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  visitor_hash text,
  ip_hash text,
  is_mock boolean NOT NULL DEFAULT false,
  error_code text
);

CREATE INDEX IF NOT EXISTS ai_usage_logs_created_at_idx ON public.ai_usage_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_logs_operation_outcome_idx ON public.ai_usage_logs (operation, outcome);
CREATE INDEX IF NOT EXISTS ai_usage_logs_request_id_idx ON public.ai_usage_logs (request_id);

-- Optional SQL helper functions mirroring Prisma transactional operations
CREATE OR REPLACE FUNCTION public.ai_reserve_budget(
  p_day date,
  p_reserve_microusd bigint,
  p_cap_microusd bigint
) RETURNS TABLE(
  allowed bool,
  remaining_microusd bigint,
  spent_microusd bigint,
  reserved_microusd bigint
)
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_spent bigint;
  v_reserved bigint;
BEGIN
  IF p_day IS NULL THEN
    RAISE EXCEPTION 'p_day cannot be null';
  END IF;
  IF p_reserve_microusd IS NULL OR p_reserve_microusd <= 0 THEN
    RAISE EXCEPTION 'p_reserve_microusd must be a positive integer';
  END IF;
  IF p_cap_microusd IS NULL OR p_cap_microusd < 0 THEN
    RAISE EXCEPTION 'p_cap_microusd must be non-negative';
  END IF;

  INSERT INTO public.ai_daily_budgets (day, spent_microusd, reserved_microusd, request_count)
    VALUES (p_day, 0, 0, 0)
    ON CONFLICT (day) DO NOTHING;

  SELECT b.spent_microusd, b.reserved_microusd
    INTO v_spent, v_reserved
    FROM public.ai_daily_budgets b
   WHERE b.day = p_day
     FOR UPDATE;

  IF (v_spent + v_reserved + p_reserve_microusd) > p_cap_microusd THEN
    RETURN QUERY SELECT
      false AS allowed,
      GREATEST(0, p_cap_microusd - (v_spent + v_reserved))::bigint AS remaining_microusd,
      v_spent,
      v_reserved;
    RETURN;
  END IF;

  UPDATE public.ai_daily_budgets
     SET reserved_microusd = public.ai_daily_budgets.reserved_microusd + p_reserve_microusd,
         updated_at = now()
   WHERE day = p_day
   RETURNING public.ai_daily_budgets.spent_microusd, public.ai_daily_budgets.reserved_microusd
     INTO v_spent, v_reserved;

  RETURN QUERY SELECT
    true AS allowed,
    GREATEST(0, p_cap_microusd - (v_spent + v_reserved))::bigint AS remaining_microusd,
    v_spent,
    v_reserved;
END;
$$;

CREATE OR REPLACE FUNCTION public.ai_settle_budget(
  p_request_id text,
  p_day date,
  p_reserved_microusd bigint,
  p_actual_microusd bigint,
  p_increment_requests bool DEFAULT true
) RETURNS TABLE(settled bool, duplicate bool)
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_inserted text;
BEGIN
  IF p_request_id IS NULL OR length(trim(p_request_id)) = 0 THEN
    RAISE EXCEPTION 'p_request_id cannot be empty';
  END IF;
  IF p_day IS NULL THEN
    RAISE EXCEPTION 'p_day cannot be null';
  END IF;
  IF p_reserved_microusd IS NULL OR p_reserved_microusd < 0 THEN
    RAISE EXCEPTION 'p_reserved_microusd must be non-negative';
  END IF;
  IF p_actual_microusd IS NULL OR p_actual_microusd < 0 THEN
    RAISE EXCEPTION 'p_actual_microusd must be non-negative';
  END IF;

  INSERT INTO public.ai_budget_settlements (request_id, day, reserved_microusd, actual_microusd)
    VALUES (p_request_id, p_day, p_reserved_microusd, p_actual_microusd)
    ON CONFLICT (request_id) DO NOTHING
    RETURNING request_id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN QUERY SELECT true AS settled, true AS duplicate;
    RETURN;
  END IF;

  INSERT INTO public.ai_daily_budgets (day, spent_microusd, reserved_microusd, request_count)
    VALUES (p_day, 0, 0, 0)
    ON CONFLICT (day) DO NOTHING;

  PERFORM 1 FROM public.ai_daily_budgets WHERE day = p_day FOR UPDATE;

  UPDATE public.ai_daily_budgets
     SET reserved_microusd = GREATEST(0, public.ai_daily_budgets.reserved_microusd - p_reserved_microusd),
         spent_microusd = public.ai_daily_budgets.spent_microusd + p_actual_microusd,
         request_count = public.ai_daily_budgets.request_count + CASE WHEN p_increment_requests THEN 1 ELSE 0 END,
         updated_at = now()
   WHERE day = p_day;

  RETURN QUERY SELECT true AS settled, false AS duplicate;
END;
$$;
