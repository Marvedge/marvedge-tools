# T-00036 — Threat Feed Sources & Licensing Policy

This document records the licensing, terms of use, polling limits, and configuration for automated blocklist ingestion (`/api/cron/blocklist-sync`). **No unlicensed scraping is permitted.**

---

## 1. Evaluated Sources

| Source ID | Provider | Feed URL | License / Terms | Included by Default? | Notes |
|---|---|---|---|---|---|
| `phishing_army_blocklist` | Phishing Army (`phishing.army`) | `https://phishing.army/download/phishing_army_blocklist.txt` | **MIT / Free open blocklist** (plain-text domain list, updated every 6 hours) | **Yes** (when `BLOCKLIST_SYNC_SOURCES` includes it or default) | Respect 6h+ polling interval (`0 */6 * * *` in `vercel.json`). |
| `urlhaus_hostfile` | abuse.ch URLhaus | `https://urlhaus.abuse.ch/downloads/hostfile/` | **Fair Use (non-profit / research / personal defense)**; requires personal `URLHAUS_AUTH_KEY` (`Auth-Key` header). Commercial entities require a Spamhaus subscription. | **Opt-in** (runs only when `URLHAUS_AUTH_KEY` is configured) | Never poll more frequently than every 5 minutes; auth key sent via header, never logged. |
| `openphish_community` | OpenPhish Community Feed | `https://openphish.com/feed.txt` | **Strictly Non-Commercial** (explicitly prohibits commercial security operations, URL blocking, and customer protection without a paid commercial license). | **No (Excluded)** | Excluded from automated sync to remain compliant with OpenPhish Terms of Use. |

---

## 2. Security & Reliability Controls

- **Fixed HTTPS URLs only:** Feed URLs are hardcoded in `FEED_REGISTRY` inside `src/lib/links/blocklist-sync.server.ts` (never accepted from request query/body).
- **No cross-host redirects:** Fetches use `redirect: "manual"` and reject `3xx` redirects to other hosts.
- **Streaming size cap & timeout:** Responses are streamed with a `5 MiB` hard cap and `10s` timeout via `AbortController`.
- **Conditional requests:** `ETag` and `If-Modified-Since` from `blocklist_sync_runs` are sent to avoid redundant bandwidth.
- **Sanity threshold:** If a feed returns `0` (or `< minSanityCount`) valid entries, existing `blocklist_entries` for that source are **never wiped or deactivated**.
- **Sanitised logging:** Errors recorded in `blocklist_sync_runs.error` are truncated to 500 chars and stripped of any auth headers/keys.
