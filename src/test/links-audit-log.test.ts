import { describe, it, expect, vi, afterEach } from "vitest";
import {
  getOrCreateRequestId,
  hashLogIp,
  recordAuditEvent,
  redactMetadata,
  runRetentionCleanupService,
  sanitizeLogString,
} from "@/lib/links/audit-log.server";
import {
  GET as auditCleanupGet,
  handleAuditCleanup,
  PUT as auditCleanupPut,
} from "../../app/api/cron/audit-cleanup/route";

describe("audit-log: redaction, log injection, IP hashing, and retention", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const nastyRedactionCases: Array<[string, Record<string, unknown>, string[]]> = [
    [
      "redacts password, creatorToken, and apiKey",
      { password: "MySecretPassword!", creatorToken: "tok_12345", apiKey: "key_999" },
      ["MySecretPassword!", "tok_12345", "key_999"],
    ],
    [
      "redacts Authorization Bearer and Cookie headers",
      {
        headers: {
          authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
          cookie: "_mrv_rep_sess=abc.123.sig",
        },
        note: "Header had Bearer super_secret_token_xyz inside",
      },
      ["eyJhbGciOiJIUzI1NiJ9", "_mrv_rep_sess=abc", "super_secret_token_xyz"],
    ],
    [
      "strips query string and fragment from embedded URLs",
      { url_info: "Blocked https://evil.example/login?token=secret&pw=123#frag" },
      ["token=secret", "pw=123", "#frag"],
    ],
    [
      "redacts raw_ip and ip keys",
      { ip: "203.0.113.99", raw_ip: "198.51.100.1", target_host: "example.com" },
      ["203.0.113.99", "198.51.100.1"],
    ],
  ];

  it.each(nastyRedactionCases)("%s", (_label, input, forbiddenSubstrings) => {
    const redacted = JSON.stringify(redactMetadata(input));
    for (const bad of forbiddenSubstrings) {
      expect(redacted).not.toContain(bad);
    }
  });

  it("prevents log injection by stripping CR/LF/control chars and capping length", () => {
    const injected = "abc\r\n{\"level\":\"error\",\"event\":\"FAKE\"}\x00\x1b[31m";
    const safe = sanitizeLogString(injected);
    expect(safe).not.toContain("\r");
    expect(safe).not.toContain("\n");
    expect(safe).not.toContain("\x00");

    const huge = "x".repeat(1000);
    expect(sanitizeLogString(huge).length).toBeLessThanOrEqual(501);
  });

  it("getOrCreateRequestId propagates safe IDs and rejects injected ones", () => {
    const reqOk = new Request("https://marvedge.com", {
      headers: { "x-request-id": "req-12345_abc" },
    });
    expect(getOrCreateRequestId(reqOk)).toBe("req-12345_abc");

    const reqBad = new Request("https://marvedge.com", {
      headers: { "x-request-id": "bad id with spaces;drop" },
    });
    expect(getOrCreateRequestId(reqBad)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("hashLogIp uses HMAC-SHA256 and fails closed in production if salts are missing", () => {
    vi.stubEnv("LOG_IP_SALT", "test_log_ip_salt_32_characters_long");
    const h1 = hashLogIp("203.0.113.5");
    const h2 = hashLogIp("203.0.113.5");
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(hashLogIp("203.0.113.6"));

    vi.stubEnv("NODE_ENV", "production");
    delete process.env["LOG_IP_SALT"];
    delete process.env["IP_HASH_SALT"];
    expect(() => hashLogIp("203.0.113.5")).toThrow("Missing required LOG_IP_SALT or IP_HASH_SALT");
  });

  it("recordAuditEvent never throws when DB insert fails", async () => {
    const brokenDb = {
      from: () => ({
        insert: async () => {
          throw new Error("db_unavailable");
        },
      }),
    };
    await expect(
      recordAuditEvent(
        {
          actorType: "system",
          eventType: "test.event",
          metadata: { password: "secret", big: "a".repeat(5000) },
        },
        brokenDb,
      ),
    ).resolves.toBeUndefined();
  });

  it("retention purge cleans batched rate_limits, aged reports, and aged sync runs, and cron route guards auth", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await auditCleanupPut()).status).toBe(405);
    expect((await auditCleanupGet(new Request("https://marvedge.com/api/cron/audit-cleanup"))).status).toBe(503);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const insertedAudit: any[] = [];
    const mockDb = {
      $queryRaw: async () => [{ deleted: 42 }],
      abuseReport: {
        deleteMany: async () => ({ count: 2 }),
      },
      blocklistSyncRun: {
        deleteMany: async () => ({ count: 1 }),
      },
      auditLog: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        create: async ({ data }: { data: any }) => {
          insertedAudit.push(data);
          return data;
        },
      },
    };

    const res = await runRetentionCleanupService({ db: mockDb, retentionDays: 90 });
    expect(res).toEqual({
      ok: true,
      rateLimitsDeleted: 42,
      reportsPurged: 2,
      syncRunsPurged: 1,
      retentionDays: 90,
    });
    expect(insertedAudit).toHaveLength(1);
    expect(insertedAudit[0].eventType).toBe("retention.cleanup");
  });

  it("surfaces partial AI retention failures with HTTP 500 without leaking secrets or halting link cleanup", async () => {
    const req = new Request("https://marvedge.com/api/cron/audit-cleanup", {
      headers: { Authorization: "Bearer cron-secret-test" },
    });

    const healthyRes = await handleAuditCleanup(req, {
      cronSecret: "cron-secret-test",
      runLinkCleanup: async () => ({
        ok: true,
        rateLimitsDeleted: 5,
        reportsPurged: 1,
        syncRunsPurged: 0,
        retentionDays: 90,
      }),
      runAiCleanup: async () => ({
        ok: true,
        retentionDays: 90,
        usageLogsDeleted: 3,
        settlementsDeleted: 2,
        stalePastDayBudgetsReleased: 0,
        stalePastDayMicrousdReleased: 0,
        activeDayPotentialStaleCount: 0,
        errors: [],
      }),
    });
    expect(healthyRes.status).toBe(200);
    expect(((await healthyRes.json()) as { ok: boolean }).ok).toBe(true);

    const partialFailRes = await handleAuditCleanup(req, {
      cronSecret: "cron-secret-test",
      runLinkCleanup: async () => ({
        ok: true,
        rateLimitsDeleted: 12,
        reportsPurged: 0,
        syncRunsPurged: 0,
        retentionDays: 90,
      }),
      runAiCleanup: async () => ({
        ok: false,
        retentionDays: 90,
        usageLogsDeleted: 0,
        settlementsDeleted: 4,
        stalePastDayBudgetsReleased: 0,
        stalePastDayMicrousdReleased: 0,
        activeDayPotentialStaleCount: 0,
        errors: ["ai_usage_logs_cleanup"],
      }),
    });
    expect(partialFailRes.status).toBe(500);
    expect(partialFailRes.headers.get("Cache-Control")).toBe("no-store");
    const body = (await partialFailRes.json()) as {
      ok: boolean;
      rateLimitsDeleted: number;
      aiRetention: { ok: boolean; errors: string[]; settlementsDeleted: number };
    };
    expect(body.ok).toBe(false);
    expect(body.rateLimitsDeleted).toBe(12);
    expect(body.aiRetention.ok).toBe(false);
    expect(body.aiRetention.errors).toEqual(["ai_usage_logs_cleanup"]);
    expect(body.aiRetention.settlementsDeleted).toBe(4);
  });
});
