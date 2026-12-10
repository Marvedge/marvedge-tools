// @vitest-environment node
import http from "node:http";
import { describe, expect, it } from "vitest";
import {
  LOAD_TEST_BOUNDS,
  computePercentile,
  isLocalTargetUrl,
  parseLoadTestArgs,
  runLoadTest,
  summarizeLoadResults,
} from "../../scripts/load-test-ai.mjs";

describe("AI Gateway Bounded Load Test Runner", () => {
  it("clamps CLI options within hard safety bounds and detects localhost targets", () => {
    const parsed = parseLoadTestArgs([
      "--mode",
      "http",
      "--concurrency",
      "999",
      "--requests",
      "999999",
      "--duration-ms",
      "999999",
    ]);

    expect(parsed.mode).toBe("http");
    expect(parsed.concurrency).toBe(LOAD_TEST_BOUNDS.hardMaxConcurrency);
    expect(parsed.requests).toBe(LOAD_TEST_BOUNDS.hardMaxRequests);
    expect(parsed.durationMs).toBe(LOAD_TEST_BOUNDS.hardMaxDurationMs);

    expect(isLocalTargetUrl("http://127.0.0.1:3000/api/ai")).toBe(true);
    expect(isLocalTargetUrl("http://localhost:3000/api/ai")).toBe(true);
    expect(isLocalTargetUrl("https://tools.marvedge.com/api/ai")).toBe(false);
  });

  it("refuses remote HTTP load tests without explicit --allow-remote flag", async () => {
    await expect(
      runLoadTest({
        mode: "http",
        target: "https://tools.marvedge.com/api/ai",
        requests: 5,
      }),
    ).rejects.toThrow(/--allow-remote/);
  });

  it("computes percentiles accurately and flags threshold failures cleanly", () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(computePercentile(sorted, 50)).toBe(50);
    expect(computePercentile(sorted, 95)).toBe(95);
    expect(computePercentile(sorted, 99)).toBe(99);

    const failing = summarizeLoadResults({
      mode: "local-mock",
      target: "http://127.0.0.1/api/ai",
      concurrency: 4,
      scheduledRequests: 25,
      durationMs: 1000,
      samples: Array.from({ length: 25 }, (_, i) => ({
        status: i === 0 ? 502 : 200,
        latencyMs: 2000,
        errorCode: i === 0 ? "provider_error" : null,
      })),
      accounting: { verified: true, consistent: true, realSpendMicrousd: 0 },
      thresholds: { maxP95Ms: 500, maxServerErrors: 0 },
    });

    expect(failing.passed).toBe(false);
    expect(failing.serverErrorCount).toBe(1);
    expect(failing.thresholdFailures.length).toBeGreaterThanOrEqual(2);
  });

  it("runs a bounded local-mock load smoke test verifying rate limits and $0 accounting", async () => {
    const summary = await runLoadTest({
      mode: "local-mock",
      concurrency: 4,
      requests: 30,
      rateLimitPerMin: 20,
      maxP95Ms: 2000,
      maxServerErrors: 0,
    });

    expect(summary.passed).toBe(true);
    expect(summary.completedRequests).toBe(30);
    expect(summary.statusDistribution["200"]).toBe(20);
    expect(summary.statusDistribution["429"]).toBe(10);
    expect(summary.rateLimitedCount).toBe(10);
    expect(summary.latencyMs.p50).not.toBeNull();
    expect(summary.latencyMs.p95).not.toBeNull();
    expect(summary.latencyMs.p99).not.toBeNull();
    expect(summary.accounting.verified).toBe(true);
    expect(summary.accounting.consistent).toBe(true);
    expect(summary.accounting.realSpendMicrousd).toBe(0);
  });

  it("aborts unresponsive HTTP targets within bounded per-request timeout and records timeouts", async () => {
    const openSockets = new Set<import("node:net").Socket>();
    const hangingServer = http.createServer((_req, _res) => {
      // Intentionally hang without sending response headers or body
    });
    hangingServer.on("connection", (socket) => {
      openSockets.add(socket);
      socket.on("close", () => openSockets.delete(socket));
    });

    await new Promise<void>((resolve) => hangingServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = hangingServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Expected numeric port");
    }

    const startedAt = Date.now();
    try {
      const summary = await runLoadTest({
        mode: "http",
        target: `http://127.0.0.1:${addr.port}/api/ai`,
        concurrency: 2,
        requests: 2,
        requestTimeoutMs: 120,
        durationMs: 2_000,
        maxP95Ms: 2_000,
        maxServerErrors: 0,
      });
      const elapsedMs = Date.now() - startedAt;

      expect(elapsedMs).toBeLessThan(1_500);
      expect(summary.passed).toBe(false);
      expect(summary.completedRequests).toBe(2);
      expect(summary.networkErrorCount).toBe(2);
      expect(summary.timeoutOrProviderErrorCount).toBe(2);
      expect(summary.errorCodeDistribution.timeout).toBe(2);
    } finally {
      for (const socket of openSockets) socket.destroy();
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    }
  });
});
