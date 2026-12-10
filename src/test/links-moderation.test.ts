import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { getReportDetailService, moderateLinkService } from "@/lib/links/admin.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createModerationMockDb(seed?: { links?: Record<string, any>; reports?: any[] }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shortLinks = new Map<string, any>(
    Object.entries(seed?.links ?? {}).map(([k, v]) => [
      k,
      {
        ...v,
        targetHost: v.targetHost ?? v.target_host ?? null,
        reportCount: v.reportCount ?? v.report_count ?? 0,
        blockedReason: v.blockedReason ?? v.blocked_reason ?? null,
        blockedAt: v.blockedAt ?? v.blocked_at ?? null,
        createdAt: v.createdAt ?? v.created_at ?? null,
        expiresAt: v.expiresAt ?? v.expires_at ?? null,
      },
    ]),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const abuseReports: any[] = (seed?.reports ?? []).map((r) => ({
    ...r,
    linkId: r.linkId ?? r.link_id,
    reporterContact: r.reporterContact ?? r.reporter_contact ?? null,
    reporterIpHash: r.reporterIpHash ?? r.reporter_ip_hash,
    resolutionNote: r.resolutionNote ?? r.resolution_note ?? null,
    createdAt: r.createdAt ?? r.created_at ?? null,
    resolvedAt: r.resolvedAt ?? r.resolved_at ?? null,
    resolvedBy: r.resolvedBy ?? r.resolved_by ?? null,
  }));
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
    shortLink: {
      findUnique: async ({ where }: { where: { code: string } }) =>
        shortLinks.has(where.code) ? { ...shortLinks.get(where.code) } : null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      update: async ({ where, data }: { where: { code: string }; data: any }) => {
        const existing = shortLinks.get(where.code);
        const next = { ...existing, ...data };
        shortLinks.set(where.code, next);
        return next;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { targetHost?: string; status?: { in?: string[] } };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        data: any;
      }) => {
        let count = 0;
        for (const [k, row] of shortLinks.entries()) {
          if (where.targetHost && row.targetHost !== where.targetHost) continue;
          if (where.status?.in && !where.status.in.includes(row.status)) continue;
          shortLinks.set(k, { ...row, ...data });
          count += 1;
        }
        return { count };
      },
    },
    abuseReport: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const r = abuseReports.find((x) => x.id === where.id);
        return r ? { ...r } : null;
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      update: async ({ where, data }: { where: { id: string }; data: any }) => {
        const r = abuseReports.find((x) => x.id === where.id);
        if (r) Object.assign(r, data);
        return r ?? null;
      },
    },
    blockedDomain: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      upsert: async ({ where, create, update }: { where: { domain: string }; create: any; update: any }) => {
        const existing = blockedDomains.get(where.domain);
        const next = existing ? { ...existing, ...update } : { ...create };
        blockedDomains.set(where.domain, next);
        return next;
      },
    },
    blocklistEntry: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      upsert: async ({ create }: { create: any }) => {
        blocklistEntries.set(
          `${create.entryType}:${create.valueNormalized}:${create.source}`,
          create,
        );
        return create;
      },
    },
    moderationAction: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      create: async ({ data }: { data: any }) => {
        moderationActions.push(data);
        return data;
      },
    },
    auditLog: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      create: async ({ data }: { data: any }) => {
        auditLogs.push(data);
        return data;
      },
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
