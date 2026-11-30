# T-00036 — Link Shortener Security Review & Verification Evidence

**Branch:** `feat/t-00036-abuse-protection`  
**Date:** 2026-11-30  

---

## 1. Control Checklist & Automated Evidence

| Control | Implementation | Evidence (Test File & Suite) | Status |
|---|---|---|---|
| **URL syntax, scheme & SSRF protection** | `normalizeAndValidateUrl` / `validateTargetUrl` (`src/lib/links/url-policy.ts`) — max 2048 chars, `http:`/`https:` only, rejects userinfo, non-standard ports, control chars, backslashes, percent-encoded hosts, decimal/hex/octal/shorthand/IPv6/mapped-IPv6/CGNAT/metadata IPs, trailing-dot FQDNs, self-origin/aliases, shortener chains, punycode `pending_review`. | `src/test/links-url-policy.test.ts` (53 tests); `src/test/links-adversarial-security.test.ts` | ✅ Verified |
| **Known-bad blocklist & redirect recheck** | `matchBlocklist` (`src/lib/links/blocklist.ts`) + `checkTargetBlocklist` (`src/lib/links/service.server.ts`) — exact URL hash, exact URL, prefix, domain, suffix walk, `www.`/trailing-dot/case/percent-decode normalization, IP/CIDR, 30s TTL cache with admin invalidation, **fail-closed** on DB errors. | `src/test/links-blocklist.test.ts` (26 tests); `src/test/links-redirect.test.ts` (21 tests) | ✅ Verified |
| **Automated blocklist feed ingestion** | `syncSingleFeed` / `runBlocklistSyncService` (`src/lib/links/blocklist-sync.server.ts`), `/api/cron/blocklist-sync`, `vercel.json` (`0 */6 * * *`) — licensed/opt-in feeds only (`BLOCKLIST-SOURCES.md`), streaming 5 MiB cap, 10s timeout, `redirect: "manual"`, ETag/304, sanity threshold, `blocklist_sync_runs`. | `src/test/links-blocklist-sync.test.ts` (9 tests) | ✅ Verified |
| **Optional external reputation hook** | `createSafeBrowsingProvider` (`src/lib/links/reputation.server.ts`) — behind `ENABLE_URL_REPUTATION_CHECK`, 1500ms timeout, 60s circuit breaker, sends only target URL. | `src/test/links-blocklist.test.ts` | ✅ Verified |
| **Public abuse reporting & anti-enumeration** | `handlePublicReportPost` (`src/lib/links/reporting.server.ts`), `POST /api/links/report`, `/report` UI — strict Zod validation, 16 KiB cap (`413`), Origin CSRF check (`403`), honeypot (`website`), optional Turnstile hook, per-IP/session & per-link rate limits (`429`), UTC-day dedupe, uniform `202` parity. | `src/test/links-reporting-api.test.ts` (5 tests); `src/test/links-adversarial-security.test.ts` | ✅ Verified |
| **Admin moderation, state machine & retroactive block** | `moderateLinkService`, `getReportDetailService` (`src/lib/links/admin.server.ts`), `/api/admin/links/*` — timing-safe `ADMIN_API_KEY` (`500` if unset), illegal transition `409`, idempotent double-actions, `block_domain` retroactively blocks existing links, strips `password_hash`/`creator_token_hash`. | `src/test/links-admin.test.ts` (19 tests); `src/test/links-moderation.test.ts` (3 tests) | ✅ Verified |
| **Rate limiting & scheduled cleanup** | `rate_limit_hit` RPC + `cleanup_rate_limits_batch` (`202611300001`), `/api/cron/rate-limit-cleanup` (`0 * * * *`), `CRON_SECRET` Bearer timing-safe auth (`503` if unset), bounded 20-batch / 5s loop, `X-Forwarded-For` ignored in prod. | `src/test/links-ratelimit.test.ts` (5 tests); `src/test/links-security-headers.test.ts` (8 tests); `src/test/links-ip.test.ts` (14 tests) | ✅ Verified |
| **Creator token & password cryptography** | 32-byte CSPRNG creator tokens (SHA-256 stored, `timingSafeEqual`), `scrypt` passwords (`N=16384`), fail-closed `getSessionKey()` in prod. | `src/test/links-token.test.ts` (4 tests); `src/test/links-password.test.ts` (5 tests); `src/test/links-ip.test.ts` | ✅ Verified |
| **CSP, nonces & security headers** | `proxy.ts` (per-request nonce CSP on app pages), `app/go/[code]/route.ts` (`script-src 'none'`, `style-src 'nonce-...'`, `no-referrer`, `frame-ancestors 'none'`, CRLF-safe `Location`), `/api/security/csp-report` (8 KiB cap, rate-limited). | `src/test/links-security-headers.test.ts` (8 tests); `src/test/links-adversarial-security.test.ts` | ✅ Verified |
| **Structured logging, redaction & append-only audit** | `audit-log.server.ts` (redacts passwords/tokens/cookies/Bearer/query+fragments/IPs, strips CR/LF/control chars, HMAC-SHA256 `hashLogIp` via `LOG_IP_SALT`), `public.audit_log` trigger `prevent_audit_log_mutation()`, `/api/cron/audit-cleanup`. | `src/test/links-audit-log.test.ts` (9 tests); `src/test/links-migration-sql.test.ts` (5 tests) | ✅ Verified |
| **Database RLS & least-privilege grants** | RLS enabled, `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`, `service_role`-only grants, `SET search_path = public` on functions. | `src/test/links-migration-sql.test.ts` (5 tests); `src/test/links-adversarial-security.test.ts` | ✅ Verified |
| **Terms & Abuse Policy pages** | `app/terms/page.tsx`, `app/abuse-policy/page.tsx`, `reserved.ts` (`abuse-policy` reserved), consent notice & redirect-adjacent links. | `src/test/links-policy-pages.test.tsx` (5 tests); `src/test/links-reserved.test.ts` (5 tests) | ✅ Verified |

---

## 2. Static & Build Checks

- **`pnpm typecheck`**: Passed (`tsc --noEmit`, exit code `0`).
- **`pnpm test:links`**: **18 test files, 226 tests passed** (baseline: 11 files, 112 tests).
- **`pnpm test`**: **13 test files, 155 tests passed** (baseline: 12 files, 149 tests).
- **`pnpm build`**: Passed (`next build` with Turbopack, 36/36 pages, `ƒ Proxy (Middleware)` active).
- **`pnpm audit --json`**: **0 vulnerabilities** across 599 dependencies.
- **Client bundle secret grep (`.next/static`)**: **0 matches** for `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `CRON_SECRET`, `LOG_IP_SALT`, `IP_HASH_SALT`, `URLHAUS_AUTH_KEY`, `TURNSTILE_SECRET_KEY`, `SAFE_BROWSING_API_KEY`.
- **Dangerous API scan**: **0 matches** for `eval(`, `new Function`, `dangerouslySetInnerHTML`, `child_process` across all link-shortener files.
- **Git history secret scan**: **0 real secrets** in commits on `feat/t-00036-abuse-protection`.

---

## 3. Residual Risks & Trade-Offs

1. **Creator tokens in `localStorage`:** Vulnerable if an XSS existed anywhere on the origin; mitigated via strict per-request nonce CSP in `proxy.ts` and zero `dangerouslySetInnerHTML` in Link Shortener components.
2. **DNS rebinding:** Not applicable to current link creation/redirect because the server does not fetch user-submitted target URLs; any future server-side URL previewer must resolve & pin public IPs and disable redirects.
3. **Draft legal copy:** `/terms` and `/abuse-policy` copy must be reviewed by legal counsel before public launch.
4. **Fail-closed redirect blocklist:** If Supabase is unreachable during redirect resolution, `/go/[code]` fails closed (`410`) rather than risking redirecting to a newly blocked destination.

---

## 4. Production Environment Confirmation Checklist

Before enabling public traffic, confirm in the production hosting & Supabase environment:

- [ ] **Migrations applied:** `202611260001`, `202611260002`, `202611260003`, and `202611300001_abuse_protection_schema.sql` applied in order.
- [ ] **Required secrets set:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, `IP_HASH_SALT`, `LOG_IP_SALT`, `CRON_SECRET`, `PUBLIC_SITE_URL` (no trailing slash).
- [ ] **Optional/contact env vars:** `ABUSE_CONTACT_EMAIL`, `LEGAL_CONTACT_EMAIL`, `BLOCKLIST_SYNC_SOURCES`, `URLHAUS_AUTH_KEY` (if enabled), `ENABLE_TURNSTILE_REPORTING` / `TURNSTILE_SECRET_KEY` (if enabled).
- [ ] **CDN / WAF / Trusted Proxy:** Confirm `x-nf-client-connection-ip` (or platform equivalent) is stripped/overwritten at the edge so clients cannot spoof it, and `Strict-Transport-Security` preload criteria match DNS/TLS setup.
- [ ] **Vercel Cron:** Confirm `/api/cron/blocklist-sync`, `/api/cron/rate-limit-cleanup`, and `/api/cron/audit-cleanup` are active and invoking with `Authorization: Bearer $CRON_SECRET`.
