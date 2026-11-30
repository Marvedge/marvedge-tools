# T-00034: Link Shortener Backend & Security Migration

## Status
Merged into `upstream/master` via PR #8 (`c335908` from `feat/t-00034-link-shortener-backend`). Live Supabase manual checks were handed off with `VERIFY.md`; remaining release blockers were handed to **T-00036** and resolved there.

## Context
The Link Shortener was originally built in TanStack Start (`Final_tools_Marv`) and needed to run in the Next.js 16 App Router repository (`marvedge-tools`) while preserving the approved security design (`DESIGN.md`) and OpenAPI contract (`openapi.yaml`).

## Decision
Reuse the tested security/service modules (`src/lib/links/*`) verbatim where framework-agnostic, replace `createServerFn` with thin `"use server"` actions preserving the `{ data }` call signature, implement `/go/[code]` as a Next.js App Router HTTP route handler, and run backend Vitest suites in a dedicated Node config (`vitest.node.config.ts`).

## What Was Implemented

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Supabase migrations & RLS | `supabase/migrations/202611260001..0003_*.sql` | `pnpm test:links` (service/ratelimit/redirect suites) |
| Server-only Supabase client | `src/lib/supabase/admin.ts` | `pnpm build` + `pnpm test:links` |
| Link service & security modules | `src/lib/links/*.ts` (url-policy, ip, reserved, token, slug, password, blocklist, ratelimit, redirect-decision, service) | `src/test/links-*.test.ts` (11 files, 112 tests) |
| Next.js Server Actions | `src/lib/links.functions.ts` | `pnpm typecheck` & `pnpm build` |
| HTTP 302 redirect & password route | `app/go/[code]/route.ts` | `src/test/links-redirect.test.ts` (20 tests) |
| Admin moderation HTTP routes | `app/api/admin/links/{reports,status,blocked-domains}/route.ts` | `src/test/links-admin.test.ts` (19 tests) |

## Configuration and Operations
Requires `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `IP_HASH_SALT`, and `PUBLIC_SITE_URL`, with optional `REPORTING_SESSION_SECRET` and `BLOCK_SHORTENER_CHAINS`. SQL migrations `202611260001`–`202611260003` must be applied in order before deploy.

## Residual Risks and Follow-ups
The four release blockers identified at the close of T-00034 (rate-limit cleanup scheduler, `/terms` & `/abuse-policy` pages, CSP headers, and automated blocklist ingestion) were handed to **T-00036** and are now implemented on `feat/t-00036-abuse-protection`.

## Validation
- Automated (on T-00034 PR #8): `pnpm typecheck` passed, `pnpm test:links` **11 files / 112 tests passed**, `pnpm test` **9 files / 50 tests passed**, `pnpm build` passed.
- Live Supabase & `curl` scenarios (`VERIFY.md` Scenarios 1–14): Pending manual verification against production/staging Supabase.

## Related Documents
- [`DESIGN.md`](./DESIGN.md)
- [`openapi.yaml`](./openapi.yaml)
- [`VERIFY.md`](./VERIFY.md)
- [`DEPLOYMENT.md`](./DEPLOYMENT.md)

## Outcome
T-00034 delivered the complete Next.js 16 backend, SQL schema, HTTP redirect route, and admin APIs into `upstream/master` (PR #8). Full public release remained gated on T-00035 (frontend) and T-00036 (abuse-protection blockers).
