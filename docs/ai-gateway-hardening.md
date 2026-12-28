# AI Gateway Hardening Runbook

Covers Task 5 hardening controls built on the existing Marvedge AI Gateway (`src/lib/ai/gateway.server.ts`, `src/lib/ai/store.server.ts`, `app/api/ai/route.ts`).

---

## 1. Environment Variables (Names Only — Never Commit Values)

Copy `.env.example` to `.env.local` and run `pnpm run check:ai-env` to inspect SET/MISSING variable status safely (zero values are printed):

- **Mode & Providers**: `AI_GATEWAY_MODE`, `AI_MOCK_MODE`, `AI_PREVIEW_MODE`, `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `LOVABLE_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_MODEL`, `GEMINI_STT_MODEL`, `GEMINI_TTS_MODEL`
- **Persistence & Security**: `DATABASE_URL`, `IP_HASH_SALT`, `AI_VISITOR_SECRET`, `PUBLIC_SITE_URL`, `AI_BOT_PROTECTION_MODE`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SITE_KEY`
- **Spend Cap, Alerts & Limits**: `AI_DAILY_SPEND_CAP_USD`, `AI_SPEND_ALERT_WARNING_PCT` (default `80`; comma-separated supported, e.g. `50,80`), `AI_RATE_LIMIT_VISITOR_PER_MIN`, `AI_RATE_LIMIT_VISITOR_PER_HOUR`, `AI_RATE_LIMIT_IP_PER_MIN`, `AI_RATE_LIMIT_IP_PER_HOUR`, `AI_RATE_LIMIT_COOKIELESS_PER_MIN`
- **Timeouts**: `AI_TIMEOUT_TEXT_MS`, `AI_TIMEOUT_TRANSCRIPTION_MS`, `AI_TIMEOUT_SPEECH_MS`
- **Admin Access Control**: `ADMIN_API_KEY` (required for `/admin/ai-costs` and `GET /api/admin/ai/costs`)

---

## 2. Spend Alerts (`src/lib/ai/alerts.server.ts`)

- **Source of Truth**: Evaluates directly from `ai_daily_budgets` (`spent_microusd + reserved_microusd`) against `AI_DAILY_SPEND_CAP_USD`. No duplicate spend counter is maintained.
- **Thresholds**:
  - `ok`: Committed utilization is below all configured warning percentages in `AI_SPEND_ALERT_WARNING_PCT` (default `80%`).
  - `warning`: Committed utilization crosses a configured warning percentage (`1–99%`). Emits a structured `ai_spend_alert` warning event (`threshold_approaching`).
  - `critical`: Committed spend reaches `100%` (`cap_reached`) or an atomic reservation is rejected (`budget_exceeded`).
- **Deduplication & Privacy**: Emitted alerts are deduplicated strictly per process in memory by `(utc_day, severity, threshold_or_reason)` so concurrent requests crossing a boundary in the same worker do not flood logs, resetting automatically at UTC midnight (`YYYY-MM-DD`). Alerts exclude prompts, generated text, API keys, raw IPs, and visitor identifiers.
- **Limitation**: Deduplication is process-local (not distributed across workers or serverless instances). In multi-instance deployments, each worker may emit its own copy of an alert when thresholds cross, while the persistent `ai_daily_budgets` table remains the single source of truth for dashboard alert status and hard cap enforcement.

---

## 3. Protected AI Cost Dashboard

- **Routes**:
  - UI: `/admin/ai-costs` ([`app/admin/ai-costs/page.tsx`](../app/admin/ai-costs/page.tsx))
  - JSON API: `GET /api/admin/ai/costs` ([`app/api/admin/ai/costs/route.ts`](../app/api/admin/ai/costs/route.ts))
- **Access Control (Fail-Closed)**:
  - Reuses `requireAdminAuth` (`src/lib/links/admin-auth.server.ts`) with constant-time SHA-256 comparison against `ADMIN_API_KEY` and per-IP failed-attempt rate limiting (`429` + `Retry-After`).
  - Returns `500` when `ADMIN_API_KEY` is unset/empty, `401` when `x-admin-api-key` is missing or wrong, and `503` if `DATABASE_URL` is unset.
  - `/admin/ai-costs` performs no unauthenticated cost query during SSR and never bundles secrets into client JavaScript or URLs.
- **Cost Data Interpretation**:
  - Ledger figures use microdollars (`1 USD = 1,000,000 microusd`).
  - All timestamps are explicitly formatted in **UTC**.
  - **Real Spend vs Mock**: `zero_mock` requests (`AI_MOCK_MODE=true`) are counted separately and fixed at `$0.00` — never added to live provider spend.
  - Real spend is broken down into `actual_usage_priced`, `estimated_only`, and `unknown_pricing` (unlisted models billed conservatively against the reservation ceiling).
  - Recent failures/timeouts are paginated via bounded indexed queries (`ai_usage_logs_created_at_idx`) and omit `visitorHash`, `ipHash`, prompts, and responses.

---

## 4. Running Abuse, Failure & Dashboard Tests

Run the targeted Vitest security & dashboard suites offline (zero real provider keys or live DB required):

```bash
pnpm exec vitest run src/test/ai-gateway.test.ts src/test/ai-cost-dashboard.test.tsx src/test/ai-load-test.test.ts
```

Run the bounded repository suite:

```bash
pnpm run typecheck
pnpm exec vitest run --maxWorkers=4
pnpm test:links
pnpm run build
```

---

## 5. Repeatable Bounded Load Testing (`scripts/load-test-ai.mjs`)

### Local Mock Smoke Test (Default — $0 Provider Cost)

Spins up an ephemeral HTTP server on `127.0.0.1`, tests concurrency, validation, `429` rate-limit enforcement, latencies (`p50`/`p95`/`p99`), and `$0` mock accounting consistency:

```bash
pnpm run test:ai-load -- --requests 60 --concurrency 5 --rate-limit 40
```

Machine-readable JSON output:

```bash
pnpm run test:ai-load -- --requests 60 --concurrency 5 --rate-limit 40 --json
```

### Safe Staging HTTP Load Test

Only target staging deployments where `AI_MOCK_MODE=true` (with `AI_PREVIEW_MODE=true` if `NODE_ENV=production`) or an explicitly budgeted staging key is configured. Remote non-localhost URLs require `--allow-remote`:

```bash
pnpm run test:ai-load -- --mode http --target https://staging.example.com/api/ai --requests 40 --concurrency 4 --max-p95-ms 2500 --allow-remote
```

> **Note:** Local mock results validate gateway concurrency, rate limiting, HTTP error envelopes, and harness throughput only. They do **not** measure real upstream OpenAI/Gemini latency or production capacity.
