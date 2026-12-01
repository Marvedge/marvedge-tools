# Link Shortener Documentation

Supabase-backed link shortener (`/link-shortener`, HTTP 302 redirects at `/go/[code]`).

- [`DESIGN.md`](./DESIGN.md) — Approved architecture (`T-00037`, PR #7 merged) and post-approval changelog
- [`openapi.yaml`](./openapi.yaml) — HTTP API contract, error codes, rate-limit headers, and security schemes
- [`VERIFY.md`](./VERIFY.md) — Manual and live-Supabase verification guide (Scenarios 1–34)
- [`T-00038-backend.md`](../T-00038-backend.md) — Backend, SQL migrations, redirect route, and admin APIs (PR #8 merged)
- [`T-00039-frontend.md`](../T-00039-frontend.md) — Frontend creator token UI and device-scoped dashboard (PR #14 merged)
- [`T-00040-abuse-protection.md`](../T-00040-abuse-protection.md) — Abuse protection, threat model, feed sync, CSP, and operations runbook
