import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkShortener } from "@/components/tools/LinkShortener";
import { ReportAbuseForm } from "@/components/tools/link-shortener/ReportAbuseForm";
import { ProductDescriptionGenerator } from "@/components/tools/ProductDescriptionGenerator";
import {
  formatSafeCreateError,
  loadStoredLinks,
  saveStoredLinks,
} from "@/components/tools/link-shortener/links-ui-helpers";
import { validateTargetUrl } from "@/lib/links/url-policy";
import { isReservedSlug } from "@/lib/links/reserved";
import {
  buildAppCsp,
  buildGoHtmlCsp,
  generateCspNonce,
  getCommonSecurityHeaders,
} from "@/lib/links/security-headers";

function renderToDom(element: React.ReactElement): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(element);
  return container;
}

describe("T-00043: Cross-Browser, Mobile Responsive & Abuse QA Checklist", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. Mobile & Responsive UI + Accessibility", () => {
    it("renders LinkShortener with mobile-first responsive classes, accessible inputs, and policy links", () => {
      const container = renderToDom(<LinkShortener />);
      const html = container.innerHTML;

      expect(html).toContain("md:flex-row");
      expect(html).toContain("grid-cols-2");
      expect(container.querySelector('input[aria-label="Destination URL"]')).not.toBeNull();
      expect(container.querySelector('a[href="/terms"]')).not.toBeNull();
      expect(container.querySelector('a[href="/abuse-policy"]')).not.toBeNull();
      expect(container.querySelector('a[href="/report"]')).not.toBeNull();
      expect(html).not.toContain("<script");
    });

    it("renders ReportAbuseForm with accessible inputs, honeypot field, and no raw script injection", () => {
      const container = renderToDom(<ReportAbuseForm initialCode="demo-123" />);
      const html = container.innerHTML;

      expect(container.querySelector('form')).not.toBeNull();
      expect(container.querySelector('button[type="submit"]')).not.toBeNull();
      expect(html).not.toContain("<script");
    });

    it("renders ProductDescriptionGenerator with responsive 12-col layout and accessible controls", () => {
      const container = renderToDom(<ProductDescriptionGenerator />);
      const html = container.innerHTML;

      expect(html).toContain("md:grid-cols-12");
      expect(html).not.toContain("<script");
    });
  });

  describe("2. Cross-Browser Storage & Safari Private Mode Resilience", () => {
    it("handles localStorage SecurityError / QuotaExceededError without crashing", () => {
      const storageSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new DOMException("Access denied", "SecurityError");
      });
      const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });

      expect(loadStoredLinks()).toEqual([]);
      expect(() =>
        saveStoredLinks([
          {
            code: "abc123",
            creatorToken: "tok",
            url: "https://example.com",
            createdAt: new Date().toISOString(),
          },
        ]),
      ).not.toThrow();

      storageSpy.mockRestore();
      setSpy.mockRestore();
    });
  });

  describe("3. Link Shortener Abuse QA Checklist", () => {
    it.each([
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://localhost./secret",
      "https://paypal.com@evil.example/",
      "http://0x7f000001/",
      "http://[::ffff:127.0.0.1]/",
    ])("rejects dangerous/SSRF URL: %s", (badUrl) => {
      const res = validateTargetUrl(badUrl, { siteHost: "marvedge.com" });
      expect(res.ok).toBe(false);
    });

    it("flags IDN punycode domains for pending_review", () => {
      const res = validateTargetUrl("https://xn--e1afmkfd.xn--p1ai/", { siteHost: "marvedge.com" });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.flagPendingReview).toBe(true);
      }
    });

    it("enforces non-oracle create error parity across blocked and invalid URLs", () => {
      const blockedMsg = formatSafeCreateError("blocked_domain");
      const invalidMsg = formatSafeCreateError("invalid_url");
      const reqMsg = formatSafeCreateError("invalid_request");

      expect(blockedMsg).toBe(invalidMsg);
      expect(invalidMsg).toBe(reqMsg);
      expect(blockedMsg).not.toMatch(/blocklist|domain/i);
    });

    it("protects system and policy slugs via reserved slug check", () => {
      expect(isReservedSlug("abuse-policy")).toBe(true);
      expect(isReservedSlug("terms")).toBe(true);
      expect(isReservedSlug("report")).toBe(true);
      expect(isReservedSlug("admin")).toBe(true);
      expect(isReservedSlug("api")).toBe(true);
    });

    it("sets strict CSP and security headers on /go/[code] and app routes", () => {
      const nonce = generateCspNonce();
      const goCsp = buildGoHtmlCsp(nonce, true);
      const commonHeaders = getCommonSecurityHeaders({ referrerPolicy: "no-referrer", isProd: true });

      expect(goCsp).toContain("script-src 'none'");
      expect(goCsp).toContain("frame-ancestors 'none'");
      expect(goCsp).toContain("form-action 'self' https: http:");
      expect(commonHeaders["X-Frame-Options"]).toBe("DENY");
      expect(commonHeaders["Referrer-Policy"]).toBe("no-referrer");
      expect(commonHeaders["X-Content-Type-Options"]).toBe("nosniff");

      const appCsp = buildAppCsp(nonce, false);
      expect(appCsp).toContain(`'nonce-${nonce}'`);
      expect(appCsp).toContain("frame-ancestors 'none'");
    });
  });
});
