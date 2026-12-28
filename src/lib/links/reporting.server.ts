import "server-only";

import { z } from "zod";
import { getPrismaClient, isUniqueConstraintError } from "@/lib/db/prisma.server";
import { getOrCreateRequestId, recordAuditEvent } from "./audit-log.server";
import { getReporterIdentity, type ReporterIdentity } from "./ip.server";
import { LIMITS, rateLimit, type RateLimitResult } from "./ratelimit.server";
import { validatePostOrigin } from "./redirect-decision";
import { validateSlugFormat } from "./reserved";

const MAX_REPORT_BODY_BYTES = 16 * 1024; // 16 KiB
const UNIFORM_ACCEPTED_MESSAGE =
  "Thank you. If this link exists, your report has been queued for review.";

export const publicReportSchema = z.object({
  target: z.string().trim().min(1, "Target is required").max(2048),
  reason: z.enum(["phishing", "malware", "spam", "scam", "csam", "illegal", "other"]),
  details: z.string().trim().max(1000).optional(),
  contact: z
    .string()
    .trim()
    .max(254)
    .refine(
      (val) => val.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
      "Invalid contact email format",
    )
    .optional(),
  // Honeypot field — bots often fill `website`; humans leave it blank
  website: z.string().max(200).optional(),
  turnstileToken: z.string().max(2048).optional(),
});

export interface PublicReportDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  rateLimitFn?: (
    key: string,
    windowSeconds: number,
    limit: number,
    opts?: { failClosed?: boolean; db?: unknown },
  ) => Promise<RateLimitResult>;
  getIdentityFn?: (req: Request) => ReporterIdentity;
  verifyTurnstileFn?: (token: string) => Promise<boolean>;
  publicSiteUrl?: string;
  autoFlagThreshold?: number;
}

/**
 * Extracts a short code from either a raw slug (`abc123`) or a short URL (`https://marvedge.com/go/abc123` or `/go/abc123`).
 */
export function extractShortCode(target: string): string | null {
  const trimmed = target.trim();
  if (validateSlugFormat(trimmed)) {
    return trimmed;
  }

  // Try relative /go/<code>
  const relMatch = trimmed.match(/^\/go\/([A-Za-z0-9_-]{3,40})(?:[/?#]|$)/);
  if (relMatch?.[1]) {
    return relMatch[1];
  }

  // Try full URL
  try {
    const parsed = new URL(trimmed);
    const pathMatch = parsed.pathname.match(/^\/go\/([A-Za-z0-9_-]{3,40})(?:\/|$)/);
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }
  } catch {
    return null;
  }
  return null;
}

async function defaultVerifyTurnstile(token: string): Promise<boolean> {
  const secret = process.env["TURNSTILE_SECRET_KEY"];
  if (!secret || !token) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: controller.signal,
      body: new URLSearchParams({ secret, response: token }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function reportJson(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders ?? {}),
    },
  });
}

export async function handlePublicReportPost(
  req: Request,
  deps?: PublicReportDeps,
): Promise<Response> {
  // 1. CSRF / Origin check
  const publicSiteUrl = deps?.publicSiteUrl ?? process.env["PUBLIC_SITE_URL"];
  if (!validatePostOrigin(req, publicSiteUrl)) {
    return reportJson({ ok: false, error: "forbidden" }, 403);
  }

  // 2. Body size guard (Content-Length + streaming byte cap)
  const cl = req.headers.get("content-length");
  if (cl && parseInt(cl, 10) > MAX_REPORT_BODY_BYTES) {
    return reportJson({ ok: false, error: "payload_too_large" }, 413);
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return reportJson({ ok: false, error: "invalid_request" }, 400);
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_REPORT_BODY_BYTES) {
    return reportJson({ ok: false, error: "payload_too_large" }, 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return reportJson({ ok: false, error: "invalid_json" }, 400);
  }

  const parsed = publicReportSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return reportJson({ ok: false, error: "validation_error" }, 400);
  }

  // 3. Honeypot check: silently accept without DB side effects
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return reportJson({ ok: true, message: UNIFORM_ACCEPTED_MESSAGE }, 202);
  }

  // 4. Optional CAPTCHA/Turnstile verification behind env flag
  if (process.env["ENABLE_TURNSTILE_REPORTING"] === "true") {
    const verifyFn = deps?.verifyTurnstileFn ?? defaultVerifyTurnstile;
    const token = parsed.data.turnstileToken ?? "";
    const validCaptcha = await verifyFn(token);
    if (!validCaptcha) {
      return reportJson({ ok: false, error: "captcha_failed" }, 400);
    }
  }

  // 5. Reporter identity & rate limits (per-IP / per-session + per-link)
  const getIdentity = deps?.getIdentityFn ?? getReporterIdentity;
  let identity: ReporterIdentity;
  try {
    identity = getIdentity(req);
  } catch {
    return reportJson({ ok: false, error: "server_misconfigured" }, 500);
  }
  if (identity.kind === "none") {
    return reportJson({ ok: false, error: "unverified_client" }, 403);
  }

  const db = deps?.db ?? getPrismaClient();
  const rl = deps?.rateLimitFn ?? rateLimit;

  const actorKey =
    identity.kind === "ip" ? identity.hash : `unverified:${identity.sessionId}`;

  const ipRl = await rl(
    identity.kind === "ip" ? `report_ip:${identity.hash}` : `report_session:${identity.sessionId}`,
    identity.kind === "ip" ? LIMITS.report.windowSeconds : LIMITS.reportSession.windowSeconds,
    identity.kind === "ip" ? LIMITS.report.limit : LIMITS.reportSession.limit,
    { failClosed: true, db },
  );
  if (!ipRl.allowed) {
    return reportJson(
      { ok: false, error: "rate_limited" },
      429,
      { "Retry-After": String(ipRl.retryAfter) },
    );
  }

  const code = extractShortCode(parsed.data.target);
  if (!code) {
    // Non-oracle response even if target is not a valid slug format
    return reportJson({ ok: true, message: UNIFORM_ACCEPTED_MESSAGE }, 202);
  }

  const perLinkRl = await rl(`report_link:${code}:${actorKey}`, 3600, 2, {
    failClosed: true,
    db,
  });
  if (!perLinkRl.allowed) {
    return reportJson(
      { ok: false, error: "rate_limited" },
      429,
      { "Retry-After": String(perLinkRl.retryAfter) },
    );
  }

  // 6. Look up link (no enumeration oracle: always return 202 whether missing or present)
  const linkRow = await db.shortLink.findUnique({
    where: { code },
    select: { code: true, status: true, reportCount: true },
  });

  if (!linkRow) {
    return reportJson({ ok: true, message: UNIFORM_ACCEPTED_MESSAGE }, 202);
  }

  // 7. Insert into abuse_reports (deduped per link_id + reporter_ip_hash + UTC day)
  const details = parsed.data.details ? parsed.data.details.slice(0, 1000) : null;
  const contact = parsed.data.contact && parsed.data.contact.length > 0 ? parsed.data.contact : null;

  try {
    await db.abuseReport.create({
      data: {
        linkId: code,
        reason: parsed.data.reason,
        details,
        reporterContact: contact,
        reporterIpHash: actorKey,
        status: "open",
      },
    });
  } catch (err) {
    // Duplicate report for this day -> return uniform 202 without oracle
    if (isUniqueConstraintError(err)) {
      return reportJson({ ok: true, message: UNIFORM_ACCEPTED_MESSAGE }, 202);
    }
    return reportJson({ ok: false, error: "server_error" }, 500);
  }

  // 8. Auto-protection: weighted by distinct verified-IP reports
  const threshold =
    deps?.autoFlagThreshold ??
    Math.max(1, parseInt(process.env["AUTO_FLAG_REPORT_THRESHOLD"] || "3", 10) || 3);

  let escalated = false;
  if (identity.kind === "ip") {
    try {
      const openReports = await db.abuseReport.findMany({
        where: { linkId: code, status: "open" },
        select: { reporterIpHash: true },
      });

      const distinctVerified = new Set(
        (openReports ?? [])
          .map((r: { reporterIpHash: string }) => r.reporterIpHash)
          .filter((h: string) => !h.startsWith("unverified:")),
      ).size;

      const nextStatus =
        distinctVerified >= threshold && linkRow.status === "active"
          ? "pending_review"
          : linkRow.status;
      escalated = nextStatus === "pending_review" && linkRow.status === "active";

      await db.shortLink.update({
        where: { code },
        data: {
          reportCount: (linkRow.reportCount ?? 0) + 1,
          ...(escalated ? { status: "pending_review", updatedAt: new Date() } : {}),
        },
      });
    } catch {
      // Non-fatal if escalation count update fails
    }
  }

  await recordAuditEvent(
    {
      actorType: "anonymous",
      actorIdHash: actorKey,
      eventType: "report.submitted",
      linkId: code,
      requestId: getOrCreateRequestId(req),
      ipHash: identity.kind === "ip" ? identity.hash : null,
      metadata: {
        reason: parsed.data.reason,
        escalated,
        is_unverified: identity.kind !== "ip",
      },
    },
    db,
  );

  return reportJson({ ok: true, message: UNIFORM_ACCEPTED_MESSAGE }, 202);
}
