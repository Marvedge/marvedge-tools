import "server-only";

import { getPrismaClient } from "@/lib/db/prisma.server";
import { sanitizeErrorMessage } from "./errors";

export interface AiRetentionCleanupResult {
  ok: boolean;
  retentionDays: number;
  usageLogsDeleted: number;
  settlementsDeleted: number;
  stalePastDayBudgetsReleased: number;
  stalePastDayMicrousdReleased: number;
  activeDayPotentialStaleCount: number;
  errors: string[];
}

const DEFAULT_AI_RETENTION_DAYS = 90;
const MIN_AI_RETENTION_DAYS = 7;
const DEFAULT_BATCH_SIZE = 1_000;
const DEFAULT_PAST_DAY_GRACE_MINUTES = 15;
const ACTIVE_DAY_WARNING_MINUTES = 60;

function utcDateMidnight(date: Date): Date {
  return new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/**
 * Bounded retention cleanup and closed-day stale reservation release for AI Gateway tables.
 *
 * Safety invariants:
 * - Never deletes active/recent settlements or today's usage logs.
 * - Never zeroes `reserved_microusd` on the active UTC day (`day >= todayUtc`); only logs/counts
 *   potential anomalies >1h old for operator triage.
 * - Releases `reserved_microusd` ONLY on past UTC days (`day < todayUtc`) older than grace period,
 *   using conditional atomic `updateMany` checks.
 */
export async function runAiRetentionCleanupService(opts?: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  retentionDays?: number;
  batchSize?: number;
  pastDayGraceMinutes?: number;
  now?: Date;
}): Promise<AiRetentionCleanupResult> {
  const db = opts?.db ?? getPrismaClient();
  const now = opts?.now ?? new Date();

  const envDays = parseInt(process.env["AI_USAGE_RETENTION_DAYS"] || "", 10);
  const rawDays = opts?.retentionDays ?? (Number.isFinite(envDays) ? envDays : DEFAULT_AI_RETENTION_DAYS);
  const retentionDays = Math.max(MIN_AI_RETENTION_DAYS, Math.trunc(rawDays));
  const batchSize = Math.max(1, Math.min(5_000, Math.trunc(opts?.batchSize ?? DEFAULT_BATCH_SIZE)));
  const graceMinutes = Math.max(
    5,
    Math.trunc(opts?.pastDayGraceMinutes ?? DEFAULT_PAST_DAY_GRACE_MINUTES),
  );

  const cutoffTimestamp = new Date(now.getTime() - retentionDays * 86_400_000);
  const cutoffDayUtc = utcDateMidnight(cutoffTimestamp);
  const todayUtc = utcDateMidnight(now);
  const pastDayStaleCutoff = new Date(now.getTime() - graceMinutes * 60_000);
  const activeDayWarningCutoff = new Date(now.getTime() - ACTIVE_DAY_WARNING_MINUTES * 60_000);

  const errors: string[] = [];
  const recordStepError = (step: string, err: unknown) => {
    errors.push(step);
    const detail = sanitizeErrorMessage(err instanceof Error ? err.message : String(err ?? "unknown_error"));
    console.error(
      JSON.stringify({
        event: "ai_retention_cleanup_error",
        step,
        error: detail,
      }),
    );
  };

  let usageLogsDeleted = 0;
  try {
    if (typeof db?.aiUsageLog?.findMany === "function" && typeof db?.aiUsageLog?.deleteMany === "function") {
      const oldLogs = (await db.aiUsageLog.findMany({
        where: { createdAt: { lt: cutoffTimestamp } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take: batchSize,
      })) as Array<{ id: string }>;
      if (oldLogs.length > 0) {
        const res = await db.aiUsageLog.deleteMany({
          where: { id: { in: oldLogs.map((r) => r.id) } },
        });
        usageLogsDeleted = typeof res?.count === "number" ? res.count : oldLogs.length;
      }
    }
  } catch (err) {
    recordStepError("ai_usage_logs_cleanup", err);
  }

  let settlementsDeleted = 0;
  try {
    if (
      typeof db?.aiBudgetSettlement?.findMany === "function" &&
      typeof db?.aiBudgetSettlement?.deleteMany === "function"
    ) {
      const oldSettlements = (await db.aiBudgetSettlement.findMany({
        where: { day: { lt: cutoffDayUtc } },
        select: { requestId: true },
        orderBy: { day: "asc" },
        take: batchSize,
      })) as Array<{ requestId: string }>;
      if (oldSettlements.length > 0) {
        const res = await db.aiBudgetSettlement.deleteMany({
          where: { requestId: { in: oldSettlements.map((r) => r.requestId) } },
        });
        settlementsDeleted = typeof res?.count === "number" ? res.count : oldSettlements.length;
      }
    }
  } catch (err) {
    recordStepError("ai_budget_settlements_cleanup", err);
  }

  let stalePastDayBudgetsReleased = 0;
  let stalePastDayMicrousdReleased = 0;
  let activeDayPotentialStaleCount = 0;

  try {
    if (typeof db?.aiDailyBudget?.findMany === "function") {
      const candidates = (await db.aiDailyBudget.findMany({
        where: { reservedMicrousd: { gt: 0 } },
        select: { day: true, reservedMicrousd: true, updatedAt: true },
        take: 100,
      })) as Array<{ day: Date; reservedMicrousd: bigint | number; updatedAt: Date }>;

      for (const row of candidates) {
        const rowDay = row.day instanceof Date ? row.day : new Date(row.day);
        const rowUpdatedAt =
          row.updatedAt instanceof Date ? row.updatedAt : new Date(row.updatedAt);
        const reservedVal = Math.max(0, Number(row.reservedMicrousd ?? 0));
        if (reservedVal <= 0) continue;

        if (rowDay.getTime() < todayUtc.getTime()) {
          if (
            rowUpdatedAt.getTime() < pastDayStaleCutoff.getTime() &&
            typeof db?.aiDailyBudget?.updateMany === "function"
          ) {
            const released = await db.aiDailyBudget.updateMany({
              where: {
                day: rowDay,
                reservedMicrousd: { gt: 0 },
                updatedAt: { lt: pastDayStaleCutoff },
              },
              data: { reservedMicrousd: BigInt(0) },
            });
            if (typeof released?.count === "number" && released.count > 0) {
              stalePastDayBudgetsReleased += released.count;
              stalePastDayMicrousdReleased += reservedVal;
            }
          }
        } else if (rowUpdatedAt.getTime() < activeDayWarningCutoff.getTime()) {
          activeDayPotentialStaleCount += 1;
        }
      }
    }
  } catch (err) {
    recordStepError("ai_daily_budgets_stale_release", err);
  }

  if (activeDayPotentialStaleCount > 0) {
    console.warn(
      JSON.stringify({
        event: "ai_active_day_reservation_warning",
        count: activeDayPotentialStaleCount,
        today_utc: todayUtc.toISOString().slice(0, 10),
      }),
    );
  }

  try {
    if (typeof db?.auditLog?.create === "function") {
      await db.auditLog.create({
        data: {
          actorType: "cron",
          eventType: errors.length > 0 ? "ai_retention.cleanup_partial_error" : "ai_retention.cleanup",
          metadata: {
            retentionDays,
            usageLogsDeleted,
            settlementsDeleted,
            stalePastDayBudgetsReleased,
            stalePastDayMicrousdReleased,
            activeDayPotentialStaleCount,
            errorCount: errors.length,
            errors,
          },
        },
      });
    }
  } catch (err) {
    recordStepError("ai_retention_audit_log", err);
  }

  return {
    ok: errors.length === 0,
    retentionDays,
    usageLogsDeleted,
    settlementsDeleted,
    stalePastDayBudgetsReleased,
    stalePastDayMicrousdReleased,
    activeDayPotentialStaleCount,
    errors,
  };
}
