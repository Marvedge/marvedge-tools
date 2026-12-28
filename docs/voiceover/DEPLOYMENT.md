# Voiceover Generator — Deployment, Timeout Budget & Operations Runbook

> **Status: INTERNAL / STAGING ONLY — PENDING LEGAL APPROVAL**
>
> Do not expose this tool to external production traffic or distribute `marvedge-piper-tts` container images outside the company prior to Legal review and live Neon/Prisma staging verification. (Manual human voice-quality listening verification for `Mason`, `Grant`, and `Natalie`, isolated Chromium Blob playback QA on `master`'s `media-src 'self' blob:` CSP, and hardened Docker sidecar smoke tests completed on `2026-12-14`.)

---

## 1. Platform Topology & Client IP Verification

- **Next.js Host (`vercel.json`):** Requests enter Vercel Edge -> App Router (`POST /api/voiceover/generate` exports `maxDuration = 60`).
- **Trusted Client IP Resolution ([src/lib/voiceover/ratelimit.server.ts](../../src/lib/voiceover/ratelimit.server.ts)):**
  - Uses `x-nf-client-connection-ip` if present on Netlify, or `x-vercel-forwarded-for` **strictly when `VERCEL === "1"`**.
  - `x-forwarded-for` is accepted **only** in `NODE_ENV === "development"` or `NODE_ENV === "test"`.
  - In `production`, missing trusted client IP headers, missing `IP_HASH_SALT`, missing `DATABASE_URL`, or Prisma/PostgreSQL rate-limit errors **fail closed with HTTP `503 SERVICE_UNAVAILABLE`** (never falling back to `User-Agent` or in-memory rate limits).

---

## 2. Environment Variables & Defaults

### Next.js Application / Voiceover Gateway

| Variable | Required In Staging/Prod | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `VOICEOVER_PROVIDER` | Recommended (`piper`) | `piper` | Active TTS gateway provider (`piper`, `mock`). |
| `VOICEOVER_PIPER_URL` | **Yes** | Unset | Internal HTTP URL for Piper Docker sidecar (`http://marvedge-piper:5050` on `piper_internal`, or `http://127.0.0.1:5050` local). |
| `VOICEOVER_TAKE_TIMEOUT_MS` | Optional | `25000` | Per-take synthesis abort timeout in ms (clamped `[500, 300000]`). |
| `VOICEOVER_REQUEST_TIMEOUT_MS` | Optional | `55000` | Total gateway deadline in ms (clamped `[500, 300000]`; must remain below `maxDuration = 60`s). |
| `VOICEOVER_MAX_CONCURRENT_JOBS` | Optional | `2` | Per-process concurrency limit (`[1, 16]`). |
| `DATABASE_URL` | **Yes** | Unset | Neon PostgreSQL connection string for atomic Prisma `public.rate_limits` rate limiting. |
| `IP_HASH_SALT` | **Yes** | Dev fallback only in `development`/`test` | Salted SHA-256 key derivation for rate-limit buckets. |
| `VOICEOVER_PIPER_MODELS_DIR` | Dev CLI only | `~/.cache/marvedge-piper/models` | Local `.onnx` dir when `VOICEOVER_PIPER_URL` is unset. |
| `VOICEOVER_PIPER_PYTHONPATH` | Dev CLI only | `~/.cache/marvedge-piper/pydeps` | Local Python deps dir when `VOICEOVER_PIPER_URL` is unset. |
| `VOICEOVER_PIPER_BIN` | Dev CLI only | Unset | Optional native `piper` binary path when `VOICEOVER_PIPER_URL` is unset. |
| `VOICEOVER_PYTHON_BIN` | Dev CLI only | `python` | Python executable for `python -m piper` fallback when `VOICEOVER_PIPER_URL` is unset. |

### Piper Docker Sidecar Container (`docker/piper/server.py`)

| Variable | Required In Container | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `PIPER_MODELS_DIR` | Pre-set in Dockerfile | `/models` | Read-only directory holding pre-verified `.onnx`, `.onnx.json`, and `MODEL_CARD` artifacts. |
| `PIPER_PORT` | Pre-set in Dockerfile | `5050` | HTTP server port exposed on the private `piper_internal` network. |

---

## 3. Timeout Budget, Measured Runtime & Supported Script Length

| Budget Layer | Configured Value | Notes |
| :--- | :--- | :--- |
| **Per-Take Timeout** | `25,000 ms` | Caps each ~500-character Piper synthesis take (`VOICEOVER_TAKE_TIMEOUT_MS`). |
| **Total Request Budget** | `55,000 ms` | Reserves `5,000 ms` inside `maxDuration` for WAV normalization, stitching, and Prisma/PostgreSQL rate limiting (`VOICEOVER_REQUEST_TIMEOUT_MS`). |
| **Route Execution Limit** | `60s` (`maxDuration = 60`) | Defined on `app/api/voiceover/generate/route.ts` so `55s < 60s` never collides with proxy cutoff. |
| **Sidecar Container Resources** | `cpus: "4.0"`, `mem_limit: "3072m"`, `memswap_limit: "3072m"`, `pids_limit: 256` | Configured in [docker/piper/docker-compose.yml](../../docker/piper/docker-compose.yml). |

### Measured Runtime & Confirmed Limit (`1,000` Characters Max / `500` Characters Per Take)

- **500 characters** (`1` take): **13.08 seconds** (`200 OK`, `1,632,872 B` 24 kHz WAV).
- **1,000 characters** (`1` unsplit take baseline): **19.51 seconds** (`200 OK`, `3,286,876 B` 24 kHz WAV).
- **1,159 characters** (`2` ~500-char takes via Docker + `next dev`): **27.27 seconds** (`200 OK`, `4,330,658 B` stitched 24 kHz WAV).

### Enforced Staging & Product Script Limit

- **Confirmed product & staging ceiling:** **1,000 characters maximum** (enforced across `VoiceoverGenerator.tsx`, `src/lib/voiceover/config.ts`, `/api/voiceover/generate`, and `docker/piper/server.py`, rejecting `>1,000` characters with `400 SCRIPT_TOO_LONG`).
- **Multi-take target size:** Scripts over `500` characters (up to `1,000`) split automatically into `2` word-boundary takes (`SCRIPT_TAKE_TARGET_CHARACTERS = 500`), keeping every individual take safely below the `25s` per-take timeout while exercising real multi-take WAV stitching inside the `55s` total budget.

---

## 4. Model Provenance, Artifact Revisions & Integrity Reference

- See [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md) and [docker/piper/Dockerfile](../../docker/piper/Dockerfile) for the authoritative voice-catalogue provenance table, immutable Hugging Face commit revisions (`.onnx`, `.onnx.json`, `MODEL_CARD`), PyPI `--require-hashes` digests, and SHA-256 verification checksums.

---

## 5. Deployment, Database & Health-Check Procedure

### Database Prerequisites (Neon PostgreSQL + Prisma)
1. Provision a Neon PostgreSQL database and ensure existing migrations ([202612070001_init_neon_postgres](../../prisma/migrations/202612070001_init_neon_postgres/migration.sql), [202612090001_abuse_protection_and_link_functions](../../prisma/migrations/202612090001_abuse_protection_and_link_functions/migration.sql)) are applied (`pnpm dlx prisma migrate deploy`) so `public.rate_limits (key, window_start, count)` exists.
2. Configure server-only secrets on the Next.js host (`DATABASE_URL`, `IP_HASH_SALT`, `VOICEOVER_PIPER_URL`, plus `VOICEOVER_PROVIDER=piper`). Never expose these variables via `NEXT_PUBLIC_*`.

### Sidecar Build & Hardened Startup
1. Build the pinned image:
   ```bash
   docker build -t marvedge-piper-tts:pinned-1.9.0 ./docker/piper
   ```
2. Start the isolated sidecar via [docker-compose.yml](../../docker/piper/docker-compose.yml) (internal `piper_internal` bridge, non-root `piper`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges:true`, `cpus: "4.0"`, `mem_limit: "3072m"`, `pids_limit: 256`):
   ```bash
   docker compose -f docker/piper/docker-compose.yml up -d
   ```
   For loopback local evaluation without Compose: bind strictly with `-p 127.0.0.1:5050:5050` (never `0.0.0.0`).

### Health-Check & Staging Verification Procedure
1. **Sidecar container health (`GET /health`):** Container Docker `HEALTHCHECK` polls `http://127.0.0.1:5050/health` every `15s` and expects `HTTP 200` `{"ok": true, "provider": "piper"}` (`HTTP 503` if any required `.onnx` or `.onnx.json` artifact is missing). Confirm status with `docker inspect --format '{{.State.Health.Status}}' marvedge-piper` -> `healthy`.
2. **Application synthesis check (`POST /api/voiceover/generate`):** Send a `<= 1,000`-character JSON payload (`{"text": "...", "voiceId": "Clara", "tone": "Calm"}`) and verify `HTTP 200`, `sampleRate: 24000`, `16-bit`, `1` channel WAV, and `X-Marvedge-RateLimit-Backend: prisma_neon_pg` (not `unavailable_fail_closed` or `local_memory_dev_only`).
3. **External Neon staging checks (required before production launch):** Confirm live `public.rate_limits` row increments across `10/min` and `60/hr` windows (`HTTP 429 RATE_LIMITED` + `Retry-After`) and confirm fail-closed `HTTP 503 SERVICE_UNAVAILABLE` when `DATABASE_URL` or trusted IP headers are absent.
