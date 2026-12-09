import "server-only";

import { createHmac, randomUUID } from "node:crypto";
import { getPrismaClient } from "@/lib/db/prisma.server";
import { verifyCronAuth } from "./blocklist-sync.server";

export type LogLevel = "info" | "warn" | "error";
export type AuditActorType = "anonymous" | "creator" | "admin" | "system" | "cron";

const DEV_FALLBACK_LOG_SALT = "dev_log_ip_salt_do_not_use_in_prod_min_32_chars";
const MAX_STRING_LEN = 500;
const MAX_METADATA_BYTES = 3800; // Strictly under DB pg_column_size(metadata) <= 4096

const SENSITIVE_KEY_PATTERNS = [
  "password",
  "pass",
  "secret",
  "token",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "service_role",
  "raw_ip",
  "client_ip",
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === "ip") return true;
  return SENSITIVE_KEY_PATTERNS.some((p) => lower.includes(p));
}

/**
 * Strips CR, LF, null bytes, and ASCII control characters to prevent log injection,
 * strips URL query strings and fragments, redacts Bearer tokens, and caps length.
 */
export function sanitizeLogString(input: string): string {
  // 1. Strip CR/LF/control chars
  // eslint-disable-next-line no-control-regex
  let cleaned = input.replace(/[\x00-\x1F\x7F]+/g, " ").trim();

  // 2. Redact Bearer tokens
  cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");

  // 3. Strip query strings and fragments from any embedded http(s) URLs
  cleaned = cleaned.replace(/https?:\/\/[^\s"'<>]+/gi, (rawUrl) => {
    try {
      const u = new URL(rawUrl);
      return `${u.protocol}//${u.host}${u.pathname}`;
    } catch {
      const qIdx = rawUrl.search(/[?#]/);
      return qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
    }
  });

  if (cleaned.length > MAX_STRING_LEN) {
    cleaned = cleaned.slice(0, MAX_STRING_LEN) + "…";
  }
  return cleaned;
}

/**
 * Recursively redacts sensitive keys and sanitizes string values.
 */
export function redactMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return sanitizeLogString(value);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactMetadata(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = sanitizeLogString(k).slice(0, 64);
      if (isSensitiveKey(safeKey)) {
        out[safeKey] = "[REDACTED]";
      } else {
        out[safeKey] = redactMetadata(v, depth + 1);
      }
    }
    return out;
  }
  return "[UNSUPPORTED]";
}

function capMetadataSize(obj: Record<string, unknown>): Record<string, unknown> {
  const serialized = JSON.stringify(obj);
  if (Buffer.byteLength(serialized, "utf8") <= MAX_METADATA_BYTES) {
    return obj;
  }
  return { truncated: true, summary: serialized.slice(0, 500) };
}

/**
 * Extracts a safe request_id from headers or generates a new UUID.
 */
export function getOrCreateRequestId(req?: Request): string {
  const candidate =
    req?.headers.get("x-request-id") ?? req?.headers.get("x-vercel-id") ?? "";
  const clean = candidate.trim();
  if (/^[A-Za-z0-9_.:-]{4,128}$/.test(clean)) {
    return clean;
  }
  return randomUUID();
}

/**
 * Computes HMAC-SHA256 of an IP address using LOG_IP_SALT (or IP_HASH_SALT).
 * Fails closed in production if neither salt is configured.
 */
export function hashLogIp(ip: string): string {
  const salt = process.env["LOG_IP_SALT"] || process.env["IP_HASH_SALT"];
  if (!salt) {
    if (process.env["NODE_ENV"] === "production") {
      throw new Error("Missing required LOG_IP_SALT or IP_HASH_SALT environment variable");
    }
    return createHmac("sha256", DEV_FALLBACK_LOG_SALT).update(ip).digest("hex");
  }
  return createHmac("sha256", salt).update(ip).digest("hex");
}

export function logSecurityEvent(
  level: LogLevel,
  eventType: string,
  fields?: Record<string, unknown>,
  requestId?: string,
): void {
  try {
    const safeFields = redactMetadata(fields ?? {}) as Record<string, unknown>;
    const payload = {
      ts: new Date().toISOString(),
      level,
      event: sanitizeLogString(eventType),
      request_id: requestId ?? randomUUID(),
      ...safeFields,
    };
    const line = JSON.stringify(payload);
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.info(line);
  } catch {
    // Logging must never throw
  }
}

export interface AuditEventInput {
  actorType: AuditActorType;
  actorIdHash?: string | null;
  eventType: string;
  linkId?: string | null;
  requestId?: string | null;
  ipHash?: string | null;
  metadata?: Record<string, unknown>;
  level?: LogLevel;
}

/**
 * Emits a structured redacted log AND appends an immutable row to public.audit_log.
 * Failures are swallowed so logging/auditing never breaks the request path.
 */
export async function recordAuditEvent(
  input: AuditEventInput,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any,
): Promise<void> {
  const requestId = input.requestId || randomUUID();
  const safeMeta = capMetadataSize(
    (redactMetadata(input.metadata ?? {}) as Record<string, unknown>) ?? {},
  );

  logSecurityEvent(
    input.level ?? "info",
    input.eventType,
    {
      actor_type: input.actorType,
      link_id: input.linkId ?? undefined,
      ...safeMeta,
    },
    requestId,
  );

  try {
    const client = db ?? getPrismaClient();
    await client.auditLog.create({
      data: {
        actorType: input.actorType,
        actorIdHash: input.actorIdHash ? sanitizeLogString(input.actorIdHash).slice(0, 128) : null,
        eventType: sanitizeLogString(input.eventType).slice(0, 100),
        linkId: input.linkId ? sanitizeLogString(input.linkId).slice(0, 40) : null,
        requestId: sanitizeLogString(requestId).slice(0, 128),
        ipHash: input.ipHash ? sanitizeLogString(input.ipHash).slice(0, 128) : null,
        metadata: safeMeta,
      },
    });
  } catch {
    // Never break request path or leak DB errors
  }
}

export interface RetentionCleanupResult {
  ok: boolean;
  rateLimitsDeleted: number;
  reportsPurged: number;
  syncRunsPurged: number;
  retentionDays: number;
}

/**
 * Purges expired rate-limit counters (batched) and aged resolved reports/sync runs
 * per retention policy. Note: public.audit_log is strictly append-only (enforced by DB trigger).
 */
export async function runRetentionCleanupService(opts?: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  retentionDays?: number;
  batchSize?: number;
}): Promise<RetentionCleanupResult> {
  const db = opts?.db ?? getPrismaClient();
  const retentionDays =
    opts?.retentionDays ??
    Math.max(7, parseInt(process.env["AUDIT_RETENTION_DAYS"] || "90", 10) || 90);
  const batchSize = opts?.batchSize ?? 1000;
  const cutoffDate = new Date(Date.now() - retentionDays * 86_400_000);

  let rateLimitsDeleted = 0;
  try {
    const rows = (await db.$queryRaw`
      SELECT public.cleanup_rate_limits_batch(${batchSize}::int, 2::int) AS deleted
    `) as Array<{ deleted: number | bigint }> | undefined;
    const deleted = Number(rows?.[0]?.deleted ?? 0);
    if (Number.isFinite(deleted)) rateLimitsDeleted = deleted;
  } catch {
    // Non-fatal
  }

  let reportsPurged = 0;
  try {
    const purged = await db.abuseReport.deleteMany({
      where: {
        status: { in: ["actioned", "rejected", "duplicate"] },
        createdAt: { lt: cutoffDate },
      },
    });
    if (typeof purged?.count === "number") reportsPurged = purged.count;
  } catch {
    // Non-fatal
  }

  let syncRunsPurged = 0;
  try {
    const purgedRuns = await db.blocklistSyncRun.deleteMany({
      where: {
        startedAt: { lt: cutoffDate },
      },
    });
    if (typeof purgedRuns?.count === "number") syncRunsPurged = purgedRuns.count;
  } catch {
    // Non-fatal
  }

  await recordAuditEvent(
    {
      actorType: "cron",
      eventType: "retention.cleanup",
      metadata: {
        retention_days: retentionDays,
        rate_limits_deleted: rateLimitsDeleted,
        reports_purged: reportsPurged,
        sync_runs_purged: syncRunsPurged,
      },
    },
    db,
  );

  return {
    ok: true,
    rateLimitsDeleted,
    reportsPurged,
    syncRunsPurged,
    retentionDays,
  };
}

export { verifyCronAuth };
