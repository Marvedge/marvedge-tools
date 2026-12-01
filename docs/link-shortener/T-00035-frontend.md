# T-00035: Link Shortener Frontend & Creator Dashboard

## Status
Implemented and pushed on `feat/t-00035-link-shortener-frontend` (PR pending merge into `master`). Depends on **T-00034** (merged in PR #8).

## Context
Users creating short links without accounts needed a way to receive their one-time creator management token, manage links from their device, and experience an inline retry flow when entering an incorrect password on `/go/[code]`.

## Decision
Port the tested creator-token notice, `localStorage`-backed device dashboard (`mrv_creator_links`), and UI helper suite into Next.js client components wired to the `"use server"` actions in `src/lib/links.functions.ts`, and update `POST /go/[code]` to re-render the password form with an inline error on `401`.

## What Was Implemented

| Item | Where (file/route/migration) | Test evidence |
|---|---|---|
| Link shortener tool integration | `src/components/tools/LinkShortener.tsx` | `pnpm typecheck` & `pnpm build` |
| One-time creator token notice | `src/components/tools/link-shortener/CreatorTokenNotice.tsx` | `pnpm build` |
| Device-scoped link dashboard | `src/components/tools/link-shortener/CreatorLinkManager.tsx`, `useCreatorLinks.ts`, `types.ts` | `pnpm build` |
| UI formatting & storage helpers | `src/components/tools/link-shortener/links-ui-helpers.ts` | `src/test/links-ui-helpers.test.ts` (18 tests) |
| Inline password retry on `401` | `app/go/[code]/route.ts` | `pnpm typecheck` & `pnpm test:links` |
| Browser verification scenarios | `docs/link-shortener/VERIFY.md` (Scenarios 15–20) | Pending manual verification |

## Configuration and Operations
No new environment variables or database migrations beyond T-00034. Creator tokens persist in browser `localStorage` under `mrv_creator_links`; lost tokens cannot be recovered.

## Residual Risks and Follow-ups
`localStorage` token persistence relies on strong XSS defenses (strict per-request nonce CSP, implemented in **T-00036**). Browser UI walkthrough Scenarios 15–20 in `VERIFY.md` remain pending manual confirmation.

## Validation
- Automated (on `feat/t-00035-link-shortener-frontend`): `pnpm typecheck` passed, `pnpm test:links` **11 files / 112 tests passed**, `pnpm test` **10 files / 68 tests passed** (including 18 in `links-ui-helpers.test.ts`), `pnpm build` passed.
- Browser UI walkthrough (`VERIFY.md` Scenarios 15–20): Pending manual verification.

## Related Documents
- [`DESIGN.md`](./DESIGN.md)
- [`openapi.yaml`](./openapi.yaml)
- [`VERIFY.md`](./VERIFY.md)
- [`T-00034-backend.md`](./T-00034-backend.md)

## Outcome
T-00035 completed the client-side Link Shortener UX, device-local management dashboard, and password-retry experience on `feat/t-00035-link-shortener-frontend`. It is stacked behind T-00034 (merged) and serves as the base for T-00036 abuse-protection hardening.
