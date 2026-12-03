import { describe, it, expect } from "vitest";
import { normalizeAndValidateUrl, validateTargetUrl } from "@/lib/links/url-policy";

describe("url-policy: validateTargetUrl", () => {
  it("accepts valid http and https URLs", () => {
    const res = validateTargetUrl("https://example.com/some/path?query=1#hash");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url).toBe("https://example.com/some/path?query=1#hash");
      expect(res.host).toBe("example.com");
      expect(res.flagPendingReview).toBe(false);
    }
  });

  it("normalizes default ports and strips trailing empty hash", () => {
    const res1 = validateTargetUrl("http://example.com:80/path#");
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.url).toBe("http://example.com/path");
    }

    const res2 = validateTargetUrl("https://example.com:443/");
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.url).toBe("https://example.com/");
    }
  });

  it("rejects non-string input or exceeding 2048 chars", () => {
    // @ts-expect-error testing invalid type
    expect(validateTargetUrl(null).ok).toBe(false);
    const longUrl = "https://example.com/" + "a".repeat(2040);
    expect(validateTargetUrl(longUrl).ok).toBe(false);
  });

  it("rejects control characters and whitespace", () => {
    expect(validateTargetUrl("https://example.com/path with space").ok).toBe(false);
    expect(validateTargetUrl("https://example.com/\x00malicious").ok).toBe(false);
    expect(validateTargetUrl(" https://example.com").ok).toBe(false);
    expect(validateTargetUrl("https://example.com\n").ok).toBe(false);
  });

  it("rejects forbidden schemes", () => {
    const badSchemes = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "ftp://example.com",
      "vbscript:msgbox",
      "blob:https://example.com/uuid",
      "about:blank",
    ];
    for (const s of badSchemes) {
      const res = validateTargetUrl(s);
      expect(res.ok).toBe(false);
    }
  });

  it("rejects embedded credentials", () => {
    expect(validateTargetUrl("https://user:pass@example.com").ok).toBe(false);
    expect(validateTargetUrl("https://user@example.com").ok).toBe(false);
  });

  it("rejects IP address hosts (IPv4, IPv6, loopback, private)", () => {
    const ipTargets = [
      "http://127.0.0.1",
      "http://127.0.0.2:8080/foo",
      "http://0.0.0.0",
      "http://10.0.0.1",
      "http://172.16.0.1",
      "http://192.168.1.1",
      "http://169.254.169.254",
      "http://8.8.8.8",
      "http://[::1]",
      "http://[fe80::1]",
      "http://[fc00::1]",
      "http://[::ffff:127.0.0.1]",
      // Alternative formats
      "http://2130706433", // 127.0.0.1 in decimal
      "http://0x7f000001", // 127.0.0.1 in hex
      "http://0177.0.0.1", // 127.0.0.1 in octal
    ];
    for (const target of ipTargets) {
      const res = validateTargetUrl(target);
      expect(res.ok).toBe(false);
    }
  });

  it("rejects internal and local hostnames", () => {
    const internalHosts = [
      "http://localhost",
      "http://localhost:3000",
      "http://sub.localhost",
      "http://myhost.local",
      "http://service.internal",
      "http://metadata.google.internal",
    ];
    for (const target of internalHosts) {
      const res = validateTargetUrl(target);
      expect(res.ok).toBe(false);
    }
  });

  it("rejects self-origin and /go/ loops", () => {
    const res1 = validateTargetUrl("https://marvedge.com/foo", {
      siteHost: "marvedge.com",
    });
    expect(res1.ok).toBe(false);

    const res2 = validateTargetUrl("https://marvedge.com/go/abc", {
      siteHost: "marvedge.com",
    });
    expect(res2.ok).toBe(false);

    const res3 = validateTargetUrl("https://marvedge.com/go/abc");
    expect(res3.ok).toBe(false);
  });

  it("blocks shortener chains when option enabled", () => {
    expect(validateTargetUrl("https://bit.ly/xyz", { blockShortenerChains: false }).ok).toBe(true);

    const res = validateTargetUrl("https://bit.ly/xyz", {
      blockShortenerChains: true,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("another link shortener");
    }

    expect(
      validateTargetUrl("https://sub.tinyurl.com/abc", {
        blockShortenerChains: true,
      }).ok,
    ).toBe(false);
  });

  it("flags punycode/IDN domains for review", () => {
    const res = validateTargetUrl("https://xn--e1afmkfd.xn--p1ai");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.flagPendingReview).toBe(true);
      expect(res.host).toContain("xn--");
    }
  });

  it("rejects trailing-dot FQDN bypasses for localhost, internal, self-origin, and shorteners", () => {
    expect(validateTargetUrl("http://localhost./").ok).toBe(false);
    expect(validateTargetUrl("http://metadata.google.internal./computeMetadata/v1/").ok).toBe(false);
    expect(validateTargetUrl("https://sub.local./").ok).toBe(false);
    expect(
      validateTargetUrl("https://marvedge.com./go/abc", { siteHost: "marvedge.com" }).ok,
    ).toBe(false);
    expect(
      validateTargetUrl("https://bit.ly./xyz", { blockShortenerChains: true }).ok,
    ).toBe(false);
  });

  const bypassRejectCases: Array<[string, string]> = [
    ["backslash confusion", "https://evil.com\\@marvedge.com"],
    ["backslash path", "https://example.com\\admin"],
    ["null byte", "https://example.com/%00\x00"],
    ["CR injection", "https://example.com/a\rb"],
    ["LF injection", "https://example.com/a\nb"],
    ["tab char", "https://example.com/a\tb"],
    ["percent-encoded host", "https://%6c%6f%63%61%6c%68%6f%73%74/"],
    ["empty userinfo @", "https://@example.com/"],
    ["userinfo user:pass@", "https://admin:secret@example.com/"],
    ["non-standard port 8443", "https://example.com:8443/path"],
    ["non-standard port 22", "http://example.com:22/"],
    ["non-standard port 8080", "http://example.com:8080/"],
    ["dot-only host", "https://./path"],
    ["multi-dot host", "https://.../path"],
    ["decimal IP", "http://2130706433/"],
    ["hex IP", "http://0x7f000001/"],
    ["octal IP", "http://0177.0.0.1/"],
    ["shorthand IPv4 127.1", "http://127.1/"],
    ["shorthand IPv4 127.0.1", "http://127.0.1/"],
    ["mixed hex/dec IP", "http://0x7f.0.0.1/"],
    ["unspecified IPv4", "http://0.0.0.0/"],
    ["CGNAT IPv4", "http://100.64.0.1/"],
    ["cloud metadata IP", "http://169.254.169.254/latest/meta-data/"],
    ["IPv6 unspecified", "http://[::]/"],
    ["IPv6 loopback", "http://[::1]/"],
    ["IPv6 mapped loopback", "http://[::ffff:127.0.0.1]/"],
    ["IPv6 mapped metadata", "http://[::ffff:169.254.169.254]/"],
    ["IPv6 link-local", "http://[fe80::1]/"],
    ["IPv6 ULA", "http://[fc00::1]/"],
    ["localhost trailing dot", "http://localhost./"],
    ["sub.localhost trailing dot", "http://app.localhost./"],
    ["localdomain", "http://router.localdomain/"],
    ["metadata hostname", "http://metadata/computeMetadata/v1/"],
    ["metadata.google.internal.", "http://metadata.google.internal./"],
    ["javascript scheme", "javascript:alert(1)"],
    ["data scheme", "data:text/html,<script>alert(1)</script>"],
    ["file scheme", "file:///etc/passwd"],
    ["vbscript scheme", "vbscript:msgbox(1)"],
    ["blob scheme", "blob:https://example.com/123"],
    ["ftp scheme", "ftp://example.com/file"],
  ];

  it.each(bypassRejectCases)(
    "table-driven bypass rejection: %s (%s)",
    (_label, candidate) => {
      const res = normalizeAndValidateUrl(candidate);
      expect(res.allowed).toBe(false);
      expect(res.clientMessage).toBe("The destination URL is invalid or not permitted.");
    },
  );

  it("rejects siteAliases and extraShorteners and allows explicitly allowlisted ports", () => {
    expect(
      normalizeAndValidateUrl("https://links.marvedge.com/foo", {
        siteHost: "marvedge.com",
        siteAliases: ["links.marvedge.com"],
      }).allowed,
    ).toBe(false);

    expect(
      normalizeAndValidateUrl("https://custom.short/abc", {
        blockShortenerChains: true,
        extraShorteners: ["custom.short"],
      }).allowed,
    ).toBe(false);

    const allowedPort = normalizeAndValidateUrl("https://example.com:8443/ok", {
      allowedPorts: [8443],
    });
    expect(allowedPort.allowed).toBe(true);
    expect(allowedPort.urlHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
