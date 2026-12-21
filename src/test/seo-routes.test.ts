import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";

describe("robots.txt and sitemap.xml (B0032)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("robots allows tools, blocks API, admin and short links, and points to the sitemap", () => {
    vi.stubEnv("PUBLIC_SITE_URL", "https://marvedge-tools-dev.vercel.app/some/path");
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.userAgent).toBe("*");
    expect(rule.allow).toBe("/");
    expect(rule.disallow).toEqual(["/api/", "/admin", "/go/"]);
    expect(r.sitemap).toBe("https://marvedge-tools-dev.vercel.app/sitemap.xml");
  });

  it("falls back to the canonical domain when PUBLIC_SITE_URL is invalid", () => {
    vi.stubEnv("PUBLIC_SITE_URL", "not a url");
    expect(robots().sitemap).toMatch(/^https:\/\/[^/]+\/sitemap\.xml$/);
  });

  it("sitemap lists the home page, every public tool and the policy pages, and hides voiceover by default", () => {
    vi.stubEnv("PUBLIC_SITE_URL", "https://marvedge-tools-dev.vercel.app");
    vi.stubEnv("ENABLE_PUBLIC_VOICEOVER", "false");
    const urls = sitemap().map((e) => e.url);
    expect(urls[0]).toBe("https://marvedge-tools-dev.vercel.app");
    expect(urls).toContain("https://marvedge-tools-dev.vercel.app/qr-code-generator");
    expect(urls).toContain("https://marvedge-tools-dev.vercel.app/terms");
    expect(urls).toContain("https://marvedge-tools-dev.vercel.app/report");
    expect(urls.some((u) => u.endsWith("/voiceover-generator"))).toBe(false);
    expect(new Set(urls).size).toBe(urls.length);
  });
});
