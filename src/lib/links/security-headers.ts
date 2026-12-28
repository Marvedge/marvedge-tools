/**
 * Centralized security headers & CSP builder for Next.js app pages, /go/[code] HTML/redirects, and APIs.
 * T-00040 — Defence-in-depth headers.
 */

export function generateCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Convert to base64 without requiring Buffer in Edge/Browser runtimes
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function isTurnstileCspNeeded(): boolean {
  if (process.env["ENABLE_TURNSTILE_REPORTING"] === "true") {
    return true;
  }

  const mode = process.env["AI_BOT_PROTECTION_MODE"]?.trim().toLowerCase();
  if (mode === "disabled" || mode === "origin_only") {
    return false;
  }
  if (mode === "turnstile") {
    return true;
  }

  return Boolean(
    process.env["TURNSTILE_SECRET_KEY"]?.trim() ||
      process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"]?.trim() ||
      process.env["TURNSTILE_SITE_KEY"]?.trim(),
  );
}

/**
 * Builds strict Content-Security-Policy for main Next.js App Router pages.
 * - Uses per-request nonce + 'strict-dynamic' for scripts (no 'unsafe-inline'/'unsafe-eval' in prod)
 * - img-src allows data: and blob: for QR code generation and media tools
 * - frame-ancestors 'none', object-src 'none', base-uri 'self', form-action 'self'
 */
export function buildAppCsp(nonce: string, isProd: boolean): string {
  const scriptSrc = isProd
    ? `'self' 'nonce-${nonce}' 'strict-dynamic'`
    : `'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`;

  const turnstileNeeded = isTurnstileCspNeeded();
  const connectSources = ["'self'"];
  const frameSources = ["'self'"];
  if (turnstileNeeded) {
    connectSources.push("https://challenges.cloudflare.com");
    frameSources.push("https://challenges.cloudflare.com");
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    `frame-src ${frameSources.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    ...(isProd ? ["upgrade-insecure-requests"] : []),
    "report-uri /api/security/csp-report",
  ];

  return directives.join("; ");
}

/**
 * Builds ultra-strict CSP for standalone server-rendered /go/[code] HTML pages
 * (password prompt, pending-review interstitial, 404/410/429 error pages).
 * Zero scripts, nonce-only styles, zero external images.
 */
export function buildGoHtmlCsp(nonce: string, isProd: boolean): string {
  const directives = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    "script-src 'none'",
    "img-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    // Allow 302 form-submission redirects from /go/[code] to validated http/https destinations in Chromium
    "form-action 'self' https: http:",
    ...(isProd ? ["upgrade-insecure-requests"] : []),
    "report-uri /api/security/csp-report",
  ];
  return directives.join("; ");
}

export function getCommonSecurityHeaders(options?: {
  referrerPolicy?: "no-referrer" | "strict-origin-when-cross-origin";
  isProd?: boolean;
}): Record<string, string> {
  const isProd = options?.isProd ?? process.env["NODE_ENV"] === "production";
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": options?.referrerPolicy ?? "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (isProd) {
    headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload";
  }
  return headers;
}

/**
 * Returns locked CORS headers for API routes (no wildcard '*').
 */
export function getLockedCorsHeaders(req: Request, publicSiteUrl?: string): Record<string, string> {
  const origin = req.headers.get("origin");
  if (!origin) return {};
  const allowedOrigins = new Set<string>();
  const site = publicSiteUrl ?? process.env["PUBLIC_SITE_URL"];
  if (site) {
    try {
      allowedOrigins.add(new URL(site).origin.toLowerCase());
    } catch {
      // Ignore malformed env
    }
  }
  try {
    const reqOrigin = new URL(req.url).origin.toLowerCase();
    allowedOrigins.add(reqOrigin);
  } catch {
    // Ignore
  }

  if (allowedOrigins.has(origin.toLowerCase())) {
    return {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
    };
  }
  return {};
}
