import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const generator = readFileSync(
  resolve(process.cwd(), "src/components/tools/QrCodeGenerator.tsx"),
  "utf8",
).replace(/\r\n/g, "\n");

const collage = readFileSync(
  resolve(process.cwd(), "src/components/tools/QrCollage.tsx"),
  "utf8",
).replace(/\r\n/g, "\n");

const printerStart = generator.indexOf(
  "export function QrPrintLayout(",
);

const parent = generator.slice(0, printerStart);
const printer = generator.slice(printerStart);

describe("QR mode lifecycle contracts", () => {
  it("starts in Design mode", () => {
    expect(parent).toContain(
      'useState<"design" | "print" | "collage">("design")',
    );
  });

  it("initializes Print and Collage as unvisited", () => {
    expect(parent).toMatch(
      /useState\(\{\s*print: false,\s*collage: false,/,
    );
  });

  it("preserves previously visited modes", () => {
    expect(parent).toContain(
      "{ ...previous, [next]: true }",
    );
  });

  it("does not reset visited modes when returning to Design", () => {
    expect(parent).toContain('if (next !== "design")');
  });

  it("routes mode buttons through the shared switch function", () => {
    expect(parent).toContain("switchMode(m);");
    expect(parent).not.toContain("setMode(m);");
  });

  it("routes the print shortcut through the shared switch function", () => {
    expect(parent).toContain('switchMode("print");');
    expect(parent).not.toContain('setMode("print");');
  });

  it("preserves mode selection analytics", () => {
    expect(parent).toContain(
      'trackQrEvent("qr_mode_selected", { mode: m })',
    );
  });

  it("lazily mounts the Print component", () => {
    expect(parent).toMatch(
      /\{visitedModes\.print && \(\s*<div hidden=\{mode !== "print"\}>/,
    );
  });

  it("lazily mounts the Collage component", () => {
    expect(parent).toMatch(
      /\{visitedModes\.collage && \(\s*<div hidden=\{mode !== "collage"\}>/,
    );
  });

  it("passes the active Print mode state", () => {
    expect(parent).toContain('active={mode === "print"}');
  });

  it("passes the active Collage mode state", () => {
    expect(parent).toContain('active={mode === "collage"}');
  });

  it("renders the Design interface only in Design mode", () => {
    expect(parent).toContain('{mode === "design" && (');
  });
});

describe("Inactive printer safeguards", () => {
  it("retains backward-compatible active defaults", () => {
    expect(printer).toContain("active = true");
    expect(printer).toContain("active?: boolean;");
  });

  it("invalidates the PNG while inactive", () => {
    expect(printer).toMatch(
      /const png =\s*active &&\s*value\.trim\(\)/,
    );
  });

  it("prevents printing while inactive", () => {
    expect(printer).toContain(
      "const canPrint = active && !!png && fits && !renderError;",
    );
  });

  it("skips the ResizeObserver while inactive", () => {
    expect(printer).toMatch(
      /if \(!active\) return;\s*const el = previewHostRef\.current;/,
    );
  });

  it("disconnects the observer when active state changes", () => {
    expect(printer).toMatch(
      /return \(\) => ro\.disconnect\(\);\s*\}, \[active\]\);/,
    );
  });

  it("releases canvas pixels before skipping inactive rendering", () => {
    expect(printer).toMatch(
      /c\.width = 1;\s*c\.height = 1;\s*if \(!active\) return;/,
    );
  });

  it("regenerates the preview when reactivated", () => {
    expect(printer).toContain(
      "[active, value, printOptions, previewKey]",
    );
  });

  it("protects the print portal using canPrint", () => {
    expect(printer).toMatch(
      /mounted\s*&&\s*canPrint\s*&&\s*createPortal/,
    );
  });
});

describe("Inactive collage safeguards", () => {
  it("retains backward-compatible active defaults", () => {
    expect(collage).toContain("active = true");
    expect(collage).toContain("active?: boolean;");
  });

  it("prevents downloads while inactive", () => {
    expect(collage).toMatch(
      /const canDownload =\s*active &&\s*invalidCount === 0/,
    );
  });

  it("clears the primary canvas before skipping rendering", () => {
    expect(collage).toMatch(
      /c\.width = 1;\s*c\.height = 1;\s*if \(!active\)/,
    );
  });

  it("releases temporary canvas pixels", () => {
    expect(collage).toContain(
      "tmpCanvasRef.current.width = 1;",
    );

    expect(collage).toContain(
      "tmpCanvasRef.current.height = 1;",
    );
  });

  it("releases the temporary canvas reference", () => {
    expect(collage).toContain(
      "tmpCanvasRef.current = null;",
    );
  });

  it("retains the invalid-content and geometry guards", () => {
    expect(collage).toContain(
      "if (invalidCount > 0 || !geometryResult.ok) return;",
    );
  });

  it("regenerates the collage when reactivated", () => {
    expect(collage).toContain(
      "[active, items, cell, gap, borderOn",
    );
  });

  it("guards the PNG export handler", () => {
    expect(collage).toContain(
      "if (!canDownload || !ref.current) return;",
    );
  });

  it("preserves the official branding", () => {
    expect(collage).toContain("marvedge.com");
  });
});
