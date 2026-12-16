# Marvedge — Final Claims Check

**Task:** T-00011 — Launch and Release Readiness
**Project:** P00001 — Marvedge Tool Tales
**Status:** Review required before production release

## 1. Purpose

This document checks whether Marvedge's public-facing product, privacy, security and performance statements are supported by the available source-code evidence.

A claim is not considered verified merely because it appears in the interface or documentation. Claims about third-party services, production behavior and data retention require independent evidence.

## 2. Product Inventory Claims

The source registry contains 19 tools:

| Runtime category | Count |
|---|---:|
| Browser/client tools | 10 |
| AI tools | 8 |
| Server-backed link shortener | 1 |
| **Total** | **19** |

**Finding:** The statement "19 client-side media utilities" is inaccurate as a description of the full registry.

Recommended wording:

> Marvedge offers 19 tools across browser-based media utilities, AI-powered workflows and link management.

Do not describe all 19 tools as exclusively browser-side.

## 3. Privacy and Data-Processing Claims

| Existing claim or implication | Assessment | Recommended action |
|---|---|---|
| "Zero server uploads" | NOT SUPPORTED FOR ALL TOOLS | Limit this statement to the 10 browser/client tools, subject to verification of their actual processing paths |
| "Your files never leave your device" | TOO BROAD | Restrict the claim to browser-only tools and clearly disclose AI workflows that transmit input to a server-side gateway |
| "All 11 browser utilities operate exclusively through compiled WebAssembly, WebCodecs, and HTML5 Canvas" | INCONSISTENT WITH INVENTORY | Reconcile the stated count of 11 with the 10 client tools in the registry and verify the actual implementation technology of each tool |
| "AI inputs are ephemeral and purged" | REQUIRES PROVIDER CONFIRMATION | Obtain applicable gateway and model-provider retention documentation before making an absolute claim |
| "Zero training retention" | NOT VERIFIED | Confirm contractual and provider-level data-use and retention terms |
| "Zero tracking cookies" | REQUIRES QUALIFICATION | A sidebar preference cookie exists; it stores sidebar open/closed state and is not itself evidence of advertising tracking |
| "No tracking beacons or behavioral profiling" | NOT FULLY VERIFIED | Review production scripts, network requests, platform integrations and deployed behavior |
| "All file operations run in web workers" | NOT VERIFIED | Verify each tool's actual execution path |
| "Buffers are deallocated immediately" | NOT VERIFIED | Requires implementation-level and runtime evidence |
| "Strict CSP" | NOT VERIFIED | No CSP was found in the inspected `netlify.toml`; check hosting-level headers and deployed responses |
| "Offline after cache" | NOT VERIFIED | Verify service-worker/cache behavior and offline workflows before publishing this claim |

## 4. Security Claims

### Supabase authentication

The repository contains:

- A client middleware that attaches the Supabase access token when a session exists.
- A server middleware named `requireSupabaseAuth` that validates Bearer tokens and user claims.
- No other source references to `requireSupabaseAuth` were found in the repository search.

**Assessment:** Token attachment and validation capability are present, but enforcement on individual server functions has not been demonstrated.

Do not claim that every AI or link-shortener endpoint requires authentication until enforcement is verified.

### Security headers

The inspected `netlify.toml` includes:

- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy` disabling camera, microphone and geolocation.

CSP and HSTS were not found in that file. Platform-level configuration has not been inspected.

**Assessment:** Describe only the headers that have been verified, and do not claim comprehensive security-header coverage without production response checks.

### Link shortener protection

The inspected link-shortener functions include URL validation, optional expiry and PBKDF2-based password hashing.

No rate limiting or password-attempt throttling was identified in the inspected implementation.

**Assessment:** Do not make broad claims about abuse prevention or brute-force protection until these controls are reviewed.

## 5. Performance and Availability Claims

| Claim | Assessment | Recommended action |
|---|---|---|
| "Zero latency" | UNSUPPORTED | Remove; network, device and processing latency cannot be assumed to be zero |
| "Instant execution" | NOT VERIFIED | Replace with qualified wording unless measured performance supports it |
| "19 Tools Operational" | NOT VERIFIED IN PRODUCTION | Confirm all tool workflows with production smoke tests |
| "Fast" | REQUIRES MEASUREMENT FOR COMPARATIVE CLAIMS | Avoid comparative performance guarantees without benchmarks |
| "Free" | BUSINESS CONFIRMATION REQUIRED | Confirm current pricing and usage limits before publication |

A successful local build does not establish production availability or performance.

## 6. Third-Party Dependencies

The inspected root route includes Google Fonts preconnects and a Google Fonts stylesheet.

AI functionality uses a server-side Lovable AI gateway. The available source code does not independently establish the gateway's complete retention, training or operational policies.

**Required checks:**

- Review third-party requests and applicable privacy disclosures.
- Confirm gateway retention and training terms.
- Confirm production environment variables and provider configuration.
- Review the production network behavior before making absolute privacy statements.

## 7. Recommended Safer Wording

Use qualified, implementation-aligned wording such as:

**Browser-based processing**

> Selected media tools process files locally in your browser. Check each tool's description for its processing method.

**AI tools**

> AI-powered tools send the required input to our server-side AI service for processing. Review the applicable privacy information before submitting sensitive content.

**Tool inventory**

> Explore 19 tools spanning browser-based media processing, AI-powered workflows and link management.

These suggestions should be reviewed against actual product behavior and the published privacy policy before release.

## 8. Required Evidence Before Approval

- [ ] Reconcile all tool counts and runtime categories.
- [ ] Review every tool's actual data-processing path.
- [ ] Verify authentication enforcement on AI and link-shortener server functions.
- [ ] Review endpoint rate limiting and abuse protections.
- [ ] Obtain provider evidence for AI data retention and training claims.
- [ ] Inspect production scripts, network requests and cookie behavior.
- [ ] Verify CSP and HSTS using actual deployed response headers.
- [ ] Validate offline and service-worker claims.
- [ ] Run production smoke tests for all advertised tools.
- [ ] Review final public-facing privacy and marketing copy.

## 9. Final Assessment

**Current decision: CLAIMS REQUIRE REVIEW BEFORE PRODUCTION RELEASE.**

The source registry establishes a total of 19 tools across three runtime categories. The repository also establishes that browser token attachment and server-side token validation mechanisms exist, but it does not demonstrate that server-function authentication is enforced.

Several absolute privacy, retention, security and performance claims exceed the evidence currently available. These claims should be revised or supported with additional implementation, provider and production evidence.

Netlify production settings, deployment logs and deployed network behavior remain unverified because dashboard access is unavailable.

No production release or production configuration change has been performed as part of this review.
