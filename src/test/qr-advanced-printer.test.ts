import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "src/components/tools/QrCodeGenerator.tsx",
  ),
  "utf8",
);

const printerStart = source.indexOf(
  "export function QrPrintLayout(",
);

const printer = source.slice(printerStart);
const parent = source.slice(0, printerStart);

describe("Advanced QR printer integration contracts", () => {
  it("contains the official printer component", () => {
    expect(printerStart).toBeGreaterThanOrEqual(0);
  });

  it("passes advanced render options from Design mode", () => {
    expect(parent).toMatch(
      /<QrPrintLayout[\s\S]*?renderOptions=\{renderOptions\}[\s\S]*?\/>/,
    );
  });

  it("passes the effective error correction level", () => {
    expect(parent).toMatch(
      /<QrPrintLayout[\s\S]*?level=\{effectiveLevel\}[\s\S]*?\/>/,
    );
  });

  it("supports backward-compatible printer properties", () => {
    expect(printer).toContain(
      "renderOptions?: QrRenderOptions;",
    );
    expect(printer).toContain("renderOptions ??");
  });

  it("inherits the complete design configuration", () => {
    expect(printer).toContain("...design,");
  });

  it("uses a high-resolution print matrix", () => {
    expect(printer).toContain("size: 1200,");
    expect(printer).toContain("pixelRatio: 2,");
  });

  it("uses independent print borders", () => {
    expect(printer).toContain('frame: "none",');
  });

  it("enforces high error correction for logos", () => {
    expect(printer).toContain(
      'level: design.logo ? "H" : design.level,',
    );
  });

  it("forces an opaque print background", () => {
    expect(printer).toContain("transparent: false,");
  });

  it("uses white when the original design is transparent", () => {
    expect(printer).toContain(
      'bg: design.transparent ? "#FFFFFF" : design.bg,',
    );
  });

  it("includes the payload and design in the preview identity", () => {
    expect(printer).toMatch(
      /const previewKey = JSON\.stringify\(\[\s*value,\s*\{\s*\.\.\.printOptions,/,
    );
  });

  it("includes the logo identity in the preview key", () => {
    expect(printer).toContain(
      "logo: printOptions.logo?.src ?? null",
    );
  });

  it("requires the rendered image to match the current design", () => {
    expect(printer).toContain(
      "renderedKey === previewKey",
    );
  });

  it("clears the previous image before rendering", () => {
    expect(printer).toMatch(
      /setGeneratedPng\(null\);\s*setRenderedKey\(""\);\s*setRenderError\(""\);/,
    );
  });

  it("rejects empty QR content", () => {
    expect(printer).toContain("if (!value.trim())");
    expect(printer).toContain(
      "Complete valid QR content in Design mode before printing.",
    );
  });

  it("accounts for additional quiet-zone modules", () => {
    expect(printer).toContain(
      "(printOptions.margin ?? 4) - 4",
    );
    expect(printer).toContain(
      "qr.modules.size + additionalMargin * 2",
    );
  });

  it("uses advanced options when rendering the print QR", () => {
    expect(printer).toContain(
      "drawQr(c, value, printOptions);",
    );
  });

  it("validates the generated PNG data URL", () => {
    expect(printer).toContain(
      'nextPng.startsWith("data:image/png;base64,")',
    );
  });

  it("associates successful rendering with the current preview", () => {
    expect(printer).toContain(
      "setGeneratedPng(nextPng);",
    );
    expect(printer).toContain(
      "setRenderedKey(previewKey);",
    );
  });

  it("removes the previous stale-image behavior", () => {
    expect(printer).not.toContain("keep last render");
    expect(printer).not.toMatch(/\bsetPng\(/);
  });

  it("clears failed rendering and exposes an error", () => {
    expect(printer).toMatch(
      /catch\s*\{[\s\S]*?setGeneratedPng\(null\);[\s\S]*?setRenderedKey\(""\);[\s\S]*?setRenderError\(/,
    );
  });

  it("requires a valid image and fitting layout before printing", () => {
    expect(printer).toContain(
      "const canPrint = active && !!png && fits && !renderError;",
    );
  });

  it("disables the print button when printing is unavailable", () => {
    expect(printer).toContain("disabled={!canPrint}");
  });

  it("guards the actual print action", () => {
    expect(printer).toMatch(
      /if \(!canPrint\) return;[\s\S]*?window\.print\(\);/,
    );
  });

  it("only mounts the print portal for a valid layout", () => {
    expect(printer).toContain(
      "mounted && canPrint && createPortal(",
    );
  });

  it("preserves official print fitting calculations", () => {
    expect(printer).toContain(
      "computePrintFitMetrics(",
    );
  });

  it("preserves smart layout suggestions", () => {
    expect(printer).toContain(
      "computePrintSuggestions(",
    );
  });

  it("preserves print analytics", () => {
    expect(printer).toContain(
      'trackQrEvent("qr_print_requested", { mode: "print" });',
    );
  });

  it("preserves official Marvedge branding", () => {
    expect(source).toContain(
      'src="/marvedge-logo.png"',
    );
  });

  it("explains inherited customization", () => {
    expect(printer).toContain("Inherited QR design");
  });

  it("provides minimum physical size guidance", () => {
    expect(printer).toContain("qrMm < minSafeQrMm");
  });

  it("recommends scanning a printed sample", () => {
    expect(printer).toContain(
      "Scan a test copy before printing in bulk.",
    );
  });

  it("preserves actual-size printing guidance", () => {
    expect(printer).toContain("Actual size / 100%");
  });

  it("preserves the official print stylesheet", () => {
    expect(printer).toContain("@media print");
    expect(printer).toContain("@page");
    expect(printer).toContain(".qr-print-portal");
  });
});
