# Link Shortener Deployment Guide

## 1. Database Migrations (Apply BEFORE Deploying Code)

Apply all migrations in `supabase/migrations/` in exact chronological order using the Supabase CLI or SQL Editor:

1. `supabase/migrations/202611260001_create_short_links.sql`
2. `supabase/migrations/202611260002_harden_short_links.sql`
3. `supabase/migrations/202611260003_fix_rate_limit_window.sql`
4. `supabase/migrations/202611300001_abuse_protection_schema.sql`

> **Critical:** Never deploy application code that queries `blocklist_entries`, `abuse_reports`, `moderation_actions`, `audit_log`, or `cleanup_rate_limits_batch` before `202611300001_abuse_protection_schema.sql` has been applied.

---

## 2. Environment Variable Checklist

### Required in Production
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only; never `NEXT_PUBLIC_`)
- `ADMIN_API_KEY` (`openssl rand -base64 32`)
- `CRON_SECRET` (`openssl rand -base64 32`)
- `IP_HASH_SALT` (`openssl rand -base64 32`)
- `LOG_IP_SALT` (`openssl rand -base64 32`)
- `PUBLIC_SITE_URL` (canonical origin, no trailing slash, e.g. `https://marvedge.com`)

### Optional
- `REPORTING_SESSION_SECRET`
- `BLOCK_SHORTENER_CHAINS` (`"true"` / `"false"`)
- `BLOCKLIST_SYNC_SOURCES` (e.g. `"phishing_army_blocklist"`)
- `URLHAUS_AUTH_KEY` (required if `urlhaus_hostfile` is enabled)
- `AUTO_FLAG_REPORT_THRESHOLD` (default `3`)
- `AUDIT_RETENTION_DAYS` (default `90`)
- `ENABLE_URL_REPUTATION_CHECK`, `SAFE_BROWSING_API_KEY`, `REPUTATION_FAIL_CLOSED`
- `ENABLE_TURNSTILE_REPORTING`, `TURNSTILE_SECRET_KEY`
- `ABUSE_CONTACT_EMAIL`, `LEGAL_CONTACT_EMAIL`

---

## 3. Cron Schedules (`vercel.json`)

| Endpoint | Schedule | Purpose |
|---|---|---|
| `/api/cron/blocklist-sync` | `0 */6 * * *` | Sync licensed threat feeds into `blocklist_entries` |
| `/api/cron/rate-limit-cleanup` | `0 * * * *` | Prune expired `rate_limits` rows in bounded batches |
| `/api/cron/audit-cleanup` | `0 3 * * *` | Prune aged resolved reports & sync runs (`90` days) |

All cron routes require `Authorization: Bearer $CRON_SECRET` and fail closed (`503`) if `CRON_SECRET` is unset.

---

## 4. Post-Deploy Smoke Tests

1. Check `/terms`, `/abuse-policy`, and `/report` return `200 OK` with `Content-Security-Policy` and `X-Frame-Options: DENY`.
2. Verify `/go/non-existent` returns `404` with `script-src 'none'` and `Referrer-Policy: no-referrer`.
3. Trigger `/api/cron/rate-limit-cleanup` with `Authorization: Bearer $CRON_SECRET` and verify `200 OK` (and `401` without header).
4. Verify `/api/admin/links/reports` returns `401` without `x-admin-api-key` and `200` with it.
