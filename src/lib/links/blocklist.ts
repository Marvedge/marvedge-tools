/**
 * Domain & URL blocklist matcher, CIDR matcher, TTL cache, and reputation interface.
 * DESIGN.md §6.2 & §10.1 & T-00036
 */

import { createHash } from "node:crypto";

export type BlocklistEntryType =
  | "domain"
  | "domain_suffix"
  | "url_exact"
  | "url_prefix"
  | "ip"
  | "cidr"
  | "url_hash";

export interface BlocklistEntry {
  entry_type: BlocklistEntryType;
  value_normalized: string;
  value_hash?: string | null;
  source?: string | null;
  category?: string | null;
  severity?: string | null;
  active?: boolean;
  expires_at?: string | null;
}

export interface BlocklistMatchResult {
  blocked: boolean;
  category?: string;
  severity?: string;
  source?: string;
  matchType?: BlocklistEntryType;
}

/**
 * Normalizes a hostname for blocklist comparison:
 * decodes safe percent-encoding, lowercases, trims, and strips trailing dots.
 */
export function normalizeDomain(d: string): string {
  let cleaned = d.trim();
  try {
    if (cleaned.includes("%")) {
      cleaned = decodeURIComponent(cleaned);
    }
  } catch {
    // Keep original if malformed percent-encoding
  }
  return cleaned.trim().toLowerCase().replace(/\.+$/, "");
}

/**
 * Computes SHA-256 hex digest of a normalized URL.
 */
export function computeUrlHash(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

function stripWww(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * Returns the normalized host and all parent-domain suffixes (with and without `www.`)
 * for indexed blocklist_entries lookup.
 */
export function getDomainCandidates(rawHost: string): string[] {
  const norm = normalizeDomain(rawHost);
  if (!norm) return [];
  const candidates = new Set<string>();
  for (const h of [norm, stripWww(norm)]) {
    const parts = h.split(".").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      candidates.add(parts.slice(i).join("."));
    }
  }
  return Array.from(candidates);
}

function parseIPv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    result = ((result << 8) | n) >>> 0;
  }
  return result;
}

function matchIPv4Cidr(ip: string, cidr: string): boolean {
  const [rangeIp, prefixStr] = cidr.split("/");
  if (!rangeIp || !prefixStr) return false;
  const prefix = parseInt(prefixStr, 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return false;
  const ipInt = parseIPv4ToInt(ip);
  const rangeInt = parseIPv4ToInt(rangeIp);
  if (ipInt === null || rangeInt === null) return false;
  if (prefix === 0) return true;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (rangeInt & mask);
}

/**
 * Normalizes a URL for exact/prefix comparison (lowercase scheme+host, strip trailing dot & default port).
 */
export function normalizeTargetForBlocklist(rawUrl: string): { url: string; host: string; hash: string } {
  try {
    const parsed = new URL(rawUrl);
    const host = normalizeDomain(parsed.hostname);
    parsed.hostname = host;
    if (parsed.protocol === "http:" && parsed.port === "80") parsed.port = "";
    if (parsed.protocol === "https:" && parsed.port === "443") parsed.port = "";
    const normalizedUrl = parsed.toString();
    return {
      url: normalizedUrl,
      host,
      hash: computeUrlHash(normalizedUrl),
    };
  } catch {
    return {
      url: rawUrl,
      host: "",
      hash: computeUrlHash(rawUrl),
    };
  }
}

/**
 * Checks whether a given host matches any entry in a simple domain list.
 * Supports exact matches ("evil.com") and subdomain/parent-domain matches ("sub.evil.com"),
 * while preventing false suffix collisions ("notevil.com" != "evil.com").
 */
export function isBlockedHost(host: string, blocked: Iterable<string>): boolean {
  if (typeof host !== "string" || host.length === 0) {
    return false;
  }

  const normalizedHost = normalizeDomain(host);
  if (!normalizedHost) return false;
  const hostNoWww = stripWww(normalizedHost);

  for (const item of blocked) {
    if (typeof item !== "string") continue;
    const blockedDomain = normalizeDomain(item);
    if (!blockedDomain) continue;
    const blockedNoWww = stripWww(blockedDomain);

    if (normalizedHost === blockedDomain || hostNoWww === blockedNoWww) {
      return true;
    }

    if (
      normalizedHost.endsWith("." + blockedDomain) ||
      hostNoWww.endsWith("." + blockedNoWww)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates a target ({ url, host?, ip? }) against structured blocklist_entries.
 * Matching is case-insensitive, punycode-aware, and resistant to trailing-dot, port,
 * userinfo, www-prefix, and percent-encoding bypasses.
 */
export function matchBlocklist(
  target: { url: string; host?: string; ip?: string },
  entries: Iterable<BlocklistEntry>,
  now: Date = new Date(),
): BlocklistMatchResult {
  const norm = normalizeTargetForBlocklist(target.url);
  const effectiveHost = normalizeDomain(target.host || norm.host);
  const hostNoWww = stripWww(effectiveHost);
  const urlLower = norm.url.toLowerCase();

  for (const entry of entries) {
    if (entry.active === false) continue;
    if (entry.expires_at && new Date(entry.expires_at) <= now) continue;

    const val = entry.value_normalized?.trim() ?? "";
    if (!val && !entry.value_hash) continue;

    let matched = false;
    switch (entry.entry_type) {
      case "url_hash": {
        const entryHash = (entry.value_hash || val).toLowerCase();
        matched = norm.hash === entryHash;
        break;
      }
      case "url_exact": {
        const entryNorm = normalizeTargetForBlocklist(val);
        matched = norm.url === entryNorm.url || urlLower === entryNorm.url.toLowerCase();
        break;
      }
      case "url_prefix": {
        const prefixLower = val.toLowerCase();
        matched = urlLower.startsWith(prefixLower);
        break;
      }
      case "domain": {
        const d = normalizeDomain(val);
        const dNoWww = stripWww(d);
        matched = Boolean(effectiveHost && (effectiveHost === d || hostNoWww === dNoWww));
        break;
      }
      case "domain_suffix": {
        const d = normalizeDomain(val);
        const dNoWww = stripWww(d);
        if (effectiveHost && d) {
          matched =
            effectiveHost === d ||
            hostNoWww === dNoWww ||
            effectiveHost.endsWith("." + d) ||
            hostNoWww.endsWith("." + dNoWww);
        }
        break;
      }
      case "ip": {
        if (target.ip && target.ip.trim().toLowerCase() === val.toLowerCase()) {
          matched = true;
        }
        break;
      }
      case "cidr": {
        if (target.ip && matchIPv4Cidr(target.ip.trim(), val)) {
          matched = true;
        }
        break;
      }
    }

    if (matched) {
      return {
        blocked: true,
        category: entry.category ?? "other",
        severity: entry.severity ?? "high",
        source: entry.source ?? "manual",
        matchType: entry.entry_type,
      };
    }
  }

  return { blocked: false };
}

/**
 * Short-TTL in-memory cache for active blocklist entries with explicit invalidation.
 */
export class BlocklistCache {
  private entries: BlocklistEntry[] | null = null;
  private expiresAt = 0;

  constructor(private readonly ttlMs: number = 30_000) {}

  get(nowMs: number = Date.now()): BlocklistEntry[] | null {
    if (!this.entries || nowMs >= this.expiresAt) {
      return null;
    }
    return this.entries;
  }

  set(entries: BlocklistEntry[], nowMs: number = Date.now()): void {
    this.entries = entries;
    this.expiresAt = nowMs + this.ttlMs;
  }

  invalidate(): void {
    this.entries = null;
    this.expiresAt = 0;
  }
}

export const sharedBlocklistCache = new BlocklistCache(30_000);

export interface UrlReputationProvider {
  check(url: string): Promise<{ safe: boolean; reason?: string }>;
}

export const noopReputationProvider: UrlReputationProvider = {
  async check(_url: string): Promise<{ safe: boolean; reason?: string }> {
    return { safe: true };
  },
};
