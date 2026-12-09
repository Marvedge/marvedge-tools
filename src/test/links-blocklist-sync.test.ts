import { describe, it, expect, vi, afterEach } from "vitest";
import {
  FEED_REGISTRY,
  parseFeedContent,
  runBlocklistSyncService,
  syncSingleFeed,
  verifyCronAuth,
} from "@/lib/links/blocklist-sync.server";
import { PUT as cronPut, DELETE as cronDelete, GET as cronGet } from "../../app/api/cron/blocklist-sync/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createSyncMockDb(initialEntries: any[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entries = new Map<string, any>();
  for (const e of initialEntries) {
    const entryType = e.entryType ?? e.entry_type;
    const valueNormalized = e.valueNormalized ?? e.value_normalized;
    entries.set(`${entryType}:${valueNormalized}:${e.source}`, {
      ...e,
      entryType,
      valueNormalized,
      valueHash: e.valueHash ?? e.value_hash,
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const syncRuns: any[] = [];
  let runSeq = 0;

  const db = {
    _entries: entries,
    _syncRuns: syncRuns,
    blocklistSyncRun: {
      findFirst: async ({
        where,
      }: {
        where: { source?: string; status?: { in?: string[] } };
      }) => {
        const match = [...syncRuns]
          .reverse()
          .find(
            (r) =>
              r.source === where.source &&
              (where.status?.in ? where.status.in.includes(r.status) : true),
          );
        return match ?? null;
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      create: async ({ data }: { data: any }) => {
        runSeq += 1;
        const created = { id: `run-${runSeq}`, ...data };
        syncRuns.push(created);
        return created;
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      update: async ({ where, data }: { where: { id: string }; data: any }) => {
        const target = syncRuns.find((r) => r.id === where.id);
        if (target) Object.assign(target, data);
        return target ?? null;
      },
    },
    blocklistEntry: {
      findMany: async ({
        where,
        skip = 0,
        take = 1000,
      }: {
        where: { source?: string; active?: boolean };
        skip?: number;
        take?: number;
      }) =>
        Array.from(entries.values())
          .filter(
            (e) =>
              (where.source === undefined || e.source === where.source) &&
              (where.active === undefined || e.active === where.active),
          )
          .slice(skip, skip + take),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      updateMany: async ({ where, data }: { where: { id?: { in?: string[] } }; data: any }) => {
        const ids = where.id?.in ?? [];
        let count = 0;
        for (const e of entries.values()) {
          if (ids.includes(e.id)) {
            Object.assign(e, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    $executeRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      const [
        entryTypes = [],
        valuesNormalized = [],
        valueHashes = [],
        sources = [],
        categories = [],
        severities = [],
        actives = [],
      ] = values as [
        string[],
        string[],
        string[],
        string[],
        string[],
        string[],
        boolean[],
      ];
      for (let i = 0; i < entryTypes.length; i++) {
        const entryType = entryTypes[i]!;
        const valueNormalized = valuesNormalized[i]!;
        const source = sources[i]!;
        const k = `${entryType}:${valueNormalized}:${source}`;
        const existing = entries.get(k);
        entries.set(k, {
          id: existing?.id ?? `ent-${entries.size + 1}`,
          entryType,
          valueNormalized,
          valueHash: valueHashes[i],
          source,
          category: categories[i],
          severity: severities[i],
          active: actives[i],
        });
      }
      return entryTypes.length;
    },
  };

  return db;
}

describe("blocklist-sync: auth & route guards", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fails closed (503) when CRON_SECRET is missing or empty", () => {
    vi.stubEnv("CRON_SECRET", "");
    const req = new Request("https://marvedge.com/api/cron/blocklist-sync", {
      headers: { authorization: "Bearer anything" },
    });
    const res = verifyCronAuth(req);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(503);
  });

  it("rejects missing or invalid Bearer token with 401 and accepts valid token", () => {
    const reqMissing = new Request("https://marvedge.com/api/cron/blocklist-sync");
    expect(verifyCronAuth(reqMissing, "super-cron-secret")).toEqual({
      ok: false,
      status: 401,
      message: "Unauthorized.",
    });

    const reqWrong = new Request("https://marvedge.com/api/cron/blocklist-sync", {
      headers: { authorization: "Bearer wrong-secret" },
    });
    expect(verifyCronAuth(reqWrong, "super-cron-secret")).toEqual({
      ok: false,
      status: 401,
      message: "Unauthorized.",
    });

    const reqOk = new Request("https://marvedge.com/api/cron/blocklist-sync", {
      headers: { authorization: "Bearer super-cron-secret" },
    });
    expect(verifyCronAuth(reqOk, "super-cron-secret")).toEqual({ ok: true });
  });

  it("route rejects unsupported HTTP methods with 405 and returns 503 on GET without CRON_SECRET", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cronPut()).status).toBe(405);
    expect((await cronDelete()).status).toBe(405);
    const getRes = await cronGet(new Request("https://marvedge.com/api/cron/blocklist-sync"));
    expect(getRes.status).toBe(503);
  });
});

describe("blocklist-sync: defensive parsing & ingestion scenarios", () => {
  it("parses domains and hosts defensively, ignoring comments, giant lines, duplicates, and localhost", () => {
    const raw = [
      "# Comment line",
      "",
      "EVIL.EXAMPLE.",
      "evil.example", // duplicate after normalization
      "localhost", // invalid internal
      "not_a_domain", // invalid
      "a".repeat(2500), // oversized line
      "sub.phish.example",
    ].join("\n");

    const parsed = parseFeedContent(raw, "domains");
    expect(parsed.map((p) => p.value_normalized)).toEqual([
      "evil.example",
      "sub.phish.example",
    ]);

    const hostsRaw = [
      "# URLhaus hosts",
      "127.0.0.1 malware-one.example # inline comment",
      "0.0.0.0 malware-two.example",
      "127.0.0.1 localhost",
    ].join("\n");
    const parsedHosts = parseFeedContent(hostsRaw, "hosts");
    expect(parsedHosts.map((p) => p.value_normalized)).toEqual([
      "malware-one.example",
      "malware-two.example",
    ]);
  });

  it("syncs normal feed, records blocklist_sync_runs with ETag, and handles idempotent replay + stale deactivation", async () => {
    const db = createSyncMockDb([
      {
        id: "old-1",
        entry_type: "domain_suffix",
        value_normalized: "stale-removed.example",
        source: "phishing_army_blocklist",
        active: true,
      },
    ]);

    const feedBody = ["bad1.example", "bad2.example", "bad3.example"].join("\n");
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(feedBody, {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          etag: '"v1-etag"',
          "last-modified": "Mon, 30 Nov 2026 10:00:00 GMT",
        },
      }),
    );

    const feed = FEED_REGISTRY["phishing_army_blocklist"]!;
    const summary1 = await syncSingleFeed(feed, {
      db,
      fetchFn,
      minSanityCountOverride: 2,
    });

    expect(summary1.status).toBe("success");
    expect(summary1.fetched).toBe(3);
    expect(summary1.inserted).toBe(3);
    expect(summary1.removed).toBe(1);
    expect(db._entries.get("domain_suffix:stale-removed.example:phishing_army_blocklist").active).toBe(
      false,
    );
    expect(db._syncRuns[0].etag).toBe('"v1-etag"');

    // Replay with 304 Not Modified
    const fetch304 = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    const summary2 = await syncSingleFeed(feed, {
      db,
      fetchFn: fetch304,
      minSanityCountOverride: 2,
    });
    expect(summary2.status).toBe("not_modified");
    expect(fetch304.mock.calls[0]?.[1]?.headers).toMatchObject({
      "If-None-Match": '"v1-etag"',
    });
  });

  it("never wipes existing entries on empty or below-sanity-threshold feed", async () => {
    const db = createSyncMockDb([
      {
        id: "keep-1",
        entry_type: "domain_suffix",
        value_normalized: "keep-bad.example",
        source: "phishing_army_blocklist",
        active: true,
      },
    ]);

    const fetchEmpty = vi.fn().mockResolvedValue(
      new Response("# empty feed\n", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
    );

    const res = await syncSingleFeed(FEED_REGISTRY["phishing_army_blocklist"]!, {
      db,
      fetchFn: fetchEmpty,
    });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("sanity_threshold_not_met");
    expect(db._entries.get("domain_suffix:keep-bad.example:phishing_army_blocklist").active).toBe(
      true,
    );
  });

  it("aborts oversized feeds without exhausting memory", async () => {
    const db = createSyncMockDb();
    const bigBody = "bad.example\n".repeat(100);
    const fetchBig = vi.fn().mockResolvedValue(
      new Response(bigBody, {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
    );

    const res = await syncSingleFeed(FEED_REGISTRY["phishing_army_blocklist"]!, {
      db,
      fetchFn: fetchBig,
      maxBytes: 128,
    });
    expect(res.status).toBe("failed");
    expect(res.error).toBe("feed_oversized");
  });

  it("rejects cross-host redirects and retries on timeout/5xx", async () => {
    const db = createSyncMockDb();
    const fetchRedirect = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://evil.example/feed" } }),
    );
    const resRedir = await syncSingleFeed(FEED_REGISTRY["phishing_army_blocklist"]!, {
      db,
      fetchFn: fetchRedirect,
    });
    expect(resRedir.status).toBe("failed");
    expect(resRedir.error).toBe("redirect_rejected_302");
    expect(fetchRedirect).toHaveBeenCalledTimes(1);

    const fetchFlaky = vi
      .fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(
        new Response("a.example\nb.example\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        }),
      );
    const resRetry = await syncSingleFeed(FEED_REGISTRY["phishing_army_blocklist"]!, {
      db,
      fetchFn: fetchFlaky,
      minSanityCountOverride: 2,
    });
    expect(resRetry.status).toBe("success");
    expect(fetchFlaky).toHaveBeenCalledTimes(2);
  });

  it("handles partial failure across multiple sources cleanly", async () => {
    vi.stubEnv("URLHAUS_AUTH_KEY", "test-auth-key");
    const db = createSyncMockDb();
    const fetchPartial = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("phishing.army")) {
        return new Response("phish1.example\nphish2.example\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response("Server Error", { status: 500 });
    });

    const summaries = await runBlocklistSyncService({
      db,
      fetchFn: fetchPartial as typeof fetch,
      sources: ["phishing_army_blocklist", "urlhaus_hostfile"],
      minSanityCountOverride: 2,
    });
    expect(summaries).toHaveLength(2);
    expect(summaries[0]?.status).toBe("success");
    expect(summaries[1]?.status).toBe("failed");
  });
});
