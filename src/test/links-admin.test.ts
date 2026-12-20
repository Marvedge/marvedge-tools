import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GET as getReports, PATCH as patchReports } from "../../app/api/admin/links/reports/route";
import { POST as postStatus } from "../../app/api/admin/links/status/route";
import {
  DELETE as deleteBlockedDomains,
  GET as getBlockedDomains,
  POST as postBlockedDomains,
} from "../../app/api/admin/links/blocked-domains/route";
import { requireAdminAuth } from "@/lib/links/admin-auth.server";
import {
  listReportsService,
  updateReportService,
  updateLinkStatusService,
  addBlockedDomainService,
  removeBlockedDomainService,
  listBlockedDomainsService,
} from "@/lib/links/admin.server";

describe("admin-auth: requireAdminAuth", () => {
  const TEST_KEY = "test-admin-secret-key-1234567890";

  it("returns 500 when ADMIN_API_KEY is unset or empty", async () => {
    const req = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": "any-key" },
    });

    // Unset key
    const res1 = await requireAdminAuth(req, { adminApiKey: "" });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.response.status).toBe(500);
      const json = await res1.response.json();
      expect(json.error.code).toBe("server_misconfigured");
    }

    // Whitespace key
    const res2 = await requireAdminAuth(req, { adminApiKey: "   " });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.response.status).toBe(500);
    }
  });

  it("returns 401 when x-admin-api-key header is missing or empty", async () => {
    const req1 = new Request("http://localhost/api/admin/links/reports");
    const res1 = await requireAdminAuth(req1, {
      adminApiKey: TEST_KEY,
      rateLimitFn: async () => ({ allowed: true, remaining: 10, retryAfter: 0 }),
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.response.status).toBe(401);
      const json = await res1.response.json();
      expect(json.error.code).toBe("unauthorized");
    }

    const req2 = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": "   " },
    });
    const res2 = await requireAdminAuth(req2, {
      adminApiKey: TEST_KEY,
      rateLimitFn: async () => ({ allowed: true, remaining: 10, retryAfter: 0 }),
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.response.status).toBe(401);
    }
  });

  it("returns 401 when key is incorrect or length-mismatched", async () => {
    // Shorter key
    const reqShort = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": "short" },
    });
    const resShort = await requireAdminAuth(reqShort, {
      adminApiKey: TEST_KEY,
      rateLimitFn: async () => ({ allowed: true, remaining: 10, retryAfter: 0 }),
    });
    expect(resShort.ok).toBe(false);
    if (!resShort.ok) {
      expect(resShort.response.status).toBe(401);
    }

    // Longer key
    const reqLong = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": TEST_KEY + "-extra-long-characters" },
    });
    const resLong = await requireAdminAuth(reqLong, {
      adminApiKey: TEST_KEY,
      rateLimitFn: async () => ({ allowed: true, remaining: 10, retryAfter: 0 }),
    });
    expect(resLong.ok).toBe(false);
    if (!resLong.ok) {
      expect(resLong.response.status).toBe(401);
    }
  });

  it("rate limits repeated failed authentication attempts", async () => {
    const req = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": "wrong" },
    });

    const res = await requireAdminAuth(req, {
      adminApiKey: TEST_KEY,
      rateLimitFn: async () => ({ allowed: false, remaining: 0, retryAfter: 600 }),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(429);
      expect(res.response.headers.get("Retry-After")).toBe("600");
      const json = await res.response.json();
      expect(json.error.code).toBe("rate_limited");
    }
  });

  it("succeeds when key matches exactly", async () => {
    const req = new Request("http://localhost/api/admin/links/reports", {
      headers: { "x-admin-api-key": TEST_KEY },
    });

    const res = await requireAdminAuth(req, {
      adminApiKey: TEST_KEY,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.ipHash).toBeDefined();
    }
  });
  it("uses trusted Vercel production IP for admin_failed rate limiting and blocks spoofed x-nf-client-connection-ip rotation", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("IP_HASH_SALT", "test_ip_hash_salt_32_characters_long_min");

    try {
      const counts = new Map<string, number>();
      const fakeRl = async (key: string, _win: number, limit: number) => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return {
          allowed: next <= limit,
          remaining: Math.max(0, limit - next),
          retryAfter: next <= limit ? 0 : 900,
        };
      };

      for (let i = 1; i <= 10; i++) {
        const req = new Request("https://tools.marvedge.com/api/admin/links/reports", {
          headers: {
            "x-admin-api-key": "wrong-key",
            "x-vercel-forwarded-for": "198.51.100.90",
            "x-nf-client-connection-ip": `203.0.113.${i}`,
          },
        });
        const res = await requireAdminAuth(req, {
          adminApiKey: TEST_KEY,
          rateLimitFn: fakeRl,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.response.status).toBe(401);
      }

      // 11th failed attempt even with a new rotated x-nf-client-connection-ip must be rate-limited (429)
      const blockedReq = new Request("https://tools.marvedge.com/api/admin/links/reports", {
        headers: {
          "x-admin-api-key": "wrong-key",
          "x-vercel-forwarded-for": "198.51.100.90",
          "x-nf-client-connection-ip": "203.0.113.99",
        },
      });
      const blockedRes = await requireAdminAuth(blockedReq, {
        adminApiKey: TEST_KEY,
        rateLimitFn: fakeRl,
      });
      expect(blockedRes.ok).toBe(false);
      if (!blockedRes.ok) {
        expect(blockedRes.response.status).toBe(429);
      }

      // Only one single hashed key should have been incremented under admin_failed:*
      expect(counts.size).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("admin service: reports moderation", () => {
  const TEST_KEY = "valid-admin-secret-key";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const createMockDb = (initialReports: any[] = []) => {
    const reports = initialReports.map((r) => ({
      ...r,
      linkId: r.linkId ?? r.code,
      reporterIpHash: r.reporterIpHash ?? r.reporterHash ?? r.reporter_hash ?? "hash",
      createdAt: r.createdAt ?? r.created_at ?? new Date().toISOString(),
    }));
    const db = {
      _reports: reports,
      abuseReport: {
        findMany: async ({
          where,
          skip = 0,
          take = 100,
        }: {
          where?: { status?: string };
          skip?: number;
          take?: number;
        }) => {
          let filtered = reports;
          if (where?.status) {
            filtered = filtered.filter((r) => r.status === where.status);
          }
          return filtered.slice(skip, skip + take);
        },
        count: async ({ where }: { where?: { status?: string } }) => {
          if (where?.status) {
            return reports.filter((r) => r.status === where.status).length;
          }
          return reports.length;
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        update: async ({ where, data }: { where: { id: string }; data: any }) => {
          const item = reports.find((r) => r.id === where.id);
          if (item) Object.assign(item, data);
          return item ?? null;
        },
      },
    };
    return db;
  };

  it("lists reports with pagination and status filtering", async () => {
    const mockReports = [
      {
        id: "11111111-1111-1111-1111-111111111111",
        code: "link-1",
        status: "open",
        reason: "spam",
      },
      {
        id: "22222222-2222-2222-2222-222222222222",
        code: "link-2",
        status: "reviewed",
        reason: "phishing",
      },
      {
        id: "33333333-3333-3333-3333-333333333333",
        code: "link-3",
        status: "open",
        reason: "malware",
      },
    ];
    const db = createMockDb(mockReports);

    // Filter status=open
    const req = new Request(
      "http://localhost/api/admin/links/reports?status=open&limit=10&offset=0",
      {
        headers: { "x-admin-api-key": TEST_KEY },
      },
    );

    const res = await listReportsService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toHaveLength(2);
    expect(json.count).toBe(2);
    expect(json.limit).toBe(10);
    expect(json.offset).toBe(0);
  });

  it("clamps limit to maximum 100", async () => {
    const db = createMockDb([]);
    const req = new Request("http://localhost/api/admin/links/reports?limit=9999", {
      headers: { "x-admin-api-key": TEST_KEY },
    });

    const res = await listReportsService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.limit).toBe(100);
  });

  it("updates report status and logs admin_action", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mockReports = [
      { id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", code: "link-1", status: "open" },
    ];
    const db = createMockDb(mockReports);

    const req = new Request("http://localhost/api/admin/links/reports", {
      method: "PATCH",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        reportId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        status: "actioned",
      }),
    });

    const res = await updateReportService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(db._reports[0]?.status).toBe("actioned");

    expect(infoSpy).toHaveBeenCalled();
    const logged = JSON.parse(infoSpy.mock.calls[0]?.[0] as string);
    expect(logged.event).toBe("admin_action");
    expect(logged.action).toBe("update_report");
    expect(logged.report_id).toBe("a1b2c3d4-e5f6-7890-abcd-ef1234567890");
    expect(logged.new_status).toBe("actioned");
    infoSpy.mockRestore();
  });

  it("rejects invalid report update payload", async () => {
    const db = createMockDb([]);
    const req = new Request("http://localhost/api/admin/links/reports", {
      method: "PATCH",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        reportId: "not-a-uuid",
        status: "invalid-status",
      }),
    });

    const res = await updateReportService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("validation_error");
  });
});

describe("admin service: link status moderation & restore", () => {
  const TEST_KEY = "valid-admin-secret-key";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const createMockDb = (linksMap: Record<string, any> = {}) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const links = new Map<string, any>(
      Object.entries(linksMap).map(([k, v]) => [
        k,
        {
          ...v,
          targetHost: v.targetHost ?? v.target_host ?? null,
        },
      ]),
    );
    const blockedDomains: string[] = [];
    const restoredCodes: string[] = [];

    const db = {
      _links: links,
      _blockedDomains: blockedDomains,
      _restoredCodes: restoredCodes,
      shortLink: {
        findUnique: async ({ where }: { where: { code: string } }) =>
          links.has(where.code) ? { ...links.get(where.code) } : null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        update: async ({ where, data }: { where: { code: string }; data: any }) => {
          if (links.has(where.code)) {
            links.set(where.code, { ...links.get(where.code), ...data });
          }
          return links.get(where.code);
        },
      },
      blockedDomain: {
        create: async ({ data }: { data: { domain: string; source: string } }) => {
          blockedDomains.push(data.domain);
          return data;
        },
      },
      abuseReport: {
        updateMany: async () => ({ count: 0 }),
      },
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join(" ");
        if (sql.includes("admin_restore_link")) {
          const code = String(values[0]);
          restoredCodes.push(code);
          if (links.has(code)) {
            links.set(code, { ...links.get(code), status: "active" });
          }
        }
        return 1;
      },
    };
    return db;
  };

  it("updates link status to disabled and logs admin_action", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const db = createMockDb({
      "test-1": {
        code: "test-1",
        status: "active",
        url: "https://example.com",
        target_host: "example.com",
      },
    });

    const req = new Request("http://localhost/api/admin/links/status", {
      method: "POST",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: "test-1", status: "disabled" }),
    });

    const res = await updateLinkStatusService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("disabled");
    expect(db._links.get("test-1")?.status).toBe("disabled");

    expect(infoSpy).toHaveBeenCalled();
    const logged = JSON.parse(infoSpy.mock.calls[0]?.[0] as string);
    expect(logged).toEqual({
      event: "admin_action",
      code: "test-1",
      action: "update_status",
      new_status: "disabled",
    });
    infoSpy.mockRestore();
  });

  it("runs admin_restore_link RPC when restoring pending_review link to active", async () => {
    const db = createMockDb({
      "flagged-1": {
        code: "flagged-1",
        status: "pending_review",
        url: "https://example.com",
        target_host: "example.com",
      },
    });

    const req = new Request("http://localhost/api/admin/links/status", {
      method: "POST",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: "flagged-1", status: "active" }),
    });

    const res = await updateLinkStatusService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    expect(db._restoredCodes).toContain("flagged-1");
    expect(db._links.get("flagged-1")?.status).toBe("active");
  });

  it("adds target domain to blocked_domains when status is blocked and addDomain is true", async () => {
    const db = createMockDb({
      "bad-link": {
        code: "bad-link",
        status: "active",
        url: "https://malware.org/download",
        target_host: "malware.org",
      },
    });

    const req = new Request("http://localhost/api/admin/links/status", {
      method: "POST",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: "bad-link",
        status: "blocked",
        addDomain: true,
      }),
    });

    const res = await updateLinkStatusService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    expect(db._links.get("bad-link")?.status).toBe("blocked");
    expect(db._blockedDomains).toContain("malware.org");
  });

  it("returns 404 when link does not exist", async () => {
    const db = createMockDb({});
    const req = new Request("http://localhost/api/admin/links/status", {
      method: "POST",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: "non-existent", status: "blocked" }),
    });

    const res = await updateLinkStatusService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(404);
  });
});

describe("admin service: blocked domains management", () => {
  const TEST_KEY = "valid-admin-secret-key";

  const createMockDb = (initialDomains: { domain: string; source: string }[] = []) => {
    const domains = initialDomains.map((d) => ({
      ...d,
      addedAt: new Date().toISOString(),
    }));
    const db = {
      _domains: domains,
      blockedDomain: {
        create: async ({ data }: { data: { domain: string; source: string } }) => {
          if (domains.some((d) => d.domain === data.domain)) {
            throw Object.assign(new Error("unique violation"), { code: "P2002" });
          }
          const row = { ...data, addedAt: new Date().toISOString() };
          domains.push(row);
          return row;
        },
        deleteMany: async ({ where }: { where: { domain: string } }) => {
          const idx = domains.findIndex((d) => d.domain === where.domain);
          if (idx !== -1) {
            domains.splice(idx, 1);
            return { count: 1 };
          }
          return { count: 0 };
        },
        findMany: async () => domains,
      },
    };
    return db;
  };

  it("adds and normalizes a blocked domain", async () => {
    const db = createMockDb();
    const req = new Request("http://localhost/api/admin/links/blocked-domains", {
      method: "POST",
      headers: {
        "x-admin-api-key": TEST_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        domain: "https://Spam-Site.Com/path?query=1",
        source: "admin_investigation",
      }),
    });

    const res = await addBlockedDomainService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.domain).toBe("spam-site.com");
    expect(json.source).toBe("admin_investigation");
    expect(db._domains[0]?.domain).toBe("spam-site.com");
  });

  it("removes a blocked domain via query param or json body", async () => {
    const db = createMockDb([{ domain: "badsite.com", source: "admin" }]);

    const req = new Request("http://localhost/api/admin/links/blocked-domains?domain=badsite.com", {
      method: "DELETE",
      headers: { "x-admin-api-key": TEST_KEY },
    });

    const res = await removeBlockedDomainService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    expect(db._domains).toHaveLength(0);
  });

  it("lists all blocked domains", async () => {
    const db = createMockDb([
      { domain: "a.com", source: "admin" },
      { domain: "b.com", source: "feed" },
    ]);

    const req = new Request("http://localhost/api/admin/links/blocked-domains", {
      headers: { "x-admin-api-key": TEST_KEY },
    });

    const res = await listBlockedDomainsService(req, { db, adminApiKey: TEST_KEY });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toHaveLength(2);
  });
});

describe("admin routes: server handlers wiring", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("wires reports route handlers", async () => {
    const req = new Request("http://localhost/api/admin/links/reports");
    const getRes = await getReports(req);
    const patchRes = await patchReports(
      new Request(req.url, { method: "PATCH" }),
    );
    expect(getRes.status).toBe(500); // Unset env key
    expect(patchRes.status).toBe(500); // Unset env key
  });

  it("wires status route handlers", async () => {
    const req = new Request("http://localhost/api/admin/links/status", { method: "POST" });
    const postRes = await postStatus(req);
    expect(postRes.status).toBe(500); // Unset env key
  });

  it("wires blocked-domains route handlers", async () => {
    const req = new Request("http://localhost/api/admin/links/blocked-domains");
    const getRes = await getBlockedDomains(req);
    const postRes = await postBlockedDomains(
      new Request(req.url, { method: "POST" }),
    );
    const deleteRes = await deleteBlockedDomains(
      new Request(req.url, { method: "DELETE" }),
    );
    expect(getRes.status).toBe(500); // Unset env key
    expect(postRes.status).toBe(500); // Unset env key
    expect(deleteRes.status).toBe(500); // Unset env key
  });

  it("returns JSON 500 server_misconfigured when IP_HASH_SALT is missing in production (B0028)", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSalt = process.env.IP_HASH_SALT;
    const prevKey = process.env.ADMIN_API_KEY;
    const prevVercel = process.env.VERCEL;
    const envMut = process.env as Record<string, string | undefined>;
    envMut.NODE_ENV = "production";
    envMut.VERCEL = "1";
    delete envMut.IP_HASH_SALT;
    delete envMut.ADMIN_API_KEY;

    try {
      const reqNoKey = new Request("http://localhost/api/admin/links/reports", {
        headers: { "x-vercel-forwarded-for": "203.0.113.42" },
      });
      const resNoKey = await getReports(reqNoKey);
      expect(resNoKey.status).toBe(500);
      expect(resNoKey.headers.get("content-type")).toContain("application/json");
      const bodyNoKey = (await resNoKey.json()) as { error?: { code?: string } };
      expect(bodyNoKey.error?.code).toBe("server_misconfigured");

      envMut.ADMIN_API_KEY = "some-configured-key";
      const resMissingSalt = await getReports(reqNoKey);
      expect(resMissingSalt.status).toBe(500);
      expect(resMissingSalt.headers.get("content-type")).toContain("application/json");
      const bodyMissingSalt = (await resMissingSalt.json()) as { error?: { code?: string } };
      expect(bodyMissingSalt.error?.code).toBe("server_misconfigured");
    } finally {
      envMut.NODE_ENV = prevNodeEnv;
      if (prevSalt !== undefined) envMut.IP_HASH_SALT = prevSalt;
      else delete envMut.IP_HASH_SALT;
      if (prevKey !== undefined) envMut.ADMIN_API_KEY = prevKey;
      else delete envMut.ADMIN_API_KEY;
      if (prevVercel !== undefined) envMut.VERCEL = prevVercel;
      else delete envMut.VERCEL;
    }
  });
});
