# T-00036 — Abuse Protection Baseline & Gap Analysis

**Branch:** `feat/t-00036-abuse-protection`  
**Base branch:** `feat/t-00035-link-shortener-frontend` (`0e72ffb`, stacked on `upstream/master` `b152949`; T-00035 PR is not yet merged)  
**Date:** 2026-11-30  

---

## 1. Baseline Verification Results

| Check | Command | Result |
|---|---|---|
| Dependencies | `pnpm install --frozen-lockfile` | Passed (lockfile up to date) |
| TypeScript | `pnpm typecheck` (`tsc --noEmit`) | Passed (exit code `0`) |
| Link backend suite | `pnpm test:links` (`vitest.node.config.ts`) | **11 test files, 112 tests passed** |
| Full jsdom suite | `pnpm test` (`vitest.config.ts`) | **12 test files, 149 tests passed** (includes `links-ui-helpers.test.ts`: 18 tests) |
| Production build | `pnpm build` (`next build`) | Passed (exit code `0`, Turbopack) |

---

## 2. Codebase Map (Link Shortener & Abuse Controls)

### Link Creation & Server Actions
- `src/lib/links.functions.ts` — Next.js `"use server"` actions (`createShortLink`, `resolveShortLink`, `getLinkInfo`, `updateLink`, `disableLink`, `reportLink`) with Zod input validation.
- `src/lib/links/service.server.ts` — Core business logic (`createShortLinkService`, `resolveShortLinkService`, `handleGoPostService`, `getLinkInfoService`, `updateLinkService`, `disableLinkService`, `reportLinkService`).
- `src/lib/links/slug.ts` — CSPRNG slug generation (`generateUniqueSlug`, base62, collision retries).
- `src/lib/links/reserved.ts` — `validateSlugFormat` (`^[A-Za-z0-9_-]{3,40}$`) and `isReservedSlug` (static system/brand-lookalike slugs + all tool slugs from `src/lib/tools.ts`).
- `src/lib/links/token.ts` — `generateCreatorToken` (32 random bytes base64url; SHA-256 hex digest stored) and `verifyCreatorToken` (constant-time `timingSafeEqual`).
- `src/lib/links/password.ts` — `scrypt` password hashing (`N=16384, r=8, p=1`, random 16-byte salt) and `verifyPassword` (`timingSafeEqual`).

### URL Validation & Blocklist
- `src/lib/links/url-policy.ts` — `validateTargetUrl`: max 2048 chars, control/whitespace rejection, raw numeric/hex/octal IP check, WHATWG URL parsing, `http:`/`https:` allowlist, embedded credential rejection, localhost/`.local`/`.internal`/`metadata.google.internal` rejection, IPv4/IPv6 literal rejection, self-origin & `/go/` loop prevention, optional `KNOWN_SHORTENERS` chain blocking, punycode (`xn--`) `flagPendingReview` detection.
- `src/lib/links/blocklist.ts` — `isBlockedHost` (exact + subdomain suffix match) and `UrlReputationProvider` interface (currently only `noopReputationProvider` wired).

### Rate Limiting & Client Identity
- `src/lib/links/ratelimit.server.ts` — `LIMITS` (`createHour: 10/h`, `createMinute: 5/m`, `resolve: 120/m`, `password: 5/15m`, `report: 5/h`, `reportSession: 2/h`, `creatorManage: 60/m`, `adminFailed: 10/15m`) calling PostgreSQL RPC `rate_limit_hit`.
- `src/lib/links/ip.server.ts` — `getClientIp` (`x-nf-client-connection-ip` in prod, `x-forwarded-for` fallback only in non-prod), `hashIp` (salted SHA-256 via `IP_HASH_SALT`), `issueReportingCookie` / `verifyReportingCookie` (HMAC-SHA256 `_mrv_rep_sess` cookie), `getReporterIdentity`.

### HTTP Redirect & Password Unlock Route
- `app/go/[code]/route.ts` — `GET` and `POST` handlers:
  - `GET`: calls `resolveShortLinkService`, forwards `Set-Cookie`, renders `302` redirect (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`), `200` password form, `200` `pending_review` interstitial, `404`/`410`/`429` HTML error pages.
  - `POST`: calls `handleGoPostService` (origin check via `validatePostOrigin`, `action=continue` and `action=unlock`), re-renders password form with inline error on `401`.
- `src/lib/links/redirect-decision.ts` — `decideRedirect` state machine & `validatePostOrigin` CSRF origin/Sec-Fetch-Site check.

### Reporting & Admin Moderation APIs
- `app/api/admin/links/reports/route.ts` — `GET` (list reports) and `PATCH` (update report status).
- `app/api/admin/links/status/route.ts` — `POST` (update link status, optional `addDomain`, `admin_restore_link` RPC).
- `app/api/admin/links/blocked-domains/route.ts` — `GET`, `POST`, `DELETE` for `blocked_domains`.
- `src/lib/links/admin-auth.server.ts` — `requireAdminAuth` (constant-time SHA-256 digest comparison of `x-admin-api-key`, rate-limits failed attempts, `500` if `ADMIN_API_KEY` unset).
- `src/lib/links/admin.server.ts` — Admin service implementations.

### Database & Supabase Client
- `src/lib/supabase/admin.ts` — `server-only` Supabase service-role client (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).
- `supabase/migrations/202611260001_create_short_links.sql` — Initial `short_links` table + RLS.
- `supabase/migrations/202611260002_harden_short_links.sql` — Hardens `short_links`, creates `link_reports`, `blocked_domains`, `rate_limits` (RLS enabled, `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`, `GRANT ALL` to `service_role`), and RPCs (`rate_limit_hit`, `register_click`, `submit_link_report`, `admin_restore_link`, `cleanup_rate_limits`).
- `supabase/migrations/202611260003_fix_rate_limit_window.sql` — Fixes `floor(EXTRACT(EPOCH FROM now()))` window calculation in `rate_limit_hit`.

### Frontend UI & Helpers
- `src/components/tools/LinkShortener.tsx`
- `src/components/tools/link-shortener/CreatorLinkManager.tsx`
- `src/components/tools/link-shortener/CreatorTokenNotice.tsx`
- `src/components/tools/link-shortener/links-ui-helpers.ts`
- `src/components/tools/link-shortener/types.ts`
- `src/components/tools/link-shortener/useCreatorLinks.ts`

### Config, Tests & Docs
- `next.config.ts` (`cacheComponents: true`, `partialPrefetching: true`; no `proxy.ts` or `middleware.ts` present).
- `vitest.node.config.ts`, `vitest.config.ts`, `src/test/__mocks__/next-headers.ts`, `src/test/links-*.test.ts` (11 node files + 1 jsdom file).
- `.env.example` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `IP_HASH_SALT`, `PUBLIC_SITE_URL`, optional `REPORTING_SESSION_SECRET`, `BLOCK_SHORTENER_CHAINS`).
- `docs/link-shortener/DESIGN.md`, `docs/link-shortener/openapi.yaml`, `docs/link-shortener/README.md`, `docs/link-shortener/VERIFY.md`.

---

## 3. Current Abuse Controls Summary

| Area | Implemented Control | Gaps / Notes |
|---|---|---|
| **URL syntax & SSRF** | `validateTargetUrl` rejects non-http(s), credentials, localhost/`.local`/`.internal`, IPv4/IPv6/hex/octal/decimal IPs, `/go/` loops | Does not check DNS resolution / private IP ranges behind hostnames at runtime (note: edge/serverless cannot always safely do raw DNS without latency/bypass nuances; document trade-off), `BLOCK_SHORTENER_CHAINS` defaults to `false`, no explicit check for `0.0.0.0` / IPv6 `::` / `255.255.255.255` hostnames if normalized differently, no automated known-bad URL/domain feed |
| **Known-bad list / Reputation** | `blocked_domains` table (2 `.test` seeds) + `isBlockedHost` + `UrlReputationProvider` interface | Only `noopReputationProvider` is wired; no real known-bad feed ingestion (e.g., URLhaus / PhishTank / OpenPhish / Safe Browsing / custom feed sync) or scheduled/admin sync endpoint |
| **Rate limiting** | Atomic Postgres `rate_limit_hit` across create, resolve, password, report, creator manage, admin fail | `cleanup_rate_limits()` SQL function exists, but **no scheduler/cron endpoint** invokes it; `rate_limits` will grow unbounded |
| **Reporting & Takedown** | `reportLinkService` + `submit_link_report` RPC (auto-escalates to `pending_review` at 3 distinct verified IP reports); admin API `/api/admin/links/*` | **No public Report Abuse UI/route** (users cannot submit abuse reports from `/go/[code]` interstitials or a `/report` page without calling a server action directly); no structured security audit log table/redacted logger |
| **CSP & Security Headers** | `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` on `/go/[code]` | **No `Content-Security-Policy`**, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` / `frame-ancestors 'none'` on `/go/[code]` HTML pages or app routes |
| **Legal & Policy Pages** | Reserved slugs `"terms"` and `"privacy"` exist | **No `/terms` or `/abuse-policy` pages** exist in `app/`; interstitials and shortener UI do not link to Terms or Abuse Policy |
| **Logging & PII** | `console.info` JSON on `link_created`, `report_filed`, `admin_action` | Need unified redacted security logger guaranteeing zero leakage of passwords, hashes, creator tokens, raw IPs, URL query strings/fragments, cookies, or keys across all paths + optional persistent audit events |

---

## 4. Stage-by-Stage Implementation Plan (T-00036)

1. **Stage 1 — Threat Model & Security Policy Docs (`ABUSE-PROTECTION.md`):** Document threat model, defence-in-depth architecture, safe-logging rules, and security trade-offs.
2. **Stage 2 — URL Safety & Known-Bad List Hardening:** Strengthen `url-policy.ts` edge cases + implement real `UrlReputationProvider` / known-bad feed ingestion (local/remote feed sync + `blocked_domains` lookup + admin sync endpoint + tests).
3. **Stage 3 — Public Report & Takedown Flow:** Add public abuse reporting UI (accessible from `/go/[code]` interstitial/footer and `/report` or `/link-shortener` report modal) wired to `reportLink`, plus admin takedown/audit tests.
4. **Stage 4 — Security Headers & CSP:** Add strict `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options` / `frame-ancestors`, and `Referrer-Policy` on `/go/[code]` HTML responses and Next.js config/headers.
5. **Stage 5 — Rate-Limit Cleanup Scheduler & Cron Auth:** Add protected `/api/cron/links/cleanup` (timing-safe `CRON_SECRET`, fail-closed in prod) calling `cleanup_rate_limits()` + document Vercel/Netlify/pg_cron setup.
6. **Stage 6 — Legal & Policy Pages (`/terms`, `/abuse-policy`):** Create `/terms` and `/abuse-policy` pages and link them from `LinkShortener` and `/go/[code]` interstitials; reserve `abuse-policy` slug.
7. **Stage 7 — Structured Redacted Security Logging & Audit Trail:** Centralize security logging with strict PII/secret redaction + DB audit log table (with RLS) if needed, verified by unit tests.
8. **Stage 8 — Database Hardening Migration & `openapi.yaml` Sync:** Add any new numbered migrations (RLS, deny-by-default, constraints, indexes, rollback notes) and update `openapi.yaml`.
9. **Stage 9 — Final Verification Gate:** `pnpm typecheck`, `pnpm test:links`, `pnpm test`, `pnpm build`, `pnpm audit`, bundle grep to verify `SUPABASE_SERVICE_ROLE_KEY` never reaches client bundles.
10. **Stage 10–11 — Manual Verification Guide (`VERIFY.md`) & Stop:** Update `VERIFY.md` with T-00036 manual/live-Supabase steps and stop for user confirmation.

---

## 5. Final State (Updated 2026-11-30)

All implementation stages (Stages 1–10) are complete on `feat/t-00036-abuse-protection`:
- **Automated suite:** `pnpm typecheck` (`0`), `pnpm test:links` (18 files, 226 tests), `pnpm test` (13 files, 155 tests), `pnpm build` (`0`), `pnpm audit` (`0` vulnerabilities), `.next/static` secret grep (`0` matches).
- **Remaining gate:** Stage 11 manual & live-Supabase verification (`VERIFY.md`) pending user execution.
