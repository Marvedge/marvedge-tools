import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import {
  buildAppCsp,
  buildGoHtmlCsp,
  generateCspNonce,
  getCommonSecurityHeaders,
  getLockedCorsHeaders,
} from "@/lib/links/security-headers";
import { proxy } from "../../proxy";
import {
  GET as rlCleanupGet,
  PUT as rlCleanupPut,
  runRateLimitCleanupService,
} from "../../app/api/cron/rate-limit-cleanup/route";
import { GET as cspGet, POST as cspPost } from "../../app/api/security/csp-report/route";

describe("security headers, CSP nonces, and rate-limit cleanup (T-00040)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("generates unique CSPRNG nonces per request", () => {
    const n1 = generateCspNonce();
    const n2 = generateCspNonce();
    expect(n1).not.toBe(n2);
    expect(n1.length).toBeGreaterThanOrEqual(20);
  });

  it("allows Cloudflare Turnstile connect/frame sources only when Turnstile is active", () => {
    vi.stubEnv("ENABLE_TURNSTILE_REPORTING", "");
    vi.stubEnv("AI_BOT_PROTECTION_MODE", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SITE_KEY", "");

    const strictDefault = buildAppCsp("n1", true);
    expect(strictDefault).toContain("connect-src 'self';");
    expect(strictDefault).toContain("frame-src 'self';");
    expect(strictDefault).not.toContain("challenges.cloudflare.com");

    vi.stubEnv("TURNSTILE_SECRET_KEY", "ts-secret");
    const withAiTurnstile = buildAppCsp("n2", true);
    expect(withAiTurnstile).toContain("connect-src 'self' https://challenges.cloudflare.com");
    expect(withAiTurnstile).toContain("frame-src 'self' https://challenges.cloudflare.com");

    vi.stubEnv("AI_BOT_PROTECTION_MODE", "origin_only");
    const withOriginOnlyOverride = buildAppCsp("n3", true);
    expect(withOriginOnlyOverride).not.toContain("challenges.cloudflare.com");

    vi.stubEnv("ENABLE_TURNSTILE_REPORTING", "true");
    const withReporting = buildAppCsp("n4", true);
    expect(withReporting).toContain("connect-src 'self' https://challenges.cloudflare.com");
    expect(withReporting).toContain("frame-src 'self' https://challenges.cloudflare.com");
  });

  it("builds strict production App CSP without unsafe-inline or unsafe-eval in script-src", () => {
    const csp = buildAppCsp("abc-nonce", true);
    expect(csp).toContain("script-src 'self' 'nonce-abc-nonce' 'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("media-src 'self' blob:");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).toContain("report-uri /api/security/csp-report");
  });

  it("builds ultra-strict /go/[code] HTML CSP with script-src none and nonce styles", () => {
    const csp = buildGoHtmlCsp("go-nonce", true);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("style-src 'nonce-go-nonce'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("'unsafe-inline'");
  });

  it("proxy.ts attaches unique CSP nonce and all security headers per request", () => {
    vi.stubEnv("NODE_ENV", "production");
    const req1 = new NextRequest("https://marvedge.com/link-shortener");
    const req2 = new NextRequest("https://marvedge.com/link-shortener");
    const res1 = proxy(req1);
    const res2 = proxy(req2);

    const csp1 = res1.headers.get("Content-Security-Policy") ?? "";
    const csp2 = res2.headers.get("Content-Security-Policy") ?? "";
    expect(csp1).toContain("frame-ancestors 'none'");
    expect(csp1).not.toBe(csp2); // Unique nonce per request

    expect(res1.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res1.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res1.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(res1.headers.get("Permissions-Policy")).toContain("camera=()");
    expect(res1.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(res1.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(res1.headers.get("Strict-Transport-Security")).toContain("preload");
  });

  it("getCommonSecurityHeaders supports no-referrer for redirect pages", () => {
    const h = getCommonSecurityHeaders({ referrerPolicy: "no-referrer", isProd: true });
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    expect(h["Strict-Transport-Security"]).toContain("max-age=63072000");
  });

  it("getLockedCorsHeaders locks origin and never returns wildcard '*'", () => {
    const reqAllowed = new Request("https://marvedge.com/api/links/report", {
      headers: { origin: "https://marvedge.com" },
    });
    expect(getLockedCorsHeaders(reqAllowed, "https://marvedge.com")).toEqual({
      "Access-Control-Allow-Origin": "https://marvedge.com",
      Vary: "Origin",
    });

    const reqEvil = new Request("https://marvedge.com/api/links/report", {
      headers: { origin: "https://attacker.example" },
    });
    expect(getLockedCorsHeaders(reqEvil, "https://marvedge.com")).toEqual({});
  });

  it("CSP report endpoint enforces POST, 8KiB cap, and returns 204 on valid report", async () => {
    expect((await cspGet()).status).toBe(405);
    const bigRes = await cspPost(
      new Request("https://marvedge.com/api/security/csp-report", {
        method: "POST",
        body: "x".repeat(9000),
      }),
    );
    expect(bigRes.status).toBe(413);

    const okRes = await cspPost(
      new Request("https://marvedge.com/api/security/csp-report", {
        method: "POST",
        headers: { "content-type": "application/csp-report", "x-nf-client-connection-ip": "203.0.113.10" },
        body: JSON.stringify({ "csp-report": { "violated-directive": "script-src" } }),
      }),
    );
    expect(okRes.status).toBe(204);
  });

  it("rate-limit cleanup cron route guards auth/methods and bounds batch loops", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await rlCleanupPut()).status).toBe(405);
    expect(
      (await rlCleanupGet(new Request("https://marvedge.com/api/cron/rate-limit-cleanup"))).status,
    ).toBe(503);

    let calls = 0;
    const mockDb = {
      $queryRaw: async () => {
        calls += 1;
        // First 2 batches return full batchSize=100, 3rd returns 25 -> stops cleanly
        return [{ deleted: calls < 3 ? 100 : 25 }];
      },
      auditLog: { create: async () => ({}) },
    };

    const res = await runRateLimitCleanupService({ db: mockDb, batchSize: 100, maxBatches: 10 });
    expect(res.ok).toBe(true);
    expect(res.batches).toBe(3);
    expect(res.totalDeleted).toBe(225);
    expect(res.boundedStop).toBe(false);
  });
});
