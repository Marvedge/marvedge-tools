import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  GET as aiCostsRouteGet,
  handleAiCostsGet,
} from "../../app/api/admin/ai/costs/route";
import { AiCostDashboard } from "@/components/admin/AiCostDashboard";
import { MAX_DASHBOARD_PAGE, getAiCostDashboardData } from "@/lib/ai/dashboard.server";

function makeMockPrismaDb(overrides?: {
  budgetRow?: {
    spentMicrousd: bigint;
    reservedMicrousd: bigint;
    requestCount: number;
    updatedAt: Date;
  } | null;
  outcomeGroups?: Array<{
    outcome: string;
    _count: { _all: number };
    _sum: { estimatedCostMicrousd: bigint };
  }>;
  providerGroups?: Array<{
    provider: string;
    isMock: boolean;
    _count: { _all: number };
    _sum: { estimatedCostMicrousd: bigint };
  }>;
  operationGroups?: Array<{
    operation: string;
    isMock?: boolean;
    _count: { _all: number };
    _sum: { estimatedCostMicrousd: bigint };
  }>;
  costStatusGroups?: Array<{
    costStatus: string;
    _count: { _all: number };
    _sum: { estimatedCostMicrousd: bigint };
  }>;
  failureCount?: number;
  recentRows?: Array<Record<string, unknown>>;
  shouldThrow?: boolean;
}) {
  return {
    aiDailyBudget: {
      findUnique: overrides?.shouldThrow
        ? vi.fn().mockRejectedValue(new Error("DB connection lost postgresql://secret@host"))
        : vi.fn().mockResolvedValue(overrides?.budgetRow ?? null),
    },
    aiUsageLog: {
      groupBy: vi.fn().mockImplementation(async (args: { by: string[] }) => {
        if (overrides?.shouldThrow) throw new Error("groupBy offline");
        const byKey = args.by.join(",");
        if (byKey === "outcome") return overrides?.outcomeGroups ?? [];
        if (byKey === "provider,isMock") return overrides?.providerGroups ?? [];
        if (byKey === "operation,isMock") return overrides?.operationGroups ?? [];
        if (byKey === "costStatus") return overrides?.costStatusGroups ?? [];
        return [];
      }),
      count: vi.fn().mockResolvedValue(overrides?.failureCount ?? 0),
      findMany: vi.fn().mockResolvedValue(overrides?.recentRows ?? []),
    },
  };
}

describe("AI Cost Dashboard API, Server Aggregation & Access Control", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env["ADMIN_API_KEY"] = "super-secret-admin-key-12345";
    process.env["DATABASE_URL"] = "postgresql://user:pass@localhost:5432/marvedge";
    process.env["AI_DAILY_SPEND_CAP_USD"] = "5.00";
    process.env["AI_SPEND_ALERT_WARNING_PCT"] = "80";
  });

  afterEach(() => {
    delete (globalThis as { __marvedgePrismaClient?: unknown }).__marvedgePrismaClient;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("fails closed (500) when ADMIN_API_KEY is missing and blocks unauthorized requests (401 / 429)", async () => {
    delete process.env["ADMIN_API_KEY"];
    const unconfiguredRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs"),
      {
        db: makeMockPrismaDb(),
        rateLimitFn: async () => ({ allowed: true, remaining: 9, retryAfter: 0 }),
      },
    );
    expect(unconfiguredRes.status).toBe(500);

    process.env["ADMIN_API_KEY"] = "valid-admin-key";
    const missingKeyRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs"),
      {
        db: makeMockPrismaDb(),
        rateLimitFn: async () => ({ allowed: true, remaining: 9, retryAfter: 0 }),
      },
    );
    expect(missingKeyRes.status).toBe(401);

    const wrongKeyRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs", {
        headers: { "x-admin-api-key": "wrong-key" },
      }),
      {
        db: makeMockPrismaDb(),
        rateLimitFn: async () => ({ allowed: true, remaining: 9, retryAfter: 0 }),
      },
    );
    expect(wrongKeyRes.status).toBe(401);

    const rateLimitedRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs", {
        headers: { "x-admin-api-key": "wrong-key" },
      }),
      {
        db: makeMockPrismaDb(),
        rateLimitFn: async () => ({ allowed: false, remaining: 0, retryAfter: 600 }),
      },
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.headers.get("retry-after")).toBe("600");
  });

  it("returns accurate aggregates, UTC timestamps, real/mock separation, and excludes PII on authorized access", async () => {
    const db = makeMockPrismaDb({
      budgetRow: {
        spentMicrousd: BigInt(4_250_000), // $4.25 (85% of $5.00 -> warning)
        reservedMicrousd: BigInt(50_000), // $0.05
        requestCount: 12,
        updatedAt: new Date("2026-12-08T15:30:00.000Z"),
      },
      outcomeGroups: [
        { outcome: "success", _count: { _all: 10 }, _sum: { estimatedCostMicrousd: BigInt(4_100_000) } },
        { outcome: "timeout", _count: { _all: 2 }, _sum: { estimatedCostMicrousd: BigInt(150_000) } },
        { outcome: "mock", _count: { _all: 25 }, _sum: { estimatedCostMicrousd: BigInt(0) } },
      ],
      providerGroups: [
        { provider: "openai", isMock: false, _count: { _all: 12 }, _sum: { estimatedCostMicrousd: BigInt(4_250_000) } },
        { provider: "mock", isMock: true, _count: { _all: 25 }, _sum: { estimatedCostMicrousd: BigInt(999_999) } },
      ],
      operationGroups: [
        { operation: "text", isMock: false, _count: { _all: 5 }, _sum: { estimatedCostMicrousd: BigInt(3_250_000) } },
        { operation: "text", isMock: true, _count: { _all: 25 }, _sum: { estimatedCostMicrousd: BigInt(888_888) } },
        { operation: "transcription", isMock: false, _count: { _all: 7 }, _sum: { estimatedCostMicrousd: BigInt(1_000_000) } },
      ],
      costStatusGroups: [
        { costStatus: "actual_usage_priced", _count: { _all: 9 }, _sum: { estimatedCostMicrousd: BigInt(4_000_000) } },
        { costStatus: "estimated_only", _count: { _all: 2 }, _sum: { estimatedCostMicrousd: BigInt(150_000) } },
        { costStatus: "unknown_pricing", _count: { _all: 1 }, _sum: { estimatedCostMicrousd: BigInt(100_000) } },
        { costStatus: "zero_mock", _count: { _all: 25 }, _sum: { estimatedCostMicrousd: BigInt(0) } },
        { costStatus: "custom_unlisted_status", _count: { _all: 1 }, _sum: { estimatedCostMicrousd: BigInt(0) } },
      ],
      failureCount: 2,
      recentRows: [
        {
          requestId: "req-timeout-1",
          createdAt: new Date("2026-12-08T15:25:00.000Z"),
          operation: "text",
          tool: "content-repurposer",
          provider: "openai",
          model: "gpt-4o-mini",
          outcome: "timeout",
          costStatus: "estimated_only",
          estimatedCostMicrousd: BigInt(15_000),
          durationMs: 30_005,
          errorCode: "timeout",
        },
      ],
    });

    const res = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs?day=2026-12-08&page=1&pageSize=10", {
        headers: { "x-admin-api-key": "super-secret-admin-key-12345" },
      }),
      { db, now: new Date("2026-12-08T16:00:00.000Z") },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();
    expect(json.ok).toBe(true);

    const d = json.dashboard;
    expect(d.timezone).toBe("UTC");
    expect(d.budget.spentUsd).toBe("$4.25");
    expect(d.budget.capUsd).toBe("$5.00");
    expect(d.budget.reservedUsd).toBe("$0.05");
    expect(d.budget.remainingUsd).toBe("$0.70");
    expect(d.alert.level).toBe("warning");
    expect(d.alert.triggeredThresholdsPct).toEqual([80]);

    // Mock spend stays $0.00 even if provider or operation row had simulated metadata
    expect(d.summary.mockRequests).toBe(25);
    expect(d.summary.mockCostUsd).toBe("$0.00");
    expect(d.breakdowns.byOperation).toEqual([
      {
        key: "text",
        count: 30,
        realCount: 5,
        mockCount: 25,
        estimatedCostMicrousd: 3_250_000,
        estimatedCostUsd: "$3.25",
      },
      {
        key: "transcription",
        count: 7,
        realCount: 7,
        mockCount: 0,
        estimatedCostMicrousd: 1_000_000,
        estimatedCostUsd: "$1.00",
      },
    ]);
    expect(d.summary.actualPricedUsd).toBe("$4.00");
    expect(d.summary.estimatedOnlyUsd).toBe("$0.15");
    expect(d.summary.unknownPricingUsd).toBe("$0.10");
    expect(d.recentFailures.items).toHaveLength(1);
    expect(d.recentFailures.items[0].createdAtUtc).toBe("2026-12-08T15:25:00.000Z");

    // Ensure bounded pagination (take/skip) and explicit field projection excluding PII
    expect(db.aiUsageLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 10,
        skip: 0,
        select: expect.not.objectContaining({ visitorHash: true, ipHash: true }),
      }),
    );

    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain("super-secret-admin-key-12345");
    expect(serialized).not.toContain("visitorHash");
    expect(serialized).not.toContain("ipHash");
  });

  it("handles empty days, missing DATABASE_URL, and query errors safely", async () => {
    const emptyRes = await getAiCostDashboardData({
      day: "2026-12-08",
      db: makeMockPrismaDb(),
    });
    expect(emptyRes.ok).toBe(true);
    if (emptyRes.ok) {
      expect(emptyRes.data.budget.spentUsd).toBe("$0.00");
      expect(emptyRes.data.summary.totalRequests).toBe(0);
      expect(emptyRes.data.alert.level).toBe("ok");
    }

    const dbErrRes = await getAiCostDashboardData({
      day: "2026-12-08",
      db: makeMockPrismaDb({ shouldThrow: true }),
    });
    expect(dbErrRes.ok).toBe(false);
    if (!dbErrRes.ok) {
      expect(dbErrRes.status).toBe(500);
      expect(dbErrRes.error.message).not.toContain("postgresql://");
    }

    delete process.env["DATABASE_URL"];
    const missingDbRes = await getAiCostDashboardData({ day: "2026-12-08" });
    expect(missingDbRes.ok).toBe(false);
    if (!missingDbRes.ok) {
      expect(missingDbRes.status).toBe(503);
    }
  });

  it("exercises exported GET(request) in Prisma/DATABASE_URL mode without Supabase env vars", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    process.env["ADMIN_API_KEY"] = "prisma-only-admin-secret";
    process.env["DATABASE_URL"] = "postgresql://user:pass@localhost:5432/marvedge";

    const rateCounters = new Map<string, number>();
    const baseDb = makeMockPrismaDb();
    let shouldFailRateQuery = false;

    const prismaStub = {
      ...baseDb,
      $queryRaw: vi.fn().mockImplementation(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
        if (shouldFailRateQuery) {
          throw new Error("PostgreSQL connection refused");
        }
        const windowSec = Number(values[0] ?? 900);
        const key = String(values[2] ?? "");
        const maxLimit = Number(values[3] ?? 10);
        const nextCount = (rateCounters.get(key) ?? 0) + 1;
        rateCounters.set(key, nextCount);
        return [
          {
            allowed: nextCount <= maxLimit,
            remaining: Math.max(0, maxLimit - nextCount),
            retry_after: nextCount > maxLimit ? windowSec : 0,
          },
        ];
      }),
    };

    (globalThis as { __marvedgePrismaClient?: unknown }).__marvedgePrismaClient = prismaStub;

    const attackerIp = "203.0.113.210";
    // First attempt with missing key MUST return 401 (not 429 from missing Supabase env)
    const missingRes = await aiCostsRouteGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs", {
        headers: { "x-nf-client-connection-ip": attackerIp },
      }),
    );
    expect(missingRes.status).toBe(401);

    // Attempts 2..10 with wrong key continue returning 401
    for (let attempt = 2; attempt <= 10; attempt++) {
      const res = await aiCostsRouteGet(
        new Request("https://tools.marvedge.com/api/admin/ai/costs", {
          headers: {
            "x-nf-client-connection-ip": attackerIp,
            "x-admin-api-key": "wrong-attempt",
          },
        }),
      );
      expect(res.status).toBe(401);
    }

    // Attempt 11 hits persisted Prisma rate limit and returns 429 + Retry-After
    const lockedRes = await aiCostsRouteGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs", {
        headers: {
          "x-nf-client-connection-ip": attackerIp,
          "x-admin-api-key": "wrong-attempt",
        },
      }),
    );
    expect(lockedRes.status).toBe(429);
    expect(Number(lockedRes.headers.get("retry-after"))).toBeGreaterThan(0);

    // Authorized admin request from another IP succeeds cleanly with 200
    const okRes = await aiCostsRouteGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs?day=2026-12-08", {
        headers: {
          "x-nf-client-connection-ip": "203.0.113.211",
          "x-admin-api-key": "prisma-only-admin-secret",
        },
      }),
    );
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).ok).toBe(true);

    // Fail-closed: if Postgres rate-limit query errors, unauthorized attempts return 429 (never allow bypass)
    shouldFailRateQuery = true;
    const dbDownRes = await aiCostsRouteGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs", {
        headers: {
          "x-nf-client-connection-ip": "203.0.113.212",
          "x-admin-api-key": "wrong-attempt",
        },
      }),
    );
    expect(dbDownRes.status).toBe(429);
  });

  it("clamps negative, malformed, very large, and out-of-range page values safely", async () => {
    const db = makeMockPrismaDb({ failureCount: 1, recentRows: [] });

    const negativeRes = await getAiCostDashboardData({ day: "2026-12-08", page: -5, db });
    expect(negativeRes.ok).toBe(true);
    if (negativeRes.ok) expect(negativeRes.data.recentFailures.page).toBe(1);

    const malformedRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs?day=2026-12-08&page=not-a-number", {
        headers: { "x-admin-api-key": "super-secret-admin-key-12345" },
      }),
      { db, now: new Date("2026-12-08T16:00:00.000Z") },
    );
    expect(malformedRes.status).toBe(200);
    expect((await malformedRes.json()).dashboard.recentFailures.page).toBe(1);

    const hugeRes = await handleAiCostsGet(
      new Request("https://tools.marvedge.com/api/admin/ai/costs?day=2026-12-08&page=999999999999&pageSize=50", {
        headers: { "x-admin-api-key": "super-secret-admin-key-12345" },
      }),
      { db, now: new Date("2026-12-08T16:00:00.000Z") },
    );
    expect(hugeRes.status).toBe(200);
    const hugeJson = await hugeRes.json();
    expect(hugeJson.dashboard.recentFailures.page).toBe(MAX_DASHBOARD_PAGE);
    expect(db.aiUsageLog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        skip: (MAX_DASHBOARD_PAGE - 1) * 50,
        take: 50,
      }),
    );

    const outOfRangeRes = await getAiCostDashboardData({
      day: "2026-12-08",
      page: 5,
      pageSize: 20,
      db,
    });
    expect(outOfRangeRes.ok).toBe(true);
    if (outOfRangeRes.ok) {
      expect(outOfRangeRes.data.recentFailures.page).toBe(5);
      expect(outOfRangeRes.data.recentFailures.totalPages).toBe(1);
      expect(outOfRangeRes.data.recentFailures.items).toEqual([]);
    }
  });
});

describe("AiCostDashboard React UI (Fail-Closed & Authenticated Views)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("fails closed when server access control is unconfigured", async () => {
    await act(async () => {
      root.render(<AiCostDashboard authConfigured={false} />);
    });
    expect(container.textContent).toContain("Admin Access Control Not Configured");
    expect(container.querySelector('input[type="password"]')).toBeNull();
  });

  it("requires admin key, fetches metrics with header, displays UTC metrics, and locks cleanly", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          dashboard: {
            dayUtc: "2026-12-08",
            timezone: "UTC",
            generatedAtUtc: "2026-12-08T16:00:00.000Z",
            budget: {
              capMicrousd: 5_000_000,
              capUsd: "$5.00",
              capUsdNumber: 5,
              spentMicrousd: 1_200_000,
              spentUsd: "$1.20",
              spentUsdNumber: 1.2,
              reservedMicrousd: 15_000,
              reservedUsd: "$0.0150",
              reservedUsdNumber: 0.015,
              remainingMicrousd: 3_785_000,
              remainingUsd: "$3.79",
              remainingUsdNumber: 3.785,
              ledgerRequestCount: 4,
              updatedAtUtc: "2026-12-08T15:59:00.000Z",
            },
            alert: {
              level: "ok",
              day: "2026-12-08",
              warningThresholdsPct: [80],
              triggeredThresholdsPct: [],
              utilizationPct: 24.3,
              spentMicrousd: 1_200_000,
              reservedMicrousd: 15_000,
              committedMicrousd: 1_215_000,
              remainingMicrousd: 3_785_000,
              capMicrousd: 5_000_000,
              message: "Healthy: Committed AI spend ($1.22) is at 24.3% of the $5.00 daily cap.",
              evaluatedAtUtc: "2026-12-08T16:00:00.000Z",
            },
            summary: {
              totalRequests: 9,
              successfulRealRequests: 3,
              failedRequests: 1,
              timeoutRequests: 1,
              mockRequests: 5,
              realSpendFromLogsMicrousd: 1_200_000,
              realSpendFromLogsUsd: "$1.20",
              actualPricedMicrousd: 1_100_000,
              actualPricedUsd: "$1.10",
              estimatedOnlyMicrousd: 100_000,
              estimatedOnlyUsd: "$0.10",
              unknownPricingMicrousd: 0,
              unknownPricingUsd: "$0.00",
              unknownPricingCount: 0,
              mockCostMicrousd: 0,
              mockCostUsd: "$0.00",
            },
            breakdowns: {
              byOutcome: [],
              byProvider: [
                { key: "openai", isMock: false, count: 4, estimatedCostMicrousd: 1_200_000, estimatedCostUsd: "$1.20" },
                { key: "mock", isMock: true, count: 5, estimatedCostMicrousd: 0, estimatedCostUsd: "$0.00" },
              ],
              byOperation: [
                {
                  key: "text",
                  count: 9,
                  realCount: 4,
                  mockCount: 5,
                  estimatedCostMicrousd: 1_200_000,
                  estimatedCostUsd: "$1.20",
                },
              ],
              byCostStatus: [],
            },
            recentFailures: {
              filter: "all_failures",
              page: 1,
              pageSize: 20,
              totalCount: 1,
              totalPages: 1,
              items: [
                {
                  requestId: "req-fail-1",
                  createdAtUtc: "2026-12-08T15:50:00.000Z",
                  operation: "text",
                  tool: "youtube-title-generator",
                  provider: "openai",
                  model: "gpt-4o-mini",
                  outcome: "timeout",
                  costStatus: "estimated_only",
                  estimatedCostMicrousd: 15_000,
                  estimatedCostUsd: "$0.0150",
                  durationMs: 30_000,
                  errorCode: "timeout",
                },
              ],
            },
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", mockFetch);

    await act(async () => {
      root.render(<AiCostDashboard authConfigured={true} />);
    });

    const input = container.querySelector('input[type="password"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "my-secret-key");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = container.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/admin/ai/costs?"),
      expect.objectContaining({
        headers: { "x-admin-api-key": "my-secret-key" },
      }),
    );
    expect(container.querySelector('[data-testid="kpi-spend-cap"]')?.textContent).toBe("$1.20 / $5.00");
    expect(container.textContent).toContain("By Operation (Live vs Mock Separated)");
    expect(container.textContent).toContain("2026-12-08T15:50:00.000Z (UTC)");
    expect(container.textContent).toContain("Simulated mock spend: $0.00");

    // Lock clears dashboard view back to password form
    const lockBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Lock",
    )!;
    await act(async () => {
      lockBtn.click();
    });
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });
});
