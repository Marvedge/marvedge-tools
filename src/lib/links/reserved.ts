/**
 * Reserved slug checking and format validation.
 * DESIGN.md §9.1 & Amendment A3
 */

import { tools } from "@/lib/tools";

const STATIC_RESERVED_SLUGS = [
  // System & standard web paths
  "api",
  "admin",
  "login",
  "logout",
  "signup",
  "auth",
  "report",
  "health",
  "healthz",
  "status",
  "static",
  "assets",
  "favicon",
  "robots",
  "sitemap",
  "well-known",
  "about",
  "terms",
  "abuse-policy",
  "privacy",
  "docs",
  "help",
  "support",
  "www",
  "app",
  "dashboard",
  "settings",
  "go",
  "unlock",
  "blocked",
  "expired",
  "marvedge",
  "new",
  "null",
  "undefined",
  "_next",
  "index",
  "__root",
  "llms",
  "marvedge-logo",
  "marvedge-logo-white",

  // Brand impersonation and lookalike deceptive terms
  "paypa1",
  "g00gle",
  "amaz0n",
  "app1e",
] as const;

// Combined reserved set (all lowercased)
const RESERVED_SET: ReadonlySet<string> = new Set<string>([
  ...STATIC_RESERVED_SLUGS.map((s) => s.toLowerCase()),
  ...tools.map((t) => t.slug.toLowerCase()),
]);

const SLUG_FORMAT_REGEX = /^[A-Za-z0-9_-]{3,40}$/;

/**
 * Validates whether a slug matches allowed syntax (3-40 chars, alphanumeric + _ -).
 */
export function validateSlugFormat(slug: string): boolean {
  if (typeof slug !== "string") return false;
  return SLUG_FORMAT_REGEX.test(slug);
}

/**
 * Extracts a short code from either a raw slug (`abc123`), a relative path (`/go/abc123`),
 * or a full http(s) URL (`https://marvedge.com/go/abc123`).
 */
export function extractShortCode(target: string): string | null {
  if (typeof target !== "string") return null;
  const trimmed = target.trim();
  if (!trimmed) return null;

  if (validateSlugFormat(trimmed)) {
    return trimmed;
  }

  // Relative /go/<code>
  const relMatch = trimmed.match(/^\/go\/([A-Za-z0-9_-]{3,40})(?:[/?#]|$)/);
  if (relMatch?.[1]) {
    return relMatch[1];
  }

  // Full http(s) URL with /go/<code> path
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const pathMatch = parsed.pathname.match(/^\/go\/([A-Za-z0-9_-]{3,40})(?:\/|$)/);
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Checks whether a slug is reserved for system routes, tools, or brand protection.
 * Matching is case-insensitive.
 */
export function isReservedSlug(slug: string): boolean {
  if (typeof slug !== "string") return true;
  return RESERVED_SET.has(slug.toLowerCase().trim());
}
