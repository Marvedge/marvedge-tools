import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { computePrintFitMetrics } from "../components/tools/QrCodeGenerator";

describe("QrPrinter page-fit & Marvedge branding", () => {
  it("accepts A4 Portrait 3x4 with 35mm QR, 6mm gap, 10mm margin", () => {
    const m = computePrintFitMetrics({
      paperW: 210,
      paperH: 297,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1.5,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 29,
    });
    expect(m.fitsW).toBe(true);
    expect(m.fitsH).toBe(true);
    expect(m.fits).toBe(true);
  });

  it("rejects A6 Portrait 3x4 with 35mm QR as horizontal & vertical overflow", () => {
    const m = computePrintFitMetrics({
      paperW: 105,
      paperH: 148,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1.5,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 29,
    });
    expect(m.fitsW).toBe(false);
    expect(m.fits).toBe(false);
  });

  it("rejects A5 Portrait 3x4 with 35mm QR + border + caption due to width overflow", () => {
    const m = computePrintFitMetrics({
      paperW: 148,
      paperH: 210,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1.5,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 29,
    });
    expect(m.fitsW).toBe(false);
    expect(m.fits).toBe(false);
  });

  it("rejects A6 Portrait 3x4 with 27mm QR, 6mm gap, 10mm margin and reports maxFittingQrMm < minSafeQrMm", () => {
    const m = computePrintFitMetrics({
      paperW: 105,
      paperH: 148,
      margin: 10,
      qrMm: 27,
      borderOn: true,
      borderMm: 1.5,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 29,
    });
    expect(m.fitsW).toBe(false);
    expect(m.fitsH).toBe(false);
    expect(m.fits).toBe(false);
    expect(m.maxFittingQrMm).toBeLessThan(m.minSafeQrMm);
    expect(m.canShrinkToFit).toBe(false);
  });

  it("includes /marvedge-logo.png in QrPrinter sheet footer", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tools/QrCodeGenerator.tsx"),
      "utf8",
    );
    expect(source).toContain('src="/marvedge-logo.png"');
  });
});

import { computePrintSuggestions } from "../components/tools/QrCodeGenerator";

describe("QrPrinter suggested fixes", () => {
  it("suggests reducing rows to 2 or switching to A4 Portrait for A5 Landscape 3x4 at 35mm", () => {
    const suggestions = computePrintSuggestions({
      paper: "a5",
      landscape: true,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 29,
    });
    expect(suggestions.some((s) => s.action.type === "rows" && s.action.rows === 2)).toBe(true);
    expect(suggestions.some((s) => s.action.type === "paper" && s.action.paper === "a4" && !s.action.landscape)).toBe(true);
  });
});
