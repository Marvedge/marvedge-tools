# T-00035: Link Shortener Frontend & Creator Dashboard

## Status

Implemented and pushed on `origin/feat/t-00035-link-shortener-frontend` (`0e72ffb`); **PR pending merge into `master`**. Depends on **T-00034** (merged in PR #8). Serves as the base branch for **T-00036**.

## Context

Accountless users creating short links needed an immediate way to capture their one-time creator token, manage their created links from the same browser without authentication accounts, inspect click counts or download QR codes, and get inline feedback when entering a wrong password on `/go/[code]`.

## Decision

Port the creator token notice, `localStorage`-backed device dashboard (`mrv_creator_links`), and UI helper suite into Next.js client components wired to the `"use server"` actions in `src/lib/links.functions.ts`, and update `POST /go/[code]` to re-render the password form with an inline `401` error message on failed unlock attempts.

## What Was Implemented

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Main Link Shortener create form & tool shell | `src/components/tools/LinkShortener.tsx` | `pnpm typecheck` & `pnpm build` |
| One-time creator token display & copy notice | `src/components/tools/link-shortener/CreatorTokenNotice.tsx` | `pnpm build` |
| Device-scoped creator dashboard (copy, import, disable, re-enable, expiry, password, forget, click stats, QR download) | `src/components/tools/link-shortener/CreatorLinkManager.tsx`, `useCreatorLinks.ts`, `types.ts` | `pnpm build` |
| UI formatting, validation & `localStorage` helpers | `src/components/tools/link-shortener/links-ui-helpers.ts` | `src/test/links-ui-helpers.test.ts` (18 tests) |
| Inline password retry UX on `401` | `app/go/[code]/route.ts` | `pnpm typecheck` & `pnpm test:links` |
| Browser verification walkthrough | `docs/link-shortener/VERIFY.md` (Scenarios 15–20) | Pending manual verification |

## Configuration and Operations

- No new environment variables or SQL migrations beyond **T-00034**.
- Creator tokens are persisted client-side in `localStorage` under `mrv_creator_links`; lost tokens cannot be recovered by the server.

## Residual Risks and Follow-ups

- `localStorage` token storage is sensitive to XSS on the same origin; mitigated by strict per-request nonce CSP and `script-src 'none'` on `/go/[code]` implemented in **T-00036**.
- Browser UI walkthrough Scenarios 15–20 in `VERIFY.md` remain pending manual confirmation.

## Validation

- **Automated (on `feat/t-00035-link-shortener-frontend`):**
  - `pnpm typecheck`: passed (`tsc --noEmit`, exit `0`)
  - `pnpm test:links`: **11 test files, 112 tests passed**
  - `pnpm test`: **10 test files, 68 tests passed** (includes `18` tests in `src/test/links-ui-helpers.test.ts`)
  - `pnpm build`: passed
- **Manual browser verification (`VERIFY.md` Scenarios 15–20):** Pending manual execution.

## Related Documents

- [`DESIGN.md`](./DESIGN.md)
- [`openapi.yaml`](./openapi.yaml)
- [`VERIFY.md`](./VERIFY.md)
- [`T-00034-backend.md`](./T-00034-backend.md)
- [`T-00036-abuse-protection.md`](./T-00036-abuse-protection.md)

## Outcome

T-00035 delivered the client-side Link Shortener UX, one-time creator token notice, device-scoped dashboard (copy, import, disable/re-enable, expiry, password, forget, click stats, QR download), and inline `401` password retry flow on `feat/t-00035-link-shortener-frontend`.
