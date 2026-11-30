import { getSupabaseAdmin } from "@/lib/supabase/admin";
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
  return getSupabaseAdmin();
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

  let query = db
    .from("link_reports")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (statusFilter) {
    query = query.eq("status", statusFilter);
  }

  const { data, count, error } = await query;
  if (error) {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to query reports" } },
      500,
    );
  }

  return jsonResponse({
    data: data ?? [],
    count: count ?? (data ? data.length : 0),
    limit,
    offset,
  });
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

  const { error } = await db
    .from("link_reports")
    .update({
      status,
    })
    .eq("id", reportId);

  if (error) {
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
  const { data: row } = await db.from("short_links").select("*").eq("code", code).maybeSingle();

  if (!row) {
    return jsonResponse({ error: { code: "not_found", message: "Short link not found" } }, 404);
  }

  // 2. Restore flow: active from pending_review or blocked
  if (newStatus === "active" && (row.status === "pending_review" || row.status === "blocked")) {
    try {
      await db.rpc("admin_restore_link", { p_code: code });
    } catch {
      // Fallback update if RPC is missing
      await db
        .from("short_links")
        .update({ status: "active", updated_at: now.toISOString() })
        .eq("code", code);
      await db
        .from("link_reports")
        .update({ status: "reviewed" })
        .eq("code", code)
        .eq("status", "open");
    }
  } else {
    // Normal status transition
    const { error: updateErr } = await db
      .from("short_links")
      .update({ status: newStatus, updated_at: now.toISOString() })
      .eq("code", code);

    if (updateErr) {
      return jsonResponse(
        { error: { code: "database_error", message: "Failed to update link status" } },
        500,
      );
    }
  }

  // 3. Blocked + addDomain: inserts target_host into blocked_domains with source 'admin'
  if (newStatus === "blocked" && addDomain && row.target_host) {
    try {
      await db.from("blocked_domains").insert({
        domain: row.target_host.toLowerCase().trim().replace(/\.+$/, ""),
        source: "admin",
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

  const { error } = await db.from("blocked_domains").insert({
    domain: normalized,
    source,
  });

  if (error && error.code !== "23505") {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to add blocked domain" } },
      500,
    );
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

  const { error } = await db.from("blocked_domains").delete().eq("domain", normalized);

  if (error) {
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
  const { data, error } = await db
    .from("blocked_domains")
    .select("*")
    .order("added_at", { ascending: false });

  if (error) {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to list blocked domains" } },
      500,
    );
  }

  return jsonResponse({ data: data ?? [] });
}

// ---------------------------------------------------------------------------
// 4. Report Detail & State-Machine Moderation / Takedown (T-00036)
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
  const { data: report, error } = await db
    .from("abuse_reports")
    .select(
      "id, link_id, reason, details, reporter_contact, reporter_ip_hash, status, resolution_note, created_at, resolved_at, resolved_by",
    )
    .eq("id", reportId)
    .maybeSingle();

  if (error) {
    return jsonResponse(
      { error: { code: "database_error", message: "Failed to fetch report" } },
      500,
    );
  }
  if (!report) {
    return jsonResponse({ error: { code: "not_found", message: "Report not found" } }, 404);
  }

  // Fetch safe link metadata (never return password_hash or creator_token_hash)
  const { data: linkRow } = await db
    .from("short_links")
    .select(
      "code, url, target_host, status, clicks, report_count, blocked_reason, blocked_at, created_at, expires_at",
    )
    .eq("code", report.link_id)
    .maybeSingle();

  const safeLink = linkRow
    ? {
        code: linkRow.code,
        url: linkRow.url,
        target_host: linkRow.target_host ?? null,
        status: linkRow.status,
        clicks: linkRow.clicks ?? 0,
        report_count: linkRow.report_count ?? 0,
        blocked_reason: linkRow.blocked_reason ?? null,
        blocked_at: linkRow.blocked_at ?? null,
        created_at: linkRow.created_at ?? null,
        expires_at: linkRow.expires_at ?? null,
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
  const nowIso = (deps?.now ? deps.now() : new Date()).toISOString();

  const { data: linkRow } = await db
    .from("short_links")
    .select("code, status, target_host")
    .eq("code", code)
    .maybeSingle();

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
    const { data: repRow } = await db
      .from("abuse_reports")
      .select("id, status")
      .eq("id", reportId)
      .maybeSingle();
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
    await db
      .from("abuse_reports")
      .update({
        status: "rejected",
        resolution_note: reason,
        resolved_at: nowIso,
        resolved_by: `admin:${auth.ipHash.slice(0, 12)}`,
      })
      .eq("id", reportId);

    return jsonResponse({ ok: true, idempotent: false, code, action, reportId });
  }

  const targetStatus =
    action === "disable_link"
      ? "disabled"
      : action === "block_link" || action === "block_domain"
        ? "blocked"
        : "active";

  // Idempotent check when link is already in the desired target state
  let idempotent = linkRow.status === targetStatus;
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

    const updatePayload: Record<string, unknown> = {
      status: targetStatus,
      updated_at: nowIso,
    };
    if (targetStatus === "blocked") {
      updatePayload.blocked_reason = reason;
      updatePayload.blocked_at = nowIso;
    } else if (targetStatus === "active") {
      updatePayload.blocked_reason = null;
      updatePayload.blocked_at = null;
    }

    const { error: updErr } = await db
      .from("short_links")
      .update(updatePayload)
      .eq("code", code);
    if (updErr) {
      return jsonResponse(
        { error: { code: "database_error", message: "Failed to update link status" } },
        500,
      );
    }
  }

  // block_domain: add to blocklist_entries (source=manual) + blocked_domains, and retroactively block all existing active/pending_review links to that host
  let retroactivelyBlocked = 0;
  if (action === "block_domain" && linkRow.target_host) {
    const host = normalizeDomain(linkRow.target_host);
    try {
      await db.from("blocked_domains").upsert({ domain: host, source: "manual" }, { onConflict: "domain" });
    } catch {
      // Non-fatal
    }
    try {
      await db.from("blocklist_entries").upsert(
        {
          entry_type: "domain_suffix",
          value_normalized: host,
          value_hash: computeUrlHash(host),
          source: "manual",
          category: "manual",
          severity: "high",
          active: true,
        },
        { onConflict: "entry_type,value_normalized,source" },
      );
    } catch {
      // Non-fatal
    }
    sharedBlocklistCache.invalidate();

    try {
      const { data: affected } = await db
        .from("short_links")
        .update({
          status: "blocked",
          blocked_reason: reason,
          blocked_at: nowIso,
          updated_at: nowIso,
        })
        .eq("target_host", host)
        .in("status", ["active", "pending_review"])
        .select("code");
      retroactivelyBlocked = Array.isArray(affected) ? affected.length : 0;
    } catch {
      // Non-fatal
    }
  }

  if (reportId) {
    try {
      await db
        .from("abuse_reports")
        .update({
          status: "actioned",
          resolution_note: reason,
          resolved_at: nowIso,
          resolved_by: `admin:${auth.ipHash.slice(0, 12)}`,
        })
        .eq("id", reportId);
    } catch {
      // Non-fatal
    }
  }

  // Record moderation_actions + audit_log (best-effort if mock DB omits them)
  try {
    await db.from("moderation_actions").insert({
      link_id: code,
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
      report_id: reportId ?? null,
    });
  } catch {
    // Non-fatal in minimal mocks
  }

  try {
    await db.from("audit_log").insert({
      actor_type: "admin",
      actor_id_hash: auth.ipHash,
      event_type: `moderation.${action}`,
      link_id: code,
      ip_hash: auth.ipHash,
      metadata: {
        from_status: linkRow.status,
        to_status: targetStatus,
        idempotent,
        retroactively_blocked: retroactivelyBlocked,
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
