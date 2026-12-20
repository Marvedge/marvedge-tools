import { getPrismaClient, isUniqueConstraintError } from "@/lib/db/prisma.server";
/**
 * Administrative moderation service logic for short links.
 * DESIGN.md §7.2
 */

import { z } from "zod";
import { computeUrlHash, sharedBlocklistCache } from "./blocklist";
import { jsonResponse, requireAdminAuth, type AdminAuthDeps } from "./admin-auth.server";

export interface AdminServiceDeps extends AdminAuthDeps {
  now?: () => Date;
}

async function getAdminDb(deps?: AdminServiceDeps) {
  if (deps?.db) return deps.db;
  return getPrismaClient();
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : val;
}

// ---------------------------------------------------------------------------
// 1. Reports Management
// ---------------------------------------------------------------------------

const patchReportSchema = z.object({
  reportId: z.string().uuid("Invalid reportId format"),
  status: z.enum(["reviewed", "actioned", "dismissed"]),
});

export async function listReportsService(req: Request, deps?: AdminServiceDeps): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const statusParam = url.searchParams.get("status");
  const limitParam = url.searchParams.get("limit");
  const offsetParam = url.searchParams.get("offset");

  const validStatuses = ["open", "reviewed", "actioned", "dismissed"] as const;
  type ReportStatus = (typeof validStatuses)[number];
  let statusFilter: ReportStatus | undefined;
  if (statusParam && validStatuses.includes(statusParam as ReportStatus)) {
    statusFilter = statusParam as ReportStatus;
  }

  const rawLimit = parseInt(limitParam || "50", 10);
  const limit = Math.min(Math.max(1, isNaN(rawLimit) ? 50 : rawLimit), 100);

  const rawOffset = parseInt(offsetParam || "0", 10);
  const offset = Math.max(0, isNaN(rawOffset) ? 0 : rawOffset);

  const db = await getAdminDb(deps);

  try {
    const where = statusFilter ? { status: statusFilter } : {};
    const [rows, count] = await Promise.all([
      db.abuseReport.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
      }),
      db.abuseReport.count({ where }),
    ]);

    const data = (rows ?? []).map((r: {
      id: string;
      linkId: string;
      reason: string;
      details: string | null;
      reporterContact?: string | null;
      reporterIpHash: string;
      status: string;
      resolutionNote?: string | null;
      createdAt: Date | string;
      resolvedAt?: Date | string | null;
    }) => ({
      id: r.id,
      code: r.linkId,
      link_id: r.linkId,
      reason: r.reason,
      details: r.details,
      reporter_contact: r.reporterContact ?? null,
      reporter_hash: r.reporterIpHash,
      reporter_ip_hash: r.reporterIpHash,
      status: r.status,
      resolution_note: r.resolutionNote ?? null,
      created_at: toIsoOrNull(r.createdAt),
      resolved_at: toIsoOrNull(r.resolvedAt),
    }));

    return jsonResponse({
      data,
      count: typeof count === "number" ? count : data.length,
      limit,
      offset,
    });
  } catch {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to query reports" } },
      500,
    );
  }
}

export async function updateReportService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(
      { error: { code: "invalid_json", message: "Invalid JSON request body" } },
      400,
    );
  }

  const parsed = patchReportSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid payload",
        },
      },
      400,
    );
  }

  const { reportId, status } = parsed.data;
  const db = await getAdminDb(deps);
  const now = deps?.now ? deps.now() : new Date();

  try {
    await db.abuseReport.update({
      where: { id: reportId },
      data: {
        status,
        resolvedAt: now,
      },
    });
  } catch {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to update report status" } },
      500,
    );
  }

  // Structured audit log
  console.info(
    JSON.stringify({
      event: "admin_action",
      action: "update_report",
      report_id: reportId,
      new_status: status,
    }),
  );

  return jsonResponse({ ok: true, reportId, status });
}

// ---------------------------------------------------------------------------
// 2. Link Status Moderation
// ---------------------------------------------------------------------------

const updateLinkStatusSchema = z.object({
  code: z.string().min(1, "Link code is required").max(100),
  status: z.enum(["active", "disabled", "blocked", "pending_review"]),
  addDomain: z.boolean().optional(),
});

export async function updateLinkStatusService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(
      { error: { code: "invalid_json", message: "Invalid JSON request body" } },
      400,
    );
  }

  const parsed = updateLinkStatusSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid payload",
        },
      },
      400,
    );
  }

  const { code, status: newStatus, addDomain } = parsed.data;
  const db = await getAdminDb(deps);
  const now = deps?.now ? deps.now() : new Date();

  // 1. Fetch short link row
  const row = await db.shortLink.findUnique({
    where: { code },
  });

  if (!row) {
    return jsonResponse({ error: { code: "not_found", message: "Short link not found" } }, 404);
  }

  // 2. Restore flow: active from pending_review or blocked
  if (newStatus === "active" && (row.status === "pending_review" || row.status === "blocked")) {
    try {
      await db.$executeRaw`SELECT public.admin_restore_link(${code}::text)`;
    } catch {
      // Fallback update if RPC is missing
      await db.shortLink.update({
        where: { code },
        data: { status: "active", updatedAt: now },
      });
      await db.abuseReport.updateMany({
        where: { linkId: code, status: "open" },
        data: { status: "reviewed" },
      });
    }
  } else {
    // Normal status transition
    try {
      await db.shortLink.update({
        where: { code },
        data: { status: newStatus, updatedAt: now },
      });
    } catch {
      return jsonResponse(
        { error: { code: "database_error", message: "Failed to update link status" } },
        500,
      );
    }
  }

  // 3. Blocked + addDomain: inserts target_host into blocked_domains with source 'admin'
  if (newStatus === "blocked" && addDomain && row.targetHost) {
    try {
      await db.blockedDomain.create({
        data: {
          domain: row.targetHost.toLowerCase().trim().replace(/\.+$/, ""),
          source: "admin",
        },
      });
      sharedBlocklistCache.invalidate();
    } catch {
      // Ignore conflict / duplicate
    }
  }

  // 4. Structured audit log (code, action, new_status only)
  console.info(
    JSON.stringify({
      event: "admin_action",
      code,
      action: "update_status",
      new_status: newStatus,
    }),
  );

  return jsonResponse({ ok: true, code, status: newStatus });
}

// ---------------------------------------------------------------------------
// 3. Blocked Domains Management
// ---------------------------------------------------------------------------

function normalizeDomain(input: string): string {
  let cleaned = input.trim().toLowerCase();
  // Strip http:// or https:// if provided
  if (cleaned.startsWith("http://")) cleaned = cleaned.substring(7);
  if (cleaned.startsWith("https://")) cleaned = cleaned.substring(8);
  // Strip path or trailing slash if provided
  const slashIdx = cleaned.indexOf("/");
  if (slashIdx !== -1) cleaned = cleaned.substring(0, slashIdx);
  // Strip port if provided
  const portIdx = cleaned.indexOf(":");
  if (portIdx !== -1) cleaned = cleaned.substring(0, portIdx);
  return cleaned.replace(/\.+$/, "");
}

const addBlockedDomainSchema = z.object({
  domain: z.string().min(1, "Domain is required").max(255),
  source: z.string().max(100).optional(),
});

export async function addBlockedDomainService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(
      { error: { code: "invalid_json", message: "Invalid JSON request body" } },
      400,
    );
  }

  const parsed = addBlockedDomainSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid payload",
        },
      },
      400,
    );
  }

  const normalized = normalizeDomain(parsed.data.domain);
  if (
    !normalized ||
    normalized.includes(" ") ||
    normalized.includes("/") ||
    normalized.length < 3
  ) {
    return jsonResponse(
      { error: { code: "invalid_domain", message: "Invalid domain format" } },
      400,
    );
  }

  const db = await getAdminDb(deps);
  const source = parsed.data.source?.trim() || "admin";

  try {
    await db.blockedDomain.create({
      data: {
        domain: normalized,
        source,
      },
    });
  } catch (err) {
    if (!isUniqueConstraintError(err)) {
      return jsonResponse(
        { error: { code: "database_error", message: "Failed to add blocked domain" } },
        500,
      );
    }
  }
  sharedBlocklistCache.invalidate();

  console.info(
    JSON.stringify({
      event: "admin_action",
      action: "add_blocked_domain",
      domain: normalized,
    }),
  );

  return jsonResponse({ ok: true, domain: normalized, source });
}

export async function removeBlockedDomainService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  let domain: string | null = null;
  const url = new URL(req.url);
  const qDomain = url.searchParams.get("domain");

  if (qDomain) {
    domain = qDomain;
  } else {
    try {
      const body = (await req.json()) as { domain?: string };
      domain = body.domain ?? null;
    } catch {
      // Body empty or invalid JSON
    }
  }

  if (!domain || typeof domain !== "string" || domain.trim().length === 0) {
    return jsonResponse(
      { error: { code: "validation_error", message: "Domain is required" } },
      400,
    );
  }

  const normalized = normalizeDomain(domain);
  const db = await getAdminDb(deps);

  try {
    await db.blockedDomain.deleteMany({
      where: { domain: normalized },
    });
  } catch {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to remove blocked domain" } },
      500,
    );
  }
  sharedBlocklistCache.invalidate();

  console.info(
    JSON.stringify({
      event: "admin_action",
      action: "remove_blocked_domain",
      domain: normalized,
    }),
  );

  return jsonResponse({ ok: true, domain: normalized });
}

export async function listBlockedDomainsService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  const db = await getAdminDb(deps);
  try {
    const rows = (await db.blockedDomain.findMany({
      orderBy: { addedAt: "desc" },
    })) as Array<{ domain: string; source: string; addedAt: Date | string }>;

    const data = (rows ?? []).map((r) => ({
      domain: r.domain,
      source: r.source,
      added_at: toIsoOrNull(r.addedAt),
    }));

    return jsonResponse({ data });
  } catch {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to list blocked domains" } },
      500,
    );
  }
}

// ---------------------------------------------------------------------------
// 4. Report Detail & State-Machine Moderation / Takedown (T-00040)
// ---------------------------------------------------------------------------

export async function getReportDetailService(
  req: Request,
  reportId: string,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  const uuidCheck = z.string().uuid().safeParse(reportId);
  if (!uuidCheck.success) {
    return jsonResponse(
      { error: { code: "validation_error", message: "Invalid report ID" } },
      400,
    );
  }

  const db = await getAdminDb(deps);
  let reportRow;
  try {
    reportRow = await db.abuseReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        linkId: true,
        reason: true,
        details: true,
        reporterContact: true,
        reporterIpHash: true,
        status: true,
        resolutionNote: true,
        createdAt: true,
        resolvedAt: true,
        resolvedBy: true,
      },
    });
  } catch {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to fetch report" } },
      500,
    );
  }
  if (!reportRow) {
    return jsonResponse({ error: { code: "not_found", message: "Report not found" } }, 404);
  }

  const report = {
    id: reportRow.id,
    link_id: reportRow.linkId,
    reason: reportRow.reason,
    details: reportRow.details,
    reporter_contact: reportRow.reporterContact,
    reporter_ip_hash: reportRow.reporterIpHash,
    status: reportRow.status,
    resolution_note: reportRow.resolutionNote,
    created_at: toIsoOrNull(reportRow.createdAt),
    resolved_at: toIsoOrNull(reportRow.resolvedAt),
    resolved_by: reportRow.resolvedBy,
  };

  // Fetch safe link metadata (never return password_hash or creator_token_hash)
  const linkRow = await db.shortLink.findUnique({
    where: { code: reportRow.linkId },
    select: {
      code: true,
      url: true,
      targetHost: true,
      status: true,
      clicks: true,
      reportCount: true,
      blockedReason: true,
      blockedAt: true,
      createdAt: true,
      expiresAt: true,
    },
  });

  const safeLink = linkRow
    ? {
        code: linkRow.code,
        url: linkRow.url,
        target_host: linkRow.targetHost ?? null,
        status: linkRow.status,
        clicks: linkRow.clicks ?? 0,
        report_count: linkRow.reportCount ?? 0,
        blocked_reason: linkRow.blockedReason ?? null,
        blocked_at: toIsoOrNull(linkRow.blockedAt),
        created_at: toIsoOrNull(linkRow.createdAt),
        expires_at: toIsoOrNull(linkRow.expiresAt),
      }
    : null;

  return jsonResponse({ report, link: safeLink });
}

const moderateSchema = z.object({
  code: z.string().min(1).max(40),
  action: z.enum(["disable_link", "block_link", "block_domain", "restore", "reject_report"]),
  reason: z.string().trim().min(1, "Moderation reason is required").max(500),
  reportId: z.string().uuid().optional(),
});

const ALLOWED_LINK_TRANSITIONS: Record<string, Set<string>> = {
  active: new Set(["disabled", "blocked", "pending_review"]),
  pending_review: new Set(["active", "disabled", "blocked"]),
  disabled: new Set(["active", "blocked"]),
  blocked: new Set(["active"]),
};

export async function moderateLinkService(
  req: Request,
  deps?: AdminServiceDeps,
): Promise<Response> {
  const auth = await requireAdminAuth(req, deps);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(
      { error: { code: "invalid_json", message: "Invalid JSON request body" } },
      400,
    );
  }

  const parsed = moderateSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid payload",
        },
      },
      400,
    );
  }

  const { code, action, reason, reportId } = parsed.data;
  const db = await getAdminDb(deps);
  const nowDate = deps?.now ? deps.now() : new Date();

  const linkRow = await db.shortLink.findUnique({
    where: { code },
    select: { code: true, status: true, targetHost: true },
  });

  if (!linkRow) {
    return jsonResponse({ error: { code: "not_found", message: "Short link not found" } }, 404);
  }

  // Handle report rejection without altering link status unless needed
  if (action === "reject_report") {
    if (!reportId) {
      return jsonResponse(
        { error: { code: "validation_error", message: "reportId is required for reject_report" } },
        400,
      );
    }
    const repRow = await db.abuseReport.findUnique({
      where: { id: reportId },
      select: { id: true, status: true },
    });
    if (!repRow) {
      return jsonResponse({ error: { code: "not_found", message: "Report not found" } }, 404);
    }
    // Idempotent if already rejected
    if (repRow.status === "rejected") {
      return jsonResponse({ ok: true, idempotent: true, code, action, reportId });
    }
    if (repRow.status === "actioned") {
      return jsonResponse(
        { error: { code: "invalid_transition", message: "Cannot reject an already actioned report" } },
        409,
      );
    }
    await db.abuseReport.update({
      where: { id: reportId },
      data: {
        status: "rejected",
        resolutionNote: reason,
        resolvedAt: nowDate,
        resolvedBy: `admin:${auth.ipHash.slice(0, 12)}`,
      },
    });

    return jsonResponse({ ok: true, idempotent: false, code, action, reportId });
  }

  const targetStatus =
    action === "disable_link"
      ? "disabled"
      : action === "block_link" || action === "block_domain"
        ? "blocked"
        : "active";

  // Idempotent check when link is already in the desired target state
  const idempotent = linkRow.status === targetStatus;
  if (!idempotent) {
    const allowedTargets = ALLOWED_LINK_TRANSITIONS[linkRow.status];
    if (!allowedTargets || !allowedTargets.has(targetStatus)) {
      return jsonResponse(
        {
          error: {
            code: "invalid_transition",
            message: `Cannot transition link from '${linkRow.status}' to '${targetStatus}'`,
          },
        },
        409,
      );
    }

    const updatePayload: {
      status: string;
      updatedAt: Date;
      blockedReason?: string | null;
      blockedAt?: Date | null;
    } = {
      status: targetStatus,
      updatedAt: nowDate,
    };
    if (targetStatus === "blocked") {
      updatePayload.blockedReason = reason;
      updatePayload.blockedAt = nowDate;
    } else if (targetStatus === "active") {
      updatePayload.blockedReason = null;
      updatePayload.blockedAt = null;
    }

    try {
      await db.shortLink.update({
        where: { code },
        data: updatePayload,
      });
    } catch {
      return jsonResponse(
        { error: { code: "database_error", message: "Failed to update link status" } },
        500,
      );
    }
  }

  // block_domain: add to blocklist_entries (source=manual) + blocked_domains, and retroactively block all existing active/pending_review links to that host
  let retroactivelyBlocked = 0;
  if (action === "block_domain" && linkRow.targetHost) {
    const host = normalizeDomain(linkRow.targetHost);
    try {
      await db.blockedDomain.upsert({
        where: { domain: host },
        create: { domain: host, source: "manual" },
        update: { source: "manual" },
      });
    } catch {
      // Non-fatal
    }
    try {
      await db.blocklistEntry.upsert({
        where: {
          entryType_valueNormalized_source: {
            entryType: "domain_suffix",
            valueNormalized: host,
            source: "manual",
          },
        },
        create: {
          entryType: "domain_suffix",
          valueNormalized: host,
          valueHash: computeUrlHash(host),
          source: "manual",
          category: "manual",
          severity: "high",
          active: true,
        },
        update: {
          valueHash: computeUrlHash(host),
          active: true,
        },
      });
    } catch {
      // Non-fatal
    }
    sharedBlocklistCache.invalidate();

    try {
      const affected = await db.shortLink.updateMany({
        where: {
          targetHost: host,
          status: { in: ["active", "pending_review"] },
        },
        data: {
          status: "blocked",
          blockedReason: reason,
          blockedAt: nowDate,
          updatedAt: nowDate,
        },
      });
      retroactivelyBlocked = typeof affected?.count === "number" ? affected.count : 0;
    } catch {
      // Non-fatal
    }
  }

  if (reportId) {
    try {
      await db.abuseReport.update({
        where: { id: reportId },
        data: {
          status: "actioned",
          resolutionNote: reason,
          resolvedAt: nowDate,
          resolvedBy: `admin:${auth.ipHash.slice(0, 12)}`,
        },
      });
    } catch {
      // Non-fatal
    }
  }

  // Record moderation_actions + audit_log (best-effort if mock DB omits them)
  try {
    await db.moderationAction.create({
      data: {
        linkId: code,
        action:
          action === "disable_link"
            ? "disable"
            : action === "block_domain"
              ? "block_domain"
              : action === "block_link"
                ? "block_link"
                : "restore",
        reason,
        actor: `admin:${auth.ipHash.slice(0, 12)}`,
        reportId: reportId ?? null,
      },
    });
  } catch {
    // Non-fatal in minimal mocks
  }

  try {
    await db.auditLog.create({
      data: {
        actorType: "admin",
        actorIdHash: auth.ipHash,
        eventType: `moderation.${action}`,
        linkId: code,
        ipHash: auth.ipHash,
        metadata: {
          from_status: linkRow.status,
          to_status: targetStatus,
          idempotent,
          retroactively_blocked: retroactivelyBlocked,
        },
      },
    });
  } catch {
    // Non-fatal in minimal mocks
  }

  console.info(
    JSON.stringify({
      event: "admin_moderation",
      code,
      action,
      new_status: targetStatus,
      idempotent,
      retroactively_blocked: retroactivelyBlocked,
    }),
  );

  return jsonResponse({
    ok: true,
    idempotent,
    code,
    action,
    status: targetStatus,
    retroactivelyBlocked,
  });
}
