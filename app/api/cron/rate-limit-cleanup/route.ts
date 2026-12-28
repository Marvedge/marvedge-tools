import { getPrismaClient } from "@/lib/db/prisma.server";
import { recordAuditEvent, verifyCronAuth } from "@/lib/links/audit-log.server";

export interface RateLimitCleanupResult {
  ok: boolean;
  batches: number;
  totalDeleted: number;
  boundedStop: boolean;
  durationMs: number;
}

export async function runRateLimitCleanupService(opts?: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  batchSize?: number;
  retentionHours?: number;
  maxBatches?: number;
  maxRuntimeMs?: number;
}): Promise<RateLimitCleanupResult> {
  const db = opts?.db ?? getPrismaClient();
  const batchSize = opts?.batchSize ?? 1000;
  const retentionHours = opts?.retentionHours ?? 2;
  const maxBatches = opts?.maxBatches ?? 20;
  const maxRuntimeMs = opts?.maxRuntimeMs ?? 5000;

  const start = Date.now();
  let batches = 0;
  let totalDeleted = 0;
  let boundedStop = false;

  while (batches < maxBatches) {
    if (Date.now() - start >= maxRuntimeMs) {
      boundedStop = true;
      break;
    }

    let deleted = 0;
    try {
      const rows = (await db.$queryRaw`
        SELECT public.cleanup_rate_limits_batch(${batchSize}::int, ${retentionHours}::int) AS deleted
      `) as Array<{ deleted: number | bigint }> | undefined;
      deleted = Number(rows?.[0]?.deleted ?? 0);
    } catch {
      await recordAuditEvent(
        {
          actorType: "cron",
          eventType: "rate_limit.cleanup_failed",
          level: "error",
          metadata: { batches, total_deleted: totalDeleted },
        },
        db,
      );
      return {
        ok: false,
        batches,
        totalDeleted,
        boundedStop,
        durationMs: Date.now() - start,
      };
    }

    batches += 1;
    totalDeleted += deleted;

    if (deleted < batchSize) {
      break;
    }
  }

  if (batches >= maxBatches) {
    boundedStop = true;
  }

  const durationMs = Date.now() - start;
  await recordAuditEvent(
    {
      actorType: "cron",
      eventType: "rate_limit.cleanup",
      metadata: {
        batches,
        total_deleted: totalDeleted,
        bounded_stop: boundedStop,
        duration_ms: durationMs,
      },
    },
    db,
  );

  return {
    ok: true,
    batches,
    totalDeleted,
    boundedStop,
    durationMs,
  };
}

function cronJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function handleCleanup(request: Request): Promise<Response> {
  const auth = verifyCronAuth(request);
  if (!auth.ok) {
    return cronJson({ error: auth.message }, auth.status);
  }
  const result = await runRateLimitCleanupService();
  return cronJson(result, result.ok ? 200 : 500);
}

export async function GET(request: Request): Promise<Response> {
  return handleCleanup(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleCleanup(request);
}

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
    status: 405,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Allow: "GET, POST",
      "Cache-Control": "no-store",
    },
  });
}

export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
