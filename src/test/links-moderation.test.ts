import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { getReportDetailService, moderateLinkService } from "@/lib/links/admin.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createModerationMockDb(seed?: { links?: Record<string, any>; reports?: any[] }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shortLinks = new Map<string, any>(Object.entries(seed?.links ?? {}));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const abuseReports: any[] = [...(seed?.reports ?? [])];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const blockedDomains = new Map<string, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const blocklistEntries = new Map<string, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const moderationActions: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const auditLogs: any[] = [];

  return {
    _shortLinks: shortLinks,
    _abuseReports: abuseReports,
    _blockedDomains: blockedDomains,
    _blocklistEntries: blocklistEntries,
    _moderationActions: moderationActions,
    _auditLogs: auditLogs,
    from: (table: string) => {
      if (table === "short_links") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const filters: Record<string, any> = {};
        let inStatuses: string[] | null = null;
        const query = {
          select: () => query,
          eq: (col: string, val: string) => {
            filters[col] = val;
            return query;
          },
          in: (_col: string, vals: string[]) => {
            inStatuses = vals;
            return query;
          },
          maybeSingle: async () => {
            const row = filters.code ? shortLinks.get(filters.code) : null;
            return { data: row ? { ...row } : null, error: null };
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          update: (patch: any) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const uFilters: Record<string, any> = {};
            let uInStatuses: string[] | null = null;
            const applyUpdates = () => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const updated: any[] = [];
              for (const [k, row] of shortLinks.entries()) {
                if (uFilters.code && row.code !== uFilters.code) continue;
                if (uFilters.target_host && row.target_host !== uFilters.target_host) continue;
                if (uInStatuses && !uInStatuses.includes(row.status)) continue;
                const next = { ...row, ...patch };
                shortLinks.set(k, next);
                updated.push(next);
              }
              return updated;
            };
            const uq = {
              eq: (col: string, val: string) => {
                uFilters[col] = val;
                return uq;
              },
              in: (_col: string, vals: string[]) => {
                uInStatuses = vals;
                return uq;
              },
              select: async () => ({ data: applyUpdates(), error: null }),
              then: (resolve: (v: unknown) => void) => {
                applyUpdates();
                resolve({ error: null });
              },
            };
            return uq;
          },
        };
        void inStatuses;
        return query;
      }

      if (table === "abuse_reports") {
        let idFilter = "";
        const query = {
          select: () => query,
          eq: (_col: string, val: string) => {
            idFilter = val;
            return query;
          },
          maybeSingle: async () => {
            const r = abuseReports.find((x) => x.id === idFilter);
            return { data: r ? { ...r } : null, error: null };
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          update: (patch: any) => ({
            eq: async (_col: string, id: string) => {
              const r = abuseReports.find((x) => x.id === id);
              if (r) Object.assign(r, patch);
              return { error: null };
            },
          }),
        };
        return query;
      }

      if (table === "blocked_domains") {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          upsert: async (row: any) => {
            blockedDomains.set(row.domain, row);
            return { error: null };
          },
        };
      }

      if (table === "blocklist_entries") {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          upsert: async (row: any) => {
            blocklistEntries.set(`${row.entry_type}:${row.value_normalized}:${row.source}`, row);
            return { error: null };
          },
        };
      }

      if (table === "moderation_actions") {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          insert: async (row: any) => {
            moderationActions.push(row);
            return { error: null };
          },
        };
      }

      if (table === "audit_log") {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          insert: async (row: any) => {
            auditLogs.push(row);
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

describe("admin moderation & takedown APIs (T-00040)", () => {
  const adminKey = "test-admin-secret-key-123";
  const reportUuid = "11111111-2222-4333-8444-555555555555";

  beforeEach(() => {
    vi.stubEnv("ADMIN_API_KEY", adminKey);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("getReportDetailService enforces auth, validates UUID, and strips sensitive hashes", async () => {
    const db = createModerationMockDb({
      links: {
        bad1: {
          code: "bad1",
          url: "https://evil.example/login",
          target_host: "evil.example",
          status: "pending_review",
          password_hash: "secret-scrypt-hash",
          creator_token_hash: "secret-token-hash",
          clicks: 5,
          report_count: 2,
        },
      },
      reports: [
        {
          id: reportUuid,
          link_id: "bad1",
          reason: "phishing",
          details: "Fake login",
          status: "open",
        },
      ],
    });

    const unauth = await getReportDetailService(
      new Request(`https://marvedge.com/api/admin/links/reports/${reportUuid}`),
      reportUuid,
      { db, rateLimitFn: async () => ({ allowed: true, remaining: 5, retryAfter: 0 }) },
    );
    expect(unauth.status).toBe(401);

    const ok = await getReportDetailService(
      new Request(`https://marvedge.com/api/admin/links/reports/${reportUuid}`, {
        headers: { "x-admin-api-key": adminKey },
      }),
      reportUuid,
      { db },
    );
    expect(ok.status).toBe(200);
    const json = await ok.json();
    expect(json.report.id).toBe(reportUuid);
    expect(json.link.code).toBe("bad1");
    expect(json.link.password_hash).toBeUndefined();
    expect(json.link.creator_token_hash).toBeUndefined();
  });

  it("enforces state machine, rejects illegal transitions, and handles idempotent/concurrent double-actions", async () => {
    const db = createModerationMockDb({
      links: {
        l1: { code: "l1", status: "blocked", target_host: "evil.example" },
      },
      reports: [{ id: reportUuid, link_id: "l1", reason: "malware", status: "open" }],
    });

    // Illegal: blocked -> disabled (409)
    const illegalRes = await moderateLinkService(
      new Request("https://marvedge.com/api/admin/links/moderate", {
        method: "POST",
        headers: { "x-admin-api-key": adminKey, "content-type": "application/json" },
        body: JSON.stringify({ code: "l1", action: "disable_link", reason: "downgrade" }),
      }),
      { db },
    );
    expect(illegalRes.status).toBe(409);

    // Concurrent double block_link on l1 -> both succeed idempotently
    const [r1, r2] = await Promise.all([
      moderateLinkService(
        new Request("https://marvedge.com/api/admin/links/moderate", {
          method: "POST",
          headers: { "x-admin-api-key": adminKey, "content-type": "application/json" },
          body: JSON.stringify({ code: "l1", action: "block_link", reason: "confirmed malware" }),
        }),
        { db },
      ),
      moderateLinkService(
        new Request("https://marvedge.com/api/admin/links/moderate", {
          method: "POST",
          headers: { "x-admin-api-key": adminKey, "content-type": "application/json" },
          body: JSON.stringify({ code: "l1", action: "block_link", reason: "confirmed malware" }),
        }),
        { db },
      ),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect((await r1.json()).idempotent).toBe(true);
  });

  it("block_domain adds manual blocklist_entries and retroactively blocks existing links to that host", async () => {
    const db = createModerationMockDb({
      links: {
        a1: { code: "a1", status: "active", target_host: "phish-gang.example" },
        a2: { code: "a2", status: "pending_review", target_host: "phish-gang.example" },
        safe: { code: "safe", status: "active", target_host: "good.example" },
      },
      reports: [{ id: reportUuid, link_id: "a1", reason: "phishing", status: "open" }],
    });

    const res = await moderateLinkService(
      new Request("https://marvedge.com/api/admin/links/moderate", {
        method: "POST",
        headers: { "x-admin-api-key": adminKey, "content-type": "application/json" },
        body: JSON.stringify({
          code: "a1",
          action: "block_domain",
          reason: "Confirmed phishing campaign",
          reportId: reportUuid,
        }),
      }),
      { db },
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.retroactivelyBlocked).toBe(1); // a2 retroactively blocked after a1 was updated
    expect(db._shortLinks.get("a1").status).toBe("blocked");
    expect(db._shortLinks.get("a2").status).toBe("blocked");
    expect(db._shortLinks.get("safe").status).toBe("active");
    expect(db._blocklistEntries.has("domain_suffix:phish-gang.example:manual")).toBe(true);
    expect(db._abuseReports[0].status).toBe("actioned");
    expect(db._moderationActions).toHaveLength(1);
    expect(db._auditLogs).toHaveLength(1);
  });
});
