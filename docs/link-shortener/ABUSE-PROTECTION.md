# T-00036 — Link Shortener Abuse Protection Architecture & Operations Runbook

**Status:** Implemented on `feat/t-00036-abuse-protection` (pending manual verification & PR review)  
**Last Updated:** 2026-11-30  

---

## 1. Defense-in-Depth Architecture

1. **Edge & Transport (`proxy.ts`, `app/go/[code]/route.ts`, `security-headers.ts`):**
   - Per-request CSPRNG nonce CSP on app pages (`script-src 'self' 'nonce-...' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`).
   - Ultra-strict CSP on `/go/[code]` HTML pages (`script-src 'none'`, `style-src 'nonce-...'`, `Referrer-Policy: no-referrer`).
   - HSTS (`preload`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy`, `COOP: same-origin`, `CORP: same-origin`.
2. **URL Normalization & SSRF Policy (`src/lib/links/url-policy.ts`):**
   - WHATWG URL parsing, max 2048 chars, `http:`/`https:` allowlist, rejects control chars, whitespace, backslashes, null bytes, percent-encoded hosts, userinfo (`user:pass@`), non-standard ports, IPv4/IPv6/decimal/hex/octal/shorthand/mapped-IPv6/CGNAT/metadata IPs, trailing-dot FQDNs, self-origin/aliases, and optional shortener chains.
   - Detects IDN punycode (`xn--`) and flags links as `pending_review`.
   - Returns uniform non-oracle client messages (`formatSafeCreateError` in UI).
3. **Known-Bad Blocklist & Redirect-Time Recheck (`blocklist.ts`, `service.server.ts`, `reputation.server.ts`):**
   - Checks `blocked_domains` and `blocklist_entries` (`domain`, `domain_suffix` with `www.` & parent walk, `url_exact`, `url_prefix`, `url_hash`, `ip`, `cidr`) at **both creation and redirect time**.
   - 30s TTL in-memory `BlocklistCache` invalidated immediately on admin/cron updates.
   - **Fail-closed on DB errors** during both creation and redirect resolution.
   - Optional Safe Browsing v4 lookup (`ENABLE_URL_REPUTATION_CHECK=true`) with 1500ms timeout and 60s circuit breaker.
4. **Scheduled Threat-Feed Ingestion (`blocklist-sync.server.ts`, `/api/cron/blocklist-sync`):**
   - Fixed HTTPS `FEED_REGISTRY` only (`BLOCKLIST-SOURCES.md`), `CRON_SECRET` Bearer timing-safe auth, `5 MiB` streaming cap, `10s` timeout, `redirect: "manual"`, `ETag`/`304`, sanity threshold (`minSanityCount`) preventing accidental list wipes, and `blocklist_sync_runs` audit rows.
5. **Public Reporting & Auto-Protection (`reporting.server.ts`, `/api/links/report`, `/report`):**
   - Strict Zod validation, 16 KiB cap (`413`), Origin CSRF check (`403`), honeypot (`website`), optional Turnstile CAPTCHA (`ENABLE_TURNSTILE_REPORTING`), per-IP/session & per-link rate limits (`429`), UTC-day dedupe, and strict `202` anti-enumeration parity.
   - Verified-IP open reports `>= AUTO_FLAG_REPORT_THRESHOLD` (default `3`) auto-escalate `active` → `pending_review`.
6. **Admin Moderation & Takedown (`admin.server.ts`, `/api/admin/links/*`):**
   - Timing-safe `ADMIN_API_KEY` (`500` if unset), explicit state-machine transitions (`409` on illegal transitions), idempotent double-actions, `block_domain` adding `blocklist_entries` (`source="manual"`) and retroactively blocking existing active/pending_review links, and `moderation_actions` ledger.
7. **Structured Logging & Append-Only Audit (`audit-log.server.ts`, `public.audit_log`):**
   - Request ID propagation, CR/LF/control-char stripping, automatic redaction of passwords/tokens/cookies/Bearer/URL query+fragments/raw IPs, HMAC-SHA256 `hashLogIp` (`LOG_IP_SALT`), and DB trigger `prevent_audit_log_mutation()` blocking `UPDATE`/`DELETE`.
8. **Rate Limiting & Cleanup (`ratelimit.server.ts`, `/api/cron/rate-limit-cleanup`, `/api/cron/audit-cleanup`):**
   - Atomic Postgres `rate_limit_hit` RPC (epoch-aligned fixed window via `floor()`), `failClosed: true` on sensitive routes (`create`, `password`, `report`, `creatorManage`, `adminFailed`), `X-Forwarded-For` ignored in production, and bounded batched cleanup (`cleanup_rate_limits_batch`).

---

## 2. Key Thresholds & Environment Variables

| Variable / Threshold | Default | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Required | Server-only Supabase admin client |
| `ADMIN_API_KEY` | Required | Constant-time auth for `/api/admin/links/*` |
| `CRON_SECRET` | Required | Bearer auth for `/api/cron/*` (fails closed `503` if unset) |
| `IP_HASH_SALT` | Required | Salted SHA-256 for rate-limit & report IP hashing |
| `LOG_IP_SALT` | Recommended | HMAC-SHA256 salt for `audit_log.ip_hash` (falls back to `IP_HASH_SALT`; fails closed in prod if both unset) |
| `PUBLIC_SITE_URL` | Required | Canonical origin for self-redirect & POST `Origin` checks |
| `REPORTING_SESSION_SECRET` | Optional | Cookie signing key (HKDF-derived from `IP_HASH_SALT` if unset) |
| `BLOCK_SHORTENER_CHAINS` | `false` | Block shortening known third-party shorteners |
| `AUTO_FLAG_REPORT_THRESHOLD` | `3` | Distinct verified-IP reports to auto-flag `active` → `pending_review` |
| `AUDIT_RETENTION_DAYS` | `90` | Retention window for aged resolved reports & sync runs |
| `ENABLE_URL_REPUTATION_CHECK` / `SAFE_BROWSING_API_KEY` / `REPUTATION_FAIL_CLOSED` | `false` | Optional Google Safe Browsing hook |
| `ENABLE_TURNSTILE_REPORTING` / `TURNSTILE_SECRET_KEY` | `false` | Optional Cloudflare Turnstile CAPTCHA on `POST /api/links/report` |
| `ABUSE_CONTACT_EMAIL` / `LEGAL_CONTACT_EMAIL` | `abuse@marvedge.com` / `legal@marvedge.com` | Contact addresses rendered on `/terms` & `/abuse-policy` |

---

## 3. Decisions & Trade-Offs

- **Fail-closed redirect blocklist:** `resolveShortLinkService` and `handleGoPostService` fail closed (`410 blocked`) if `blocked_domains` / `blocklist_entries` queries error, prioritizing user safety over availability during DB outages.
- **Fail-open external reputation:** `REPUTATION_FAIL_CLOSED` defaults to `false` with a 60s circuit breaker so third-party Safe Browsing outages do not halt link creation.
- **Fixed-window rate limiting:** Uses epoch-aligned fixed windows (`floor(EXTRACT(EPOCH FROM now()))`) for single-row atomic `INSERT ... ON CONFLICT DO UPDATE`, trading minor boundary-burst tolerance for zero lock contention.
- **Creator tokens in `localStorage`:** Necessary for accountless management; XSS risk mitigated via strict per-request nonce CSP in `proxy.ts` and zero `dangerouslySetInnerHTML`.

---

## 4. Operations Runbook

### Add a Blocked Domain Manually
```bash
curl -X POST https://marvedge.com/api/admin/links/blocked-domains \
  -H "x-admin-api-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"domain":"evil.example","source":"manual"}'
```

### Handle a Takedown & Retroactive Domain Block
```bash
curl -X POST https://marvedge.com/api/admin/links/moderate \
  -H "x-admin-api-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"code":"abc123","action":"block_domain","reason":"Confirmed phishing","reportId":"<UUID>"}'
```

### Restore a False-Positive Link
```bash
curl -X POST https://marvedge.com/api/admin/links/moderate \
  -H "x-admin-api-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"code":"abc123","action":"restore","reason":"Verified safe after appeal"}'
```

### Rotate `CRON_SECRET`, `ADMIN_API_KEY`, or `LOG_IP_SALT`
1. Generate a new 32-byte secret (`openssl rand -base64 32`).
2. Update the environment variable in hosting provider and redeploy/restart.
3. Note: Rotating `LOG_IP_SALT` changes future `audit_log.ip_hash` correlations (recommended every 90 days). Rotating `IP_HASH_SALT` resets active rate-limit & report-dedupe windows.

### Interpret `audit_log` & Incident Response
- Query `public.audit_log` by `link_id`, `event_type`, or `request_id` in Supabase SQL Editor.
- Key events: `link.blocked_at_creation`, `redirect.blocked_by_blocklist`, `password.rate_limited`, `report.submitted`, `auth.admin_rate_limited`, `moderation.*`, `rate_limit.cleanup`, `retention.cleanup`.
- If an active abuse campaign is detected: run `moderate` with `action: "block_domain"`, trigger `/api/cron/blocklist-sync`, and review `audit_log` for affected `link_id`s.
