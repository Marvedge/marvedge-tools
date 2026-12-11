# Voiceover Generator — Deployment, Timeout Budget & Operations Runbook

> **Status: INTERNAL / STAGING ONLY — PENDING LEGAL APPROVAL**
>
> Do not expose this tool to external production traffic or distribute `marvedge-piper-tts` container images outside the company prior to Legal review, human gender listening verification (`Mason`, `Grant`, `Natalie`), live browser playback verification on the integrated `master` CSP (`media-src 'self' blob:`), and live Neon/Prisma staging verification.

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
| **Per-Take Timeout** | `25,000 ms` | Caps each ~1,000-character Piper synthesis take (`VOICEOVER_TAKE_TIMEOUT_MS`). |
| **Total Request Budget** | `55,000 ms` | Reserves `5,000 ms` inside `maxDuration` for WAV normalization, stitching, and Prisma/PostgreSQL rate limiting (`VOICEOVER_REQUEST_TIMEOUT_MS`). |
| **Route Execution Limit** | `60s` (`maxDuration = 60`) | Defined on `app/api/voiceover/generate/route.ts` so `55s < 60s` never collides with proxy cutoff. |
| **Sidecar Container Resources** | `cpus: "4.0"`, `mem_limit: "3072m"`, `memswap_limit: "3072m"`, `pids_limit: 256` | Configured in [docker/piper/docker-compose.yml](../../docker/piper/docker-compose.yml). |

### Measured Post-Remediation Results (`next start` -> `marvedge-piper` on `cpus: "4.0"`, `mem_limit: "3072m"`)

- **500 characters** (`1` take): **13.08 seconds** (`200 OK`, `1,632,872 B` 24 kHz WAV).
- **1,000 characters** (`1` take): **19.51 seconds** (`200 OK`, `3,286,876 B` 24 kHz WAV).
- **1,500 characters** (`2` takes): **Timed out (`504 GATEWAY_TIMEOUT`) at 25 seconds on the first take** (`DEFAULT_PIPER_TAKE_TIMEOUT_MS = 25000`).

### Verified vs. Unverified Script Length

- **Current verified default staging limit:** **Up to 1,000 characters** (`1` take) under the default `25s` per-take, `55s` total request, and `60s` `maxDuration` configuration.
- **Unverified longer-script support:** Even with `4.0` vCPUs allocated in `docker/piper/docker-compose.yml`, four vCPUs alone do **not** prevent multi-take timeouts—`1,500`-character scripts timed out at `25` seconds on take 1 of 2. Multi-take scripts above `1,000` characters (up to the UI/validation `4,000`-character input ceiling) are **not** verified or supported under the current default timeout configuration (`25s`/`55s`/`60s`); supporting them would require smaller take chunks or higher timeouts paired with increased platform execution duration and faster/accelerated compute.

---

## 4. Model Provenance, Artifact Revisions & Integrity Reference

- See [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md) and [docker/piper/Dockerfile](../../docker/piper/Dockerfile) for the authoritative voice-catalogue provenance table, immutable Hugging Face commit revisions (`.onnx`, `.onnx.json`, `MODEL_CARD`), PyPI `--require-hashes` digests, and SHA-256 verification checksums.
