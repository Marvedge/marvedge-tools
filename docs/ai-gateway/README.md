# Marvedge AI Gateway — Architecture, Controls & Preview Guide

The Marvedge AI Gateway provides one shared, server-only entry point for all AI operations (`text`, `transcription`, and `speech`) across Next.js Server Actions (`src/lib/ai.functions.ts`) and HTTP Route Handlers (`app/api/ai/route.ts`).

---

## 1. Architecture & Request Lifecycle

Every AI call follows a single pipeline in `src/lib/ai/gateway.server.ts`:

1. **Mode & Security Guard**: Resolves `live` vs `mock` mode. In `NODE_ENV=production`, mock mode is refused unless `AI_PREVIEW_MODE=true` is explicitly set.
2. **Input & Binary Validation** (`src/lib/ai/validation.ts`):
   - **Text**: `tool` allowlist + `3..40,000` chars.
   - **Transcription**: strict base64 validation, decoded binary size `1..24 MB` (`25,165,824` bytes), magic-byte media sniffing (`MP3`, `WAV`, `OGG`, `FLAC`, `AAC`, `M4A`, `MP4`, `WebM`, `MOV`), and MIME compatibility verification.
   - **Speech**: `1..4,000` chars, allowlisted voices, `wav` or `mp3` output format.
3. **Visitor & IP Identity** (`src/lib/ai/identity.server.ts`):
   - Extracts trusted client IP via `getClientIp()` (`x-nf-client-connection-ip` in production; `x-forwarded-for` ignored in production) and computes salted SHA-256 hash (`IP_HASH_SALT`).
   - Issues and verifies an HMAC-SHA256 signed `HttpOnly` visitor cookie (`_mrv_ai_vis`).
4. **Bot Protection** (`src/lib/ai/bot-protection.server.ts`):
   - Enforces same-origin / `Sec-Fetch-Site` checks, honeypot field validation, strict production session/UA checks, and optional Cloudflare Turnstile verification (`TURNSTILE_SECRET_KEY`).
5. **Per-Visitor & Per-IP Rate Limits** (`src/lib/ai/store.server.ts`, `src/lib/links/ratelimit.server.ts`):
   - Backed by Prisma + Neon PostgreSQL (`public.rate_limits`) using an atomic single-statement `INSERT ... ON CONFLICT (key, window_start) DO UPDATE ... RETURNING` UPSERT (`failClosed: true` in production).
   - Enforces per-visitor (minute/hour), per-IP (minute/hour), and strict cookieless-IP limits.
6. **Atomic Daily Spend Cap** (`prisma/schema.prisma`, `prisma/migrations/202612070001_init_neon_postgres/migration.sql`):
   - Pre-call reservation inside `prisma.$transaction` using row-level `FOR UPDATE` locking on `public.ai_daily_budgets` for the UTC date (`YYYY-MM-DD`).
   - Idempotent post-call settlement inside `prisma.$transaction` backed by the `public.ai_budget_settlements` primary-key ledger so repeated retries cannot double-count or double-release.
   - Gateway marks settlement complete only after `settleBudget` succeeds, supports one bounded idempotent retry, and wraps settlement errors safely so they never mask the primary response or trigger uncontrolled exceptions.
   - Pre-execution errors release the reservation (`0` spend); uncertain provider timeouts/malformed responses settle conservatively against the cap (`reserved_microusd`); unlisted model pricing (`unknown_pricing`) charges the conservative fallback reservation against the cap while clearly marking `cost_status: "unknown_pricing"`.
   - DB reservation/rate-limit failures fail closed in production (`503` / `429`).
7. **Timeout & Cancellation**:
   - Uses `AbortController` with configurable operation timeouts (`AI_TIMEOUT_TEXT_MS`, `AI_TIMEOUT_TRANSCRIPTION_MS`, `AI_TIMEOUT_SPEECH_MS`) and forwards request signal cancellation (`request.signal` on `POST /api/ai`).
8. **Usage & Cost Logging**:
   - Persists metadata to `public.ai_usage_logs` via `prisma.aiUsageLog.create(...)` (catching DB failures and logging `ai_usage_log_persist_error` without throwing or recursion) and emits structured JSON logs with `provider`, `model`, `operation`, `outcome`, `usage_source` (`provider_reported` | `estimated` | `unavailable` | `mock`), `cost_status` (`actual_usage_priced` | `estimated_only` | `unknown_pricing` | `zero_mock` | `zero_not_executed`), `estimated_cost_microusd`, and hashed IDs.
   - Never logs prompts, generated content, raw audio, API keys, or raw IP addresses.

---

## 2. Provider Adapters (`src/lib/ai/adapters/`)

| Provider | Env Variables | Text | Transcription | Speech |
|---|---|---|---|---|
| **OpenAI** | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL` | `/chat/completions` | `/audio/transcriptions` | `/audio/speech` |
| **Lovable Gateway** | `LOVABLE_API_KEY` | `/chat/completions` | `/audio/transcriptions` | `/audio/speech` |
| **Google Gemini** | `GEMINI_API_KEY` (header `x-goog-api-key`), `GEMINI_MODEL`, `GEMINI_STT_MODEL`, `GEMINI_TTS_MODEL` | `:generateContent` | `:generateContent` (`inlineData`) | `/v1beta/interactions` (`audio`) |
| **Mock Adapter** | `AI_MOCK_MODE=true` (or `AI_GATEWAY_MODE=mock`) | Deterministic mock | Deterministic mock | Deterministic PCM `.wav` |

---

## 3. Standard Error Schema

Both Server Actions (`AiGatewayResult<T>`) and `POST /api/ai` return a consistent envelope:

```json
{
  "ok": false,
  "error": {
    "code": "rate_limited",
    "message": "Too many AI requests from your session. Try again in 42s.",
    "status": 429,
    "retryAfter": 42,
    "requestId": "..."
  }
}
```

Supported codes: `validation_error` (`400`), `unsupported_operation` (`400`), `bot_blocked` (`403`), `payload_too_large` (`413`), `unsupported_media_type` (`415`), `rate_limited` (`429`), `budget_exceeded` (`429`), `provider_error` (`502`), `misconfigured` (`503`), `timeout` (`504`).

---

## 4. Running Local Preview & Mock Mode (No Credentials Needed)

To exercise all three tools and the full gateway locally without live API keys or spend:

1. Copy `.env.example` to `.env.local` and set:
   ```dotenv
   AI_GATEWAY_MODE=mock
   AI_MOCK_MODE=true
   AI_PREVIEW_MODE=true
   ```
2. Start the development server:
   ```bash
   pnpm dev
   ```
3. Verify the gateway health & mock endpoints:
   - Status check: `curl.exe -i http://localhost:3000/api/ai`
   - Text generation (mock):
     ```bash
     curl.exe -X POST http://localhost:3000/api/ai \
       -H "Content-Type: application/json" \
       -H "Origin: http://localhost:3000" \
       -d "{\"operation\":\"text\",\"tool\":\"youtube-title-generator\",\"input\":\"Testing budget microphones\"}"
     ```
   - Speech generation (mock WAV):
     ```bash
     curl.exe -X POST http://localhost:3000/api/ai \
       -H "Content-Type: application/json" \
       -H "Origin: http://localhost:3000" \
       -d "{\"operation\":\"speech\",\"text\":\"Hello from Marvedge preview mode\",\"voice\":\"Kore\",\"format\":\"wav\"}"
     ```
4. Open the tool UIs in a browser:
   - `http://localhost:3000/youtube-title-generator`
   - `http://localhost:3000/subtitle-generator`
   - `http://localhost:3000/content-repurposer`

---

## 5. Publishing a Preview Deployment Safely

### Step 1: Apply Prisma + Neon PostgreSQL Migrations (Required for Live Production / Persistent Preview)
Apply the non-destructive Prisma PostgreSQL migration (`prisma/migrations/202612070001_init_neon_postgres/migration.sql`) to your Neon database (**not applied automatically by this repository**):
1. Configure `DATABASE_URL` in `.env.local` (Neon PostgreSQL connection URL with `?sslmode=require`).
2. Inspect your existing Neon tables first so no existing data is modified destructively.
3. For a fresh Neon database, deploy with Prisma:
   ```bash
   pnpm exec prisma migrate deploy
   ```
   If your Neon database already contains existing `short_links` / `rate_limits` tables from prior setup, either run `prisma/migrations/202612070001_init_neon_postgres/migration.sql` (which uses idempotent `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`) directly and mark the baseline applied:
   ```bash
   pnpm exec prisma migrate resolve --applied 202612070001_init_neon_postgres
   ```

See [`STAGING_VERIFICATION.md`](./STAGING_VERIFICATION.md) for non-destructive SQL verification queries and staging validation steps (**NOT YET EXECUTED**).

You can inspect local environment variable readiness safely (names only, never values) with:
```bash
npm run check:ai-env
# Or strictly validate all production requirements:
npm run check:ai-env -- --production
```

> **Proxy / IP Note:** Production IP extraction trusts `x-nf-client-connection-ip` (Netlify) and ignores `x-forwarded-for` to prevent IP spoofing. On hosts without `x-nf-client-connection-ip`, visitors rely on the server-signed `HttpOnly` `_mrv_ai_vis` cookie issued on page load / `GET /api/ai` / `checkAiStatus()`.

> **Speech Voice Mapping:** `ALLOWED_SPEECH_VOICES` accepts both Gemini (`Kore`, `Puck`, `Charon`, `Fenrir`, `Aoede`, `Zephyr`) and OpenAI (`alloy`, `echo`, `fable`, `onyx`, `nova`, `shimmer`) voice IDs; adapters map cross-provider voices automatically.

### Step 2: Configure Hosting Environment Variables (Vercel or Netlify)
- **For a Zero-Cost Mock Preview Deployment**:
  - `AI_PREVIEW_MODE=true`
  - `AI_MOCK_MODE=true`
  - `AI_GATEWAY_MODE=mock`
  - `PUBLIC_SITE_URL=https://<your-preview-domain>`
  - `IP_HASH_SALT=<random-32+-char-string>`
- **For a Live Production / Staging Deployment**:
  - `AI_PREVIEW_MODE=false`
  - `AI_MOCK_MODE=false`
  - `DATABASE_URL=postgresql://USER:PASSWORD@EP-HOST.region.aws.neon.tech/neondb?sslmode=require`
  - `IP_HASH_SALT=<random-32+-char-string>`
  - `PUBLIC_SITE_URL=https://<your-domain>`
  - `AI_DAILY_SPEND_CAP_USD=5.00`
  - At least one provider key (`OPENAI_API_KEY`, `LOVABLE_API_KEY`, or `GEMINI_API_KEY`)
  - Recommended for public traffic: `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`

### Step 3: Deploy & Verify
- Build locally first: `pnpm build`
- Deploy via your connected Git branch or hosting CLI (`vercel --prebuilt` or `netlify deploy --build`).
- Confirm `GET https://<preview-domain>/api/ai` returns `200 OK` with expected `mode` (`"mock"` or `"live"`) and sets the `_mrv_ai_vis` `HttpOnly` cookie.
