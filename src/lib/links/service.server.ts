import { getPrismaClient, isUniqueConstraintError } from "@/lib/db/prisma.server";
/**
 * Core business and database service logic for short links.
 * DESIGN.md §7.1 & openapi.yaml
 */

import { validateTargetUrl } from "./url-policy";
import { isReservedSlug, validateSlugFormat } from "./reserved";
import { generateUniqueSlug } from "./slug";
import { hashPassword, verifyPassword } from "./password";
import { generateCreatorToken, verifyCreatorToken } from "./token";
import {
  getDomainCandidates,
  isBlockedHost,
  matchBlocklist,
  normalizeTargetForBlocklist,
  type BlocklistEntry,
  type UrlReputationProvider,
} from "./blocklist";
import { createSafeBrowsingProvider } from "./reputation.server";
import { LIMITS, rateLimit, type RateLimitResult } from "./ratelimit.server";
import { getOrCreateRequestId, recordAuditEvent } from "./audit-log.server";
import {
  getClientIp,
  hashIp,
  getReporterIdentity,
  type ReporterIdentity,
  issueReportingCookie,
  verifyReportingCookie,
} from "./ip.server";
import { validatePostOrigin } from "./redirect-decision";

export interface ServiceDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  req?: Request;
  now?: () => Date;
  rateLimitFn?: (
    key: string,
    windowSeconds: number,
    limit: number,
    opts?: { failClosed?: boolean; db?: unknown },
  ) => Promise<RateLimitResult>;
  reputationProvider?: UrlReputationProvider;
  getIdentityFn?: (req: Request) => ReporterIdentity;
  responseHeaders?: Headers;
  setResponseStatus?: (code: number) => void;
}

async function getAdminDb(deps?: ServiceDeps) {
  if (deps?.db) return deps.db;
  return getPrismaClient();
}

async function resolveRequest(deps?: ServiceDeps): Promise<Request | undefined> {
  if (deps?.req) return deps.req;

  try {
    const { headers } = await import("next/headers");
    const incoming = await headers();
    const protocol = incoming.get("x-forwarded-proto") ?? "https";
    const host = incoming.get("x-forwarded-host") ?? incoming.get("host") ?? "localhost";

    return new Request(`${protocol}://${host}/`, {
      headers: new Headers(incoming),
    });
  } catch {
    return undefined;
  }
}

async function trySetResponseStatus(code: number, deps?: ServiceDeps): Promise<void> {
  deps?.setResponseStatus?.(code);
}

async function trySetResponseHeader(
  name: string,
  value: string,
  deps?: ServiceDeps,
): Promise<void> {
  deps?.responseHeaders?.set(name, value);
}

async function countPasswordAttemptsSinceReset(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  code: string,
): Promise<{ failedCount: number; rateLimitedCount: number; total: number }> {
  try {
    const lastReset = await db.auditLog?.findFirst?.({
      where: { linkId: code, eventType: "password.reset" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const createdAtFilter = lastReset?.createdAt ? { createdAt: { gt: lastReset.createdAt } } : {};

    const [failedRaw, rateLimitedRaw] = await Promise.all([
      db.auditLog?.count?.({
        where: { linkId: code, eventType: "password.failed", ...createdAtFilter },
      }),
      db.auditLog?.count?.({
        where: { linkId: code, eventType: "password.rate_limited", ...createdAtFilter },
      }),
    ]);

    const failedCount = typeof failedRaw === "number" && Number.isFinite(failedRaw) ? failedRaw : 0;
    const rateLimitedCount =
      typeof rateLimitedRaw === "number" && Number.isFinite(rateLimitedRaw) ? rateLimitedRaw : 0;

    return { failedCount, rateLimitedCount, total: failedCount + rateLimitedCount };
  } catch {
    return { failedCount: 0, rateLimitedCount: 0, total: 0 };
  }
}

function isSafeRedirectUrl(url: string): boolean {
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) return false;
  if (/[\x00-\x20\x7F]/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : val;
}

function mapPrismaBlocklistEntry(row: {
  entryType: string;
  valueNormalized: string;
  valueHash: string;
  source: string;
  category: string;
  severity: string;
  active: boolean;
  expiresAt: Date | string | null;
}): BlocklistEntry {
  return {
    entry_type: row.entryType as BlocklistEntry["entry_type"],
    value_normalized: row.valueNormalized,
    value_hash: row.valueHash,
    source: row.source,
    category: row.category as BlocklistEntry["category"],
    severity: row.severity as BlocklistEntry["severity"],
    active: row.active,
    expires_at: toIsoOrNull(row.expiresAt),
  };
}

async function checkTargetBlocklist(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  target: { url: string; host: string },
  deps?: ServiceDeps,
): Promise<{ ok: true; blocked: boolean } | { ok: false }> {
  try {
    const blockedRows = (await db.blockedDomain.findMany({
      select: { domain: true },
    })) as Array<{ domain: string }>;
    const blockedList = (blockedRows ?? []).map((r) => r.domain);
    if (isBlockedHost(target.host, blockedList)) {
      return { ok: true, blocked: true };
    }

    let entries: BlocklistEntry[] = [];
    const entrySelect = {
      entryType: true,
      valueNormalized: true,
      valueHash: true,
      source: true,
      category: true,
      severity: true,
      active: true,
      expiresAt: true,
    } as const;

    if (!deps?.db && db.blocklistEntry) {
      const domainCandidates = getDomainCandidates(target.host);
      const { hash: urlHash } = normalizeTargetForBlocklist(target.url);

      const [domainRows, urlHashRows, otherRows] = await Promise.all([
        domainCandidates.length > 0
          ? db.blocklistEntry.findMany({
              where: {
                active: true,
                entryType: { in: ["domain", "domain_suffix"] },
                valueNormalized: { in: domainCandidates },
              },
              select: entrySelect,
            })
          : Promise.resolve([]),
        db.blocklistEntry.findMany({
          where: {
            active: true,
            valueHash: urlHash,
            entryType: { in: ["url_exact", "url_hash"] },
          },
          select: entrySelect,
        }),
        db.blocklistEntry.findMany({
          where: {
            active: true,
            entryType: { in: ["url_prefix", "ip", "cidr"] },
          },
          select: entrySelect,
          take: 1000,
        }),
      ]);

      entries = [...domainRows, ...urlHashRows, ...otherRows].map(mapPrismaBlocklistEntry);
    } else if (db.blocklistEntry?.findMany) {
      const entryRows = await db.blocklistEntry.findMany({
        where: { active: true },
        select: entrySelect,
      });
      entries = (entryRows ?? []).map(mapPrismaBlocklistEntry);
    }

    const match = matchBlocklist(target, entries);
    return { ok: true, blocked: match.blocked };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// 1. createShortLink
// ---------------------------------------------------------------------------

export interface CreateShortLinkInput {
  url: string;
  code?: string;
  password?: string;
  expiresAt?: string;
}

export type CreateShortLinkResult =
  | { ok: true; code: string; creatorToken: string }
  | {
      ok: false;
      error:
        "taken" | "reserved" | "invalid_url" | "blocked_domain" | "rate_limited" | "server_error";
      retryAfter?: number;
    };

export async function createShortLinkService(
  input: CreateShortLinkInput,
  deps?: ServiceDeps,
): Promise<CreateShortLinkResult> {
  const db = await getAdminDb(deps);
  const req = await resolveRequest(deps);
  const now = deps?.now ? deps.now() : new Date();
  const rl = deps?.rateLimitFn ?? rateLimit;
  const reputation = deps?.reputationProvider ?? createSafeBrowsingProvider();

  // 1. IP identification & rate limiting
  const ip = req ? getClientIp(req) : null;
  const ipHash = ip ? hashIp(ip) : "anonymous";

  const rlHour = await rl(
    `create_hour:${ipHash}`,
    LIMITS.createHour.windowSeconds,
    LIMITS.createHour.limit,
    { failClosed: true, db },
  );
  if (!rlHour.allowed) {
    return { ok: false, error: "rate_limited", retryAfter: rlHour.retryAfter };
  }

  const rlMin = await rl(
    `create_min:${ipHash}`,
    LIMITS.createMinute.windowSeconds,
    LIMITS.createMinute.limit,
    { failClosed: true, db },
  );
  if (!rlMin.allowed) {
    return { ok: false, error: "rate_limited", retryAfter: rlMin.retryAfter };
  }

  // 2. Validate URL policy
  let siteHost: string | undefined;
  try {
    const publicUrl = process.env["PUBLIC_SITE_URL"];
    if (publicUrl) {
      siteHost = new URL(publicUrl).host;
    }
  } catch {
    siteHost = "marvedge.com";
  }

  const valRes = validateTargetUrl(input.url, {
    siteHost: siteHost ?? "marvedge.com",
    blockShortenerChains: process.env["BLOCK_SHORTENER_CHAINS"] === "true",
  });

  if (!valRes.ok) {
    return { ok: false, error: "invalid_url" };
  }

  // 3. Blocklist check (fail closed on DB error)
  const blCheck = await checkTargetBlocklist(
    db,
    { url: valRes.url, host: valRes.host },
    deps,
  );
  if (!blCheck.ok) {
    return { ok: false, error: "server_error" };
  }
  if (blCheck.blocked) {
    await recordAuditEvent(
      {
        actorType: "anonymous",
        eventType: "link.blocked_at_creation",
        requestId: getOrCreateRequestId(req),
        ipHash,
        level: "warn",
        metadata: { target_host: valRes.host, reason: "blocklist" },
      },
      db,
    );
    return { ok: false, error: "blocked_domain" };
  }

  const repRes = await reputation.check(valRes.url);
  if (!repRes.safe) {
    return { ok: false, error: "blocked_domain" };
  }

  // 4. Slug resolution
  let finalCode: string;
  if (input.code) {
    if (!validateSlugFormat(input.code)) {
      return { ok: false, error: "invalid_url" };
    }
    if (isReservedSlug(input.code)) {
      return { ok: false, error: "reserved" };
    }
    finalCode = input.code;
  } else {
    try {
      finalCode = await generateUniqueSlug(async (candidate) => {
        const existing = await db.shortLink.findUnique({
          where: { code: candidate },
          select: { code: true },
        });
        return Boolean(existing);
      });
    } catch {
      return { ok: false, error: "server_error" };
    }
  }

  // 5. Password & Expiry
  let pwHash: string | null = null;
  if (input.password) {
    pwHash = await hashPassword(input.password);
  }

  let expDateOrNull: Date | null = null;
  if (input.expiresAt) {
    const expDate = new Date(input.expiresAt);
    if (isNaN(expDate.getTime()) || expDate <= now) {
      return { ok: false, error: "invalid_url" };
    }
    expDateOrNull = expDate;
  }
  const expiresAtIso = expDateOrNull ? expDateOrNull.toISOString() : null;

  // 6. Creator token & status
  const { token: creatorToken, hash: creatorTokenHash } = generateCreatorToken();
  const status = valRes.flagPendingReview ? "pending_review" : "active";

  // 7. Insert row
  try {
    await db.shortLink.create({
      data: {
        code: finalCode,
        url: valRes.url,
        passwordHash: pwHash,
        expiresAt: expDateOrNull,
        targetHost: valRes.host,
        creatorTokenHash,
        status,
      },
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { ok: false, error: "taken" };
    }
    return { ok: false, error: "server_error" };
  }

  // 8. Structured audit log
  console.info(
    JSON.stringify({
      event: "link_created",
      code: finalCode,
      target_host: valRes.host,
      has_password: Boolean(input.password),
      has_expiry: Boolean(expiresAtIso),
      status,
    }),
  );

  return { ok: true, code: finalCode, creatorToken };
}

// ---------------------------------------------------------------------------
// 2. resolveShortLink
// ---------------------------------------------------------------------------

export interface ResolveShortLinkInput {
  code: string;
  password?: string;
}

export type ResolveShortLinkResult =
  | { status: "ok"; url: string }
  | { status: "password" }
  | { status: "password_pending_review" }
  | { status: "expired" }
  | { status: "missing" }
  | { status: "wrong" }
  | { status: "disabled" }
  | { status: "blocked" }
  | { status: "pending_review"; url: string }
  | { status: "rate_limited"; retryAfter: number };

export async function resolveShortLinkService(
  input: ResolveShortLinkInput,
  deps?: ServiceDeps,
): Promise<ResolveShortLinkResult> {
  const db = await getAdminDb(deps);
  const req = await resolveRequest(deps);
  const now = deps?.now ? deps.now() : new Date();
  const rl = deps?.rateLimitFn ?? rateLimit;

  // 1. IP identification & resolution rate limit (fail-open)
  const ip = req ? getClientIp(req) : null;
  const ipHash = ip ? hashIp(ip) : "anonymous";

  if (!ip && req) {
    const existingCookie = req.headers.get("cookie");
    if (!verifyReportingCookie(existingCookie)) {
      const { setCookie } = issueReportingCookie();
      await trySetResponseHeader("Set-Cookie", setCookie, deps);
    }
  }

  const rlRes = await rl(`resolve:${ipHash}`, LIMITS.resolve.windowSeconds, LIMITS.resolve.limit, {
    failClosed: false,
    db,
  });
  if (!rlRes.allowed) {
    await trySetResponseStatus(429, deps);
    await trySetResponseHeader("Retry-After", String(rlRes.retryAfter), deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "rate_limited", retryAfter: rlRes.retryAfter };
  }

  // 2. Fetch short link row
  const row = await db.shortLink.findUnique({
    where: { code: input.code },
  });

  if (!row) {
    await trySetResponseStatus(404, deps);
    await trySetResponseHeader("Cache-Control", "no-store", deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "missing" };
  }

  // 3. Status checks
  if (row.status === "blocked") {
    await trySetResponseStatus(410, deps);
    await trySetResponseHeader("Cache-Control", "no-store", deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "blocked" };
  }
  if (row.status === "disabled") {
    await trySetResponseStatus(410, deps);
    await trySetResponseHeader("Cache-Control", "no-store", deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "disabled" };
  }

  // 4. Dynamic expiry check
  if (row.expiresAt && new Date(row.expiresAt) <= now) {
    await trySetResponseStatus(410, deps);
    await trySetResponseHeader("Cache-Control", "no-store", deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "expired" };
  }

  // 5. Dynamic domain/URL blocklist re-check (FR-11 & T-00040: fail closed on DB error)
  if (row.targetHost || row.url) {
    const blRes = await checkTargetBlocklist(
      db,
      { url: row.url, host: row.targetHost ?? "" },
      deps,
    );
    if (!blRes.ok) {
      await trySetResponseStatus(410, deps);
      await trySetResponseHeader("Cache-Control", "no-store", deps);
      await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
      return { status: "blocked" };
    }
    if (blRes.blocked) {
      await db.shortLink.update({
        where: { code: input.code },
        data: { status: "blocked" },
      });
      await recordAuditEvent(
        {
          actorType: "system",
          eventType: "redirect.blocked_by_blocklist",
          linkId: input.code,
          requestId: getOrCreateRequestId(req),
          ipHash,
          level: "warn",
          metadata: { target_host: row.targetHost },
        },
        db,
      );
      await trySetResponseStatus(410, deps);
      await trySetResponseHeader("Cache-Control", "no-store", deps);
      await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
      return { status: "blocked" };
    }
  }

  // 6. Password handling
  if (row.passwordHash) {
    if (!input.password) {
      await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
      if (row.status === "pending_review") {
        return { status: "password_pending_review" };
      }
      return { status: "password" };
    }

    // Rate-limit password attempt (fail-closed)
    const AUTO_DISABLE_PASSWORD_ATTEMPTS = 10;
    const maybeAutoDisableForPasswordAttempts = async (): Promise<boolean> => {
      try {
        const { total } = await countPasswordAttemptsSinceReset(db, input.code);
        if (total > AUTO_DISABLE_PASSWORD_ATTEMPTS) {
          await db.shortLink.update({
            where: { code: input.code },
            data: { status: "disabled", updatedAt: now },
          });
          await recordAuditEvent(
            {
              actorType: "system",
              eventType: "password.auto_disabled",
              linkId: input.code,
              requestId: getOrCreateRequestId(req),
              ipHash,
              level: "warn",
              metadata: { total_attempts: total },
            },
            db,
          );
          return true;
        }
      } catch {
        // Best-effort auto-disable check when auditLog is unavailable
      }
      return false;
    };

    const rlPw = await rl(
      `pw:${input.code}:${ipHash}`,
      LIMITS.password.windowSeconds,
      LIMITS.password.limit,
      { failClosed: true, db },
    );
    if (!rlPw.allowed) {
      await recordAuditEvent(
        {
          actorType: "anonymous",
          eventType: "password.rate_limited",
          linkId: input.code,
          requestId: getOrCreateRequestId(req),
          ipHash,
          level: "warn",
          metadata: { retry_after: rlPw.retryAfter },
        },
        db,
      );
      if (await maybeAutoDisableForPasswordAttempts()) {
        await trySetResponseStatus(410, deps);
        await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
        return { status: "disabled" };
      }
      await trySetResponseStatus(429, deps);
      await trySetResponseHeader("Retry-After", String(rlPw.retryAfter), deps);
      await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
      return { status: "rate_limited", retryAfter: rlPw.retryAfter };
    }

    const pwRes = await verifyPassword(input.password, row.passwordHash);
    if (!pwRes.ok) {
      await recordAuditEvent(
        {
          actorType: "anonymous",
          eventType: "password.failed",
          linkId: input.code,
          requestId: getOrCreateRequestId(req),
          ipHash,
          level: "warn",
        },
        db,
      );
      if (await maybeAutoDisableForPasswordAttempts()) {
        await trySetResponseStatus(410, deps);
        await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
        return { status: "disabled" };
      }
      await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
      return { status: "wrong" };
    }

    // Best-effort upgrade of legacy/low-iteration hash
    if (pwRes.needsUpgrade) {
      hashPassword(input.password)
        .then((upgradedHash) =>
          db.shortLink.update({
            where: { code: input.code },
            data: { passwordHash: upgradedHash },
          }),
        )
        .catch(() => {});
    }
  }

  // 7. Defense-in-depth redirect target re-validation before Location/interstitial emission
  if (!isSafeRedirectUrl(row.url)) {
    await trySetResponseStatus(410, deps);
    await trySetResponseHeader("Cache-Control", "no-store", deps);
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "blocked" };
  }

  // 8. Return destination or pending interstitial
  if (row.status === "pending_review") {
    await trySetResponseHeader("X-Robots-Tag", "noindex", deps);
    return { status: "pending_review", url: row.url };
  }

  // Durably register click for active links
  try {
    await db.$executeRaw`SELECT public.register_click(${input.code}::text)`;
  } catch {
    // Non-fatal if click counting fails
  }

  return { status: "ok", url: row.url };
}

// ---------------------------------------------------------------------------
// 2b. handleGoPostService (Native form POST handler on /go/:code)
// ---------------------------------------------------------------------------

export async function handleGoPostService(
  req: Request,
  code: string,
  deps?: ServiceDeps,
): Promise<Response> {
  const publicSiteUrl = process.env["PUBLIC_SITE_URL"];
  if (!validatePostOrigin(req, publicSiteUrl)) {
    return new Response("Forbidden: Cross-site request rejected", {
      status: 403,
      headers: { "X-Robots-Tag": "noindex" },
    });
  }

  const formData = await req.formData();
  const action = formData.get("action");

  if (action === "continue") {
    const db = await getAdminDb(deps);
    const now = deps?.now ? deps.now() : new Date();
    const rl = deps?.rateLimitFn ?? rateLimit;
    const ip = getClientIp(req);
    const ipHash = ip ? hashIp(ip) : "anonymous";
    const rlRes = await rl(
      `resolve:${ipHash}`,
      LIMITS.resolve.windowSeconds,
      LIMITS.resolve.limit,
      { failClosed: false, db },
    );
    if (!rlRes.allowed) {
      return new Response("Too many requests. Please try again later.", {
        status: 429,
        headers: {
          "Retry-After": String(rlRes.retryAfter),
          "X-Robots-Tag": "noindex",
        },
      });
    }

    const row = await db.shortLink.findUnique({
      where: { code },
    });

    if (!row) {
      return new Response("Link not found", {
        status: 404,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    if (row.status === "blocked" || row.status === "disabled") {
      return new Response("This link is no longer available", {
        status: 410,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    if (row.expiresAt && new Date(row.expiresAt) <= now) {
      return new Response("This link has expired", {
        status: 410,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    if (row.targetHost || row.url) {
      const blRes = await checkTargetBlocklist(
        db,
        { url: row.url, host: row.targetHost ?? "" },
        deps,
      );
      if (!blRes.ok || blRes.blocked) {
        if (blRes.ok && blRes.blocked) {
          await db.shortLink.update({
            where: { code },
            data: { status: "blocked" },
          });
        }
        return new Response("This link has been blocked", {
          status: 410,
          headers: { "X-Robots-Tag": "noindex" },
        });
      }
    }

    if (!isSafeRedirectUrl(row.url)) {
      return new Response("This link has been blocked", {
        status: 410,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    try {
      await db.$executeRaw`SELECT public.register_click(${code}::text)`;
    } catch {
      // Non-fatal
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: row.url,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  if (action === "unlock") {
    const password = String(formData.get("password") || "");
    const res = await resolveShortLinkService({ code, password }, { ...deps, req });

    if (res.status === "ok") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: res.url,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex",
        },
      });
    }

    if (res.status === "pending_review") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/go/${encodeURIComponent(code)}?unlocked=1`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex",
        },
      });
    }

    if (res.status === "wrong") {
      return new Response("Invalid password", {
        status: 401,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    if (res.status === "rate_limited") {
      return new Response("Too many attempts. Please try again later.", {
        status: 429,
        headers: {
          "Retry-After": String(res.retryAfter),
          "X-Robots-Tag": "noindex",
        },
      });
    }

    if (res.status === "missing") {
      return new Response("Link not found", {
        status: 404,
        headers: { "X-Robots-Tag": "noindex" },
      });
    }

    return new Response("This link is no longer available", {
      status: 410,
      headers: { "X-Robots-Tag": "noindex" },
    });
  }

  return new Response("Invalid request action", {
    status: 400,
    headers: { "X-Robots-Tag": "noindex" },
  });
}

// ---------------------------------------------------------------------------
// 3. getLinkInfo
// ---------------------------------------------------------------------------

export interface GetLinkInfoInput {
  code: string;
  creatorToken: string;
}

export type GetLinkInfoResult =
  | {
      ok: true;
      link: {
        code: string;
        url: string;
        status: string;
        clicks: number;
        createdAt: string;
        expiresAt: string | null;
        hasPassword: boolean;
        lastClickedAt: string | null;
        failedPasswordAttempts?: number;
        tooManyPasswordAttempts?: boolean;
      };
    }
  | { ok: false; error: "not_found" | "unauthorized" | "rate_limited" };

export async function getLinkInfoService(
  input: GetLinkInfoInput,
  deps?: ServiceDeps,
): Promise<GetLinkInfoResult> {
  const db = await getAdminDb(deps);
  const req = await resolveRequest(deps);
  const rl = deps?.rateLimitFn ?? rateLimit;

  // Rate limit
  const ip = req ? getClientIp(req) : null;
  const ipHash = ip ? hashIp(ip) : "anonymous";
  const rlRes = await rl(
    `creator:${ipHash}`,
    LIMITS.creatorManage.windowSeconds,
    LIMITS.creatorManage.limit,
    { failClosed: true, db },
  );
  if (!rlRes.allowed) {
    return { ok: false, error: "rate_limited" };
  }

  const row = await db.shortLink.findUnique({
    where: { code: input.code },
  });

  if (!row) {
    return { ok: false, error: "not_found" };
  }

  if (!verifyCreatorToken(input.creatorToken, row.creatorTokenHash)) {
    return { ok: false, error: "unauthorized" };
  }

  let failedPasswordAttempts = 0;
  let tooManyPasswordAttempts = false;
  if (row.passwordHash) {
    const { failedCount, rateLimitedCount } = await countPasswordAttemptsSinceReset(
      db,
      input.code,
    );
    failedPasswordAttempts = failedCount;
    tooManyPasswordAttempts = rateLimitedCount > 0 || failedCount >= LIMITS.password.limit;
  }

  return {
    ok: true,
    link: {
      code: row.code,
      url: row.url,
      status: row.status,
      clicks: row.clicks,
      createdAt: toIsoOrNull(row.createdAt) ?? "",
      expiresAt: toIsoOrNull(row.expiresAt),
      hasPassword: Boolean(row.passwordHash),
      lastClickedAt: toIsoOrNull(row.lastClickedAt),
      failedPasswordAttempts,
      tooManyPasswordAttempts,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. updateLink & disableLink
// ---------------------------------------------------------------------------

export interface UpdateLinkInput {
  code: string;
  creatorToken: string;
  status?: "active" | "disabled";
  expiresAt?: string | null;
  password?: string | null;
}

export type UpdateLinkResult =
  | {
      ok: true;
      link: {
        code: string;
        status: string;
        expiresAt: string | null;
        hasPassword: boolean;
      };
    }
  | {
      ok: false;
      error:
        | "not_found"
        | "unauthorized"
        | "invalid_request"
        | "forbidden_status_transition"
        | "rate_limited";
    };

export async function updateLinkService(
  input: UpdateLinkInput,
  deps?: ServiceDeps,
): Promise<UpdateLinkResult> {
  const db = await getAdminDb(deps);
  const req = await resolveRequest(deps);
  const now = deps?.now ? deps.now() : new Date();
  const rl = deps?.rateLimitFn ?? rateLimit;

  // Rate limit
  const ip = req ? getClientIp(req) : null;
  const ipHash = ip ? hashIp(ip) : "anonymous";
  const rlRes = await rl(
    `creator:${ipHash}`,
    LIMITS.creatorManage.windowSeconds,
    LIMITS.creatorManage.limit,
    { failClosed: true, db },
  );
  if (!rlRes.allowed) {
    return { ok: false, error: "rate_limited" };
  }

  const row = await db.shortLink.findUnique({
    where: { code: input.code },
  });

  if (!row) {
    return { ok: false, error: "not_found" };
  }

  if (!verifyCreatorToken(input.creatorToken, row.creatorTokenHash)) {
    return { ok: false, error: "unauthorized" };
  }

  // Creator status transition rules
  if (input.status) {
    if (input.status !== "active" && input.status !== "disabled") {
      return { ok: false, error: "forbidden_status_transition" };
    }
    // Creator cannot re-activate or modify links that are blocked or pending_review
    if (row.status === "blocked" || row.status === "pending_review") {
      return { ok: false, error: "forbidden_status_transition" };
    }
  }

  interface ShortLinkUpdates {
    status?: "active" | "disabled";
    expiresAt?: Date | null;
    passwordHash?: string | null;
    updatedAt: Date;
  }

  const updates: ShortLinkUpdates = {
    updatedAt: now,
  };

  if (input.status) {
    updates.status = input.status;
  }

  if (input.expiresAt !== undefined) {
    if (input.expiresAt === null) {
      updates.expiresAt = null;
    } else {
      const expDate = new Date(input.expiresAt);
      if (isNaN(expDate.getTime()) || expDate <= now) {
        return { ok: false, error: "invalid_request" };
      }
      updates.expiresAt = expDate;
    }
  }

  if (input.password !== undefined) {
    if (input.password === null) {
      updates.passwordHash = null;
    } else {
      if (
        typeof input.password !== "string" ||
        input.password.length < 8 ||
        input.password.length > 100
      ) {
        return { ok: false, error: "invalid_request" };
      }
      updates.passwordHash = await hashPassword(input.password);
    }
  }

  try {
    await db.shortLink.update({
      where: { code: input.code },
      data: updates,
    });
  } catch {
    return { ok: false, error: "invalid_request" };
  }

  // Reset failed password attempts and lockouts whenever password is updated or removed.
  // Records an append-only `password.reset` marker so prior failures stop counting even if
  // audit_log DELETE is disallowed, and clears active `pw:<code>:*` rate-limit buckets.
  if (input.password !== undefined) {
    await recordAuditEvent(
      {
        actorType: "creator",
        eventType: "password.reset",
        linkId: input.code,
        requestId: getOrCreateRequestId(req),
        ipHash,
        level: "info",
        metadata: { removed: input.password === null },
      },
      db,
    );
    try {
      await db.rateLimit?.deleteMany?.({
        where: {
          key: { startsWith: `pw:${input.code}:` },
        },
      });
    } catch {
      // Best-effort reset
    }
  }

  return {
    ok: true,
    link: {
      code: row.code,
      status: updates.status ?? row.status,
      expiresAt:
        updates.expiresAt !== undefined
          ? toIsoOrNull(updates.expiresAt)
          : toIsoOrNull(row.expiresAt),
      hasPassword:
        updates.passwordHash !== undefined
          ? Boolean(updates.passwordHash)
          : Boolean(row.passwordHash),
    },
  };
}

export function disableLinkService(
  input: { code: string; creatorToken: string },
  deps?: ServiceDeps,
): Promise<UpdateLinkResult> {
  return updateLinkService({ ...input, status: "disabled" }, deps);
}

// ---------------------------------------------------------------------------
// 5. reportLink
// ---------------------------------------------------------------------------

export interface ReportLinkInput {
  code: string;
  reason: "phishing" | "malware" | "spam" | "illegal" | "other";
  details?: string;
}

export type ReportLinkResult =
  | { ok: true; alreadyReported?: boolean }
  | {
      ok: false;
      error: "link_not_found" | "unverified_client" | "rate_limited" | "server_error";
      retryAfter?: number;
    };

export async function reportLinkService(
  input: ReportLinkInput,
  deps?: ServiceDeps,
): Promise<ReportLinkResult> {
  const db = await getAdminDb(deps);
  const req = await resolveRequest(deps);
  const rl = deps?.rateLimitFn ?? rateLimit;
  const getIdentity = deps?.getIdentityFn ?? getReporterIdentity;

  if (!req) {
    return { ok: false, error: "unverified_client" };
  }

  const identity = getIdentity(req);
  if (identity.kind === "none") {
    return { ok: false, error: "unverified_client" };
  }

  let reporterHash: string;
  if (identity.kind === "ip") {
    const rlRes = await rl(
      `report_ip:${identity.hash}`,
      LIMITS.report.windowSeconds,
      LIMITS.report.limit,
      { failClosed: true, db },
    );
    if (!rlRes.allowed) {
      return { ok: false, error: "rate_limited", retryAfter: rlRes.retryAfter };
    }
    reporterHash = identity.hash;
  } else {
    // Session identity
    const rlRes = await rl(
      `report_session:${identity.sessionId}`,
      LIMITS.reportSession.windowSeconds,
      LIMITS.reportSession.limit,
      { failClosed: true, db },
    );
    if (!rlRes.allowed) {
      return { ok: false, error: "rate_limited", retryAfter: rlRes.retryAfter };
    }
    reporterHash = `unverified:${identity.sessionId}`;
  }

  const details = input.details ? input.details.slice(0, 1000) : null;

  try {
    const rows = (await db.$queryRaw`
      SELECT ok, already_reported, escalated
      FROM public.submit_link_report(
        ${input.code}::text,
        ${input.reason}::text,
        ${details}::text,
        ${reporterHash}::text
      )
    `) as Array<{ ok: boolean; already_reported: boolean; escalated: boolean }> | undefined;

    if (!rows || rows.length === 0) {
      return { ok: false, error: "server_error" };
    }

    const row = rows[0]!;
    if (!row.ok) {
      return { ok: false, error: "link_not_found" };
    }

    console.info(
      JSON.stringify({
        event: "report_filed",
        code: input.code,
        reason: input.reason,
        escalated: Boolean(row.escalated),
        is_unverified: reporterHash.startsWith("unverified:"),
      }),
    );

    return {
      ok: true,
      alreadyReported: Boolean(row.already_reported),
    };
  } catch {
    return { ok: false, error: "server_error" };
  }
}
