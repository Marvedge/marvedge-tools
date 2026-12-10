# T-00043: Cross-Browser, Mobile & Link Shortener Abuse QA Checklist

## Summary

Cross-browser, mobile responsive, accessibility, and Link Shortener abuse-protection QA verification report and checklist.

## Automated QA Coverage

- `src/test/qa-cross-browser-mobile-abuse.test.tsx` — Verifies responsive layouts (`LinkShortener`, `ReportAbuseForm`, `ProductDescriptionGenerator`), Safari Private Browsing `localStorage` exception safety, SSRF/URL bypass rejection, punycode `pending_review` flagging, uniform non-oracle create errors, reserved policy/system slugs, and `/go/[code]` + app CSP/security headers.
- `src/test/qa-accessibility.test.ts` — Verifies WCAG AAA contrast ratios, ARIA `role="alert"` / `aria-live="polite"`, focus rings, and mobile memory ceilings.
- `pnpm test:links` (`vitest.node.config.ts`) — Verifies Link Shortener backend, URL policy, blocklist sync, reporting anti-enumeration, admin moderation state machine, audit log redaction, rate-limit cleanup, and adversarial security suite.

## Cross-Browser & Mobile Test Matrix

| Environment | Scope | Verification |
|---|---|---|
| Desktop Chromium (Chrome / Edge) | `/link-shortener`, `/go/[code]`, `/report`, `/terms`, `/abuse-policy`, `/product-description-generator` | Responsive grid, QR download, clipboard copy, CSP console clean |
| Desktop Firefox | `/link-shortener`, `/go/[code]` password & interstitial forms | Native POST form unlock/continue, `no-referrer` redirect, `localStorage` persistence |
| Mobile Viewport (iOS Safari / Android Chrome emulation) | 375px–430px mobile breakpoints | Form stacking (`flex-col` -> `md:flex-row`), touch targets, no horizontal overflow |

> Note: Automated jsdom/Node checks cover DOM structure, contrast, and Safari `SecurityError` storage resilience; physical device checks complement browser emulation.

## Link Shortener Abuse QA Checklist

- [x] **URL & SSRF policy:** Rejects `javascript:`, `data:`, `http://127.0.0.1/`, `http://169.254.169.254/`, trailing-dot `localhost.`, `user:pass@`, decimal/hex/octal/IPv6-mapped IPs.
- [x] **IDN / Punycode warning:** `xn--` domains automatically set `status = 'pending_review'` and show interstitial warning.
- [x] **Uniform non-oracle errors:** Public create form collapses `blocked_domain`, `invalid_url`, and `invalid_request` into one neutral error message.
- [x] **Blocklist & redirect recheck:** `blocked_domains` + `blocklist_entries` checked at creation and redirect time (fail-closed on DB errors).
- [x] **Public reporting & anti-enumeration:** `/report` and `POST /api/links/report` enforce Zod validation, 16 KiB body cap, Origin CSRF check, honeypot, rate limits, UTC-day dedupe, and uniform `202` parity.
- [x] **Admin moderation & creator lockout:** `/api/admin/links/moderate` enforces state machine (`409` on illegal transitions) and prevents creators from re-enabling admin-blocked links.
- [x] **CSP & security headers:** App routes use per-request nonce CSP; `/go/[code]` enforces `script-src 'none'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- [x] **Redacted audit log & RLS:** `audit_log` stores HMAC-SHA256 hashed IPs only, blocks `UPDATE`/`DELETE` via DB trigger, and enforces deny-by-default RLS.
