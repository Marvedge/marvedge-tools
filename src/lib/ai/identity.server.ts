import "server-only";

import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { getClientIp, hashIp } from "@/lib/links/ip.server";
import { AiGatewayError } from "./errors";

export const AI_VISITOR_COOKIE_NAME = "_mrv_ai_vis";
export const AI_VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days
const HKDF_INFO = "mrv-ai-gateway-visitor-v1";
const DEV_VISITOR_FALLBACK_SALT = "dev_ai_visitor_salt_do_not_use_in_prod_32_chars";

export function isProductionStrictSecurity(): boolean {
  if (process.env["NODE_ENV"] !== "production") return false;
  const isMockPreview =
    process.env["AI_PREVIEW_MODE"] === "true" &&
    (process.env["AI_GATEWAY_MODE"] === "mock" || process.env["AI_MOCK_MODE"] === "true");
  return !isMockPreview;
}

function getVisitorSigningKey(): Buffer {
  const explicitSecret = process.env["AI_VISITOR_SECRET"];
  if (explicitSecret && explicitSecret.trim().length >= 16) {
    return Buffer.from(explicitSecret, "utf-8");
  }

  const salt = process.env["IP_HASH_SALT"];
  if (salt && salt.trim().length >= 16) {
    return Buffer.from(hkdfSync("sha256", salt, Buffer.alloc(0), HKDF_INFO, 32));
  }

  if (isProductionStrictSecurity()) {
    throw new AiGatewayError(
      "misconfigured",
      "Server visitor signing secret is not configured.",
    );
  }

  return Buffer.from(
    hkdfSync("sha256", DEV_VISITOR_FALLBACK_SALT, Buffer.alloc(0), HKDF_INFO, 32),
  );
}

export function hashVisitorId(visitorId: string): string {
  const salt = process.env["AI_VISITOR_SECRET"] || process.env["IP_HASH_SALT"] || DEV_VISITOR_FALLBACK_SALT;
  return createHash("sha256").update(`${salt}:${visitorId}`).digest("hex").slice(0, 32);
}

export function issueVisitorCookie(): {
  visitorId: string;
  visitorHash: string;
  cookieValue: string;
  setCookieHeader: string;
} {
  const visitorId = randomBytes(16).toString("base64url");
  const expiresAt = Date.now() + AI_VISITOR_COOKIE_MAX_AGE_SECONDS * 1000;
  const key = getVisitorSigningKey();
  const payload = `${visitorId}.${expiresAt}`;
  const hmacHex = createHmac("sha256", key).update(payload).digest("hex");
  const cookieValue = `${visitorId}.${expiresAt}.${hmacHex}`;

  const secureFlag = process.env["NODE_ENV"] === "production" ? "; Secure" : "";
  const setCookieHeader = `${AI_VISITOR_COOKIE_NAME}=${cookieValue}; Path=/; Max-Age=${AI_VISITOR_COOKIE_MAX_AGE_SECONDS}; HttpOnly${secureFlag}; SameSite=Lax`;

  return {
    visitorId,
    visitorHash: hashVisitorId(visitorId),
    cookieValue,
    setCookieHeader,
  };
}

export function verifyVisitorCookieValue(cookieVal: string | undefined | null): {
  visitorId: string;
  visitorHash: string;
} | null {
  if (!cookieVal || typeof cookieVal !== "string") return null;

  const parts = cookieVal.split(".");
  if (parts.length !== 3) return null;

  const [visitorId, expiresAtStr, hmacHex] = parts;
  if (!visitorId || !expiresAtStr || !hmacHex || hmacHex.length !== 64) {
    return null;
  }

  const expiresAt = parseInt(expiresAtStr, 10);
  if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
    return null;
  }

  let key: Buffer;
  try {
    key = getVisitorSigningKey();
  } catch {
    return null;
  }

  const payload = `${visitorId}.${expiresAtStr}`;
  const expectedHmacHex = createHmac("sha256", key).update(payload).digest("hex");

  const bufA = Buffer.from(hmacHex, "hex");
  const bufB = Buffer.from(expectedHmacHex, "hex");
  if (bufA.length !== bufB.length || !timingSafeEqual(bufA, bufB)) {
    return null;
  }

  return {
    visitorId,
    visitorHash: hashVisitorId(visitorId),
  };
}

export interface ParsedVisitorCookie {
  name: string;
  value: string;
  options: {
    path: string;
    maxAge: number;
    httpOnly: boolean;
    secure: boolean;
    sameSite: "lax" | "strict" | "none";
  };
}

/**
 * Parse an RFC 6265 Set-Cookie header produced by issueVisitorCookie() into a
 * structured name/value/options object for Next.js ResponseCookies.set().
 */
export function parseIssuedVisitorCookieHeader(
  setCookieHeader: string | undefined | null,
): ParsedVisitorCookie | null {
  if (!setCookieHeader || typeof setCookieHeader !== "string") return null;

  const parts = setCookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const firstPart = parts[0]!;
  const eqIdx = firstPart.indexOf("=");
  if (eqIdx <= 0) return null;

  const name = firstPart.slice(0, eqIdx).trim();
  const value = firstPart.slice(eqIdx + 1).trim();
  if (name !== AI_VISITOR_COOKIE_NAME || !value || /[\s;]/.test(value)) {
    return null;
  }

  let path = "/";
  let maxAge = AI_VISITOR_COOKIE_MAX_AGE_SECONDS;
  let hasSecureAttr = false;
  let sameSite: "lax" | "strict" | "none" = "lax";

  for (const attr of parts.slice(1)) {
    const attrEq = attr.indexOf("=");
    const rawKey = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
    const rawVal = attrEq === -1 ? "" : attr.slice(attrEq + 1).trim();

    if (rawKey === "path" && rawVal.startsWith("/")) {
      path = rawVal;
    } else if (rawKey === "max-age" && /^\d+$/.test(rawVal)) {
      const parsedMaxAge = Number.parseInt(rawVal, 10);
      if (Number.isSafeInteger(parsedMaxAge) && parsedMaxAge >= 0) {
        maxAge = parsedMaxAge;
      }
    } else if (rawKey === "secure") {
      hasSecureAttr = true;
    } else if (rawKey === "samesite") {
      const normalized = rawVal.toLowerCase();
      if (normalized === "lax" || normalized === "strict" || normalized === "none") {
        sameSite = normalized;
      }
    }
  }

  return {
    name,
    value,
    options: {
      path,
      maxAge,
      httpOnly: true,
      secure: hasSecureAttr || process.env["NODE_ENV"] === "production",
      sameSite,
    },
  };
}

export function parseVisitorCookieFromHeader(cookieHeader: string | null): {
  visitorId: string;
  visitorHash: string;
} | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(";").map((c) => c.trim());
  const match = cookies.find((c) => c.startsWith(`${AI_VISITOR_COOKIE_NAME}=`));
  if (!match) return null;
  const val = match.slice(`${AI_VISITOR_COOKIE_NAME}=`.length);
  return verifyVisitorCookieValue(val);
}

export interface AiRequestIdentity {
  visitorHash: string | null;
  ipHash: string | null;
  rawIp: string | null;
  hadValidVisitorCookie: boolean;
  issuedCookieHeader?: string;
  request?: Request;
}

export async function resolveAiRequestIdentity(opts?: {
  req?: Request;
  issueIfMissing?: boolean;
}): Promise<AiRequestIdentity> {
  let req = opts?.req;
  let cookieVal: string | undefined;
  let verifiedVisitor: { visitorId: string; visitorHash: string } | null = null;

  if (!req) {
    try {
      const nextHeaders = await import("next/headers");
      try {
        const incoming = await nextHeaders.headers();
        const rawProto = incoming.get("x-forwarded-proto") ?? "https";
        const protocol = rawProto.split(",")[0]?.trim() || "https";
        const rawHost = incoming.get("x-forwarded-host") ?? incoming.get("host") ?? "localhost";
        const host = rawHost.split(",")[0]?.trim() || "localhost";
        req = new Request(`${protocol}://${host}/`, {
          headers: new Headers(incoming),
        });
      } catch {
        req = undefined;
      }

      const cookieStore = await nextHeaders.cookies();
      cookieVal = cookieStore.get(AI_VISITOR_COOKIE_NAME)?.value;
      if (cookieVal) {
        verifiedVisitor = verifyVisitorCookieValue(cookieVal);
      }
    } catch {
      req = undefined;
    }
  } else {
    verifiedVisitor = parseVisitorCookieFromHeader(req.headers.get("cookie"));
  }

  // Extract trusted IP and compute privacy-conscious salted hash
  const rawIp = req ? getClientIp(req) : null;
  let ipHash: string | null = null;
  if (rawIp) {
    try {
      ipHash = hashIp(rawIp);
    } catch (err) {
      if (isProductionStrictSecurity()) {
        throw new AiGatewayError(
          "misconfigured",
          "Server IP hashing salt is not configured.",
          { cause: err },
        );
      }
      ipHash = null;
    }
  } else if (isProductionStrictSecurity() && !process.env["IP_HASH_SALT"]) {
    // Even if IP is null, verify IP_HASH_SALT is configured in strict production
    throw new AiGatewayError(
      "misconfigured",
      "Server IP hashing salt is not configured.",
    );
  }

  if (verifiedVisitor) {
    return {
      visitorHash: verifiedVisitor.visitorHash,
      ipHash,
      rawIp,
      hadValidVisitorCookie: true,
      request: req,
    };
  }

  // Issue a fresh signed visitor cookie when requested (e.g. session init or valid request)
  let issuedCookieHeader: string | undefined;
  let newVisitorHash: string | null = null;
  if (opts?.issueIfMissing !== false) {
    const issued = issueVisitorCookie();
    issuedCookieHeader = issued.setCookieHeader;
    newVisitorHash = issued.visitorHash;

    if (!opts?.req) {
      try {
        const nextHeaders = await import("next/headers");
        const cookieStore = await nextHeaders.cookies();
        cookieStore.set(AI_VISITOR_COOKIE_NAME, issued.cookieValue, {
          path: "/",
          maxAge: AI_VISITOR_COOKIE_MAX_AGE_SECONDS,
          httpOnly: true,
          secure: process.env["NODE_ENV"] === "production",
          sameSite: "lax",
        });
      } catch {
        // Ignore if called outside Next.js Server Action/Route context (e.g., unit tests)
      }
    }
  }

  return {
    visitorHash: newVisitorHash,
    ipHash,
    rawIp,
    hadValidVisitorCookie: false,
    issuedCookieHeader,
    request: req,
  };
}
