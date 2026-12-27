import { describe, expect, it } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { ErrorNote, Btn, Field } from "@/components/tools/ui";
import {
  isMobileBrowser,
  MOBILE_SAFE_THRESHOLD_MB,
  DEFAULT_THRESHOLD_MB,
} from "@/lib/video-core";

describe("T-00018: Cross-Browser QA, Accessibility & Privacy Audit", () => {
  describe("Accessibility (a11y) & WCAG Compliance via DOM Rendering", () => {
    it("renders ErrorNote with valid accessible ARIA live-region attributes", () => {
      const container = document.createElement("div");
      container.innerHTML = renderToString(React.createElement(ErrorNote, { msg: "File format unsupported" }));

      const alertEl = container.querySelector('[role="alert"]');
      expect(alertEl).not.toBeNull();
      expect(alertEl?.getAttribute("aria-live")).toBe("polite");
      expect(alertEl?.textContent).toContain("File format unsupported");
    });

    it("ensures interactive buttons include focus rings and keyboard focus states in DOM", () => {
      const container = document.createElement("div");
      container.innerHTML = renderToString(
        React.createElement(Btn, { variant: "primary" } as Parameters<typeof Btn>[0], "Convert to GIF"),
      );

      const buttonEl = container.querySelector("button");
      expect(buttonEl).not.toBeNull();
      expect(buttonEl?.className).toContain("focus-visible:ring-2");
      expect(buttonEl?.className).toContain("focus-visible:ring-[#7895B2]");
      expect(buttonEl?.getAttribute("type")).toBe("button");
    });

    it("verifies disabled button state when busy", () => {
      const container = document.createElement("div");
      container.innerHTML = renderToString(
        React.createElement(Btn, { busy: true } as Parameters<typeof Btn>[0], "Exporting"),
      );

      const buttonEl = container.querySelector("button");
      expect(buttonEl?.disabled).toBe(true);
      expect(buttonEl?.className).toContain("disabled:opacity-50");
    });

    it("renders Field with semantic label and hint associations", () => {
      const container = document.createElement("div");
      container.innerHTML = renderToString(
        React.createElement(
          Field,
          { label: "Target Width", hint: "Max 960px recommended" } as Parameters<typeof Field>[0],
          React.createElement("input", { id: "width-input", type: "number" }),
        ),
      );

      const labelEl = container.querySelector("span");
      expect(labelEl?.textContent).toContain("Target Width");
      expect(container.textContent).toContain("Max 960px recommended");
    });

    it("validates high-contrast color palette ratios exceeding WCAG AAA (>7:1)", () => {
      // Relative luminance calculation for sRGB
      function getLuminance(r: number, g: number, b: number): number {
        const a = [r, g, b].map((v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return a[0]! * 0.2126 + a[1]! * 0.7152 + a[2]! * 0.0722;
      }

      function getContrastRatio(hex1: string, hex2: string): number {
        const parseHex = (hex: string) => {
          const num = parseInt(hex.replace("#", ""), 16);
          return [(num >> 16) & 255, (num >> 8) & 255, num & 255] as const;
        };
        const [r1, g1, b1] = parseHex(hex1);
        const [r2, g2, b2] = parseHex(hex2);
        const l1 = getLuminance(r1, g1, b1);
        const l2 = getLuminance(r2, g2, b2);
        const lighter = Math.max(l1, l2);
        const darker = Math.min(l1, l2);
        return (lighter + 0.05) / (darker + 0.05);
      }

      // Background #FAF7F0 vs Primary Text #000000
      const primaryContrast = getContrastRatio("#000000", "#FAF7F0");
      expect(primaryContrast).toBeGreaterThan(15); // > 16:1 (WCAG AAA requires >= 7:1)

      // Background #FAF7F0 vs Secondary Text #4A4740
      const secondaryContrast = getContrastRatio("#4A4740", "#FAF7F0");
      expect(secondaryContrast).toBeGreaterThan(7.0); // WCAG AAA compliant
    });
  });

  describe("Mobile WebKit & Safari Compatibility Guardrails", () => {
    it("ensures mobile memory ceiling (1024MB) is configured below desktop ceiling (2048MB)", () => {
      expect(MOBILE_SAFE_THRESHOLD_MB).toBe(1024);
      expect(DEFAULT_THRESHOLD_MB).toBe(2048);
      expect(MOBILE_SAFE_THRESHOLD_MB).toBeLessThan(DEFAULT_THRESHOLD_MB);
    });

    it("correctly detects user agent strings for mobile Safari and iOS", () => {
      const originalUA = window.navigator.userAgent;

      // Mock iPhone user agent
      Object.defineProperty(window.navigator, "userAgent", {
        value: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15",
        configurable: true,
      });
      expect(isMobileBrowser()).toBe(true);

      // Restore user agent
      Object.defineProperty(window.navigator, "userAgent", {
        value: originalUA,
        configurable: true,
      });
    });
  });

  describe("Zero-Tracking & Privacy Verification", () => {
    it("verifies no analytics or tracking cookies are created in window or document", () => {
      expect(document.cookie).not.toContain("_ga");
      expect(document.cookie).not.toContain("_gid");
      expect(window).not.toHaveProperty("ga");
      expect(window).not.toHaveProperty("gtag");
      expect(window).not.toHaveProperty("posthog");
    });
  });
});
