# Marvedge — Staged Release Plan

**Task:** T-00011 — Launch and Release Readiness
**Project:** P00001 — Marvedge Tool Tales
**Release status:** Proposed; production release not approved

## 1. Purpose

This plan defines a controlled release sequence for Marvedge. Each stage has entry criteria, validation activities and exit criteria. A failed security, build or functional check stops progression until the issue is reviewed and resolved.

This document is a release plan, not evidence that any deployment has occurred.

## 2. Release Principles

- Validate the exact code intended for release.
- Promote the same verified commit through release stages wherever the deployment platform supports it.
- Keep secrets and privileged credentials server-side.
- Do not expose production users to a release with unresolved critical security issues.
- Preserve a known-good deployment for rollback.
- Require explicit approval before production deployment.
- Record test results, deployment identifiers and approval decisions.

## 3. Stage 1 — Local Validation

**Objective:** Establish that the candidate code builds and passes available automated tests.

Activities:

1. Confirm the intended release branch and commit.
2. Review the changes and check for accidental or unrelated modifications.
3. Install dependencies using the project's supported package manager and lockfile.
4. Run automated tests using `npm test`.
5. Run the production build using `npm run build`.
6. Review lint output and record unresolved issues.
7. Review security-sensitive server functions and environment variable requirements.

Current evidence:

- Automated tests passed: 6 test files and 17 tests.
- Production build completed successfully.
- Full component lint reported outstanding errors and warnings.
- Authentication enforcement and endpoint abuse protection require further review.

**Exit criteria:**

- [ ] Intended commit is identified.
- [ ] Tests pass on the release candidate.
- [ ] Production build passes on the release candidate.
- [ ] Critical lint and security findings are resolved or explicitly accepted by the responsible reviewer.
- [ ] Required environment variables are documented.

## 4. Stage 2 — Staging Deployment

**Objective:** Validate the release candidate in a non-production environment.

Activities:

1. Confirm a staging deployment target exists.
2. Confirm staging environment variables and secrets.
3. Deploy only the approved release candidate to staging.
4. Inspect build and deployment logs.
5. Verify the homepage, navigation and tool routes.
6. Test representative browser-only tools with sample files.
7. Test AI tools with valid and invalid inputs.
8. Test link creation, redirect, expiry and password-protected behavior.
9. Inspect browser console and server logs for errors.
10. Verify security headers and external service behavior.

**Exit criteria:**

- [ ] Staging deployment succeeds.
- [ ] Representative tool workflows pass.
- [ ] Server functions behave as expected for authenticated and unauthenticated requests.
- [ ] No unresolved critical errors remain.
- [ ] Logs and test evidence are recorded.

**Current status:** BLOCKED — Staging deployment and configuration have not been verified.

## 5. Stage 3 — Limited Production Release

**Objective:** Introduce the verified candidate to production in a controlled manner, if the hosting platform supports a limited rollout.

Before starting:

- Obtain explicit production deployment approval.
- Confirm the exact commit to release.
- Confirm production environment variables and secrets.
- Confirm the previous known-good deployment is available.
- Confirm rollback ownership and communication contacts.
- Resolve or formally accept outstanding security review findings.

Activities:

1. Deploy the approved commit using the approved production procedure.
2. Monitor deployment status and logs.
3. Run production smoke tests.
4. Validate core routes and representative tool workflows.
5. Monitor server errors and unexpected traffic or resource behavior.
6. Stop further rollout if a release gate fails.

If percentage-based or audience-based rollout is unavailable, use the platform's supported deployment controls rather than assuming a canary feature exists.

**Exit criteria:**

- [ ] Deployment is explicitly approved.
- [ ] Production deployment succeeds.
- [ ] Production smoke tests pass.
- [ ] No critical regression or security issue is observed.
- [ ] The release owner approves wider availability.

**Current status:** BLOCKED — Netlify access is unavailable and production approval has not been obtained.

## 6. Stage 4 — Full Release and Monitoring

**Objective:** Complete the approved rollout and monitor application health.

Activities:

1. Complete the remaining rollout using the approved hosting procedure.
2. Recheck core routes and tool workflows.
3. Monitor deployment logs and server errors.
4. Review AI gateway and database errors.
5. Confirm redirect behavior and link-shortener reliability.
6. Record incidents and corrective actions.
7. Update release documentation with the actual deployment identifier and release time.

**Exit criteria:**

- [ ] Full rollout is confirmed.
- [ ] Core workflows remain operational.
- [ ] No unresolved release-blocking incidents remain.
- [ ] Release evidence is recorded.

**Current status:** NOT STARTED.

## 7. Stop and Escalation Conditions

Stop progression and notify the release owner if any of the following occurs:

- Production or staging build failure.
- Critical authentication or authorization weakness.
- Exposure of secrets or privileged credentials.
- Unexpected server errors or broken core routes.
- Data loss or incorrect redirect behavior.
- AI or file-processing workflows fail unexpectedly.
- Rollback capability cannot be confirmed.
- Production deployment differs from the approved commit.

## 8. Approval and Ownership

The responsible release owner must confirm:

- Release candidate and commit.
- Staging validation results.
- Security review outcome.
- Production configuration readiness.
- Rollback readiness.
- Production deployment approval.

No production deployment or configuration change is authorized by this document.

## 9. Current Release Position

The local automated tests and production build have passed based on the available repository evidence. Staging and production validation have not been completed.

**Decision:** Continue with documentation and review. Do not proceed to production until the required gates are satisfied and explicit approval is obtained.
