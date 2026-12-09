import "server-only";

import { getPrismaClient } from "@/lib/db/prisma.server";
import {
  evaluateSpendAlertStatus,
  formatMicrousdToUsd,
  microusdToUsdNumber,
  type SpendAlertStatus,
} from "./alerts.server";
import { getDailySpendCapMicrousd } from "./pricing";

export type RecentEventFilter = "all_failures" | "timeouts" | "provider_errors";

export interface DashboardQueryParams {
  day?: string;
  page?: number;
  pageSize?: number;
  filter?: RecentEventFilter;
  now?: Date;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
}

export interface CostBreakdownRow {
  key: string;
  count: number;
  estimatedCostMicrousd: number;
  estimatedCostUsd: string;
}

export interface ProviderBreakdownRow extends CostBreakdownRow {
  isMock: boolean;
}

export interface OperationBreakdownRow extends CostBreakdownRow {
  realCount?: number;
  mockCount?: number;
}

export interface SafeRecentFailureItem {
  requestId: string;
  createdAtUtc: string;
  operation: string;
  tool: string;
  provider: string;
  model: string;
  outcome: string;
  costStatus: string;
  estimatedCostMicrousd: number;
  estimatedCostUsd: string;
  durationMs: number | null;
  errorCode: string | null;
}

export interface AiCostDashboardData {
  dayUtc: string;
  timezone: "UTC";
  generatedAtUtc: string;
  budget: {
    capMicrousd: number;
    capUsd: string;
    capUsdNumber: number;
    spentMicrousd: number;
    spentUsd: string;
    spentUsdNumber: number;
    reservedMicrousd: number;
    reservedUsd: string;
    reservedUsdNumber: number;
    remainingMicrousd: number;
    remainingUsd: string;
    remainingUsdNumber: number;
    ledgerRequestCount: number;
    updatedAtUtc: string | null;
  };
  alert: SpendAlertStatus;
  summary: {
    totalRequests: number;
    successfulRealRequests: number;
    failedRequests: number;
    timeoutRequests: number;
    mockRequests: number;
    realSpendFromLogsMicrousd: number;
    realSpendFromLogsUsd: string;
    actualPricedMicrousd: number;
    actualPricedUsd: string;
    estimatedOnlyMicrousd: number;
    estimatedOnlyUsd: string;
    unknownPricingMicrousd: number;
    unknownPricingUsd: string;
    unknownPricingCount: number;
    mockCostMicrousd: number;
    mockCostUsd: string;
  };
  breakdowns: {
    byOutcome: CostBreakdownRow[];
    byProvider: ProviderBreakdownRow[];
    byOperation: OperationBreakdownRow[];
    byCostStatus: CostBreakdownRow[];
  };
  recentFailures: {
    filter: RecentEventFilter;
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
    items: SafeRecentFailureItem[];
  };
}

export type DashboardServiceResult =
  | { ok: true; data: AiCostDashboardData }
  | {
      ok: false;
      status: number;
      error: { code: string; message: string };
    };

const UTC_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_DASHBOARD_PAGE = 1000;
const FAILURE_OUTCOMES = [
  "provider_error",
  "timeout",
  "budget_exceeded",
  "rate_limited",
  "bot_blocked",
  "misconfigured",
  "validation_error",
] as const;

export function getUtcDayBounds(day?: string, now: Date = new Date()): {
  ok: true;
  dayUtc: string;
  dayDate: Date;
  nextDayDate: Date;
} | {
  ok: false;
  message: string;
} {
  const targetDay = (day ?? now.toISOString().slice(0, 10)).trim();
  if (!UTC_DAY_RE.test(targetDay)) {
    return { ok: false, message: "Invalid day parameter. Expected YYYY-MM-DD (UTC)." };
  }
  const dayDate = new Date(`${targetDay}T00:00:00.000Z`);
  if (Number.isNaN(dayDate.getTime()) || dayDate.toISOString().slice(0, 10) !== targetDay) {
    return { ok: false, message: "Invalid calendar date for day parameter." };
  }
  const nextDayDate = new Date(dayDate.getTime() + 24 * 60 * 60 * 1000);
  return { ok: true, dayUtc: targetDay, dayDate, nextDayDate };
}

function toCount(groupRow: { _count?: { _all?: number } | number }): number {
  if (typeof groupRow._count === "number") return groupRow._count;
  return Number(groupRow._count?._all ?? 0);
}

function toCostSum(groupRow: {
  _sum?: { estimatedCostMicrousd?: bigint | number | null };
}): number {
  return Math.max(0, Number(groupRow._sum?.estimatedCostMicrousd ?? 0));
}

export async function getAiCostDashboardData(
  params: DashboardQueryParams = {},
): Promise<DashboardServiceResult> {
  const now = params.now ?? new Date();
  const bounds = getUtcDayBounds(params.day, now);
  if (!bounds.ok) {
    return {
      ok: false,
      status: 400,
      error: { code: "validation_error", message: bounds.message },
    };
  }

  const rawPage =
    typeof params.page === "number" && Number.isFinite(params.page)
      ? Math.trunc(params.page)
      : 1;
  const page = Math.min(MAX_DASHBOARD_PAGE, Math.max(1, rawPage));
  const rawPageSize =
    typeof params.pageSize === "number" && Number.isFinite(params.pageSize)
      ? Math.trunc(params.pageSize)
      : 20;
  const pageSize = Math.min(50, Math.max(1, rawPageSize || 20));
  const filter: RecentEventFilter =
    params.filter === "timeouts" || params.filter === "provider_errors"
      ? params.filter
      : "all_failures";

  if (!params.db && !process.env["DATABASE_URL"]?.trim()) {
    return {
      ok: false,
      status: 503,
      error: {
        code: "misconfigured",
        message: "Persistent accounting database (DATABASE_URL) is not configured.",
      },
    };
  }

  try {
    const db = params.db ?? getPrismaClient();
    const whereDay = {
      createdAt: {
        gte: bounds.dayDate,
        lt: bounds.nextDayDate,
      },
    };

    const failureOutcomes =
      filter === "timeouts"
        ? ["timeout"]
        : filter === "provider_errors"
          ? ["provider_error", "timeout"]
          : [...FAILURE_OUTCOMES];

    const whereFailures = {
      ...whereDay,
      outcome: { in: failureOutcomes },
    };

    const [
      budgetRow,
      outcomeGroups,
      providerGroups,
      operationGroups,
      costStatusGroups,
      totalFailureCount,
      recentRows,
    ] = await Promise.all([
      db.aiDailyBudget.findUnique({
        where: { day: bounds.dayDate },
        select: {
          spentMicrousd: true,
          reservedMicrousd: true,
          requestCount: true,
          updatedAt: true,
        },
      }),
      db.aiUsageLog.groupBy({
        by: ["outcome"],
        where: whereDay,
        _count: { _all: true },
        _sum: { estimatedCostMicrousd: true },
      }),
      db.aiUsageLog.groupBy({
        by: ["provider", "isMock"],
        where: whereDay,
        _count: { _all: true },
        _sum: { estimatedCostMicrousd: true },
      }),
      db.aiUsageLog.groupBy({
        by: ["operation", "isMock"],
        where: whereDay,
        _count: { _all: true },
        _sum: { estimatedCostMicrousd: true },
      }),
      db.aiUsageLog.groupBy({
        by: ["costStatus"],
        where: whereDay,
        _count: { _all: true },
        _sum: { estimatedCostMicrousd: true },
      }),
      db.aiUsageLog.count({ where: whereFailures }),
      db.aiUsageLog.findMany({
        where: whereFailures,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          requestId: true,
          createdAt: true,
          operation: true,
          tool: true,
          provider: true,
          model: true,
          outcome: true,
          costStatus: true,
          estimatedCostMicrousd: true,
          durationMs: true,
          errorCode: true,
        },
      }),
    ]);

    const capMicrousd = getDailySpendCapMicrousd();
    const spentMicrousd = Math.max(0, Number(budgetRow?.spentMicrousd ?? 0));
    const reservedMicrousd = Math.max(0, Number(budgetRow?.reservedMicrousd ?? 0));
    const remainingMicrousd = Math.max(0, capMicrousd - (spentMicrousd + reservedMicrousd));
    const ledgerRequestCount = Math.max(0, Number(budgetRow?.requestCount ?? 0));
    const updatedAtUtc =
      budgetRow?.updatedAt instanceof Date
        ? budgetRow.updatedAt.toISOString()
        : typeof budgetRow?.updatedAt === "string"
          ? new Date(budgetRow.updatedAt).toISOString()
          : null;

    const alert = evaluateSpendAlertStatus({
      day: bounds.dayUtc,
      spentMicrousd,
      reservedMicrousd,
      capMicrousd,
      now,
    });

    const byOutcome: CostBreakdownRow[] = (
      outcomeGroups as Array<{
        outcome: string;
        _count?: { _all?: number } | number;
        _sum?: { estimatedCostMicrousd?: bigint | number | null };
      }>
    ).map((row) => {
      const micro = row.outcome === "mock" ? 0 : toCostSum(row);
      return {
        key: row.outcome,
        count: toCount(row),
        estimatedCostMicrousd: micro,
        estimatedCostUsd: formatMicrousdToUsd(micro),
      };
    });

    const byProvider: ProviderBreakdownRow[] = (
      providerGroups as Array<{
        provider: string;
        isMock: boolean;
        _count?: { _all?: number } | number;
        _sum?: { estimatedCostMicrousd?: bigint | number | null };
      }>
    ).map((row) => {
      const micro = row.isMock ? 0 : toCostSum(row);
      return {
        key: row.provider,
        isMock: Boolean(row.isMock),
        count: toCount(row),
        estimatedCostMicrousd: micro,
        estimatedCostUsd: formatMicrousdToUsd(micro),
      };
    });

    const operationMap = new Map<
      string,
      { realCount: number; mockCount: number; realCostMicrousd: number }
    >();
    for (const row of operationGroups as Array<{
      operation: string;
      isMock?: boolean;
      _count?: { _all?: number } | number;
      _sum?: { estimatedCostMicrousd?: bigint | number | null };
    }>) {
      const entry = operationMap.get(row.operation) ?? {
        realCount: 0,
        mockCount: 0,
        realCostMicrousd: 0,
      };
      const count = toCount(row);
      if (row.isMock) {
        entry.mockCount += count;
      } else {
        entry.realCount += count;
        entry.realCostMicrousd += toCostSum(row);
      }
      operationMap.set(row.operation, entry);
    }

    const byOperation: OperationBreakdownRow[] = Array.from(operationMap.entries()).map(
      ([key, entry]) => ({
        key,
        count: entry.realCount + entry.mockCount,
        realCount: entry.realCount,
        mockCount: entry.mockCount,
        estimatedCostMicrousd: entry.realCostMicrousd,
        estimatedCostUsd: formatMicrousdToUsd(entry.realCostMicrousd),
      }),
    );

    const byCostStatus: CostBreakdownRow[] = (
      costStatusGroups as Array<{
        costStatus: string;
        _count?: { _all?: number } | number;
        _sum?: { estimatedCostMicrousd?: bigint | number | null };
      }>
    ).map((row) => {
      const micro = row.costStatus === "zero_mock" ? 0 : toCostSum(row);
      return {
        key: row.costStatus || "unknown",
        count: toCount(row),
        estimatedCostMicrousd: micro,
        estimatedCostUsd: formatMicrousdToUsd(micro),
      };
    });

    const totalRequests = byOutcome.reduce((sum, r) => sum + r.count, 0);
    const successfulRealRequests =
      byOutcome.find((r) => r.key === "success")?.count ?? 0;
    const mockRequests = byOutcome.find((r) => r.key === "mock")?.count ?? 0;
    const timeoutRequests = byOutcome.find((r) => r.key === "timeout")?.count ?? 0;
    const failedRequests = Math.max(0, totalRequests - successfulRealRequests - mockRequests);

    const actualPricedMicrousd =
      byCostStatus.find((r) => r.key === "actual_usage_priced")?.estimatedCostMicrousd ?? 0;
    const estimatedOnlyMicrousd =
      byCostStatus.find((r) => r.key === "estimated_only")?.estimatedCostMicrousd ?? 0;
    const unknownPricingRow = byCostStatus.find((r) => r.key === "unknown_pricing");
    const unknownPricingMicrousd = unknownPricingRow?.estimatedCostMicrousd ?? 0;
    const unknownPricingCount = unknownPricingRow?.count ?? 0;

    // Exclude zero_mock cleanly when summing real provider spend from logs
    const realSpendFromLogsMicrousd = byCostStatus
      .filter((r) => r.key !== "zero_mock")
      .reduce((sum, r) => sum + r.estimatedCostMicrousd, 0);

    const safeTotalFailures = Math.max(0, Number(totalFailureCount ?? 0));
    const totalPages = Math.max(1, Math.ceil(safeTotalFailures / pageSize));

    const items: SafeRecentFailureItem[] = (
      recentRows as Array<{
        requestId: string;
        createdAt: Date | string;
        operation: string;
        tool: string;
        provider: string;
        model: string;
        outcome: string;
        costStatus: string;
        estimatedCostMicrousd: bigint | number;
        durationMs: number | null;
        errorCode: string | null;
      }>
    ).map((row) => {
      const micro = Math.max(0, Number(row.estimatedCostMicrousd ?? 0));
      return {
        requestId: String(row.requestId),
        createdAtUtc:
          row.createdAt instanceof Date
            ? row.createdAt.toISOString()
            : new Date(row.createdAt).toISOString(),
        operation: String(row.operation),
        tool: String(row.tool),
        provider: String(row.provider),
        model: String(row.model),
        outcome: String(row.outcome),
        costStatus: String(row.costStatus),
        estimatedCostMicrousd: micro,
        estimatedCostUsd: formatMicrousdToUsd(micro),
        durationMs: row.durationMs ?? null,
        errorCode: row.errorCode ?? null,
      };
    });

    return {
      ok: true,
      data: {
        dayUtc: bounds.dayUtc,
        timezone: "UTC",
        generatedAtUtc: now.toISOString(),
        budget: {
          capMicrousd,
          capUsd: formatMicrousdToUsd(capMicrousd),
          capUsdNumber: microusdToUsdNumber(capMicrousd),
          spentMicrousd,
          spentUsd: formatMicrousdToUsd(spentMicrousd),
          spentUsdNumber: microusdToUsdNumber(spentMicrousd),
          reservedMicrousd,
          reservedUsd: formatMicrousdToUsd(reservedMicrousd),
          reservedUsdNumber: microusdToUsdNumber(reservedMicrousd),
          remainingMicrousd,
          remainingUsd: formatMicrousdToUsd(remainingMicrousd),
          remainingUsdNumber: microusdToUsdNumber(remainingMicrousd),
          ledgerRequestCount,
          updatedAtUtc,
        },
        alert,
        summary: {
          totalRequests,
          successfulRealRequests,
          failedRequests,
          timeoutRequests,
          mockRequests,
          realSpendFromLogsMicrousd,
          realSpendFromLogsUsd: formatMicrousdToUsd(realSpendFromLogsMicrousd),
          actualPricedMicrousd,
          actualPricedUsd: formatMicrousdToUsd(actualPricedMicrousd),
          estimatedOnlyMicrousd,
          estimatedOnlyUsd: formatMicrousdToUsd(estimatedOnlyMicrousd),
          unknownPricingMicrousd,
          unknownPricingUsd: formatMicrousdToUsd(unknownPricingMicrousd),
          unknownPricingCount,
          mockCostMicrousd: 0,
          mockCostUsd: "$0.00",
        },
        breakdowns: {
          byOutcome,
          byProvider,
          byOperation,
          byCostStatus,
        },
        recentFailures: {
          filter,
          page,
          pageSize,
          totalCount: safeTotalFailures,
          totalPages,
          items,
        },
      },
    };
  } catch {
    return {
      ok: false,
      status: 500,
      error: {
        code: "database_error",
        message: "Unable to query AI cost accounting data.",
      },
    };
  }
}
