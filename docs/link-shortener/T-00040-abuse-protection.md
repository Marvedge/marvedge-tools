# T-00040: Link Shortener Abuse Protection

> Task ID updated from `T-00036` → `T-00040` (branch `feat/t-00036-abuse-protection`).

## Status

Implemented on `feat/t-00036-abuse-protection` (synced with `upstream/master`, depends on **T-00038** PR #8 and **T-00039** PR #14); **manual & live-Supabase verification (`VERIFY.md` Scenarios 1–34) confirmed passing**; ready for PR review.

## Context

An unauthenticated link shortener is a high-value target for phishing, malware distribution, spam, SSRF/open-redirect laundering, slug enumeration, credential brute force, and DoS. Without automated abuse controls, the Link Shortener cannot ship to production. **T-00040** also resolves all four release blockers carried forward from **T-00038**:
1. Rate-limit cleanup scheduler (`cleanup_rate_limits` had no caller).
2. `/terms` and `/abuse-policy` pages.
3. Content-Security-Policy (CSP) and security headers (`proxy.ts` + `/go/[code]`).
4. Automated blocklist feed ingestion (replacing `noopReputationProvider`).

## Decision

Implement defense-in-depth across the edge (`proxy.ts`, `/go/[code]`), application (`src/lib/links/*`), and PostgreSQL (`supabase/migrations/202611300001_abuse_protection_schema.sql`):
- **Normalized URL safety engine + blocklist checked at creation AND redirect time:** Strict WHATWG URL parsing, SSRF/IP-literal/localhost/userinfo/non-standard port rejection, punycode `pending_review` flagging, and indexed blocklist lookup against `blocked_domains` + `blocklist_entries` (`domain`/`domain_suffix` candidates, `value_hash` for exact URL/hash, and `ip`/`cidr`/`url_prefix`).
- **Fail-closed vs. fail-open trade-offs:**
  - **Fail-closed on DB blocklist errors** (creation & redirect): `resolveShortLinkService` and `handleGoPostService` return `410 blocked` if `blocked_domains`/`blocklist_entries` queries fail, prioritizing user safety over availability during DB outages.
  - **Fail-closed on missing production secrets:** `CRON_SECRET` (`503`), `ADMIN_API_KEY` (`500`), `REPORTING_SESSION_SECRET`/`IP_HASH_SALT`, and `LOG_IP_SALT` throw/reject in production if unset.
  - **Fail-closed on sensitive rate-limit storage errors:** `create`, `password`, `report`, `creatorManage`, and `adminFailed` fail closed on `rate_limit_hit` errors.
  - **Fail-open external reputation (`REPUTATION_FAIL_CLOSED=false` default):** Optional Google Safe Browsing hook uses a 1500ms timeout and 60s circuit breaker so third-party outages do not halt link creation.
- **Automated blocklist ingestion via cron:** Fixed HTTPS `FEED_REGISTRY` only (licensed/opt-in feeds; no unlicensed scraping), `CRON_SECRET` Bearer timing-safe auth, streaming `5 MiB` cap, `10s` timeout, `redirect: "manual"`, `ETag`/`304`, `minSanityCount` guard against accidental wipes, and batched concurrent upserts (`2000` rows/batch, concurrency `4`).
- **Public reporting & admin moderation state machine:** Anti-enumeration `202` parity, UTC-day dedupe, auto-flag at `AUTO_FLAG_REPORT_THRESHOLD` (`3`) distinct verified-IP reports, strict `409` state-machine transitions, retroactive `block_domain`, and `moderation_actions` ledger.
- **Structured redacted logging & append-only audit:** Strip CR/LF/control chars, redact passwords/tokens/cookies/Bearer/query+fragments/raw IPs, HMAC-SHA256 IP hashing (`LOG_IP_SALT`), and DB trigger preventing `UPDATE`/`DELETE` on `audit_log`.
- **Fixed-window rate limiting & batched cleanup:** Epoch-aligned `floor()` windows trade minor boundary-burst tolerance for zero-lock single-row atomic upserts; `/api/cron/rate-limit-cleanup` bounds runtime via `cleanup_rate_limits_batch`.
- **Creator tokens in `localStorage` + strict nonce CSP:** Required for accountless management; XSS risk mitigated via per-request CSPRNG nonce CSP (`proxy.ts`), `script-src 'none'` on `/go/[code]`, and zero `dangerouslySetInnerHTML`.

## What Was Implemented

### Baseline and Gaps

| Area | Before T-00040 (Baseline) | Added by T-00040 |
|---|---|---|
| **URL & SSRF policy** | `validateTargetUrl` existed, but trailing-dot FQDNs (`localhost.`, `metadata.google.internal.`) bypassed host checks; no redirect-time URL re-validation (`HIGH-1`, `HIGH-3`). | `normalizeAndValidateUrl`, trailing-dot stripping, percent-encoded host / octal / hex / decimal / IPv6-mapped rejection, `isSafeRedirectUrl()` before `Location` emission. |
| **Blocklist & reputation** | `blocked_domains` (2 `.test` seeds) + `noopReputationProvider`; `createShortLinkService` failed open on DB error (`HIGH-3`). | `blocklist_entries` (`domain`, `domain_suffix`, `url_exact`, `url_prefix`, `url_hash`, `ip`, `cidr`), indexed candidate lookups, fail-closed creation & redirect rechecks, optional Safe Browsing hook, `/api/cron/blocklist-sync`. |
| **Reporting & moderation** | `reportLinkService` server action existed without public UI/HTTP route or retroactive domain-block state machine. | `POST /api/links/report`, `/report` UI, interstitial report links, `POST /api/admin/links/moderate`, `GET /api/admin/links/reports/[id]`, `abuse_reports`, `moderation_actions`. |
| **Rate-limit cleanup & IP** | `cleanup_rate_limits()` had no cron caller; `getSessionKey()` fell back to `DEV_FALLBACK_SALT` in prod (`HIGH-2`); `action=continue` had no rate limit (`HIGH-3`). | `/api/cron/rate-limit-cleanup` (`cleanup_rate_limits_batch`), fail-closed `getSessionKey()` in prod, `resolve` rate limit on `action=continue`. |
| **CSP & security headers** | No `proxy.ts`, no CSP, no `X-Frame-Options`, no `X-Content-Type-Options`. | `proxy.ts` per-request nonce CSP, `/go/[code]` `script-src 'none'` + `style-src 'nonce-...'`, HSTS, `X-Frame-Options: DENY`, `/api/security/csp-report`. |
| **Logging & audit** | Ad-hoc `console.info` JSON; no persistent `audit_log` or retention purge. | Centralized redacted `audit-log.server.ts`, append-only `audit_log` with mutation trigger, `/api/cron/audit-cleanup`. |
| **Legal & UI** | No `/terms` or `/abuse-policy` pages; `"abuse-policy"` unreserved; oracle-leaking create error text possible. | `/terms`, `/abuse-policy`, reserved `"abuse-policy"`, consent notice, `formatSafeCreateError` non-oracle UI errors. |

### Threat Model

| Threat / Abuse Case | Control | Test |
|---|---|---|
| Phishing / malware destinations & redirect-time evasion | `blocked_domains` + `blocklist_entries` checked at creation & redirect (fail-closed); automated feed sync; auto-flag at `>= 3` reports | `links-blocklist.test.ts`, `links-redirect.test.ts`, `links-blocklist-sync.test.ts` |
| URL bypasses (schemes, `user:pass@`, IP/octal/hex/decimal/mapped-IPv6, trailing dots, shortener chains, punycode) | `normalizeAndValidateUrl` (`http:`/`https:` only, strips trailing dots, rejects IP literals/non-standard ports/userinfo, punycode → `pending_review`) | `links-url-policy.test.ts`, `links-adversarial-security.test.ts` |
| Open-redirect & CRLF header injection | Server-side `decideRedirect` state machine + `isSafeRedirectUrl()` before emitting `Location`; `Referrer-Policy: no-referrer` | `links-redirect.test.ts`, `links-adversarial-security.test.ts` |
| XSS, clickjacking & creator-token `localStorage` theft | Per-request nonce CSP (`proxy.ts`), `script-src 'none'` on `/go/[code]`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `escHtml()`, zero `dangerouslySetInnerHTML` | `links-security-headers.test.ts`, `links-policy-pages.test.tsx`, `links-adversarial-security.test.ts` |
| CSRF & oversized/malformed bodies | `validatePostOrigin` (`Origin` + `same-origin`), `POST /api/links/report` 16 KiB cap (`413`), `/api/security/csp-report` 8 KiB cap | `links-reporting-api.test.ts`, `links-security-headers.test.ts`, `links-adversarial-security.test.ts` |
| Enumeration oracle, report spam & IDOR | Uniform `202` report parity, non-oracle UI create errors, UTC-day dedupe, honeypot, optional Turnstile, 32-byte creator token + `timingSafeEqual` | `links-reporting-api.test.ts`, `links-ui-helpers.test.ts`, `links-token.test.ts`, `links-adversarial-security.test.ts` |
| Password brute force & timing side channels | `scrypt` (`N=16384`) + `timingSafeEqual`; fail-closed 5 attempts / 15 min per `code + ipHash` | `links-password.test.ts`, `links-service.test.ts`, `links-adversarial-security.test.ts` |
| Admin/cron auth bypass & illegal moderation transitions | Timing-safe `ADMIN_API_KEY` (`500` if unset) & `CRON_SECRET` (`503` if unset); explicit state machine (`409` on illegal transitions) | `links-admin.test.ts`, `links-moderation.test.ts`, `links-security-headers.test.ts`, `links-adversarial-security.test.ts` |
| `X-Forwarded-For` spoofing & unbounded `rate_limits` | Prod trusts only `x-nf-client-connection-ip`; `rate_limit_hit` atomic RPC; `/api/cron/rate-limit-cleanup` | `links-ip.test.ts`, `links-ratelimit.test.ts`, `links-security-headers.test.ts`, `links-adversarial-security.test.ts` |
| Log injection, PII/secret leakage & `audit_log` tampering | CR/LF/control-char stripping, key/URL redaction, HMAC-SHA256 `hashLogIp`, `prevent_audit_log_mutation()` trigger, RLS `REVOKE ALL` | `links-audit-log.test.ts`, `links-migration-sql.test.ts`, `links-adversarial-security.test.ts` |

### Implemented Controls

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Abuse protection schema, RLS, indexes, `cleanup_rate_limits_batch` & `audit_log` immutability trigger | `supabase/migrations/202611300001_abuse_protection_schema.sql` | `src/test/links-migration-sql.test.ts` (5 tests) |
| URL normalization & SSRF hardening | `src/lib/links/url-policy.ts`, `src/lib/links/ip.server.ts` | `src/test/links-url-policy.test.ts` (53 tests), `links-ip.test.ts` (14 tests) |
| Blocklist matcher (`domain`, `domain_suffix`, `url_exact`, `url_prefix`, `url_hash`, `ip`, `cidr`), indexed lookup, redirect-time recheck & Safe Browsing hook | `src/lib/links/blocklist.ts`, `reputation.server.ts`, `service.server.ts` | `src/test/links-blocklist.test.ts` (26 tests), `links-redirect.test.ts` (21 tests), `links-service.test.ts` |
| Scheduled threat-feed ingestion (`ETag`/`304`, sanity threshold, `5 MiB`/`10s` cap, `redirect: "manual"`, concurrent batched upserts) | `src/lib/links/blocklist-sync.server.ts`, `app/api/cron/blocklist-sync/route.ts`, `vercel.json` | `src/test/links-blocklist-sync.test.ts` (9 tests) |
| Public reporting endpoint (`POST /api/links/report`), anti-enumeration, dedupe & `/report` UI | `src/lib/links/reporting.server.ts`, `app/api/links/report/route.ts`, `app/report/page.tsx`, `src/components/tools/link-shortener/ReportAbuseForm.tsx` | `src/test/links-reporting-api.test.ts` (5 tests) |
| Admin moderation state machine, report detail & retroactive `block_domain` | `src/lib/links/admin.server.ts`, `app/api/admin/links/moderate/route.ts`, `app/api/admin/links/reports/[id]/route.ts` | `src/test/links-admin.test.ts` (19 tests), `links-moderation.test.ts` (3 tests) |
| Redacted structured logging, HMAC IP hash & retention purge cron | `src/lib/links/audit-log.server.ts`, `app/api/cron/audit-cleanup/route.ts` | `src/test/links-audit-log.test.ts` (9 tests) |
| Batched rate-limit cleanup cron, per-request nonce CSP & security headers | `app/api/cron/rate-limit-cleanup/route.ts`, `proxy.ts`, `src/lib/security-headers.ts`, `app/api/security/csp-report/route.ts`, `app/go/[code]/route.ts` | `src/test/links-security-headers.test.ts` (8 tests) |
| `/terms`, `/abuse-policy`, reserved `abuse-policy` slug & non-oracle UI errors | `app/terms/page.tsx`, `app/abuse-policy/page.tsx`, `src/lib/links/reserved.ts`, `src/components/tools/LinkShortener.tsx`, `links-ui-helpers.ts` | `src/test/links-policy-pages.test.tsx` (5 tests), `links-reserved.test.ts` (5 tests), `links-ui-helpers.test.ts` (19 tests) |
| Adversarial security regression suite | `src/test/links-adversarial-security.test.ts` | `src/test/links-adversarial-security.test.ts` (7 tests) |

### Data Model

All tables in `202611300001_abuse_protection_schema.sql` enable **Row-Level Security (RLS)**, `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`, and `GRANT ALL` to `service_role` only:
- `blocklist_entries`: `id`, `entry_type` (`domain|domain_suffix|url_exact|url_prefix|ip|cidr|url_hash`), `value_normalized`, `value_hash`, `source`, `category`, `severity`, `added_at`, `expires_at`, `active`, `UNIQUE(entry_type, value_normalized, source)`.
- `blocklist_sync_runs`: `id`, `source`, `started_at`, `finished_at`, `status`, `fetched`, `inserted`, `updated`, `removed`, `etag`, `last_modified`, `error`.
- `abuse_reports`: `id`, `short_link_id`, `code`, `reason`, `details`, `reporter_contact`, `reporter_ip_hash`, `reporter_session_hash`, `day_bucket`, `status` (`open|triaged|resolved_actioned|resolved_dismissed|duplicate`), `created_at`, `updated_at`.
- `moderation_actions`: `id`, `short_link_id`, `code`, `report_id`, `action`, `previous_status`, `new_status`, `reason`, `actor`, `created_at`.
- `audit_log` (**append-only**): `id`, `created_at`, `request_id`, `event_type`, `actor_type`, `actor_id`, `ip_hash`, `link_id`, `target_host`, `outcome`, `metadata` (JSONB). Protected by DB trigger `prevent_audit_log_mutation()` blocking `UPDATE` and `DELETE`.
- `cleanup_rate_limits_batch(batch_limit integer)`: bounded batch delete of expired `rate_limits` rows (`SET search_path = public`).

### Blocklist Sources

| Source ID | Provider | Feed URL | License / Terms | Default | Refresh |
|---|---|---|---|---|---|
| `phishing_army_blocklist` | Phishing Army | `https://phishing.army/download/phishing_army_blocklist.txt` | MIT / Free open blocklist | Yes | `0 2 * * *` (daily; Hobby limit) |
| `urlhaus_hostfile` | abuse.ch URLhaus | `https://urlhaus.abuse.ch/downloads/hostfile/` | Fair Use (requires personal `URLHAUS_AUTH_KEY` header; commercial requires Spamhaus subscription) | Opt-in (runs only when `URLHAUS_AUTH_KEY` is set) | `0 2 * * *` (daily; Hobby limit) |
| `openphish_community` | OpenPhish Community | `https://openphish.com/feed.txt` | Strictly Non-Commercial (prohibits commercial URL blocking without paid license) | **Excluded** | N/A |

## Configuration and Operations

- **Environment variable NAMES:**
  - **Required in production:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `CRON_SECRET`, `IP_HASH_SALT`, `LOG_IP_SALT` (recommended; falls back to `IP_HASH_SALT`, fails closed in prod if both unset), `PUBLIC_SITE_URL` (canonical origin, no trailing slash)
  - **Optional:** `REPORTING_SESSION_SECRET`, `BLOCK_SHORTENER_CHAINS` (default `false`), `BLOCKLIST_SYNC_SOURCES`, `URLHAUS_AUTH_KEY`, `AUTO_FLAG_REPORT_THRESHOLD` (default `3`), `AUDIT_RETENTION_DAYS` (default `90`), `ENABLE_URL_REPUTATION_CHECK` (default `false`), `SAFE_BROWSING_API_KEY`, `REPUTATION_FAIL_CLOSED` (default `false`), `ENABLE_TURNSTILE_REPORTING` (default `false`), `TURNSTILE_SECRET_KEY`, `ABUSE_CONTACT_EMAIL`, `LEGAL_CONTACT_EMAIL`
- **Database migrations (apply in order BEFORE deploy):**
  1. `202611260001_create_short_links.sql`
  2. `202611260002_harden_short_links.sql`
  3. `202611260003_fix_rate_limit_window.sql`
  4. `202611300001_abuse_protection_schema.sql`
- **Cron schedules (`vercel.json`):** `/api/cron/blocklist-sync` (`0 2 * * *`), `/api/cron/audit-cleanup` (`0 3 * * *`), `/api/cron/rate-limit-cleanup` (`0 4 * * *`) — daily schedules for Vercel Hobby plan compatibility; all require `Authorization: Bearer $CRON_SECRET` (`503` if unset).
- **Operations runbook:**
  - **Manual domain block:** `POST /api/admin/links/blocked-domains` with `x-admin-api-key: $ADMIN_API_KEY` and `{"domain":"evil.example","source":"manual"}`.
  - **Takedown & retroactive domain block:** `POST /api/admin/links/moderate` with `{"code":"abc123","action":"block_domain","reason":"...","reportId":"<UUID>"}`.
  - **Restore false positive:** `POST /api/admin/links/moderate` with `{"code":"abc123","action":"restore","reason":"..."}`.
  - **Secret rotation (`CRON_SECRET`, `ADMIN_API_KEY`, `LOG_IP_SALT`):** Generate 32-byte random secret (`openssl rand -base64 32`), update hosting env, redeploy; rotate `LOG_IP_SALT` every ~90 days (changes future `audit_log.ip_hash` correlations).
  - **Incident response:** Query `public.audit_log` by `link_id`, `event_type`, or `request_id`; trigger `/api/cron/blocklist-sync`; issue `block_domain` via `moderate`.

## Residual Risks and Follow-ups

1. **Legal counsel review:** Draft copy on `/terms` and `/abuse-policy` must be reviewed by legal counsel prior to launch.
2. **CDN / trusted proxy header verification:** Confirm `x-nf-client-connection-ip` (or platform equivalent) is overwritten by the edge/CDN in production so clients cannot spoof it.
3. **DNS rebinding constraint:** Currently N/A because the server never fetches user-submitted target URLs; any future server-side previewer must resolve and pin public IPs and disable redirects.
4. **Live Supabase & manual verification:** Execute `VERIFY.md` Scenarios `21`–`34` (plus regression Scenarios `1`–`20`) against live Supabase and deployed headers.

## Validation

- **Automated (verified on `feat/t-00036-abuse-protection` after `upstream/master` merge):**
  - `pnpm install --frozen-lockfile`: passed (597 lockfile entries)
  - `pnpm typecheck`: passed (`tsc --noEmit`, exit `0`)
  - `pnpm test:links`: **18 test files, 226 tests passed** (baseline at T-00038/T-00039: 11 files, 112 tests)
  - `pnpm test`: **24 test files, 283 tests passed** (includes `links-policy-pages.test.tsx`: 5 tests, `links-ui-helpers.test.ts`: 19 tests)
  - `pnpm build`: passed (`next build` with Turbopack, 36/36 pages, `ƒ Proxy (Middleware)` active)
  - `pnpm audit --audit-level=moderate`: 0 runtime vulnerabilities; 1 pre-existing devDependency advisory (`cross-spawn` via `eslint-config-next > eslint`)
  - `.next/static` bundle secret grep: **0 matches** for server secrets
- **Manual & live-Supabase (`VERIFY.md` Scenarios 1–34):** **Confirmed passing** on `2026-12-02` against live Supabase + local server.

## Related Documents

- [`DESIGN.md`](./DESIGN.md)
- [`openapi.yaml`](./openapi.yaml)
- [`VERIFY.md`](./VERIFY.md)
- [`T-00038-backend.md`](./T-00038-backend.md)
- [`T-00039-frontend.md`](./T-00039-frontend.md)

## Outcome

T-00040 resolves all security and abuse-protection blockers for the Link Shortener with defense-in-depth across URL validation, fail-closed blocklist enforcement, licensed threat-feed ingestion, public reporting/moderation, redacted append-only auditing, rate-limit cleanup, nonce CSP, and policy pages. Link Shortener launches in the final release task after PR review and legal sign-off.
