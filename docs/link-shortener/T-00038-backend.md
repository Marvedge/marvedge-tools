# T-00038: Link Shortener Backend & Security Migration

> Task ID updated from `T-00034` → `T-00038` (architecture design `T-00033` → `T-00037`, PR #7 merged).

## Status

Completed and merged into `upstream/master` via **PR #8** (`c335908` from `Meera2906/feat/t-00034-link-shortener-backend`). Live Supabase manual checks (`VERIFY.md` Scenarios 1–14) remain pending against staging/production; the four release blockers handed to **T-00040** (formerly `T-00036`) are now implemented on `feat/t-00036-abuse-protection`.

## Context

The Link Shortener backend was originally implemented in TanStack Start (`Final_tools_Marv`) and needed to be migrated to the Next.js 16 App Router repository (`marvedge-tools`) while preserving the approved security architecture (`DESIGN.md`) and API contract (`openapi.yaml`).

## Decision

Keep the framework-agnostic security and service layer (`src/lib/links/*.ts`) intact, replace `createServerFn` with Next.js `"use server"` actions in `src/lib/links.functions.ts` preserving the `{ data }` response contract, serve HTTP 302 redirects and password/interstitial HTML forms from `app/go/[code]/route.ts`, and execute Node-only backend Vitest suites via `vitest.node.config.ts`.

## What Was Implemented

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Supabase migrations & RLS (`short_links`, `link_reports`, `blocked_domains`, `rate_limits`, `rate_limit_hit`, `register_click`, `submit_link_report`, `admin_restore_link`, `cleanup_rate_limits`) | `supabase/migrations/202611260001_create_short_links.sql`, `202611260002_harden_short_links.sql`, `202611260003_fix_rate_limit_window.sql` | `pnpm test:links` (service/ratelimit/redirect suites) |
| Server-only Supabase service-role client | `src/lib/supabase/admin.ts` | `pnpm build` & `pnpm test:links` |
| Link service, slug, reserved slugs & creator token | `src/lib/links/service.server.ts`, `src/lib/links/slug.ts`, `src/lib/links/reserved.ts`, `src/lib/links/token.ts` | `src/test/links-service.test.ts`, `links-slug.test.ts`, `links-reserved.test.ts`, `links-token.test.ts` |
| Password hashing (`scrypt`, `N=16384`) & attempt lockout | `src/lib/links/password.ts`, `src/lib/links/service.server.ts` | `src/test/links-password.test.ts` (5 tests) |
| URL safety checks & domain blocklist | `src/lib/links/url-policy.ts`, `src/lib/links/blocklist.ts` | `src/test/links-url-policy.test.ts`, `links-blocklist.test.ts` |
| Fixed-window atomic rate limiting & IP hashing | `src/lib/links/ratelimit.server.ts`, `src/lib/links/ip.server.ts` | `src/test/links-ratelimit.test.ts`, `links-ip.test.ts` |
| Next.js Server Actions (`createShortLink`, `resolveShortLink`, `getLinkInfo`, `updateLink`, `disableLink`, `reportLink`) | `src/lib/links.functions.ts` | `pnpm typecheck` & `pnpm build` |
| HTTP 302 redirect, password unlock & interstitial route | `app/go/[code]/route.ts`, `src/lib/links/redirect-decision.ts` | `src/test/links-redirect.test.ts` (20 tests at PR #8) |
| Admin moderation APIs (`GET`/`PATCH` reports, `POST` status, `GET`/`POST`/`DELETE` blocked-domains) | `app/api/admin/links/reports/route.ts`, `status/route.ts`, `blocked-domains/route.ts`, `src/lib/links/admin.server.ts`, `admin-auth.server.ts` | `src/test/links-admin.test.ts` (19 tests) |

## Configuration and Operations

- **Environment variables (names only):**
  - Required: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `IP_HASH_SALT`, `PUBLIC_SITE_URL`
  - Optional: `REPORTING_SESSION_SECRET`, `BLOCK_SHORTENER_CHAINS`
- **Migration order (apply ALL migrations before deploying code):**
  1. `supabase/migrations/202611260001_create_short_links.sql`
  2. `supabase/migrations/202611260002_harden_short_links.sql`
  3. `supabase/migrations/202611260003_fix_rate_limit_window.sql`
  4. (Followed by `202611300001_abuse_protection_schema.sql` in **T-00040**)

## Residual Risks and Follow-ups

The four release blockers identified in **T-00038** were handed to **T-00040** and resolved on `feat/t-00036-abuse-protection`:
1. **Rate-limit cleanup scheduler** — **Resolved in T-00040** (`/api/cron/rate-limit-cleanup` + `cleanup_rate_limits_batch`).
2. **Terms & Abuse Policy pages** — **Resolved in T-00040** (`/terms` and `/abuse-policy`).
3. **CSP & security headers** — **Resolved in T-00040** (`proxy.ts` per-request nonce CSP + `/go/[code]` `script-src 'none'`).
4. **Automated blocklist ingestion** — **Resolved in T-00040** (`/api/cron/blocklist-sync` + `blocklist_entries`).

Live Supabase RLS and `curl` verification (`VERIFY.md` Scenarios 1–14) remain pending manual execution.

## Validation

- **Automated (on T-00038 PR #8):**
  - `pnpm typecheck`: passed (`tsc --noEmit`, exit `0`)
  - `pnpm test:links`: **11 test files, 112 tests passed**
  - `pnpm test`: **9 test files, 50 tests passed**
  - `pnpm build`: passed
- **Live Supabase / manual (`VERIFY.md` Scenarios 1–14):** Not yet executed against live Supabase.

## Related Documents

- [`DESIGN.md`](./link-shortener/DESIGN.md)
- [`openapi.yaml`](./link-shortener/openapi.yaml)
- [`VERIFY.md`](./link-shortener/VERIFY.md)
- [`T-00039-frontend.md`](./T-00039-frontend.md)
- [`T-00040-abuse-protection.md`](./T-00040-abuse-protection.md)

## Outcome

T-00038 delivered the Next.js 16 Link Shortener backend, SQL migrations with RLS, `/go/[code]` redirect handler, and `/api/admin/links/*` moderation endpoints into `upstream/master` (PR #8). Public launch remained gated on T-00039 (frontend, PR #14) and T-00040 (abuse protection).
