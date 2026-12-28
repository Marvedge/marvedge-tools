# Marvedge — Launch Checklist

**Task:** T-00011 — Launch and Release Readiness
**Project:** P00001 — Marvedge Tool Tales
**Status:** Release readiness review in progress
**Environment:** Production status not independently verified

## 1. Build and Test Verification

| Check | Result | Evidence / Notes |
|---|---|---|
| Unit and component tests | PASS | `npm test` — 6 test files, 17 tests passed |
| Production build | PASS | `npm run build` completed, including SSR and Netlify Nitro output |
| Targeted lint: `src/lib/tools.ts` | PASS | Passed after temporary formatting corrections; original files restored |
| Targeted lint: `src/routes` | PASS | Passed after temporary formatting corrections; original files restored |
| Full component lint | NOT PASS | 1,546 errors and 21 warnings reported; includes formatting issues and `no-explicit-any` findings |
| Full project lint | NOT VERIFIED | Initial full lint run was interrupted |
| Production smoke test | BLOCKED | Netlify production access unavailable |

The temporary formatting corrections used during targeted lint checks were restored. No unrelated formatting changes are intended as part of this release task.

## 2. Application Inventory

The source registry contains 19 tools:

- 10 browser/client tools.
- 8 AI tools.
- 1 server-backed link shortener.

Do not describe all 19 tools as exclusively browser-side utilities.

## 3. Security and Privacy Checks

| Check | Status | Notes |
|---|---|---|
| Supabase token attachment | VERIFIED | Global client middleware attaches a Bearer token when a session exists |
| Server-side token validation capability | VERIFIED | `requireSupabaseAuth` validates tokens and user claims |
| Authentication enforcement on server functions | REVIEW REQUIRED | Repository search found no usage of `requireSupabaseAuth` outside its definition |
| AI input validation | VERIFIED IN SOURCE | Zod validation and input size limits are present |
| AI gateway retention claims | REVIEW REQUIRED | `store: false` does not independently establish provider-wide zero retention |
| Link shortener abuse protection | REVIEW REQUIRED | No rate limiting or password-attempt throttling was identified in the inspected function code |
| Service-role key handling | REVIEW REQUIRED | Confirm production configuration keeps the service-role key server-side |
| Tracking claims | PARTIALLY VERIFIED | No obvious analytics SDK initialization was identified in inspected source; production behavior is unverified |
| Security headers | PARTIALLY VERIFIED | Netlify config includes X-Frame-Options, X-Content-Type-Options, Referrer-Policy and Permissions-Policy |
| CSP and HSTS | NOT VERIFIED | Not present in the inspected `netlify.toml`; platform-level configuration is unknown |

**Security gate:** Review server-function authentication and endpoint abuse protections before approving production release.

## 4. Deployment and Infrastructure

| Check | Status | Notes |
|---|---|---|
| Netlify build configuration | VERIFIED IN REPOSITORY | Build command is `npm run build`; publish directory is `dist`; Node 20 is configured |
| Netlify production environment variables | BLOCKED | Dashboard access unavailable |
| Production deployment configuration | BLOCKED | Cannot inspect production settings |
| Production deployment logs | BLOCKED | Cannot inspect Netlify logs |
| Production URL smoke tests | BLOCKED | No production verification performed |
| Rollback readiness | NOT VERIFIED | Requires access to deployment history and confirmation of the previous known-good deployment |

## 5. Required Release Gates

Before production release:

- [ ] Review and resolve server-function authentication requirements.
- [ ] Review rate limiting and abuse protections for AI and link-shortener endpoints.
- [ ] Confirm required production environment variables in Netlify.
- [ ] Confirm secrets are configured server-side and are not exposed to browser bundles.
- [ ] Inspect Netlify build and deployment logs.
- [ ] Verify the deployed application with production smoke tests.
- [ ] Review privacy, retention and tracking claims against provider and production evidence.
- [ ] Confirm a known-good rollback deployment is available.
- [ ] Obtain explicit production deployment approval.

## 6. Release Decision

**Current decision: NOT CLEARED FOR PRODUCTION RELEASE.**

The repository build and automated tests passed, but this does not establish production readiness. Authentication enforcement requires review, and production configuration, deployment logs, smoke tests and rollback readiness remain unverified or blocked.

No production deployment, production configuration change or rollback has been performed as part of this audit.

## 7. Evidence Scope

This checklist is based on repository inspection, source-code searches, the reported test and build results, and the available local configuration.

Production behavior must be verified separately. A source-code configuration or successful local build must not be treated as proof of a successful production release.
