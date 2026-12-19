# AI Gateway — Neon PostgreSQL & Staging Verification Guide

> **VERIFICATION STATUS: NOT YET EXECUTED**
>
> This local environment has no live `DATABASE_URL` configured for Neon PostgreSQL. All SQL and live Neon queries below are **NOT YET EXECUTED** against a remote database and must be run by an operator after setting `DATABASE_URL` in `.env.local` (or hosting environment).

---

## 1. Pre-Flight Checklist

Before applying migrations or running staging checks:

1. Confirm `DATABASE_URL` points to a **staging/branch** Neon PostgreSQL database (not production) with SSL enabled (`?sslmode=require`).
2. Inspect existing tables in Neon first (`\dt public.*` or `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`) so no existing data is altered destructively.
3. Run `npm run check:ai-env` locally or verify environment variable presence without printing secret values.
4. Generate and validate Prisma Client:
   ```bash
   pnpm exec prisma validate
   pnpm exec prisma generate
   ```

---

## 2. Applying the Migrations Safely (Non-Destructive)

Migrations in `prisma/migrations/`:
- `202612070001_init_neon_postgres/migration.sql` (base tables, indexes, atomic SQL helpers)
- `202612090001_abuse_protection_and_link_functions/migration.sql` (link abuse protection & batch cleanup)
- `202612190001_add_ai_usage_logs_vision_operation/migration.sql` (additive update allowing `'vision'` in `public.ai_usage_logs.operation` while preserving `'text'`, `'transcription'`, and `'speech'`)

- **Fresh Neon branch / database:**
  ```bash
  pnpm exec prisma migrate deploy
  ```
- **Existing Neon database with pre-existing tables or previously baselined `202612070001_init_neon_postgres`:**
  Apply any unapplied idempotent/additive migration SQL (`202612070001_init_neon_postgres`, `202612090001_abuse_protection_and_link_functions`, `202612190001_add_ai_usage_logs_vision_operation`), then record them without resetting data:
  ```bash
  pnpm exec prisma migrate deploy
  # Or if baselining a pre-existing DB after applying SQL manually:
  pnpm exec prisma migrate resolve --applied 202612070001_init_neon_postgres
  pnpm exec prisma migrate resolve --applied 202612190001_add_ai_usage_logs_vision_operation
  ```

Do **not** run destructive resets (`prisma migrate reset`) on shared staging or production databases.

---

## 3. Read-Only Schema & Index Verification Queries (NOT YET EXECUTED)

Run these read-only queries in the Neon SQL Editor after applying `202612070001_init_neon_postgres`:

### A. Verify application tables exist

```sql
SELECT tablename
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'short_links',
    'link_reports',
    'blocked_domains',
    'rate_limits',
    'ai_daily_budgets',
    'ai_budget_settlements',
    'ai_usage_logs'
  )
ORDER BY tablename;
-- Expected: 7 rows.
```

### B. Verify indexes exist

```sql
SELECT tablename, indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'short_links',
    'link_reports',
    'rate_limits',
    'ai_daily_budgets',
    'ai_budget_settlements',
    'ai_usage_logs'
  )
ORDER BY tablename, indexname;
```

### C. Verify `ai_usage_logs` accepts `'vision'` operation

```sql
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.ai_usage_logs'::regclass
  AND contype = 'c';
-- Expected: ai_usage_logs_operation_check allows ('text', 'transcription', 'speech', 'vision').
```

---

## 4. Non-Destructive Transactional Smoke Test (NOT YET EXECUTED)

Run inside `BEGIN; ... ROLLBACK;` in the Neon SQL Editor so no test rows persist:

```sql
BEGIN;

SELECT * FROM public.rate_limit_hit('smoke:test', 60, 2);
SELECT * FROM public.rate_limit_hit('smoke:test', 60, 2);
SELECT * FROM public.rate_limit_hit('smoke:test', 60, 2);
-- Expected: allowed = true, true, false; retry_after >= 1 on 3rd call.

SELECT * FROM public.ai_reserve_budget('2099-01-01', 10000, 15000);
-- Expected: allowed = true, remaining_microusd = 5000

SELECT * FROM public.ai_reserve_budget('2099-01-01', 6000, 15000);
-- Expected: allowed = false, remaining_microusd = 5000

SELECT * FROM public.ai_settle_budget('smoke-req-1', '2099-01-01', 10000, 4200, true);
-- Expected: settled = true, duplicate = false

SELECT * FROM public.ai_settle_budget('smoke-req-1', '2099-01-01', 10000, 4200, true);
-- Expected: settled = true, duplicate = true

SELECT day, spent_microusd, reserved_microusd, request_count
FROM public.ai_daily_budgets
WHERE day = '2099-01-01';
-- Expected: spent_microusd = 4200, reserved_microusd = 0, request_count = 1

ROLLBACK;
```

---

## 5. Post-Deployment Staging Smoke Verification (NOT YET EXECUTED)

After configuring `DATABASE_URL` and required security env vars on staging:

1. Run `npm run check:ai-env -- --production` and confirm exit code `0`.
2. Check gateway status:
   `curl.exe -i https://<staging-domain>/api/ai`
   Verify HTTP `200`, `_mrv_ai_vis` `Set-Cookie` header, and zero secret exposure in JSON.
3. Trigger one tool request (`/youtube-title-generator`, `/subtitle-generator`, or `/content-repurposer`) and one short-link create/resolve cycle.
4. Confirm `ai_usage_logs` contains no prompts, raw audio, raw IPs, or credentials.
5. Verify `/admin/ai-costs` (with `x-admin-api-key`), Neon reservation/settlement concurrency under parallel requests, persistent `ai_alert:*` / `ai_alert_wh:*` deduplication alongside `/api/cron/rate-limit-cleanup`, bounded `/api/cron/audit-cleanup` retention execution, staging `AI_SPEND_ALERT_WEBHOOK_URL` delivery and bounded retries, live Cloudflare Turnstile token verification under production CSP (`'strict-dynamic'`) on AI tool pages, GitHub Actions `.github/workflows/ci.yml` execution results, Piper TTS integration tests, and authoritative Lovable/Google TTS pricing confirmation before ever enabling `ENABLE_PUBLIC_VOICEOVER=true` (**NOT YET EXECUTED**).
