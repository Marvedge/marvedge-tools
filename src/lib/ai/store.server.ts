import "server-only";

import { getPrismaClient } from "@/lib/db/prisma.server";
import {
  rateLimit,
  RateLimitStorageError,
  type RateLimitResult,
} from "@/lib/links/ratelimit.server";
import { AiGatewayError, sanitizeErrorMessage } from "./errors";
import { isProductionStrictSecurity } from "./identity.server";
import type { AiUsageLogRecord, BudgetReservation } from "./types";

export interface AiRateLimitConfig {
  visitorMinute: { windowSeconds: number; limit: number };
  visitorHour: { windowSeconds: number; limit: number };
  ipMinute: { windowSeconds: number; limit: number };
  ipHour: { windowSeconds: number; limit: number };
  cookielessIpMinute: { windowSeconds: number; limit: number };
}

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getAiRateLimits(): AiRateLimitConfig {
  return {
    visitorMinute: {
      windowSeconds: 60,
      limit: readPositiveIntEnv("AI_RATE_LIMIT_VISITOR_PER_MIN", 6),
    },
    visitorHour: {
      windowSeconds: 3600,
      limit: readPositiveIntEnv("AI_RATE_LIMIT_VISITOR_PER_HOUR", 30),
    },
    ipMinute: {
      windowSeconds: 60,
      limit: readPositiveIntEnv("AI_RATE_LIMIT_IP_PER_MIN", 12),
    },
    ipHour: {
      windowSeconds: 3600,
      limit: readPositiveIntEnv("AI_RATE_LIMIT_IP_PER_HOUR", 60),
    },
    cookielessIpMinute: {
      windowSeconds: 60,
      limit: readPositiveIntEnv("AI_RATE_LIMIT_COOKIELESS_PER_MIN", 3),
    },
  };
}

export interface SettlementResult {
  ok: boolean;
  duplicate?: boolean;
}

export interface BudgetSnapshot {
  spentMicrousd: number;
  reservedMicrousd: number;
  requestCount: number;
}

export interface AiAccountingStore {
  readonly kind: "postgres" | "memory";
  checkRateLimit(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult>;
  reserveBudget(
    day: string,
    reserveMicrousd: number,
    capMicrousd: number,
  ): Promise<BudgetReservation>;
  settleBudget(
    requestId: string,
    day: string,
    reservedMicrousd: number,
    actualMicrousd: number,
    incrementRequests?: boolean,
  ): Promise<SettlementResult>;
  logUsage(record: AiUsageLogRecord): Promise<{ ok: boolean }>;
  getBudgetSnapshot?(day: string): Promise<BudgetSnapshot | null>;
  claimSpendAlertOnce?(dedupeKey: string): Promise<boolean>;
  acquireAlertWebhookDelivery?(dedupeKey: string, maxAttempts?: number): Promise<boolean>;
  markAlertWebhookDelivered?(dedupeKey: string): Promise<void>;
}

const UTC_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALERT_WEBHOOK_DELIVERED_SENTINEL = 1_000_000;
const MAX_FALLBACK_WEBHOOK_KEYS = 256;
const fallbackWebhookAttemptedKeys = new Set<string>();

function recordFallbackWebhookAttempt(dedupeKey: string): boolean {
  if (fallbackWebhookAttemptedKeys.has(dedupeKey)) {
    return false;
  }
  if (fallbackWebhookAttemptedKeys.size >= MAX_FALLBACK_WEBHOOK_KEYS) {
    const oldest = fallbackWebhookAttemptedKeys.values().next().value;
    if (oldest !== undefined) fallbackWebhookAttemptedKeys.delete(oldest);
  }
  fallbackWebhookAttemptedKeys.add(dedupeKey);
  console.warn(
    JSON.stringify({
      event: "ai_spend_alert_webhook_db_fallback",
      key: dedupeKey,
    }),
  );
  return true;
}

/**
 * Computes a UTC window_start timestamp strictly past the active alert day (+2 days)
 * so hourly `cleanup_rate_limits_batch(..., 2)` never purges active UTC-day alert rows,
 * while still allowing bounded cleanup after the UTC day has closed.
 */
export function resolveAlertWindowStartIso(dedupeKey: string, now = new Date()): string {
  const prefixMatch = dedupeKey.match(/^(\d{4})-(\d{2})-(\d{2})(?::|$)/);
  if (prefixMatch) {
    const year = Number(prefixMatch[1]);
    const month = Number(prefixMatch[2]);
    const day = Number(prefixMatch[3]);
    const dt = new Date(Date.UTC(year, month - 1, day + 2, 0, 0, 0, 0));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString();
    }
  }
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2, 0, 0, 0, 0),
  ).toISOString();
}

/**
 * Prisma + Neon PostgreSQL persistent accounting store
 * (fail-closed on rate-limit & budget reservation errors).
 */
export function createPostgresAccountingStore(dbOverride?: unknown): AiAccountingStore {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getDb = (): any => dbOverride ?? getPrismaClient();

  return {
    kind: "postgres",

    async checkRateLimit(key: string, windowSeconds: number, limit: number) {
      try {
        const db = getDb();
        return await rateLimit(key, windowSeconds, limit, {
          failClosed: true,
          throwOnStorageError: true,
          db,
        });
      } catch (err) {
        if (err instanceof AiGatewayError) throw err;

        const rootErr =
          err instanceof RateLimitStorageError && err.cause !== undefined
            ? err.cause
            : err;
        const diagnostic = rootErr as {
          name?: string;
          code?: string;
          message?: string;
          meta?: unknown;
        };

        console.error(
          JSON.stringify({
            event: "ai_rate_limit_storage_error",
            bucket_prefix: key.split(":")[0] || "unknown",
            error_name: diagnostic?.name ?? "UnknownError",
            error_code: diagnostic?.code ?? null,
            error_message: sanitizeErrorMessage(
              diagnostic?.message ?? "No error message",
            ),
            error_meta: diagnostic?.meta ?? null,
          }),
        );

        throw new AiGatewayError(
          "misconfigured",
          "Rate-limit service temporarily unavailable. Please try again.",
          { status: 503, cause: err },
        );
      }
    },

    async reserveBudget(day: string, reserveMicrousd: number, capMicrousd: number) {
      if (!UTC_DAY_RE.test(day)) {
        throw new AiGatewayError("validation_error", "Invalid UTC day format for budget reservation.");
      }
      if (!Number.isInteger(reserveMicrousd) || reserveMicrousd <= 0) {
        throw new AiGatewayError("validation_error", "Budget reservation amount must be a positive integer.");
      }
      if (!Number.isInteger(capMicrousd) || capMicrousd < 0) {
        throw new AiGatewayError("misconfigured", "Invalid AI daily spend cap configuration.", {
          status: 503,
        });
      }

      try {
        const db = getDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return await db.$transaction(async (tx: any): Promise<BudgetReservation> => {
          await tx.$executeRaw`
            INSERT INTO public.ai_daily_budgets (day, spent_microusd, reserved_microusd, request_count)
            VALUES (${day}::date, 0, 0, 0)
            ON CONFLICT (day) DO NOTHING
          `;

          const rows = (await tx.$queryRaw`
            SELECT spent_microusd, reserved_microusd
            FROM public.ai_daily_budgets
            WHERE day = ${day}::date
            FOR UPDATE
          `) as Array<{ spent_microusd: bigint | number; reserved_microusd: bigint | number }>;

          if (!rows || rows.length === 0) {
            throw new Error("Missing daily budget row after initialization");
          }

          const spent = Number(rows[0]!.spent_microusd ?? 0);
          const reserved = Number(rows[0]!.reserved_microusd ?? 0);

          if (spent + reserved + reserveMicrousd > capMicrousd) {
            return {
              allowed: false,
              remainingMicrousd: Math.max(0, capMicrousd - (spent + reserved)),
              spentMicrousd: spent,
              reservedMicrousd: reserved,
            };
          }

          const updated = (await tx.$queryRaw`
            UPDATE public.ai_daily_budgets
            SET reserved_microusd = public.ai_daily_budgets.reserved_microusd + ${reserveMicrousd}::bigint,
                updated_at = now()
            WHERE day = ${day}::date
            RETURNING spent_microusd, reserved_microusd
          `) as Array<{ spent_microusd: bigint | number; reserved_microusd: bigint | number }>;

          const nextSpent = Number(updated[0]?.spent_microusd ?? spent);
          const nextReserved = Number(updated[0]?.reserved_microusd ?? reserved + reserveMicrousd);

          return {
            allowed: true,
            remainingMicrousd: Math.max(0, capMicrousd - (nextSpent + nextReserved)),
            spentMicrousd: nextSpent,
            reservedMicrousd: nextReserved,
          };
        });

        } catch (err) {
          if (err instanceof AiGatewayError) throw err;

          const diagnostic = err as {
            name?: string;
            code?: string;
            message?: string;
            meta?: unknown;
          };

          console.error(
            JSON.stringify({
              event: "ai_budget_reservation_error",
              error_name: diagnostic?.name ?? "UnknownError",
              error_code: diagnostic?.code ?? null,
              error_message: diagnostic?.message ?? "No error message",
              error_meta: diagnostic?.meta ?? null,
            }),
          );

          throw new AiGatewayError(
            "misconfigured",
            "Daily AI spend cap verification failed. Refusing request safely.",
            { status: 503, cause: err },
          );
        }

    },

    async settleBudget(
      requestId: string,
      day: string,
      reservedMicrousd: number,
      actualMicrousd: number,
      incrementRequests = true,
    ): Promise<SettlementResult> {
      if (
        !requestId.trim() ||
        !UTC_DAY_RE.test(day) ||
        !Number.isInteger(reservedMicrousd) ||
        reservedMicrousd < 0 ||
        !Number.isInteger(actualMicrousd) ||
        actualMicrousd < 0
      ) {
        console.error(
          JSON.stringify({
            event: "ai_budget_settle_error",
            request_id: requestId,
            day,
            reason: "invalid_settlement_arguments",
          }),
        );
        return { ok: false };
      }

      try {
        const db = getDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return await db.$transaction(async (tx: any): Promise<SettlementResult> => {
          const inserted = (await tx.$queryRaw`
            INSERT INTO public.ai_budget_settlements (request_id, day, reserved_microusd, actual_microusd)
            VALUES (${requestId}::text, ${day}::date, ${reservedMicrousd}::bigint, ${actualMicrousd}::bigint)
            ON CONFLICT (request_id) DO NOTHING
            RETURNING request_id
          `) as Array<{ request_id: string }>;

          if (!inserted || inserted.length === 0) {
            return { ok: true, duplicate: true };
          }

          await tx.$executeRaw`
            INSERT INTO public.ai_daily_budgets (day, spent_microusd, reserved_microusd, request_count)
            VALUES (${day}::date, 0, 0, 0)
            ON CONFLICT (day) DO NOTHING
          `;

          await tx.$queryRaw`
            SELECT day FROM public.ai_daily_budgets
            WHERE day = ${day}::date
            FOR UPDATE
          `;

          const inc = incrementRequests ? 1 : 0;
          await tx.$executeRaw`
            UPDATE public.ai_daily_budgets
            SET reserved_microusd = GREATEST(0, public.ai_daily_budgets.reserved_microusd - ${reservedMicrousd}::bigint),
                spent_microusd = public.ai_daily_budgets.spent_microusd + ${actualMicrousd}::bigint,
                request_count = public.ai_daily_budgets.request_count + ${inc}::int,
                updated_at = now()
            WHERE day = ${day}::date
          `;

          return { ok: true, duplicate: false };
        });
      } catch {
        console.error(
          JSON.stringify({
            event: "ai_budget_settle_error",
            request_id: requestId,
            day,
            reason: "transaction_exception",
          }),
        );
        return { ok: false };
      }
    },

    async logUsage(record: AiUsageLogRecord): Promise<{ ok: boolean }> {
      emitStructuredLog(record);
      try {
        const db = getDb();
        await db.aiUsageLog.create({
          data: {
            requestId: record.requestId,
            createdAt: new Date(record.timestamp),
            operation: record.operation,
            tool: record.tool,
            provider: record.provider,
            model: record.model,
            outcome: record.outcome,
            usageSource: record.usageSource,
            inputTokens: record.inputTokens ?? null,
            outputTokens: record.outputTokens ?? null,
            audioSeconds: record.audioSeconds ?? null,
            characterCount: record.characterCount ?? null,
            estimatedCostMicrousd: BigInt(record.estimatedCostMicrousd),
            costStatus: record.costStatus,
            durationMs: record.durationMs,
            visitorHash: record.visitorHash ?? null,
            ipHash: record.ipHash ?? null,
            isMock: record.isMock,
            errorCode: record.errorCode ?? null,
          },
        });
        return { ok: true };
      } catch {
        console.error(
          JSON.stringify({
            event: "ai_usage_log_persist_error",
            request_id: record.requestId,
            reason: "insert_exception",
          }),
        );
        return { ok: false };
      }
    },

    async getBudgetSnapshot(day: string): Promise<BudgetSnapshot | null> {
      if (!UTC_DAY_RE.test(day)) return null;
      try {
        const db = getDb();
        if (typeof db?.aiDailyBudget?.findUnique === "function") {
          const row = await db.aiDailyBudget.findUnique({
            where: { day: new Date(`${day}T00:00:00.000Z`) },
            select: { spentMicrousd: true, reservedMicrousd: true, requestCount: true },
          });
          if (!row) {
            return { spentMicrousd: 0, reservedMicrousd: 0, requestCount: 0 };
          }
          return {
            spentMicrousd: Number(row.spentMicrousd ?? 0),
            reservedMicrousd: Number(row.reservedMicrousd ?? 0),
            requestCount: Number(row.requestCount ?? 0),
          };
        }
        return null;
      } catch {
        return null;
      }
    },

    async claimSpendAlertOnce(dedupeKey: string): Promise<boolean> {
      const normalized = dedupeKey.trim();
      if (!normalized) return false;
      try {
        const db = getDb();
        if (typeof db?.$queryRaw === "function") {
          const alertWindow = resolveAlertWindowStartIso(normalized);
          const rows = (await db.$queryRaw`
            INSERT INTO public.rate_limits (key, window_start, count)
            VALUES (${`ai_alert:${normalized}`}::text, ${alertWindow}::timestamptz, 1)
            ON CONFLICT (key, window_start)
            DO UPDATE SET count = public.rate_limits.count + 1
            RETURNING count
          `) as Array<{ count: number | bigint }> | undefined;
          const count = Number(rows?.[0]?.count ?? 1);
          return count === 1;
        }
        return true;
      } catch {
        return true;
      }
    },

    async acquireAlertWebhookDelivery(dedupeKey: string, maxAttempts = 3): Promise<boolean> {
      const normalized = dedupeKey.trim();
      if (!normalized) return false;
      const boundedAttempts = Math.max(1, Math.min(10, Math.trunc(maxAttempts)));
      try {
        const db = getDb();
        if (typeof db?.$queryRaw === "function") {
          const alertWindow = resolveAlertWindowStartIso(normalized);
          const rows = (await db.$queryRaw`
            INSERT INTO public.rate_limits (key, window_start, count)
            VALUES (${`ai_alert_wh:${normalized}`}::text, ${alertWindow}::timestamptz, 1)
            ON CONFLICT (key, window_start)
            DO UPDATE SET count = public.rate_limits.count + 1
              WHERE public.rate_limits.count < ${boundedAttempts}::int
            RETURNING count
          `) as Array<{ count: number | bigint }> | undefined;
          return Boolean(rows && rows.length > 0 && Number(rows[0]!.count ?? 0) <= boundedAttempts);
        }
        return recordFallbackWebhookAttempt(normalized);
      } catch {
        return recordFallbackWebhookAttempt(normalized);
      }
    },

    async markAlertWebhookDelivered(dedupeKey: string): Promise<void> {
      const normalized = dedupeKey.trim();
      if (!normalized) return;
      fallbackWebhookAttemptedKeys.add(normalized);
      try {
        const db = getDb();
        if (typeof db?.$executeRaw === "function") {
          const alertWindow = resolveAlertWindowStartIso(normalized);
          await db.$executeRaw`
            INSERT INTO public.rate_limits (key, window_start, count)
            VALUES (${`ai_alert_wh:${normalized}`}::text, ${alertWindow}::timestamptz, ${ALERT_WEBHOOK_DELIVERED_SENTINEL}::int)
            ON CONFLICT (key, window_start)
            DO UPDATE SET count = GREATEST(public.rate_limits.count, ${ALERT_WEBHOOK_DELIVERED_SENTINEL}::int)
          `;
        }
      } catch {
        // Non-fatal persistence update
      }
    },
  };
}

/**
 * In-memory store strictly for local dev, unit tests, and mock-only previews without DATABASE_URL.
 * NEVER permitted for live AI spend in production.
 */
export function createInMemoryAccountingStore(): AiAccountingStore & {
  _logs: AiUsageLogRecord[];
  _budgets: Map<string, { spent: number; reserved: number; count: number }>;
  _rateBuckets: Map<string, number>;
  _settledRequestIds: Set<string>;
} {
  const rateBuckets = new Map<string, number>();
  const budgets = new Map<string, { spent: number; reserved: number; count: number }>();
  const logs: AiUsageLogRecord[] = [];
  const settledRequestIds = new Set<string>();
  const claimedAlertKeys = new Set<string>();
  const webhookStates = new Map<string, { attempts: number; delivered: boolean }>();

  return {
    kind: "memory",
    _logs: logs,
    _budgets: budgets,
    _rateBuckets: rateBuckets,
    _settledRequestIds: settledRequestIds,

    async checkRateLimit(key: string, windowSeconds: number, limit: number) {
      const nowSec = Math.floor(Date.now() / 1000);
      const windowStart = Math.floor(nowSec / windowSeconds) * windowSeconds;
      const bucketKey = `${key}:${windowStart}`;
      const nextCount = (rateBuckets.get(bucketKey) ?? 0) + 1;
      rateBuckets.set(bucketKey, nextCount);

      const elapsed = nowSec - windowStart;
      return {
        allowed: nextCount <= limit,
        remaining: Math.max(0, limit - nextCount),
        retryAfter: nextCount > limit ? Math.max(1, windowSeconds - elapsed) : 0,
      };
    },

    async reserveBudget(day: string, reserveMicrousd: number, capMicrousd: number) {
      const current = budgets.get(day) ?? { spent: 0, reserved: 0, count: 0 };
      if (current.spent + current.reserved + reserveMicrousd > capMicrousd) {
        return {
          allowed: false,
          remainingMicrousd: Math.max(0, capMicrousd - (current.spent + current.reserved)),
          spentMicrousd: current.spent,
          reservedMicrousd: current.reserved,
        };
      }
      current.reserved += reserveMicrousd;
      budgets.set(day, current);
      return {
        allowed: true,
        remainingMicrousd: Math.max(0, capMicrousd - (current.spent + current.reserved)),
        spentMicrousd: current.spent,
        reservedMicrousd: current.reserved,
      };
    },

    async settleBudget(
      requestId: string,
      day: string,
      reservedMicrousd: number,
      actualMicrousd: number,
      incrementRequests = true,
    ): Promise<SettlementResult> {
      if (settledRequestIds.has(requestId)) {
        return { ok: true, duplicate: true };
      }
      settledRequestIds.add(requestId);

      const current = budgets.get(day) ?? { spent: 0, reserved: 0, count: 0 };
      current.reserved = Math.max(0, current.reserved - reservedMicrousd);
      current.spent += actualMicrousd;
      if (incrementRequests) current.count += 1;
      budgets.set(day, current);
      return { ok: true, duplicate: false };
    },

    async logUsage(record: AiUsageLogRecord): Promise<{ ok: boolean }> {
      logs.push(record);
      emitStructuredLog(record);
      return { ok: true };
    },

    async getBudgetSnapshot(day: string): Promise<BudgetSnapshot | null> {
      const current = budgets.get(day);
      if (!current) {
        return { spentMicrousd: 0, reservedMicrousd: 0, requestCount: 0 };
      }
      return {
        spentMicrousd: current.spent,
        reservedMicrousd: current.reserved,
        requestCount: current.count,
      };
    },

    async claimSpendAlertOnce(dedupeKey: string): Promise<boolean> {
      const normalized = dedupeKey.trim();
      if (!normalized) return false;
      if (claimedAlertKeys.has(normalized)) return false;
      claimedAlertKeys.add(normalized);
      return true;
    },

    async acquireAlertWebhookDelivery(dedupeKey: string, maxAttempts = 3): Promise<boolean> {
      const normalized = dedupeKey.trim();
      if (!normalized) return false;
      const bounded = Math.max(1, Math.min(10, Math.trunc(maxAttempts)));
      const current = webhookStates.get(normalized) ?? { attempts: 0, delivered: false };
      if (current.delivered || current.attempts >= bounded) {
        return false;
      }
      webhookStates.set(normalized, { attempts: current.attempts + 1, delivered: false });
      return true;
    },

    async markAlertWebhookDelivered(dedupeKey: string): Promise<void> {
      const normalized = dedupeKey.trim();
      if (!normalized) return;
      const current = webhookStates.get(normalized) ?? { attempts: 1, delivered: true };
      webhookStates.set(normalized, { attempts: current.attempts, delivered: true });
    },
  };
}

let defaultDevMemoryStore: ReturnType<typeof createInMemoryAccountingStore> | undefined;

export function resetDefaultDevMemoryStoreForTests(): void {
  defaultDevMemoryStore = undefined;
  fallbackWebhookAttemptedKeys.clear();
}

export function resolveAccountingStore(opts?: {
  store?: AiAccountingStore;
  db?: unknown;
  isMockMode?: boolean;
}): AiAccountingStore {
  if (opts?.store) return opts.store;
  if (opts?.db) return createPostgresAccountingStore(opts.db);

  const hasDatabaseUrl = Boolean(process.env["DATABASE_URL"]?.trim());

  if (hasDatabaseUrl) {
    return createPostgresAccountingStore();
  }

  // Production live AI MUST NOT bypass persistent PostgreSQL spend-cap and rate-limit stores
  if (isProductionStrictSecurity() || (process.env["NODE_ENV"] === "production" && !opts?.isMockMode)) {
    throw new AiGatewayError(
      "misconfigured",
      "Persistent rate-limit and spend-cap store (PostgreSQL DATABASE_URL) is required in production.",
    );
  }

  if (!defaultDevMemoryStore) {
    defaultDevMemoryStore = createInMemoryAccountingStore();
  }
  return defaultDevMemoryStore;
}

export function emitStructuredLog(record: AiUsageLogRecord): void {
  console.info(
    JSON.stringify({
      event: "ai_gateway_request",
      request_id: record.requestId,
      timestamp: record.timestamp,
      operation: record.operation,
      tool: record.tool,
      provider: record.provider,
      model: record.model,
      outcome: record.outcome,
      usage_source: record.usageSource,
      input_tokens: record.inputTokens ?? null,
      output_tokens: record.outputTokens ?? null,
      audio_seconds: record.audioSeconds ?? null,
      character_count: record.characterCount ?? null,
      estimated_cost_microusd: record.estimatedCostMicrousd,
      cost_status: record.costStatus,
      duration_ms: record.durationMs,
      has_visitor: Boolean(record.visitorHash),
      has_ip: Boolean(record.ipHash),
      is_mock: record.isMock,
      error_code: record.errorCode ?? null,
    }),
  );
}
