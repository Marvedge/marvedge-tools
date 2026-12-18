import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as aiPostRoute } from "../../app/api/ai/route";
import { executeAiText } from "@/lib/ai/gateway.server";
import { issueVisitorCookie } from "@/lib/ai/identity.server";
import {
  createPostgresAccountingStore,
  resolveAccountingStore,
  type AiAccountingStore,
} from "@/lib/ai/store.server";
import { rateLimit, RateLimitStorageError } from "@/lib/links/ratelimit.server";

const mockPrismaState = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: null as any,
};

vi.mock("@/lib/db/prisma.server", () => ({
  getPrismaClient: () => {
    if (!mockPrismaState.client) {
      throw new Error("Prisma client unavailable in test");
    }
    return mockPrismaState.client;
  },
}));

function makeReq(
  headers: Record<string, string> = {},
  body?: unknown,
): Request {
  return new Request("https://tools.marvedge.com/api/ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: "https://tools.marvedge.com",
      "user-agent": "Mozilla/5.0 Vitest",
      "x-forwarded-for": "203.0.113.88",
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("AI Gateway Rate-Limit Storage Failure vs Exhaustion (Issue #74)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env["AI_MOCK_MODE"] = "true";
    process.env["AI_PREVIEW_MODE"] = "true";
    delete process.env["TURNSTILE_SECRET_KEY"];
    delete process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"];
    delete process.env["AI_BOT_PROTECTION_MODE"];
    delete process.env["DATABASE_URL"];
    mockPrismaState.client = null;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    mockPrismaState.client = null;
    vi.restoreAllMocks();
  });

  it("Test 1: returns HTTP 503 (never 429) on DB/Prisma connection failure and logs sanitized diagnostic", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const dbError = Object.assign(
      new Error(
        "Can't reach database server at `ep-cool-pooler.us-east-1.aws.neon.tech:5432` postgresql://neondb_owner:SuperSecretPass123@ep-cool.neon.tech/neondb",
      ),
      { name: "PrismaClientInitializationError", code: "P1001" },
    );

    const store = createPostgresAccountingStore({
      $queryRaw: vi.fn().mockRejectedValue(dbError),
      aiUsageLog: { create: vi.fn().mockResolvedValue({}) },
    });

    const issued = issueVisitorCookie();
    const res = await aiPostRoute(
      makeReq(
        { cookie: issued.setCookieHeader.split(";")[0]! },
        {
          operation: "text",
          tool: "youtube-title-generator",
          input: "How to optimize onboarding videos",
        },
      ),
    );
    expect(res.status).toBe(200);

    const direct = await executeAiText(
      { tool: "youtube-title-generator", input: "Test DB outage" },
      {
        req: makeReq({ cookie: issued.setCookieHeader.split(";")[0]! }),
        store,
      },
    );
    expect(direct.response.ok).toBe(false);
    if (!direct.response.ok) {
      expect(direct.response.error.status).toBe(503);
      expect(direct.response.error.status).not.toBe(429);
      expect(direct.response.error.code).toBe("misconfigured");
      expect(direct.response.error.retryAfter).toBeUndefined();
      expect(direct.response.error.message).toMatch(/unavailable/i);
    }

    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = String(errSpy.mock.calls[0]?.[0] ?? "");
    const parsedLog = JSON.parse(logged) as Record<string, unknown>;
    expect(parsedLog.event).toBe("ai_rate_limit_storage_error");
    expect(parsedLog.error_name).toBe("PrismaClientInitializationError");
    expect(parsedLog.error_code).toBe("P1001");
    expect(logged).not.toContain("SuperSecretPass123");
    expect(logged).toContain("postgresql://[REDACTED]@");
    expect(logged).not.toContain(issued.visitorHash);
    expect(logged).not.toContain(issued.visitorId);

    infoSpy.mockRestore();
    errSpy.mockRestore();
  });

  it("Test 2: preserves 429 rate_limited and Retry-After on genuine DB rate-limit exhaustion", async () => {
    const store = createPostgresAccountingStore({
      $queryRaw: vi.fn().mockResolvedValue([
        { allowed: false, remaining: 0, retry_after: 42 },
      ]),
      aiUsageLog: { create: vi.fn().mockResolvedValue({}) },
    });

    const issued = issueVisitorCookie();
    const res = await executeAiText(
      { tool: "youtube-title-generator", input: "Genuine limit hit" },
      {
        req: makeReq({ cookie: issued.setCookieHeader.split(";")[0]! }),
        store,
      },
    );

    expect(res.response.ok).toBe(false);
    if (!res.response.ok) {
      expect(res.response.error.status).toBe(429);
      expect(res.response.error.code).toBe("rate_limited");
      expect(res.response.error.retryAfter).toBe(42);
      expect(res.response.error.message).toContain("42s");
    }
  });

  it("Test 3: allows normal AI gateway execution when PostgreSQL rate-limit check succeeds", async () => {
    const store = createPostgresAccountingStore({
      $queryRaw: vi.fn().mockResolvedValue([
        { allowed: true, remaining: 5, retry_after: 0 },
      ]),
      aiUsageLog: { create: vi.fn().mockResolvedValue({}) },
    });

    const issued = issueVisitorCookie();
    const res = await executeAiText(
      { tool: "youtube-title-generator", input: "Healthy PostgreSQL rate limit" },
      {
        req: makeReq({ cookie: issued.setCookieHeader.split(";")[0]! }),
        store,
      },
    );

    expect(res.response.ok).toBe(true);
    if (res.response.ok) {
      expect(res.response.data.text).toContain("---TITLES---");
    }
  });

  it("Test 4: maps missing public.rate_limits schema (P2021) and raw store throws to 503 without leaking internals", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const missingTableErr = Object.assign(
      new Error("The table `public.rate_limits` does not exist in the current database."),
      {
        name: "PrismaClientKnownRequestError",
        code: "P2021",
        meta: { modelName: "RateLimit", table: "public.rate_limits" },
      },
    );

    const store = createPostgresAccountingStore({
      $queryRaw: vi.fn().mockRejectedValue(missingTableErr),
      aiUsageLog: { create: vi.fn().mockResolvedValue({}) },
    });

    const issued = issueVisitorCookie();
    const res = await executeAiText(
      { tool: "content-repurposer", input: "Missing rate_limits table test" },
      {
        req: makeReq({ cookie: issued.setCookieHeader.split(";")[0]! }),
        store,
      },
    );

    expect(res.response.ok).toBe(false);
    if (!res.response.ok) {
      expect(res.response.error.status).toBe(503);
      expect(res.response.error.code).toBe("misconfigured");
      expect(res.response.error.message).not.toMatch(/P2021|public\.rate_limits|Prisma|table/i);
    }

    // Also verify raw throw from a custom store implementation becomes 503 (never 502/429)
    const customThrowingStore: AiAccountingStore = {
      kind: "postgres",
      checkRateLimit: vi.fn().mockRejectedValue(new Error("ECONNRESET tcp socket failed")),
      reserveBudget: vi.fn(),
      settleBudget: vi.fn(),
      logUsage: vi.fn().mockResolvedValue({ ok: true }),
    };

    const customRes = await executeAiText(
      { tool: "youtube-title-generator", input: "Custom store exception" },
      {
        req: makeReq({ cookie: issued.setCookieHeader.split(";")[0]! }),
        store: customThrowingStore,
      },
    );
    expect(customRes.response.ok).toBe(false);
    if (!customRes.response.ok) {
      expect(customRes.response.error.status).toBe(503);
      expect(customRes.response.error.code).toBe("misconfigured");
      expect(customRes.response.error.message).not.toContain("ECONNRESET");
    }

    errSpy.mockRestore();
  });

  it("Test 5: with AI_MOCK_MODE=true and DATABASE_URL configured, unreachable DB still yields 503 via POST /api/ai (never fake 429)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env["AI_MOCK_MODE"] = "true";
    process.env["DATABASE_URL"] = "postgresql://user:secretpass@127.0.0.1:59999/unavailable";

    mockPrismaState.client = {
      $queryRaw: vi
        .fn()
        .mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:59999")),
      aiUsageLog: { create: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")) },
    };

    expect(resolveAccountingStore({ isMockMode: true }).kind).toBe("postgres");

    const issued = issueVisitorCookie();
    for (let attempt = 1; attempt <= 3; attempt++) {
      const httpRes = await aiPostRoute(
        makeReq(
          { cookie: issued.setCookieHeader.split(";")[0]! },
          {
            operation: "text",
            tool: "youtube-title-generator",
            input: `Attempt ${attempt} in mock mode with failing DATABASE_URL`,
          },
        ),
      );

      expect(httpRes.status).toBe(503);
      expect(httpRes.status).not.toBe(429);
      expect(httpRes.headers.get("Retry-After")).toBeNull();

      const body = (await httpRes.json()) as {
        ok: false;
        error: { code: string; status: number; message: string };
      };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("misconfigured");
      expect(body.error.status).toBe(503);
      expect(body.error.message).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|secretpass|postgresql/i);
    }

    errSpy.mockRestore();
  });

  it("Test 6: preserves existing failClosed contract on rateLimit() unless throwOnStorageError is enabled", async () => {
    const brokenDb = {
      $queryRaw: vi.fn().mockRejectedValue(new Error("DB offline")),
    };

    const legacyClosed = await rateLimit("links:create:1.2.3.4", 60, 5, {
      db: brokenDb,
      failClosed: true,
    });
    expect(legacyClosed).toEqual({ allowed: false, remaining: 0, retryAfter: 60 });

    await expect(
      rateLimit("ai_vis_min:abc", 60, 6, {
        db: brokenDb,
        failClosed: true,
        throwOnStorageError: true,
      }),
    ).rejects.toBeInstanceOf(RateLimitStorageError);
  });
});
