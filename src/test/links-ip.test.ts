import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getClientIp,
  hashIp,
  issueReportingCookie,
  verifyReportingCookie,
  getReporterIdentity,
  REPORTING_COOKIE_NAME,
} from "@/lib/links/ip.server";

describe("ip.server: client IP and reporting session", () => {
  beforeEach(() => {
    vi.stubEnv("IP_HASH_SALT", "test_ip_hash_salt_32_characters_long_min");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("getClientIp", () => {
    it("extracts authoritative x-nf-client-connection-ip", () => {
      const req = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.195" },
      });
      expect(getClientIp(req)).toBe("203.0.113.195");
    });

    it("falls back to x-forwarded-for in development/test", () => {
      vi.stubEnv("NODE_ENV", "development");
      const req = new Request("https://example.com", {
        headers: { "x-forwarded-for": "198.51.100.22, 10.0.0.1" },
      });
      expect(getClientIp(req)).toBe("198.51.100.22");
    });

    it("ignores spoofed x-nf-client-connection-ip and x-forwarded-for in non-Netlify production", () => {
      vi.stubEnv("NODE_ENV", "production");
      delete process.env["VERCEL"];
      delete process.env["VERCEL_ENV"];
      delete process.env["NETLIFY"];

      const xffReq = new Request("https://example.com", {
        headers: { "x-forwarded-for": "198.51.100.22" },
      });
      expect(getClientIp(xffReq)).toBeNull();

      const spoofNetlifyReq = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.9" },
      });
      expect(getClientIp(spoofNetlifyReq)).toBeNull();

      const spoofVercelReq = new Request("https://example.com", {
        headers: {
          "x-vercel-forwarded-for": "198.51.100.55",
          "x-real-ip": "198.51.100.56",
        },
      });
      expect(getClientIp(spoofVercelReq)).toBeNull();
    });

    it("resolves trusted Vercel edge IP headers in Vercel production and ignores spoofed Netlify header", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("VERCEL_ENV", "production");

      // Only spoofed Netlify header -> rejected (null)
      const onlyNetlify = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.9" },
      });
      expect(getClientIp(onlyNetlify)).toBeNull();

      // Trusted x-vercel-forwarded-for overrides any spoofed Netlify header
      const vercelForwarded = new Request("https://example.com", {
        headers: {
          "x-vercel-forwarded-for": "198.51.100.42, 10.0.0.1",
          "x-nf-client-connection-ip": "203.0.113.1",
        },
      });
      expect(getClientIp(vercelForwarded)).toBe("198.51.100.42");

      // Falls back to trusted Vercel x-real-ip when x-vercel-forwarded-for is absent
      const vercelRealIp = new Request("https://example.com", {
        headers: {
          "x-real-ip": "198.51.100.77",
          "x-nf-client-connection-ip": "203.0.113.2",
        },
      });
      expect(getClientIp(vercelRealIp)).toBe("198.51.100.77");

      // Missing all trusted Vercel headers returns null even if x-forwarded-for is sent
      const noTrusted = new Request("https://example.com", {
        headers: { "x-forwarded-for": "1.2.3.4" },
      });
      expect(getClientIp(noTrusted)).toBeNull();
    });

    it("ignores spoofed x-nf-client-connection-ip in local development", () => {
      vi.stubEnv("NODE_ENV", "development");
      const req = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.44" },
      });
      expect(getClientIp(req)).toBeNull();
    });

    it("honors x-nf-client-connection-ip in production only when NETLIFY=true", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("NETLIFY", "true");
      const req = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.88" },
      });
      expect(getClientIp(req)).toBe("203.0.113.88");
    });

    it("handles IPv6 addresses properly", () => {
      const req = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "2001:db8::1" },
      });
      expect(getClientIp(req)).toBe("2001:db8::1");
    });
  });

  describe("hashIp", () => {
    it("computes deterministic SHA-256 salted hash", () => {
      const hash1 = hashIp("203.0.113.1");
      const hash2 = hashIp("203.0.113.1");
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
      expect(hash1).not.toBe(hashIp("203.0.113.2"));
    });

    it("throws clear configuration error in production if IP_HASH_SALT is missing", () => {
      vi.stubEnv("NODE_ENV", "production");
      delete process.env["IP_HASH_SALT"];
      expect(() => hashIp("203.0.113.1")).toThrow("Missing required IP_HASH_SALT");
    });
  });

  describe("reporting session cookie", () => {
    it("issues and verifies a valid reporting cookie round-trip", () => {
      const { sessionId, setCookie } = issueReportingCookie();
      expect(sessionId).toBeTruthy();
      expect(setCookie).toContain(`${REPORTING_COOKIE_NAME}=`);
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toContain("Max-Age=7200");

      const cookieVal = setCookie.split(";")[0] ?? "";
      const verified = verifyReportingCookie(cookieVal);
      expect(verified).not.toBeNull();
      expect(verified?.sessionId).toBe(sessionId);
    });

    it("rejects tampered signature", () => {
      const { setCookie } = issueReportingCookie();
      const cookieVal = setCookie.split(";")[0] ?? "";
      const parts = cookieVal.split(".");
      const p2 = parts[2] ?? "";
      // Tamper last hex character
      const tamperedHex = p2.slice(0, -1) + (p2.endsWith("0") ? "1" : "0");
      const tamperedCookie = `${parts[0]}.${parts[1]}.${tamperedHex}`;

      expect(verifyReportingCookie(tamperedCookie)).toBeNull();
    });

    it("rejects expired cookie", () => {
      const { setCookie } = issueReportingCookie();
      const cookieVal = setCookie.split(";")[0] ?? "";

      // Fast-forward time past 2 hours
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 7300 * 1000);

      expect(verifyReportingCookie(cookieVal)).toBeNull();
      vi.restoreAllMocks();
    });

    it("rejects missing or malformed cookie header", () => {
      expect(verifyReportingCookie(null)).toBeNull();
      expect(verifyReportingCookie("")).toBeNull();
      expect(verifyReportingCookie("other_cookie=123")).toBeNull();
      expect(verifyReportingCookie(`${REPORTING_COOKIE_NAME}=invalid`)).toBeNull();
    });

    it("fails closed in production when both REPORTING_SESSION_SECRET and IP_HASH_SALT are missing", () => {
      vi.stubEnv("NODE_ENV", "production");
      delete process.env["REPORTING_SESSION_SECRET"];
      delete process.env["IP_HASH_SALT"];
      expect(() => issueReportingCookie()).toThrow("Missing required REPORTING_SESSION_SECRET or IP_HASH_SALT");
    });
  });

  describe("getReporterIdentity", () => {
    it("returns ip identity when trusted IP is present", () => {
      const req = new Request("https://example.com", {
        headers: { "x-nf-client-connection-ip": "203.0.113.50" },
      });
      const id = getReporterIdentity(req);
      expect(id.kind).toBe("ip");
      if (id.kind === "ip") {
        expect(id.hash).toBe(hashIp("203.0.113.50"));
      }
    });

    it("returns session identity when trusted IP is absent but cookie is valid", () => {
      const { sessionId, setCookie } = issueReportingCookie();
      const cookieHeader = setCookie.split(";")[0] ?? "";

      const req = new Request("https://example.com", {
        headers: { cookie: cookieHeader },
      });
      const id = getReporterIdentity(req);
      expect(id.kind).toBe("session");
      if (id.kind === "session") {
        expect(id.sessionId).toBe(sessionId);
      }
    });

    it("returns none identity when neither IP nor valid cookie exists", () => {
      const req = new Request("https://example.com");
      const id = getReporterIdentity(req);
      expect(id.kind).toBe("none");
    });
  });
});
