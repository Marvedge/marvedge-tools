/**
 * Target URL safety, normalization, and SSRF protection policy.
 * DESIGN.md §10.1 & T-00036
 *
 * Scheme policy: both `https:` and `http:` are permitted per DESIGN.md §10.1,
 * while all other schemes (javascript:, data:, file:, vbscript:, blob:, ftp:, etc.)
 * are strictly rejected.
 */

import { createHash } from "node:crypto";

export interface ValidateUrlOptions {
  siteHost?: string;
  siteAliases?: string[];
  blockShortenerChains?: boolean;
  extraShorteners?: string[];
  allowedPorts?: number[];
}

export type ValidateUrlResult =
  | { ok: true; url: string; host: string; flagPendingReview: boolean }
  | { ok: false; reason: string };

export type UrlPolicyErrorCode =
  | "invalid_url"
  | "unsafe_scheme"
  | "ssrf_blocked"
  | "self_referential"
  | "shortener_chain";

export interface NormalizedUrlPolicyResult {
  allowed: boolean;
  code: "ok" | UrlPolicyErrorCode;
  category: "valid" | "syntax" | "scheme" | "ssrf" | "loop" | "shortener_chain";
  /** Uniform, non-oracle message safe to return to untrusted clients. */
  clientMessage?: string;
  /** Detailed internal reason for audit_log only (never exposed to clients). */
  reason?: string;
  url?: string;
  host?: string;
  urlHash?: string;
  flagPendingReview?: boolean;
}

export const DEFAULT_KNOWN_SHORTENERS: ReadonlySet<string> = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "adf.ly",
  "bit.do",
  "tiny.cc",
  "goo.gl",
  "cutt.ly",
  "shorte.st",
  "rb.gy",
  "t.ly",
  "v.gd",
  "rebrand.ly",
  "shorturl.at",
]);

/** Uniform non-oracle client error message. */
const UNIFORM_CLIENT_URL_ERROR = "The destination URL is invalid or not permitted.";

function isIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = parseInt(part, 10);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function isIPv6(host: string): boolean {
  if (host.startsWith("[") && host.endsWith("]")) return true;
  return host.includes(":");
}

/**
 * Checks if a raw authority host is an alternative-format IP (decimal, hex, octal, shorthand IPv4).
 */
function isRawNumericOrEncodedHost(rawHost: string): boolean {
  const cleaned = rawHost.replace(/:\d+$/, "").replace(/\.+$/, "");
  if (!cleaned) return false;
  // Pure decimal integer IP: e.g. 2130706433
  if (/^\d+$/.test(cleaned)) return true;
  // Hex notation: e.g. 0x7f000001 or 0x7f.1
  if (/^0x[0-9a-fA-F.]+$/i.test(cleaned)) return true;
  // Octal dotted notation: e.g. 0177.0.0.1 or 0177.1
  if (/^0[0-7]+(\.[0-7]+)*$/.test(cleaned)) return true;
  // Mixed hex/octal/shorthand dotted IPv4: e.g. 127.1, 127.0.1, 0x7f.0.0.1
  const parts = cleaned.split(".");
  if (parts.length >= 2 && parts.length <= 4) {
    const allNumericParts = parts.every(
      (p) => /^(0x[0-9a-fA-F]+|0[0-7]*|\d+)$/i.test(p),
    );
    if (allNumericParts) return true;
  }
  return false;
}

/**
 * Normalizes and validates a destination URL with defense-in-depth checks.
 * Returns a structured result with uniform clientMessage and detailed audit reason.
 */
export function normalizeAndValidateUrl(
  input: string,
  opts?: ValidateUrlOptions,
): NormalizedUrlPolicyResult {
  if (typeof input !== "string") {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "Target URL must be a string",
    };
  }

  // 1. Length check: max 2048 chars
  if (input.length === 0 || input.length > 2048) {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason:
        input.length === 0
          ? "URL cannot be empty"
          : "URL exceeds maximum length of 2048 characters",
    };
  }

  // 2. Reject control codes, whitespace, null bytes, and backslashes (URL parser confusion)
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7F\\]/.test(input)) {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "URL contains forbidden whitespace, backslash, or control characters",
    };
  }

  // 3. Pre-parse authority inspection (userinfo `@`, percent-encoding in host, numeric IP encodings)
  const rawMatch = input.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?([^/?#]+)/);
  if (rawMatch && rawMatch[2]) {
    const rawAuthority = rawMatch[2];
    if (rawAuthority.includes("@")) {
      return {
        allowed: false,
        code: "invalid_url",
        category: "syntax",
        clientMessage: UNIFORM_CLIENT_URL_ERROR,
        reason: "Embedded credentials (userinfo@) are not permitted",
      };
    }
    const rawHostOnly = rawAuthority.startsWith("[")
      ? rawAuthority
      : (rawAuthority.split(":")[0] ?? "");
    if (rawHostOnly.includes("%")) {
      return {
        allowed: false,
        code: "invalid_url",
        category: "syntax",
        clientMessage: UNIFORM_CLIENT_URL_ERROR,
        reason: "Percent-encoded characters in host are not permitted",
      };
    }
    if (isRawNumericOrEncodedHost(rawHostOnly)) {
      return {
        allowed: false,
        code: "ssrf_blocked",
        category: "ssrf",
        clientMessage: UNIFORM_CLIENT_URL_ERROR,
        reason: "IP address hosts are not allowed",
      };
    }
  }

  // 4. Parse with WHATWG URL parser
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "Invalid URL format",
    };
  }

  // 5. Scheme check: only http: and https:
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      allowed: false,
      code: "unsafe_scheme",
      category: "scheme",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: `Unsupported URL scheme: ${parsed.protocol.replace(":", "")}`,
    };
  }

  // 6. Credentials check
  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "Embedded credentials (username/password) are not permitted",
    };
  }

  // 7. Port policy: reject non-standard ports unless explicitly allowlisted
  if (parsed.port) {
    const portNum = parseInt(parsed.port, 10);
    const isDefaultHttp = parsed.protocol === "http:" && portNum === 80;
    const isDefaultHttps = parsed.protocol === "https:" && portNum === 443;
    const isExplicitlyAllowed = opts?.allowedPorts?.includes(portNum) ?? false;
    if (!isDefaultHttp && !isDefaultHttps && !isExplicitlyAllowed) {
      return {
        allowed: false,
        code: "ssrf_blocked",
        category: "ssrf",
        clientMessage: UNIFORM_CLIENT_URL_ERROR,
        reason: `Non-standard port ${parsed.port} is not permitted`,
      };
    }
  }

  // 8. Host normalization: case-fold & strip trailing dots; reject empty/dot-only hosts
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || /^\.+$/.test(parsed.hostname)) {
    return {
      allowed: false,
      code: "invalid_url",
      category: "syntax",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "URL must contain a valid host",
    };
  }

  // 9. Reject private, loopback, local, internal, and cloud metadata hostnames
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    host === "metadata"
  ) {
    return {
      allowed: false,
      code: "ssrf_blocked",
      category: "ssrf",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "Private, local, and internal addresses are not allowed",
    };
  }

  // 10. Reject all IP-literal hosts (IPv4, IPv6, IPv4-mapped IPv6)
  const unbracketed = host.replace(/^\[/, "").replace(/\]$/, "");
  if (isIPv4(host) || isIPv6(host) || isIPv6(unbracketed) || isIPv4(unbracketed)) {
    return {
      allowed: false,
      code: "ssrf_blocked",
      category: "ssrf",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "IP address hosts are not allowed",
    };
  }

  // 11. Self-origin, alias, and /go/ loop prevention
  const ownHosts = new Set<string>();
  if (opts?.siteHost) {
    ownHosts.add(opts.siteHost.toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, ""));
  }
  for (const alias of opts?.siteAliases ?? []) {
    const clean = alias.toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, "");
    if (clean) ownHosts.add(clean);
  }
  if (ownHosts.has(host)) {
    return {
      allowed: false,
      code: "self_referential",
      category: "loop",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: parsed.pathname.toLowerCase().startsWith("/go/")
        ? "Redirection loop to /go/ is not allowed"
        : "Self-referencing URLs are not allowed",
    };
  }

  if (
    (host === "marvedge.com" || host.endsWith(".marvedge.com")) &&
    parsed.pathname.toLowerCase().startsWith("/go/")
  ) {
    return {
      allowed: false,
      code: "self_referential",
      category: "loop",
      clientMessage: UNIFORM_CLIENT_URL_ERROR,
      reason: "Redirection loop to /go/ is not allowed",
    };
  }

  // 12. Optional shortener-chain blocking
  if (opts?.blockShortenerChains) {
    const shorteners = new Set(DEFAULT_KNOWN_SHORTENERS);
    for (const s of opts.extraShorteners ?? []) {
      const clean = s.trim().toLowerCase().replace(/\.+$/, "");
      if (clean) shorteners.add(clean);
    }
    const isShortener =
      shorteners.has(host) || Array.from(shorteners).some((s) => host.endsWith("." + s));
    if (isShortener) {
      return {
        allowed: false,
        code: "shortener_chain",
        category: "shortener_chain",
        clientMessage: UNIFORM_CLIENT_URL_ERROR,
        reason: "Target URL points to another link shortener",
      };
    }
  }

  // 13. Punycode / IDN homograph detection (WHATWG URL already converts Unicode IDNs to xn-- punycode)
  const flagPendingReview = host.includes("xn--");

  // 14. Normalization: strip default ports, normalize hostname (remove trailing dot), strip empty fragment
  parsed.hostname = host;
  if (parsed.protocol === "http:" && parsed.port === "80") {
    parsed.port = "";
  } else if (parsed.protocol === "https:" && parsed.port === "443") {
    parsed.port = "";
  }

  let finalUrl = parsed.toString();
  if (finalUrl.endsWith("#")) {
    finalUrl = finalUrl.slice(0, -1);
  }

  const urlHash = createHash("sha256").update(finalUrl).digest("hex");

  return {
    allowed: true,
    code: "ok",
    category: "valid",
    url: finalUrl,
    host,
    urlHash,
    flagPendingReview,
  };
}

/**
 * Backwards-compatible wrapper used by existing services and tests.
 */
export function validateTargetUrl(input: string, opts?: ValidateUrlOptions): ValidateUrlResult {
  const res = normalizeAndValidateUrl(input, opts);
  if (res.allowed && res.url && res.host !== undefined) {
    return {
      ok: true,
      url: res.url,
      host: res.host,
      flagPendingReview: Boolean(res.flagPendingReview),
    };
  }
  return {
    ok: false,
    reason: res.reason ?? UNIFORM_CLIENT_URL_ERROR,
  };
}
