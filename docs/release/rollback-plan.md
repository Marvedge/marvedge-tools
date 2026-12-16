# Marvedge — Rollback Plan

**Task:** T-00011 — Launch and Release Readiness
**Project:** P00001 — Marvedge Tool Tales
**Status:** Prepared; rollback readiness not yet verified

## 1. Purpose

This plan describes how to respond if a Marvedge release causes a critical regression or production incident.

Rollback must restore a known-good application state while protecting user data, credentials and service availability.

This is a documented procedure only. No production rollback has been performed.

## 2. Rollback Triggers

Initiate rollback assessment if any of the following occurs after a release:

- The application is unavailable or core routes consistently fail.
- Critical browser-based tools stop working.
- AI server functions consistently fail or expose unexpected errors.
- Link creation or redirection behaves incorrectly.
- Authentication or authorization controls are bypassed.
- Sensitive information, credentials or user data are exposed.
- A release introduces data corruption or loss.
- The release causes severe performance or resource problems.
- A critical security vulnerability is discovered.

Security incidents involving exposed credentials or data require incident response in addition to application rollback.

## 3. Pre-Rollback Requirements

Before performing a rollback:

1. Notify the release owner and relevant stakeholders.
2. Identify the failing deployment and the last known-good deployment.
3. Record deployment identifiers, timestamps and relevant error logs.
4. Confirm that the previous deployment is available and can be restored.
5. Determine whether the release included database schema or data changes.
6. Check whether those changes are backward-compatible.
7. Identify any secrets or credentials that may need rotation.
8. Obtain the required operational authorization.

**Important:** A previous application deployment is not necessarily safe to restore if the database schema or stored data has changed incompatibly.

## 4. Application Rollback Procedure

When the hosting platform supports restoring a previous deployment:

1. Open the authorized hosting dashboard.
2. Locate the affected production deployment.
3. Identify the last known-good deployment.
4. Verify that it corresponds to an approved release.
5. Confirm compatibility with the current database and environment configuration.
6. Obtain explicit rollback authorization.
7. Use the platform's documented rollback or redeployment procedure.
8. Wait for the platform to confirm deployment completion.
9. Record the restored deployment identifier and timestamp.

Do not assume a particular Netlify rollback control or workflow until it has been inspected in the actual account.

If platform rollback is unavailable, prepare a controlled redeployment of the verified previous commit using the approved release procedure.

## 5. Database and Data Considerations

The application uses Supabase-backed services for relevant server-side functionality.

Before rollback:

- Determine whether the failed release changed database schema or data.
- Check migration history and compatibility with the previous application version.
- Avoid destructive database operations unless separately reviewed and authorized.
- Do not restore an old database backup without confirming the recovery point and expected data loss.
- Preserve evidence needed to investigate the incident.

Application rollback does not automatically reverse database migrations or restore modified records.

Any database restoration must follow a separately approved recovery procedure.

## 6. Secrets and Security Response

If credentials or secrets may have been exposed:

1. Identify the affected credential.
2. Notify the responsible security or platform owner.
3. Rotate or revoke the credential through the authorized provider.
4. Update the server-side environment configuration.
5. Verify that the application uses the replacement credential.
6. Review logs for suspicious access.
7. Never copy production secrets into source control or release documentation.

## 7. Post-Rollback Verification

After rollback:

- [ ] Hosting platform confirms the restored deployment is active.
- [ ] Homepage loads successfully.
- [ ] Core routes and navigation work.
- [ ] Representative browser-only tools work.
- [ ] AI endpoints respond as expected.
- [ ] Link creation and redirects work.
- [ ] Authentication behavior is checked.
- [ ] No critical browser-console or server errors remain.
- [ ] Database compatibility is confirmed.
- [ ] Monitoring and logs show no continuing release-related incident.
- [ ] Stakeholders are informed of the outcome.

## 8. Communication and Incident Record

Record:

- Incident description and severity.
- Affected deployment identifier.
- Last known-good deployment identifier.
- Detection time and rollback start/completion times.
- Person authorizing and performing rollback.
- Database and credential actions taken.
- Post-rollback test results.
- Follow-up corrective actions.

Communicate when the service is restored and whether any functionality remains unavailable.

## 9. Current Rollback Readiness

| Item | Status | Notes |
|---|---|---|
| Rollback procedure documented | COMPLETE | This document |
| Previous known-good deployment identified | NOT VERIFIED | Netlify access unavailable |
| Deployment history inspected | BLOCKED | Requires authorized Netlify access |
| Database migration compatibility checked | NOT VERIFIED | Requires deployment-specific review |
| Production rollback tested | NOT VERIFIED | No rollback performed |
| Rollback authorization | PENDING | Must be obtained before action |

## 10. Authorization Boundary

No production deployment, rollback, database restoration or production configuration change is authorized by this document.

All such actions require explicit approval from the responsible owner and access to the relevant production systems.

**Current decision:** Rollback procedure documented, but operational rollback readiness remains unverified until deployment history, database compatibility and recovery access are confirmed.
