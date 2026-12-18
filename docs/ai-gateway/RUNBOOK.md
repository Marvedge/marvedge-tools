# Marvedge AI Gateway — Operations, Support & Incident Runbook

> **Note:** Live Neon PostgreSQL staging verification (`STAGING_VERIFICATION.md`), external webhook delivery, and Voiceover Legal/Piper approval are tracked separately and must be confirmed before opening unreleased capabilities.

---

## 1. Emergency Spend Kill-Switch

If an unexpected traffic spike, abuse pattern, or upstream billing issue occurs:

1. **Immediate zero-cap live cutoff (keeps site online, blocks live paid calls):**
   - Set `AI_DAILY_SPEND_CAP_USD=0` in hosting environment variables and redeploy / restart.
   - Live AI calls immediately fail with HTTP `429` (`budget_exceeded`) before contacting OpenAI, Lovable, or Gemini.
2. **Switch to preview mock mode (staging/preview only; blocked in `NODE_ENV=production` without `AI_PREVIEW_MODE=true`):**
   - Set `AI_MOCK_MODE=true`, `AI_GATEWAY_MODE=mock`, `AI_PREVIEW_MODE=true` if you need deterministic `$0` demo output while investigating.
3. **Disable specific unreleased Voiceover endpoint/UI:**
   - Set `ENABLE_PUBLIC_VOICEOVER` unset or `false`. Public `/voiceover-generator` returns `404` and both `POST /api/voiceover/generate` and gateway speech endpoints (`POST /api/ai` `operation: "speech"`, `runSpeech`, `executeAiSpeech`) fail closed with HTTP `503`.

---

## 2. Monitoring Spend, Thresholds & Unresolved Pricing

- **Admin Cost Dashboard:** Access `/admin/ai-costs` or `GET /api/admin/ai/costs` with header `x-admin-api-key: <ADMIN_API_KEY>` (protected by `Cache-Control: no-store` and `admin_failed` brute-force rate limit `10 / 15 min` fail-closed).
- **Daily Spend Alerts:**
  - Triggered at `AI_SPEND_ALERT_WARNING_PCT` (default `80`) and `100%` (`cap_reached` / `budget_exceeded`).
  - Deduplicated across serverless isolates per UTC day via PostgreSQL keys `ai_alert:*` / `ai_alert_wh:*` stamped at `UTC day + 2 days` (preventing hourly `cleanup_rate_limits_batch` deletion on the active UTC day).
  - Set `AI_SPEND_ALERT_WEBHOOK_URL` (`https://...`) to deliver anonymized JSON + Slack-compatible `text` summaries (`1.5s` timeout / `1` attempt per user request, up to `3` cross-request retries before confirmed delivery, bounded per-isolate fallback on DB outage, zero prompts/keys/IPs).
- **Unresolved Model Pricing (`unknown_pricing`):**
  - `"google/gemini-3.1-flash-tts-preview"` (Lovable TTS) is intentionally listed in `UNRESOLVED_PRICING_MODELS` (`src/lib/ai/pricing.ts`) because no verified vendor billing table is confirmed in repository docs.
  - Unknown-priced requests scale reservations conservatively above operation floors (e.g., `$0.030` floor up to `$0.080` at max `4,000`-char speech) and record `costStatus: "unknown_pricing"` in `/admin/ai-costs` until pricing is verified and added.

---

## 3. Retention Cleanup & Stale Budget Reservations

- **Automated Cron (`/api/cron/audit-cleanup`, daily at `03:00 UTC` via `vercel.json`):**
  - Requires `Authorization: Bearer <CRON_SECRET>` (`verifyCronAuth`).
  - Runs link cleanup plus `runAiRetentionCleanupService()` (`src/lib/ai/retention.server.ts`):
    - Purges up to `1,000` aged `ai_usage_logs` rows and closed `ai_budget_settlements` rows strictly older than `AI_USAGE_RETENTION_DAYS` (default `90`, min `7`).
    - Releases `ai_daily_budgets.reserved_microusd` **only on closed past UTC days** (`day < todayUtc`) older than `15` minutes using conditional `updateMany`; returns HTTP `500` with sanitized `ai_retention_cleanup_error` logs if partial retention errors occur (`ok: false`).
    - **Never clears `reserved_microusd` automatically on the current active UTC day** (`day >= todayUtc`); instead logs `ai_active_day_reservation_warning` if same-day rows stay unchanged > `60` minutes.
- **Operator Read-Only Inspection (if users hit `budget_exceeded` unexpectedly due to suspected orphaned reservation):**
  ```sql
  SELECT day, spent_microusd, reserved_microusd, request_count, updated_at
  FROM public.ai_daily_budgets
  ORDER BY day DESC
  LIMIT 7;
  ```
  Wait at least 2 minutes beyond `maxDuration` (`60s`) before manually reconciling a confirmed stuck same-day `reserved_microusd` row after confirming zero active invocations on the hosting platform.

---

## 4. Secret & Credential Rotation

Rotate compromised secrets immediately in hosting environment variables and redeploy:
- **Provider Keys:** `OPENAI_API_KEY`, `LOVABLE_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY`.
- **Database & Cron:** `DATABASE_URL`, `ADMIN_API_KEY`, `CRON_SECRET`.
- **Identity & Anti-Bot:** `IP_HASH_SALT` (rotates future daily IP hashes cleanly), `AI_VISITOR_SECRET` (invalidates existing `_mrv_ai_vis` cookies; visitors seamlessly re-issue on next load), `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `AI_SPEND_ALERT_WEBHOOK_URL`.

Verify presence safely (never prints values):
```bash
pnpm run check:ai-env -- --production
```

---

## 5. Customer Support Triage Guide

| Client HTTP / Error Code | Root Cause | Operator / Support Action |
| :--- | :--- | :--- |
| `403 bot_blocked` | Missing/expired Cloudflare Turnstile token, strict `Origin`/`Sec-Fetch-Site` failure, or missing IP/cookie identity. | Ask user to refresh the page (ensures `_mrv_ai_vis` cookie & fresh Turnstile challenge), disable VPN/ad-blockers blocking `challenges.cloudflare.com`, and retry. |
| `429 rate_limited` | Visitor (`6/min`, `30/hr`), IP (`12/min`, `60/hr`), or cookieless IP (`3/min`) window reached. | Share the `Retry-After` wait duration (`retryAfter` seconds). Ensure cookies are enabled so visitor traffic isn't restricted to the strict `3/min` cookieless bucket. |
| `429 budget_exceeded` | Global daily cap (`AI_DAILY_SPEND_CAP_USD`, default `$5.00`) reached or reserved. | Check `/admin/ai-costs`; confirm legitimate spend vs anomalous same-day `reserved_microusd`; raise cap or wait until `00:00 UTC` reset. |
| `503 FEATURE_DISABLED` | Voiceover Studio requested while `ENABLE_PUBLIC_VOICEOVER` is off (`false`). | Expected while Legal review / Piper sidecar deployment are pending. |
| `503 misconfigured` | Missing provider key, missing `DATABASE_URL`/`IP_HASH_SALT`, or DB rate-limit/budget outage. | Run `pnpm run check:ai-env -- --production` and check Neon PostgreSQL health logs. |
| `504 timeout` | Upstream provider exceeded gateway timeout (`30s` text/speech; `50s` transcription/vision inside `60s` route `maxDuration`). | Retry with shorter transcript / fewer resized images. Failed settlement retries twice (`settleReservationSafely`); check `ai_usage_logs` for `billedUncertain` timeouts. |

---

## 6. Known Operational Limitations & Unresolved Ownership Gaps

- **Voiceover Studio:** Legal counsel sign-off, Piper Docker sidecar hosting (`VOICEOVER_PIPER_URL`), and listening QA for `Clara`, `Graham`, and `Hannah` remain pending; keep `ENABLE_PUBLIC_VOICEOVER=false` publicly.
- **External Alerting & Escalation:** Webhook delivery relies on `AI_SPEND_ALERT_WEBHOOK_URL` being configured; no built-in PagerDuty/email integration or named on-call rotation matrix exists in this repo yet.
- **Public Support Channel:** Dedicated support contact email/ticketing form SLA for rate-limited/blocked end users is outside this codebase and should be linked in product docs before broad launch.
