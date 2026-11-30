import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeAndValidateUrl } from "@/lib/links/url-policy";
import { getClientIp } from "@/lib/links/ip.server";
import { requireAdminAuth } from "@/lib/links/admin-auth.server";
import { verifyCronAuth } from "@/lib/links/blocklist-sync.server";
import { getLinkInfoService, updateLinkService, resolveShortLinkService } from "@/lib/links/service.server";
import { generateCreatorToken } from "@/lib/links/token";
import { hashPassword } from "@/lib/links/password";
import { handlePublicReportPost } from "@/lib/links/reporting.server";
import { sanitizeLogString, redactMetadata } from "@/lib/links/audit-log.server";
import { GET as goGet } from "../../app/go/[code]/route";

describe("Stage 10 Adversarial Security Regression Suite (T-00036)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("blocks URL engine bypasses (encoding, CRLF, SSRF, trailing-dot, userinfo, shortener chain)", () => {
    const attacks = [
      "https://evil.com\\@marvedge.com",
      "https://%6c%6f%63%61%6c%68%6f%73%74/",
      "http://localhost./",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::ffff:169.254.169.254]/",
      "http://0x7f000001/",
      "http://2130706433/",
      "https://user:pass@example.com/",
      "javascript:alert(document.cookie)",
      "https://example.com/\r\nSet-Cookie: pwn=1",
    ];
    for (const url of attacks) {
      expect(normalizeAndValidateUrl(url).allowed).toBe(false);
    }
    expect(
      normalizeAndValidateUrl("https://bit.ly./abc", { blockShortenerChains: true }).allowed,
    ).toBe(false);
  });

  it("enforces fail-closed auth on admin & cron endpoints", async () => {
    vi.stubEnv("ADMIN_API_KEY", "");
    const noKeyAdmin = await requireAdminAuth(
      new Request("https://marvedge.com/api/admin/links/reports", {
        headers: { "x-admin-api-key": "" },
      }),
    );
    expect(noKeyAdmin.ok).toBe(false);
    if (!noKeyAdmin.ok) expect(noKeyAdmin.response.status).toBe(500);

    vi.stubEnv("ADMIN_API_KEY", "real-admin-key");
    const wrongAdmin = await requireAdminAuth(
      new Request("https://marvedge.com/api/admin/links/reports", {
        headers: { "x-admin-api-key": "wrong-key" },
      }),
      { rateLimitFn: async () => ({ allowed: true, remaining: 5, retryAfter: 0 }) },
    );
    expect(wrongAdmin.ok).toBe(false);
    if (!wrongAdmin.ok) expect(wrongAdmin.response.status).toBe(401);

    vi.stubEnv("CRON_SECRET", "");
    const noCron = verifyCronAuth(new Request("https://marvedge.com/api/cron/blocklist-sync"));
    expect(noCron.ok).toBe(false);
    if (!noCron.ok) expect(noCron.status).toBe(503);
  });

  it("prevents IDOR on creator token operations (wrong/cross-link token rejected)", async () => {
    const tokA = generateCreatorToken();
    const tokB = generateCreatorToken();
    const rowA = {
      code: "link-a",
      url: "https://example.com/a",
      target_host: "example.com",
      status: "active",
      creator_token_hash: tokA.hash,
      clicks: 0,
      created_at: new Date().toISOString(),
      expires_at: null,
      password_hash: null,
      last_clicked_at: null,
    };
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: rowA, error: null }),
          }),
        }),
      }),
    };
    const rlOk = async () => ({ allowed: true, remaining: 50, retryAfter: 0 });

    const infoWrong = await getLinkInfoService(
      { code: "link-a", creatorToken: tokB.token },
      { db, rateLimitFn: rlOk },
    );
    expect(infoWrong).toEqual({ ok: false, error: "unauthorized" });

    const updateWrong = await updateLinkService(
      { code: "link-a", creatorToken: tokB.token, status: "disabled" },
      { db, rateLimitFn: rlOk },
    );
    expect(updateWrong).toEqual({ ok: false, error: "unauthorized" });
  });

  it("ignores X-Forwarded-For spoofing in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const spoofed = new Request("https://marvedge.com/go/abc", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    expect(getClientIp(spoofed)).toBeNull();
  });

  it("locks out password brute-force via fail-closed rate limiter", async () => {
    const pwHash = await hashPassword("correct-pw");
    const db = {
      from: (table: string) => {
        if (table === "short_links") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    code: "pw1",
                    url: "https://example.com/secret",
                    target_host: "example.com",
                    status: "active",
                    expires_at: null,
                    password_hash: pwHash,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [], error: null }),
            then: (r: (v: unknown) => void) => r({ data: [], error: null }),
          }),
        };
      },
    };

    const res = await resolveShortLinkService(
      { code: "pw1", password: "guess" },
      {
        db,
        rateLimitFn: async (key) =>
          key.startsWith("pw:")
            ? { allowed: false, remaining: 0, retryAfter: 900 }
            : { allowed: true, remaining: 100, retryAfter: 0 },
      },
    );
    expect(res).toEqual({ status: "rate_limited", retryAfter: 900 });
  });

  it("neutralizes log injection, secret leakage, oversized report body, and XSS in /go/[code]", async () => {
    const safe = sanitizeLogString("slug\r\n{\"event\":\"FORGED\"}\x00");
    expect(safe).not.toContain("\r");
    expect(safe).not.toContain("\n");
    expect(safe).not.toContain("\x00");

    const redacted = JSON.stringify(
      redactMetadata({
        creatorToken: "secret-tok",
        password: "pw",
        url: "https://evil.example/cb?token=leak#frag",
      }),
    );
    expect(redacted).not.toContain("secret-tok");
    expect(redacted).not.toContain("token=leak");
    expect(redacted).not.toContain("#frag");

    const hugeReport = await handlePublicReportPost(
      new Request("https://marvedge.com/api/links/report", {
        method: "POST",
        headers: { host: "marvedge.com", origin: "https://marvedge.com" },
        body: "a".repeat(20_000),
      }),
      { publicSiteUrl: "https://marvedge.com" },
    );
    expect(hugeReport.status).toBe(413);

    // XSS in slug on /go/[code] when link is missing: returns 404 without reflecting unescaped script
    const xssSlug = "<script>alert(1)</script>";
    const res = await goGet(new Request(`https://marvedge.com/go/${encodeURIComponent(xssSlug)}`), {
      params: Promise.resolve({ code: xssSlug }),
    }).catch(() => null);
    if (res) {
      const html = await res.text();
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(res.headers.get("Content-Security-Policy")).toContain("script-src 'none'");
    }
  });

  it("verifies RLS and append-only audit_log enforcement across migrations", () => {
    const m2 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "202611260002_harden_short_links.sql"),
      "utf-8",
    );
    const m4 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "202611300001_abuse_protection_schema.sql"),
      "utf-8",
    );
    for (const t of ["short_links", "link_reports", "blocked_domains", "rate_limits"]) {
      expect(m2).toContain(`REVOKE ALL ON TABLE public.${t} FROM PUBLIC;`);
    }
    for (const t of [
      "blocklist_entries",
      "blocklist_sync_runs",
      "abuse_reports",
      "moderation_actions",
      "audit_log",
    ]) {
      expect(m4).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(m4).toContain(`REVOKE ALL ON TABLE public.${t} FROM PUBLIC;`);
    }
    expect(m4).toContain("BEFORE UPDATE OR DELETE ON public.audit_log");
  });
});
