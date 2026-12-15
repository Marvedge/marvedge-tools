import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { getClientIp } from "@/lib/links/ip.server";
import { getPrismaClient } from "@/lib/db/prisma.server";

export type VoiceoverRateLimitBackend =
  | "prisma_neon_pg"
  | "local_memory_dev_only"
  | "unavailable_fail_closed";

export const VOICEOVER_RATE_LIMITS = {
  perMinute: { windowSeconds: 60, limit: 10 },
  perHour: { windowSeconds: 3600, limit: 60 },
  defaultMaxConcurrentJobs: 2,
} as const;

export interface VoiceoverRateLimitDecision {
  allowed: boolean;
  httpStatus: 200 | 429 | 503;
  errorCode?: "RATE_LIMITED" | "SERVICE_UNAVAILABLE";
  remaining: number;
  retryAfterSeconds: number;
  backend: VoiceoverRateLimitBackend;
  reason?: string;
}

export interface VoiceoverRateLimitOptions {
  /** Optional Prisma-compatible DB client for unit testing or explicit injection. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  /** Optional custom clock for deterministic tests (epoch ms). */
  nowMs?: number;
  /** Override per-minute limit for tests. */
  minuteLimit?: number;
  /** Override per-hour limit for tests. */
  hourLimit?: number;
}

/**
 * Local-only fixed-window fallback used ONLY when explicitly running in
 * `development` or `test` (`NODE_ENV === "development" | "test"`) without
 * a database connection string (`DATABASE_URL`).
 *
 * Never enabled in `production` (fails closed with HTTP 503 instead).
 */
interface LocalWindowBucket {
  count: number;
  windowStartMs: number;
}

const localWindowBuckets = new Map<string, LocalWindowBucket>();
const MAX_LOCAL_BUCKETS = 2000;

function hitLocalMemoryWindow(
  key: string,
  windowSeconds: number,
  limit: number,
  nowMs: number
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const windowMs = windowSeconds * 1000;
  const alignedStart = Math.floor(nowMs / windowMs) * windowMs;
  const existing = localWindowBuckets.get(key);

  if (!existing || existing.windowStartMs !== alignedStart) {
    if (localWindowBuckets.size >= MAX_LOCAL_BUCKETS) {
      // Prune expired buckets to bound memory
      for (const [bucketKey, bucket] of localWindowBuckets.entries()) {
        if (nowMs - bucket.windowStartMs >= windowMs) {
          localWindowBuckets.delete(bucketKey);
        }
      }
      if (localWindowBuckets.size >= MAX_LOCAL_BUCKETS) {
        const firstKey = localWindowBuckets.keys().next().value;
        if (firstKey !== undefined) {
          localWindowBuckets.delete(firstKey);
        }
      }
    }
    localWindowBuckets.set(key, { count: 1, windowStartMs: alignedStart });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: 0,
    };
  }

  if (existing.count >= limit) {
    const elapsedSeconds = Math.floor((nowMs - alignedStart) / 1000);
    const retryAfterSeconds = Math.max(1, windowSeconds - elapsedSeconds);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds: 0,
  };
}

function isLocalFallbackEnvironment(): boolean {
  const env = process.env["NODE_ENV"];
  return env === "development" || env === "test";
}

function isDatabaseConfigured(opts?: VoiceoverRateLimitOptions): boolean {
  if (opts?.db) {
    return true;
  }
  return Boolean(process.env["DATABASE_URL"]?.trim());
}

function extractValidIpCandidate(rawHeader: string | null): string | null {
  if (!rawHeader) return null;
  const candidate = rawHeader.split(",")[0]?.trim();
  if (!candidate) return null;
  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * Resolves a verified client IP for voiceover rate limiting:
 * 1. Preserves shared `getClientIp(req)` (`x-nf-client-connection-ip` always; `x-forwarded-for` in non-prod only).
 * 2. On Vercel deployments (`VERCEL === "1"`), extracts `x-vercel-forwarded-for`
 *    (which Vercel's edge overwrites cleanly and ignores when not running on Vercel).
 * 3. Never uses `User-Agent` or an anonymous shared production bucket.
 */
export function resolveVoiceoverClientIp(request: Request): string | null {
  const sharedIp = getClientIp(request);
  if (sharedIp && isIP(sharedIp) !== 0) {
    return sharedIp;
  }

  if (process.env["VERCEL"] === "1") {
    const vercelIp = extractValidIpCandidate(
      request.headers.get("x-vercel-forwarded-for")
    );
    if (vercelIp) {
      return vercelIp;
    }
  }

  return null;
}

function resolveClientIdentityKey(
  request: Request
): { ok: true; key: string } | { ok: false; reason: string } {
  const ip = resolveVoiceoverClientIp(request);
  const isLocalEnv = isLocalFallbackEnvironment();

  if (!ip) {
    if (!isLocalEnv) {
      return {
        ok: false,
        reason:
          "Unable to establish verified client identity for voiceover rate limiting.",
      };
    }
    const devSalt =
      process.env["IP_HASH_SALT"]?.trim() ||
      "marvedge-voiceover-local-dev-salt-v1";
    return {
      ok: true,
      key: createHash("sha256")
        .update(`${devSalt}:local-dev-loopback`)
        .digest("hex"),
    };
  }

  const configuredSalt = process.env["IP_HASH_SALT"]?.trim();
  if (!configuredSalt && !isLocalEnv) {
    return {
      ok: false,
      reason: "Voiceover rate-limit configuration is incomplete.",
    };
  }

  const salt = configuredSalt || "marvedge-voiceover-local-dev-salt-v1";
  return {
    ok: true,
    key: createHash("sha256").update(`${salt}:ip:${ip}`).digest("hex"),
  };
}

type PrismaRateLimitRow = {
  allowed?: unknown;
  remaining?: unknown;
  retry_after?: unknown;
};

type PrismaRateLimitHitResult =
  | { kind: "ok"; allowed: boolean; remaining: number; retryAfter: number }
  | { kind: "infra_error" };

async function hitPrismaWindow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  key: string,
  windowSeconds: number,
  limit: number
): Promise<PrismaRateLimitHitResult> {
  if (typeof db?.$queryRaw !== "function") {
    return { kind: "infra_error" };
  }

  try {
    const windowSec = Math.trunc(windowSeconds);
    const maxLimit = Math.trunc(limit);
    const rows = (await db.$queryRaw`
      WITH params AS (
        SELECT
          to_timestamp(
            (floor(EXTRACT(EPOCH FROM now()))::bigint / ${windowSec}::int) * ${windowSec}::int
          ) AS win_start,
          now() AS current_ts
      ),
      hit AS (
        INSERT INTO public.rate_limits (key, window_start, count)
        SELECT ${key}::text, p.win_start, 1 FROM params p
        ON CONFLICT (key, window_start)
        DO UPDATE SET count = public.rate_limits.count + 1
        RETURNING count, window_start
      )
      SELECT
        (h.count <= ${maxLimit}::int) AS allowed,
        GREATEST(0, ${maxLimit}::int - h.count)::int AS remaining,
        CASE
          WHEN h.count > ${maxLimit}::int
            THEN GREATEST(1, ${windowSec}::int - EXTRACT(EPOCH FROM (p.current_ts - h.window_start))::int)::int
          ELSE 0::int
        END AS retry_after
      FROM hit h CROSS JOIN params p
    `) as PrismaRateLimitRow[] | undefined;

    if (!Array.isArray(rows) || rows.length === 0) {
      return { kind: "infra_error" };
    }

    const row = rows[0];
    if (
      typeof row !== "object" ||
      row === null ||
      typeof row.allowed !== "boolean"
    ) {
      return { kind: "infra_error" };
    }

    const remainingNum = Number(row.remaining);
    const retryAfterNum = Number(row.retry_after);

    return {
      kind: "ok",
      allowed: row.allowed,
      remaining: Number.isFinite(remainingNum) ? Math.max(0, remainingNum) : 0,
      retryAfter: Number.isFinite(retryAfterNum)
        ? Math.max(1, retryAfterNum)
        : windowSeconds,
    };
  } catch {
    return { kind: "infra_error" };
  }
}

/**
 * Checks per-minute and per-hour rate limits for POST /api/voiceover/generate.
 * Uses Neon PostgreSQL atomic UPSERT on `public.rate_limits` via Prisma in staging/production
 * (failing closed with HTTP 503 if unconfigured, missing trusted client IP, or on DB error),
 * and permits local in-memory fallback strictly in `development` and `test`.
 */
export async function checkVoiceoverRateLimit(
  request: Request,
  opts?: VoiceoverRateLimitOptions
): Promise<VoiceoverRateLimitDecision> {
  const isLocalEnv = isLocalFallbackEnvironment();
  const hasDatabase = isDatabaseConfigured(opts);

  if (!hasDatabase && !isLocalEnv) {
    return {
      allowed: false,
      httpStatus: 503,
      errorCode: "SERVICE_UNAVAILABLE",
      remaining: 0,
      retryAfterSeconds: 30,
      backend: "unavailable_fail_closed",
      reason:
        "Voiceover rate-limit service is temporarily unavailable. Please retry shortly.",
    };
  }

  const identity = resolveClientIdentityKey(request);
  if (!identity.ok) {
    return {
      allowed: false,
      httpStatus: 503,
      errorCode: "SERVICE_UNAVAILABLE",
      remaining: 0,
      retryAfterSeconds: 30,
      backend: "unavailable_fail_closed",
      reason: identity.reason,
    };
  }

  const minuteLimit =
    opts?.minuteLimit ?? VOICEOVER_RATE_LIMITS.perMinute.limit;
  const hourLimit = opts?.hourLimit ?? VOICEOVER_RATE_LIMITS.perHour.limit;

  const minuteKey = `voiceover:min:${identity.key}`;
  const hourKey = `voiceover:hr:${identity.key}`;

  if (hasDatabase) {
    let db: unknown;
    try {
      db = opts?.db ?? getPrismaClient();
    } catch {
      return {
        allowed: false,
        httpStatus: 503,
        errorCode: "SERVICE_UNAVAILABLE",
        remaining: 0,
        retryAfterSeconds: 30,
        backend: "unavailable_fail_closed",
        reason:
          "Voiceover rate-limit service is temporarily unavailable. Please retry shortly.",
      };
    }

    const minuteResult = await hitPrismaWindow(
      db,
      minuteKey,
      VOICEOVER_RATE_LIMITS.perMinute.windowSeconds,
      minuteLimit
    );

    if (minuteResult.kind === "infra_error") {
      return {
        allowed: false,
        httpStatus: 503,
        errorCode: "SERVICE_UNAVAILABLE",
        remaining: 0,
        retryAfterSeconds: 30,
        backend: "unavailable_fail_closed",
        reason:
          "Voiceover rate-limit service is temporarily unavailable. Please retry shortly.",
      };
    }

    if (!minuteResult.allowed) {
      return {
        allowed: false,
        httpStatus: 429,
        errorCode: "RATE_LIMITED",
        remaining: 0,
        retryAfterSeconds: minuteResult.retryAfter,
        backend: "prisma_neon_pg",
        reason: `Per-minute voiceover generation limit (${minuteLimit} requests/min) exceeded.`,
      };
    }

    const hourResult = await hitPrismaWindow(
      db,
      hourKey,
      VOICEOVER_RATE_LIMITS.perHour.windowSeconds,
      hourLimit
    );

    if (hourResult.kind === "infra_error") {
      return {
        allowed: false,
        httpStatus: 503,
        errorCode: "SERVICE_UNAVAILABLE",
        remaining: 0,
        retryAfterSeconds: 30,
        backend: "unavailable_fail_closed",
        reason:
          "Voiceover rate-limit service is temporarily unavailable. Please retry shortly.",
      };
    }

    if (!hourResult.allowed) {
      return {
        allowed: false,
        httpStatus: 429,
        errorCode: "RATE_LIMITED",
        remaining: 0,
        retryAfterSeconds: hourResult.retryAfter,
        backend: "prisma_neon_pg",
        reason: `Per-hour voiceover generation limit (${hourLimit} requests/hour) exceeded.`,
      };
    }

    return {
      allowed: true,
      httpStatus: 200,
      remaining: Math.min(minuteResult.remaining, hourResult.remaining),
      retryAfterSeconds: 0,
      backend: "prisma_neon_pg",
    };
  }

  const nowMs = opts?.nowMs ?? Date.now();
  const localMin = hitLocalMemoryWindow(
    minuteKey,
    VOICEOVER_RATE_LIMITS.perMinute.windowSeconds,
    minuteLimit,
    nowMs
  );
  if (!localMin.allowed) {
    return {
      allowed: false,
      httpStatus: 429,
      errorCode: "RATE_LIMITED",
      remaining: 0,
      retryAfterSeconds: localMin.retryAfterSeconds,
      backend: "local_memory_dev_only",
      reason: `Per-minute voiceover generation limit (${minuteLimit} requests/min) exceeded.`,
    };
  }

  const localHour = hitLocalMemoryWindow(
    hourKey,
    VOICEOVER_RATE_LIMITS.perHour.windowSeconds,
    hourLimit,
    nowMs
  );
  if (!localHour.allowed) {
    return {
      allowed: false,
      httpStatus: 429,
      errorCode: "RATE_LIMITED",
      remaining: 0,
      retryAfterSeconds: localHour.retryAfterSeconds,
      backend: "local_memory_dev_only",
      reason: `Per-hour voiceover generation limit (${hourLimit} requests/hour) exceeded.`,
    };
  }

  return {
    allowed: true,
    httpStatus: 200,
    remaining: Math.min(localMin.remaining, localHour.remaining),
    retryAfterSeconds: 0,
    backend: "local_memory_dev_only",
  };
}

/**
 * Per-process concurrency limiter protecting local CPU inference (Piper ONNX)
 * from concurrent saturation. Always call `release()` in a `finally` block.
 */
let activeVoiceoverJobs = 0;

export function getMaxConcurrentVoiceoverJobs(): number {
  const raw = process.env["VOICEOVER_MAX_CONCURRENT_JOBS"];
  if (!raw) {
    return VOICEOVER_RATE_LIMITS.defaultMaxConcurrentJobs;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 16) {
    return VOICEOVER_RATE_LIMITS.defaultMaxConcurrentJobs;
  }
  return parsed;
}

export function getActiveVoiceoverJobCount(): number {
  return activeVoiceoverJobs;
}

export function acquireVoiceoverConcurrencySlot(
  maxConcurrent: number = getMaxConcurrentVoiceoverJobs()
): { acquired: true; release: () => void } | { acquired: false; retryAfterSeconds: number } {
  if (activeVoiceoverJobs >= maxConcurrent) {
    return {
      acquired: false,
      retryAfterSeconds: 5,
    };
  }

  activeVoiceoverJobs += 1;
  let released = false;

  return {
    acquired: true,
    release: () => {
      if (!released) {
        released = true;
        activeVoiceoverJobs = Math.max(0, activeVoiceoverJobs - 1);
      }
    },
  };
}

/** Test-only reset helper for deterministic unit tests. */
export function resetLocalVoiceoverRateLimitsForTests(): void {
  localWindowBuckets.clear();
  activeVoiceoverJobs = 0;
}
