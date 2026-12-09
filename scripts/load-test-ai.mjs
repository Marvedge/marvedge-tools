#!/usr/bin/env node
/**
 * Bounded, repeatable AI Gateway load test runner.
 *
 * Modes:
 *   1. `local-mock` (default): Spins up an ephemeral local HTTP harness on 127.0.0.1
 *      enforcing validation, rate limiting, and mock $0 accounting without calling
 *      external providers or requiring API keys.
 *   2. `http`: Targets an explicit running `/api/ai` endpoint (e.g. local Next.js dev
 *      in mock mode or staging with explicit `--allow-remote`).
 */

import http from "node:http";
import { performance } from "node:perf_hooks";

export const LOAD_TEST_BOUNDS = {
  defaultMode: "local-mock",
  defaultConcurrency: 5,
  defaultRequests: 60,
  defaultDurationMs: 15_000,
  defaultRateLimitPerMinute: 40,
  defaultRequestTimeoutMs: 5_000,
  defaultMaxP95Ms: 1_500,
  defaultMaxServerErrors: 0,
  hardMaxConcurrency: 50,
  hardMaxRequests: 2_000,
  hardMaxDurationMs: 60_000,
  hardMaxRequestTimeoutMs: 60_000,
};

export function clampOption(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

export function isLocalTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function parseLoadTestArgs(argv) {
  const opts = {
    mode: LOAD_TEST_BOUNDS.defaultMode,
    target: "http://127.0.0.1:3000/api/ai",
    concurrency: LOAD_TEST_BOUNDS.defaultConcurrency,
    requests: LOAD_TEST_BOUNDS.defaultRequests,
    durationMs: LOAD_TEST_BOUNDS.defaultDurationMs,
    rateLimitPerMin: LOAD_TEST_BOUNDS.defaultRateLimitPerMinute,
    requestTimeoutMs: LOAD_TEST_BOUNDS.defaultRequestTimeoutMs,
    maxP95Ms: LOAD_TEST_BOUNDS.defaultMaxP95Ms,
    maxServerErrors: LOAD_TEST_BOUNDS.defaultMaxServerErrors,
    allowRemote: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--allow-remote") {
      opts.allowRemote = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--mode" && next) {
      opts.mode = next === "http" ? "http" : "local-mock";
      i++;
    } else if (arg === "--target" && next) {
      opts.target = next;
      i++;
    } else if (arg === "--concurrency" && next) {
      opts.concurrency = clampOption(
        next,
        opts.concurrency,
        1,
        LOAD_TEST_BOUNDS.hardMaxConcurrency,
      );
      i++;
    } else if (arg === "--requests" && next) {
      opts.requests = clampOption(
        next,
        opts.requests,
        1,
        LOAD_TEST_BOUNDS.hardMaxRequests,
      );
      i++;
    } else if (arg === "--duration-ms" && next) {
      opts.durationMs = clampOption(
        next,
        opts.durationMs,
        500,
        LOAD_TEST_BOUNDS.hardMaxDurationMs,
      );
      i++;
    } else if (arg === "--rate-limit" && next) {
      opts.rateLimitPerMin = clampOption(next, opts.rateLimitPerMin, 1, 10_000);
      i++;
    } else if (arg === "--max-p95-ms" && next) {
      opts.maxP95Ms = clampOption(next, opts.maxP95Ms, 10, 60_000);
      i++;
    } else if (arg === "--request-timeout-ms" && next) {
      opts.requestTimeoutMs = clampOption(
        next,
        opts.requestTimeoutMs,
        50,
        LOAD_TEST_BOUNDS.hardMaxRequestTimeoutMs,
      );
      i++;
    } else if (arg === "--max-5xx" && next) {
      opts.maxServerErrors = clampOption(next, opts.maxServerErrors, 0, 10_000);
      i++;
    }
  }

  return opts;
}

export function computePercentile(sortedValues, percentile) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  const idx = Math.ceil((percentile / 100) * sortedValues.length) - 1;
  const bounded = Math.min(sortedValues.length - 1, Math.max(0, idx));
  return Math.round(sortedValues[bounded] * 100) / 100;
}

export function summarizeLoadResults(params) {
  const {
    mode,
    target,
    concurrency,
    scheduledRequests,
    durationMs,
    samples,
    accounting,
    thresholds,
  } = params;

  const completedRequests = samples.length;
  const sortedLatencies = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
  const sumLatency = sortedLatencies.reduce((acc, v) => acc + v, 0);
  const meaningfulPercentiles = completedRequests >= 20;

  /** @type {Record<string, number>} */
  const statusDistribution = {};
  /** @type {Record<string, number>} */
  const errorCodeDistribution = {};
  let rateLimitedCount = 0;
  let serverErrorCount = 0;
  let timeoutOrProviderErrorCount = 0;
  let networkErrorCount = 0;

  for (const s of samples) {
    const statusKey = String(s.status);
    statusDistribution[statusKey] = (statusDistribution[statusKey] ?? 0) + 1;
    if (s.status === 429) rateLimitedCount += 1;
    if (s.status >= 500) serverErrorCount += 1;
    if (s.status === 0) networkErrorCount += 1;
    if (s.errorCode) {
      errorCodeDistribution[s.errorCode] = (errorCodeDistribution[s.errorCode] ?? 0) + 1;
      if (s.errorCode === "provider_error" || s.errorCode === "timeout") {
        timeoutOrProviderErrorCount += 1;
      }
    }
  }

  const p50Ms = meaningfulPercentiles ? computePercentile(sortedLatencies, 50) : null;
  const p95Ms = meaningfulPercentiles ? computePercentile(sortedLatencies, 95) : null;
  const p99Ms = meaningfulPercentiles ? computePercentile(sortedLatencies, 99) : null;
  const avgMs =
    completedRequests > 0 ? Math.round((sumLatency / completedRequests) * 100) / 100 : 0;
  const maxMs =
    sortedLatencies.length > 0
      ? Math.round(sortedLatencies[sortedLatencies.length - 1] * 100) / 100
      : 0;
  const throughputRps =
    durationMs > 0 ? Math.round((completedRequests / (durationMs / 1000)) * 100) / 100 : 0;

  const thresholdFailures = [];
  if (completedRequests === 0) {
    thresholdFailures.push("No requests completed.");
  }
  const totalTransportOr5xx = serverErrorCount + networkErrorCount;
  if (totalTransportOr5xx > thresholds.maxServerErrors) {
    thresholdFailures.push(
      `5xx/network failures (${totalTransportOr5xx}) exceeded max threshold (${thresholds.maxServerErrors}).`,
    );
  }
  if (p95Ms !== null && p95Ms > thresholds.maxP95Ms) {
    thresholdFailures.push(
      `p95 latency (${p95Ms}ms) exceeded threshold (${thresholds.maxP95Ms}ms).`,
    );
  } else if (p95Ms === null && maxMs > thresholds.maxP95Ms) {
    thresholdFailures.push(
      `max latency (${maxMs}ms) exceeded threshold (${thresholds.maxP95Ms}ms).`,
    );
  }

  if (accounting && accounting.consistent === false) {
    thresholdFailures.push(accounting.reason || "Accounting consistency verification failed.");
  }

  return {
    passed: thresholdFailures.length === 0,
    thresholdFailures,
    mode,
    target,
    concurrency,
    scheduledRequests,
    completedRequests,
    durationMs: Math.round(durationMs),
    throughputRps,
    latencyMs: {
      meaningfulPercentiles,
      avg: avgMs,
      max: maxMs,
      p50: p50Ms,
      p95: p95Ms,
      p99: p99Ms,
    },
    statusDistribution,
    errorCodeDistribution,
    rateLimitedCount,
    timeoutOrProviderErrorCount,
    serverErrorCount,
    networkErrorCount,
    accounting: accounting ?? { verified: false, mode: "external_http" },
  };
}

function startLocalMockGatewayHarness(rateLimitPerMin) {
  let requestsSeen = 0;
  let allowedCount = 0;
  let rateLimited = 0;
  const realSpendMicrousd = 0;

  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/api/ai") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: { code: "not_found" } }));
      return;
    }

    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      requestsSeen += 1;
      let parsed = null;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: { code: "validation_error" } }));
        return;
      }

      if (!parsed || typeof parsed !== "object" || parsed.operation !== "text") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: { code: "unsupported_operation" } }));
        return;
      }

      if (requestsSeen > rateLimitPerMin) {
        rateLimited += 1;
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": "30",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "rate_limited",
              message: "Rate limit exceeded in local mock load harness.",
              status: 429,
              retryAfter: 30,
            },
          }),
        );
        return;
      }

      allowedCount += 1;
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            data: { text: "---TITLES---\n1. Mock Load Item" },
            meta: {
              provider: "mock",
              isMock: true,
              cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock" },
            },
          }),
        );
      }, 2);
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind ephemeral local mock server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}/api/ai`,
        getLedgerSummary: (observed200Count, observed429Count) => {
          const matches =
            allowedCount === observed200Count &&
            rateLimited === observed429Count &&
            realSpendMicrousd === 0;
          return {
            verified: true,
            consistent: matches,
            allowedCount,
            rateLimited,
            realSpendMicrousd,
            reason: matches
              ? undefined
              : `Ledger mismatch: allowed=${allowedCount}/${observed200Count}, limited=${rateLimited}/${observed429Count}`,
          };
        },
        close: () =>
          new Promise((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

export async function runLoadTest(rawOptions = {}) {
  const opts = {
    mode: rawOptions.mode === "http" ? "http" : "local-mock",
    target: rawOptions.target || "http://127.0.0.1:3000/api/ai",
    concurrency: clampOption(
      rawOptions.concurrency,
      LOAD_TEST_BOUNDS.defaultConcurrency,
      1,
      LOAD_TEST_BOUNDS.hardMaxConcurrency,
    ),
    requests: clampOption(
      rawOptions.requests,
      LOAD_TEST_BOUNDS.defaultRequests,
      1,
      LOAD_TEST_BOUNDS.hardMaxRequests,
    ),
    durationMs: clampOption(
      rawOptions.durationMs,
      LOAD_TEST_BOUNDS.defaultDurationMs,
      500,
      LOAD_TEST_BOUNDS.hardMaxDurationMs,
    ),
    rateLimitPerMin: clampOption(
      rawOptions.rateLimitPerMin,
      LOAD_TEST_BOUNDS.defaultRateLimitPerMinute,
      1,
      10_000,
    ),
    requestTimeoutMs: clampOption(
      rawOptions.requestTimeoutMs,
      LOAD_TEST_BOUNDS.defaultRequestTimeoutMs,
      50,
      LOAD_TEST_BOUNDS.hardMaxRequestTimeoutMs,
    ),
    maxP95Ms: clampOption(
      rawOptions.maxP95Ms,
      LOAD_TEST_BOUNDS.defaultMaxP95Ms,
      10,
      60_000,
    ),
    maxServerErrors: clampOption(
      rawOptions.maxServerErrors,
      LOAD_TEST_BOUNDS.defaultMaxServerErrors,
      0,
      10_000,
    ),
    allowRemote: Boolean(rawOptions.allowRemote),
  };

  if (opts.mode === "http" && !opts.allowRemote && !isLocalTargetUrl(opts.target)) {
    throw new Error(
      `Refusing to run HTTP load test against non-localhost URL (${opts.target}) without explicit --allow-remote flag.`,
    );
  }

  const harness =
    opts.mode === "local-mock" ? await startLocalMockGatewayHarness(opts.rateLimitPerMin) : null;
  const targetUrl = harness ? harness.url : opts.target;

  const samples = [];
  let nextIdx = 0;
  const deadline = performance.now() + opts.durationMs;
  const startedAt = performance.now();

  const worker = async () => {
    while (nextIdx < opts.requests && performance.now() < deadline) {
      const remainingMs = Math.ceil(deadline - performance.now());
      if (remainingMs <= 0) break;
      const idx = nextIdx++;
      const timeoutMs = Math.min(opts.requestTimeoutMs, remainingMs);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("request_timeout")), timeoutMs);
      const t0 = performance.now();
      try {
        const res = await fetch(targetUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: new URL(targetUrl).origin,
          },
          body: JSON.stringify({
            operation: "text",
            tool: "youtube-title-generator",
            input: `Load verification prompt #${idx}: testing gateway concurrency safely.`,
          }),
          signal: controller.signal,
        });
        const body = await res.json().catch(() => null);
        const latencyMs = performance.now() - t0;
        samples.push({
          status: res.status,
          latencyMs,
          errorCode: body && body.ok === false ? body.error?.code ?? null : null,
        });
      } catch (err) {
        const isTimeout =
          controller.signal.aborted ||
          (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"));
        samples.push({
          status: 0,
          latencyMs: performance.now() - t0,
          errorCode: isTimeout ? "timeout" : "network_error",
        });
      } finally {
        clearTimeout(timer);
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: opts.concurrency }, () => worker()));
  } finally {
    if (harness) {
      await harness.close();
    }
  }

  const totalDurationMs = performance.now() - startedAt;
  const okCount = samples.filter((s) => s.status === 200).length;
  const limitedCount = samples.filter((s) => s.status === 429).length;
  const accounting = harness ? harness.getLedgerSummary(okCount, limitedCount) : undefined;

  return summarizeLoadResults({
    mode: opts.mode,
    target: targetUrl,
    concurrency: opts.concurrency,
    scheduledRequests: opts.requests,
    durationMs: totalDurationMs,
    samples,
    accounting,
    thresholds: {
      maxP95Ms: opts.maxP95Ms,
      maxServerErrors: opts.maxServerErrors,
    },
  });
}

function formatSummary(summary) {
  const lines = [
    "Marvedge AI Gateway Load Test Summary",
    `  Mode:          ${summary.mode} (target: ${summary.target})`,
    `  Requests:      ${summary.completedRequests} completed / ${summary.scheduledRequests} scheduled (concurrency=${summary.concurrency})`,
    `  Duration:      ${summary.durationMs} ms (${summary.throughputRps} req/s)`,
    `  Latency (ms):  avg=${summary.latencyMs.avg}, max=${summary.latencyMs.max}, p50=${summary.latencyMs.p50 ?? "N/A (<20)"}, p95=${summary.latencyMs.p95 ?? "N/A (<20)"}, p99=${summary.latencyMs.p99 ?? "N/A (<20)"}`,
    `  HTTP Statuses: ${JSON.stringify(summary.statusDistribution)}`,
    `  Error Codes:   ${JSON.stringify(summary.errorCodeDistribution)}`,
    `  Rate Limited:  ${summary.rateLimitedCount} | Provider/Timeout Failures: ${summary.timeoutOrProviderErrorCount}`,
    `  Accounting:    ${summary.accounting.verified ? `consistent=${summary.accounting.consistent}, realSpendMicrousd=${summary.accounting.realSpendMicrousd}` : "external target (check admin dashboard)"}`,
    `  Result:        ${summary.passed ? "PASS" : `FAIL (${summary.thresholdFailures.join("; ")})`}`,
  ];
  return lines.join("\n");
}

async function main() {
  const opts = parseLoadTestArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: node scripts/load-test-ai.mjs [--mode local-mock|http] [--target URL] [--concurrency N<=50] [--requests N<=2000] [--duration-ms MS<=60000] [--rate-limit N] [--request-timeout-ms MS<=60000] [--max-p95-ms MS] [--max-5xx N] [--allow-remote] [--json]",
    );
    return;
  }

  const summary = await runLoadTest(opts);
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatSummary(summary));
  }

  if (!summary.passed) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("load-test-ai.mjs");

if (isDirectExecution) {
  main().catch((err) => {
    console.error(`Load test aborted: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
