import { describe, it, expect, vi, afterEach } from "vitest";
import { handlePublicReportPost, extractShortCode } from "@/lib/links/reporting.server";
import { GET as reportGet } from "../../app/api/links/report/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createReportMockDb(initialLinks: Record<string, any> = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shortLinks = new Map<string, any>(Object.entries(initialLinks));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const abuseReports: any[] = [];

  return {
    _shortLinks: shortLinks,
    _abuseReports: abuseReports,
    from: (table: string) => {
      if (table === "short_links") {
        let codeFilter = "";
        const query = {
          select: () => query,
          eq: (_col: string, val: string) => {
            codeFilter = val;
            return query;
          },
          maybeSingle: async () => ({
            data: shortLinks.has(codeFilter) ? { ...shortLinks.get(codeFilter) } : null,
            error: null,
          }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          update: (patch: any) => ({
            eq: async (_col: string, val: string) => {
              if (shortLinks.has(val)) {
                shortLinks.set(val, { ...shortLinks.get(val), ...patch });
              }
              return { error: null };
            },
          }),
        };
        return query;
      }

      if (table === "abuse_reports") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const filters: Record<string, any> = {};
        const query = {
          select: () => query,
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return query;
          },
          then: (resolve: (val: unknown) => void) => {
            const list = abuseReports.filter(
              (r) =>
                (filters.link_id === undefined || r.link_id === filters.link_id) &&
                (filters.status === undefined || r.status === filters.status),
            );
            resolve({ data: list, error: null });
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          insert: async (row: any) => {
            const dup = abuseReports.some(
              (r) => r.link_id === row.link_id && r.reporter_ip_hash === row.reporter_ip_hash,
            );
            if (dup) {
              return { error: { code: "23505", message: "unique_violation" } };
            }
            abuseReports.push({ id: `rep-${abuseReports.length + 1}`, ...row });
            return { error: null };
          },
        };
        return query;
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function makeReportRequest(body: unknown, origin = "https://marvedge.com") {
  return new Request("https://marvedge.com/api/links/report", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "marvedge.com",
      origin,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("public reporting API: POST /api/links/report", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("extracts short codes from raw slugs, relative /go/ paths, and full URLs", () => {
    expect(extractShortCode("abc123")).toBe("abc123");
    expect(extractShortCode("/go/my-link?foo=1")).toBe("my-link");
    expect(extractShortCode("https://marvedge.com/go/Test_99")).toBe("Test_99");
    expect(extractShortCode("not a valid url")).toBeNull();
  });

  it("rejects unsupported methods with 405", async () => {
    expect((await reportGet()).status).toBe(405);
  });

  it("rejects cross-origin POST with 403 and oversized payloads with 413", async () => {
    const crossRes = await handlePublicReportPost(
      makeReportRequest({ target: "abc123", reason: "spam" }, "https://evil.example"),
    );
    expect(crossRes.status).toBe(403);

    const bigBody = JSON.stringify({ target: "abc123", reason: "spam", details: "x".repeat(20_000) });
    const bigRes = await handlePublicReportPost(makeReportRequest(bigBody));
    expect(bigRes.status).toBe(413);
  });

  it("maintains strict enumeration parity between existing, non-existing, and honeypot submissions", async () => {
    const db = createReportMockDb({
      exists1: { code: "exists1", status: "active", report_count: 0 },
    });
    const deps = {
      db,
      publicSiteUrl: "https://marvedge.com",
      getIdentityFn: () => ({ kind: "ip" as const, hash: "iphash-1" }),
      rateLimitFn: async () => ({ allowed: true, remaining: 4, retryAfter: 0 }),
    };

    const resExisting = await handlePublicReportPost(
      makeReportRequest({ target: "https://marvedge.com/go/exists1", reason: "phishing" }),
      deps,
    );
    const resMissing = await handlePublicReportPost(
      makeReportRequest({ target: "https://marvedge.com/go/does-not-exist", reason: "phishing" }),
      deps,
    );
    const resHoneypot = await handlePublicReportPost(
      makeReportRequest({ target: "exists1", reason: "phishing", website: "http://bot.spam" }),
      deps,
    );

    expect(resExisting.status).toBe(202);
    expect(resMissing.status).toBe(202);
    expect(resHoneypot.status).toBe(202);

    const j1 = await resExisting.json();
    const j2 = await resMissing.json();
    const j3 = await resHoneypot.json();
    expect(j1).toEqual(j2);
    expect(j2).toEqual(j3);
    expect(db._abuseReports).toHaveLength(1);
  });

  it("handles replay dedupe, rate limit flood (429), Turnstile, and auto-escalation", async () => {
    const db = createReportMockDb({
      badlink: { code: "badlink", status: "active", report_count: 0 },
    });

    // Replay from same IP returns uniform 202 and inserts only once
    for (const _ of [1, 2]) {
      const r = await handlePublicReportPost(
        makeReportRequest({ target: "badlink", reason: "malware", contact: "sec@example.com" }),
        {
          db,
          publicSiteUrl: "https://marvedge.com",
          getIdentityFn: () => ({ kind: "ip", hash: "ip-a" }),
          rateLimitFn: async () => ({ allowed: true, remaining: 5, retryAfter: 0 }),
          autoFlagThreshold: 2,
        },
      );
      expect(r.status).toBe(202);
    }
    expect(db._abuseReports).toHaveLength(1);
    expect(db._shortLinks.get("badlink").status).toBe("active");

    // Second distinct verified IP triggers auto-escalation at threshold 2
    const r2 = await handlePublicReportPost(
      makeReportRequest({ target: "badlink", reason: "phishing" }),
      {
        db,
        publicSiteUrl: "https://marvedge.com",
        getIdentityFn: () => ({ kind: "ip", hash: "ip-b" }),
        rateLimitFn: async () => ({ allowed: true, remaining: 5, retryAfter: 0 }),
        autoFlagThreshold: 2,
      },
    );
    expect(r2.status).toBe(202);
    expect(db._shortLinks.get("badlink").status).toBe("pending_review");

    // Rate limit flood -> 429
    const rFlood = await handlePublicReportPost(
      makeReportRequest({ target: "badlink", reason: "spam" }),
      {
        db,
        publicSiteUrl: "https://marvedge.com",
        getIdentityFn: () => ({ kind: "ip", hash: "ip-c" }),
        rateLimitFn: async () => ({ allowed: false, remaining: 0, retryAfter: 120 }),
      },
    );
    expect(rFlood.status).toBe(429);
    expect(rFlood.headers.get("Retry-After")).toBe("120");

    // Turnstile failure -> 400
    vi.stubEnv("ENABLE_TURNSTILE_REPORTING", "true");
    const rCaptcha = await handlePublicReportPost(
      makeReportRequest({ target: "badlink", reason: "spam", turnstileToken: "bad" }),
      {
        db,
        publicSiteUrl: "https://marvedge.com",
        getIdentityFn: () => ({ kind: "ip", hash: "ip-d" }),
        rateLimitFn: async () => ({ allowed: true, remaining: 5, retryAfter: 0 }),
        verifyTurnstileFn: async () => false,
      },
    );
    expect(rCaptcha.status).toBe(400);
  });
});
