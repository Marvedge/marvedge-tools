import { describe, it, expect, vi } from "vitest";
import {
  BlocklistCache,
  computeUrlHash,
  isBlockedHost,
  matchBlocklist,
  noopReputationProvider,
  type BlocklistEntry,
} from "@/lib/links/blocklist";
import { createSafeBrowsingProvider } from "@/lib/links/reputation.server";

describe("blocklist: isBlockedHost & noopReputationProvider", () => {
  const blockedList = ["evil.com", "phishing.test.", "MALWARE.net"];

  it("identifies exact domain matches regardless of casing or trailing dots", () => {
    expect(isBlockedHost("evil.com", blockedList)).toBe(true);
    expect(isBlockedHost("EVIL.COM", blockedList)).toBe(true);
    expect(isBlockedHost("evil.com.", blockedList)).toBe(true);
    expect(isBlockedHost("phishing.test", blockedList)).toBe(true);
    expect(isBlockedHost("malware.net", blockedList)).toBe(true);
  });

  it("identifies parent-domain subdomain matches", () => {
    expect(isBlockedHost("a.evil.com", blockedList)).toBe(true);
    expect(isBlockedHost("deep.sub.evil.com", blockedList)).toBe(true);
    expect(isBlockedHost("login.phishing.test", blockedList)).toBe(true);
  });

  it("does NOT match partial string collisions", () => {
    expect(isBlockedHost("notevil.com", blockedList)).toBe(false);
    expect(isBlockedHost("evil.community", blockedList)).toBe(false);
    expect(isBlockedHost("myphishing.test", blockedList)).toBe(false);
    expect(isBlockedHost("goodsite.com", blockedList)).toBe(false);
  });

  it("handles empty or malformed inputs safely", () => {
    expect(isBlockedHost("", blockedList)).toBe(false);
    // @ts-expect-error non-string
    expect(isBlockedHost(null, blockedList)).toBe(false);
    expect(isBlockedHost("evil.com", [])).toBe(false);
  });

  it("noopReputationProvider returns safe: true", async () => {
    const res = await noopReputationProvider.check("https://example.com");
    expect(res.safe).toBe(true);
  });
});

describe("blocklist: matchBlocklist table-driven & cache & reputation", () => {
  const entries: BlocklistEntry[] = [
    { entry_type: "domain", value_normalized: "exact-bad.example", category: "phishing" },
    { entry_type: "domain_suffix", value_normalized: "bad-suffix.example", category: "malware" },
    { entry_type: "url_exact", value_normalized: "https://ok.example/phish", category: "phishing" },
    { entry_type: "url_prefix", value_normalized: "https://cdn.example/bad-dir/", category: "malware" },
    {
      entry_type: "url_hash",
      value_normalized: "hash-entry",
      value_hash: computeUrlHash("https://hashed.example/payload"),
      category: "scam",
    },
    { entry_type: "ip", value_normalized: "198.51.100.42", category: "spam" },
    { entry_type: "cidr", value_normalized: "203.0.113.0/24", category: "malware" },
    {
      entry_type: "domain_suffix",
      value_normalized: "expired.example",
      expires_at: "2020-01-01T00:00:00.000Z",
    },
    {
      entry_type: "domain_suffix",
      value_normalized: "inactive.example",
      active: false,
    },
  ];

  const matchCases: Array<[string, { url: string; host?: string; ip?: string }, boolean]> = [
    ["exact domain", { url: "https://exact-bad.example/a" }, true],
    ["exact domain uppercase + trailing dot", { url: "https://EXACT-BAD.EXAMPLE./a" }, true],
    ["exact domain www prefix", { url: "https://www.exact-bad.example/a" }, true],
    ["exact domain subdomain does not match domain-only", { url: "https://sub.exact-bad.example/a" }, false],
    ["suffix domain exact", { url: "https://bad-suffix.example/a" }, true],
    ["suffix domain subdomain", { url: "https://login.bad-suffix.example/a" }, true],
    ["suffix domain partial collision safe", { url: "https://notbad-suffix.example/a" }, false],
    ["url_exact match", { url: "https://ok.example:443/phish" }, true],
    ["url_exact non-match", { url: "https://ok.example/safe" }, false],
    ["url_prefix match", { url: "https://cdn.example/bad-dir/file.exe" }, true],
    ["url_prefix non-match", { url: "https://cdn.example/good-dir/file.exe" }, false],
    ["url_hash match", { url: "https://hashed.example/payload" }, true],
    ["ip match", { url: "https://safe.example/", ip: "198.51.100.42" }, true],
    ["cidr match inside /24", { url: "https://safe.example/", ip: "203.0.113.99" }, true],
    ["cidr non-match outside /24", { url: "https://safe.example/", ip: "203.0.114.99" }, false],
    ["expired entry ignored", { url: "https://expired.example/a" }, false],
    ["inactive entry ignored", { url: "https://inactive.example/a" }, false],
    ["percent-encoded subdomain host blocked", { url: "https://safe.example/", host: "evil%2ebad-suffix.example" }, true],
    ["percent-encoded exact host blocked", { url: "https://safe.example/", host: "%62ad-suffix.example." }, true],
  ];

  it.each(matchCases)("%s -> blocked=%s", (_label, target, expected) => {
    expect(matchBlocklist(target, entries).blocked).toBe(expected);
  });

  it("BlocklistCache respects TTL and invalidate()", () => {
    const cache = new BlocklistCache(5_000);
    expect(cache.get(1000)).toBeNull();
    cache.set(entries, 1000);
    expect(cache.get(3000)).toHaveLength(entries.length);
    expect(cache.get(6000)).toBeNull();
    cache.set(entries, 7000);
    cache.invalidate();
    expect(cache.get(7500)).toBeNull();
  });

  it("Safe Browsing provider flags threats and opens circuit breaker on repeated failures", async () => {
    const threatProvider = createSafeBrowsingProvider({
      enabled: true,
      apiKey: "test-key",
      fetchFn: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ matches: [{ threatType: "SOCIAL_ENGINEERING" }] }), {
          status: 200,
        }),
      ),
    });
    const bad = await threatProvider.check("https://phish.example/");
    expect(bad.safe).toBe(false);

    const failingFetch = vi.fn().mockRejectedValue(new Error("network_down"));
    const cbProvider = createSafeBrowsingProvider({
      enabled: true,
      apiKey: "test-key",
      failClosed: true,
      failureThreshold: 2,
      cooldownMs: 60_000,
      fetchFn: failingFetch,
    });
    expect((await cbProvider.check("https://a.example/")).safe).toBe(false);
    expect((await cbProvider.check("https://b.example/")).safe).toBe(false);
    // 3rd call should short-circuit without calling fetchFn
    expect((await cbProvider.check("https://c.example/")).reason).toBe("reputation_circuit_open");
    expect(failingFetch).toHaveBeenCalledTimes(2);
  });
});
