import { getPrismaClient } from "@/lib/db/prisma.server";
/**
 * Server-side rate limiter backed by atomic PostgreSQL UPSERT on `public.rate_limits`.
 * DESIGN.md §6.3 & §10
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
}

export class RateLimitStorageError extends Error {
  public override readonly cause?: unknown;

  constructor(
    message = "Rate-limit storage operation failed.",
    options?: { cause?: unknown },
  ) {
    super(message);
    this.name = "RateLimitStorageError";
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export interface RateLimitOptions {
  /**
   * Whether to reject the request if the database rate limit call fails.
   * Recommended: true for create, password, report, and AI; false for resolve.
   */
  failClosed?: boolean;
  /**
   * When true, database/storage failures throw RateLimitStorageError instead of
   * returning `{ allowed: false }`, allowing callers like AI Gateway to return 503
   * instead of a misleading 429 rate-limit response.
   */
  throwOnStorageError?: boolean;
  /**
   * Optional Prisma-compatible client instance for unit testing and dependency injection.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
}

export const LIMITS = {
  createHour: { windowSeconds: 3600, limit: 10 },
  createMinute: { windowSeconds: 60, limit: 5 },
  resolve: { windowSeconds: 60, limit: 120 },
  password: { windowSeconds: 900, limit: 3 }, // 3 attempts per 15 min per code+ip
  passwordRequest: { windowSeconds: 3600, limit: 3 }, // 3 password requests per hour per code+ip
  report: { windowSeconds: 3600, limit: 5 }, // 5 reports per hour per verified IP
  reportSession: { windowSeconds: 3600, limit: 2 }, // 2 reports per hour per session
  creatorManage: { windowSeconds: 60, limit: 60 }, // 60 requests per minute per IP
  adminFailed: { windowSeconds: 900, limit: 10 }, // 10 failed auth attempts per 15 min per IP
} as const;

interface RateLimitRow {
  allowed: boolean;
  remaining: number;
  retry_after: number;
}

/**
 * Checks and records a rate limit hit atomically for a given key and fixed window.
 */
export async function rateLimit(
  key: string,
  windowSeconds: number,
  limit: number,
  opts?: RateLimitOptions,
): Promise<RateLimitResult> {
  const failClosed = opts?.failClosed ?? false;
  const throwOnStorageError = opts?.throwOnStorageError ?? false;
  const normalizedKey = typeof key === "string" ? key.trim() : "";
  const windowSec = Math.trunc(windowSeconds);
  const maxLimit = Math.trunc(limit);

  if (
    !normalizedKey ||
    !Number.isFinite(windowSec) ||
    windowSec <= 0 ||
    !Number.isFinite(maxLimit) ||
    maxLimit <= 0
  ) {
    if (failClosed) {
      return {
        allowed: false,
        remaining: 0,
        retryAfter: Number.isFinite(windowSec) && windowSec > 0 ? windowSec : 60,
      };
    }
    return { allowed: true, remaining: 1, retryAfter: 0 };
  }

  try {
    const db = opts?.db ?? getPrismaClient();

    if (typeof db?.$queryRaw === "function") {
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
          SELECT ${normalizedKey}::text, p.win_start, 1 FROM params p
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
      `) as RateLimitRow[] | undefined;

      if (!rows || rows.length === 0) {
        if (throwOnStorageError) {
          throw new RateLimitStorageError("Rate-limit query returned no rows.");
        }
        if (failClosed) {
          return { allowed: false, remaining: 0, retryAfter: windowSec };
        }
        return { allowed: true, remaining: 1, retryAfter: 0 };
      }

      const row = rows[0]!;
      const remainingNum = Number(row.remaining);
      const retryAfterNum = Number(row.retry_after);

      return {
        allowed: Boolean(row.allowed),
        remaining: Number.isFinite(remainingNum) ? remainingNum : 0,
        retryAfter: Number.isFinite(retryAfterNum) ? retryAfterNum : 0,
      };
    }

    if (typeof db?.rpc === "function") {
      const { data, error } = await db.rpc("rate_limit_hit", {
        p_key: normalizedKey,
        p_window_seconds: windowSec,
        p_limit: maxLimit,
      });

      if (error || !data || data.length === 0) {
        if (throwOnStorageError) {
          throw new RateLimitStorageError("Rate-limit RPC failed.", { cause: error });
        }
        if (failClosed) {
          return { allowed: false, remaining: 0, retryAfter: windowSec };
        }
        return { allowed: true, remaining: 1, retryAfter: 0 };
      }

      const row = data[0] as RateLimitRow;
      const remainingNum = Number(row.remaining ?? 0);
      const retryAfterNum = Number(row.retry_after ?? 0);
      return {
        allowed: Boolean(row.allowed),
        remaining: Number.isFinite(remainingNum) ? remainingNum : 0,
        retryAfter: Number.isFinite(retryAfterNum) ? retryAfterNum : 0,
      };
    }

    if (throwOnStorageError) {
      throw new RateLimitStorageError("No supported rate-limit database client configured.");
    }
    if (failClosed) {
      return { allowed: false, remaining: 0, retryAfter: windowSec };
    }
    return { allowed: true, remaining: 1, retryAfter: 0 };
  } catch (err) {
    if (throwOnStorageError) {
      if (err instanceof RateLimitStorageError) {
        throw err;
      }
      throw new RateLimitStorageError("Rate-limit storage check failed.", { cause: err });
    }
    void err;
    if (failClosed) {
      return { allowed: false, remaining: 0, retryAfter: windowSec };
    }
    return { allowed: true, remaining: 1, retryAfter: 0 };
  }
}
