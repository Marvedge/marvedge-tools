# T-00036: Link Shortener Abuse Protection

## Status
Implemented on `feat/t-00036-abuse-protection` (branched from `feat/t-00035-link-shortener-frontend`); **pending manual / live-Supabase verification (`VERIFY.md`) and PR review**.

## Context
Before public release, the Link Shortener required comprehensive defense-in-depth against phishing, malware distribution, spam, SSRF/open-redirect laundering, slug enumeration, DoS, and credential brute force, resolving all release blockers carried forward from T-00034.

## Decision
Enforce every control server-side and at the DB layer (RLS, deny-by-default grants, triggers, CHECK constraints), fail closed on blocklist DB errors (including redirect-time rechecks) and missing production secrets (`CRON_SECRET`, `LOG_IP_SALT`/`IP_HASH_SALT`, `ADMIN_API_KEY`), use licensed/opt-in threat feeds only, and add per-request nonce CSP via Next.js 16 `proxy.ts`.

## Controls Implemented

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Abuse protection schema & RLS | `supabase/migrations/202611300001_abuse_protection_schema.sql` | `src/test/links-migration-sql.test.ts` (5 tests) |
| URL normalization & SSRF policy | `src/lib/links/url-policy.ts` | `src/test/links-url-policy.test.ts` (53 tests) |
| Blocklist matcher, cache & Safe Browsing hook | `src/lib/links/blocklist.ts`, `reputation.server.ts`, `service.server.ts` | `src/test/links-blocklist.test.ts` (26 tests), `links-redirect.test.ts` (21 tests) |
| Scheduled blocklist feed ingestion | `src/lib/links/blocklist-sync.server.ts`, `app/api/cron/blocklist-sync/route.ts`, `vercel.json` | `src/test/links-blocklist-sync.test.ts` (9 tests) |
| Public reporting API & `/report` UI | `src/lib/links/reporting.server.ts`, `app/api/links/report/route.ts`, `app/report/page.tsx`, `ReportAbuseForm.tsx` | `src/test/links-reporting-api.test.ts` (5 tests) |
| Admin moderation state machine & retroactive block | `src/lib/links/admin.server.ts`, `app/api/admin/links/moderate/route.ts`, `reports/[id]/route.ts` | `src/test/links-moderation.test.ts` (3 tests) |
| Redacted logging, HMAC IP hash & retention cron | `src/lib/links/audit-log.server.ts`, `app/api/cron/audit-cleanup/route.ts` | `src/test/links-audit-log.test.ts` (9 tests) |
| Batched rate-limit cleanup & CSP/headers | `app/api/cron/rate-limit-cleanup/route.ts`, `proxy.ts`, `security-headers.ts`, `app/api/security/csp-report/route.ts`, `app/go/[code]/route.ts` | `src/test/links-security-headers.test.ts` (8 tests) |
| `/terms`, `/abuse-policy` & non-oracle UI errors | `app/terms/page.tsx`, `app/abuse-policy/page.tsx`, `LinkShortener.tsx`, `links-ui-helpers.ts`, `reserved.ts` | `src/test/links-policy-pages.test.tsx` (5 tests), `links-ui-helpers.test.ts` (19 tests) |
| Adversarial security regression suite | `src/test/links-adversarial-security.test.ts` | 7 tests + static bundle/secret/API/audit scans |

## Configuration and Operations
Requires `CRON_SECRET` and `LOG_IP_SALT` in addition to T-00034 env vars; optional `BLOCKLIST_SYNC_SOURCES`, `URLHAUS_AUTH_KEY`, `AUTO_FLAG_REPORT_THRESHOLD`, `AUDIT_RETENTION_DAYS`, `ENABLE_TURNSTILE_REPORTING`, `TURNSTILE_SECRET_KEY`, `ABUSE_CONTACT_EMAIL`, `LEGAL_CONTACT_EMAIL`. Apply `202611300001_abuse_protection_schema.sql` before deploying. See [`DEPLOYMENT.md`](./DEPLOYMENT.md) and [`ABUSE-PROTECTION.md`](./ABUSE-PROTECTION.md).

## Residual Risks and Follow-ups
Draft legal copy on `/terms` and `/abuse-policy` requires legal counsel review prior to launch. Live Supabase RLS checks, cron triggers, and browser CSP checks require manual verification in [`VERIFY.md`](./VERIFY.md).

## Validation
- Automated: `pnpm typecheck` (`0`), `pnpm test:links` (**18 files / 226 tests passed**), `pnpm test` (**13 files / 155 tests passed**), `pnpm build` (`0`), `pnpm audit` (`0` vulnerabilities), `.next/static` secret grep (`0` matches).
- Manual & live-Supabase (`VERIFY.md` Scenarios 21–34): **Pending manual verification**.

## Related Documents
- [`DESIGN.md`](./DESIGN.md), [`openapi.yaml`](./openapi.yaml), [`VERIFY.md`](./VERIFY.md), [`DEPLOYMENT.md`](./DEPLOYMENT.md)
- [`THREAT-MODEL.md`](./THREAT-MODEL.md), [`T-00036-BASELINE.md`](./T-00036-BASELINE.md), [`ABUSE-PROTECTION.md`](./ABUSE-PROTECTION.md), [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md), [`BLOCKLIST-SOURCES.md`](./BLOCKLIST-SOURCES.md)
- [`T-00034-backend.md`](./T-00034-backend.md), [`T-00035-frontend.md`](./T-00035-frontend.md)

## Outcome
T-00036 resolves all security and abuse-protection blockers for the Link Shortener with defense-in-depth across URL validation, threat-feed ingestion, reporting/moderation, redacted auditing, rate-limit cleanup, CSP headers, and policy pages. Link Shortener is released last, in **T-00041**, after abuse controls are verified.
