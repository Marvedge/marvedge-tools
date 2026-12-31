import { describe, expect, it } from "vitest";

import {
  getQrCollageGeometry,
  QR_COLLAGE_LIMITS,
  type QrCollageGeometryOptions,
} from "../lib/qr-layout";

const defaults: QrCollageGeometryOptions = {
  itemCount: 4,
  columns: 2,
  cellSize: 320,
  gap: 32,
  borderOn: true,
  borderWidth: 6,
  hasTitle: true,
};

function calculate(overrides: Partial<QrCollageGeometryOptions> = {}) {
  return getQrCollageGeometry({
    ...defaults,
    ...overrides,
  });
}

describe("QR collage geometry - valid layouts", () => {
  it("calculates the default collage dimensions", () => {
    const result = calculate();

    expect(result.ok).toBe(true);

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry).toEqual({
      columns: 2,
      rows: 2,
      padding: 20,
      captionHeight: 44,
      outerPadding: 32,
      footerHeight: 54,
      boxWidth: 360,
      boxHeight: 404,
      top: 104,
      width: 816,
      height: 1014,
      pixelCount: 816 * 1014,
      estimatedRgbaBytes: 816 * 1014 * 4,
    });
  });

  it("reduces effective columns to the item count", () => {
    const result = calculate({
      itemCount: 2,
      columns: 6,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.columns).toBe(2);
    expect(result.geometry.rows).toBe(1);
  });

  it("rounds incomplete rows upward", () => {
    const result = calculate({
      itemCount: 5,
      columns: 2,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.rows).toBe(3);
  });

  it("supports a single QR code", () => {
    const result = calculate({
      itemCount: 1,
      columns: 1,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.columns).toBe(1);
    expect(result.geometry.rows).toBe(1);
  });

  it("preserves official card padding when borders are disabled", () => {
    const result = calculate({
      borderOn: false,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.padding).toBe(10);
    expect(result.geometry.boxWidth).toBe(340);
    expect(result.geometry.width).toBe(776);
    expect(result.geometry.height).toBe(974);
  });

  it("uses the selected gap when no title exists", () => {
    const result = calculate({
      hasTitle: false,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.top).toBe(32);
    expect(result.geometry.height).toBe(942);
  });

  it("supports zero spacing", () => {
    const result = calculate({ gap: 0 });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.width).toBe(768);
    expect(result.geometry.height).toBe(982);
  });

  it("supports 24 codes in a compact layout", () => {
    const result = calculate({
      itemCount: 24,
      columns: 6,
      cellSize: 160,
      gap: 0,
      borderOn: false,
      hasTitle: false,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.columns).toBe(6);
    expect(result.geometry.rows).toBe(4);
    expect(result.geometry.width).toBe(1128);
    expect(result.geometry.height).toBe(990);
  });

  it("supports the maximum individual code size", () => {
    expect(
      calculate({
        itemCount: 1,
        cellSize: 600,
      }).ok,
    ).toBe(true);
  });

  it("supports the maximum border width", () => {
    const result = calculate({
      borderWidth: 20,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.padding).toBe(34);
  });

  it("supports the maximum gap", () => {
    expect(calculate({ gap: 80 }).ok).toBe(true);
  });

  it("ignores unused border width when borders are disabled", () => {
    expect(
      calculate({
        borderOn: false,
        borderWidth: 0,
      }).ok,
    ).toBe(true);
  });
});

describe("QR collage geometry - invalid inputs", () => {
  it.each([0, -1, 25, 1.5, NaN, Infinity])("rejects invalid item count %s", (itemCount) => {
    expect(calculate({ itemCount }).ok).toBe(false);
  });

  it.each([0, -1, 7, 2.5, NaN, Infinity])("rejects invalid column count %s", (columns) => {
    expect(calculate({ columns }).ok).toBe(false);
  });

  it.each([0, 159, 601, 320.5, NaN, Infinity])("rejects invalid cell size %s", (cellSize) => {
    expect(calculate({ cellSize }).ok).toBe(false);
  });

  it.each([-1, 81, 12.5, NaN, Infinity])("rejects invalid gap %s", (gap) => {
    expect(calculate({ gap }).ok).toBe(false);
  });

  it.each([0, 1, 21, 6.5, NaN, Infinity])(
    "rejects invalid enabled border width %s",
    (borderWidth) => {
      expect(
        calculate({
          borderOn: true,
          borderWidth,
        }).ok,
      ).toBe(false);
    },
  );
});

describe("QR collage geometry - canvas safety", () => {
  it("rejects excessive canvas width", () => {
    const result = calculate({
      itemCount: 6,
      columns: 6,
      cellSize: 600,
      gap: 80,
      borderWidth: 20,
    });

    expect(result.ok).toBe(false);

    if (result.ok) throw new Error("Expected rejection");

    expect(result.error).toContain("4568 x");
    expect(result.error).toContain("4096 x 4096");
  });

  it("rejects excessive canvas height", () => {
    const result = calculate({
      itemCount: 24,
      columns: 1,
      cellSize: 600,
      gap: 80,
      borderWidth: 20,
    });

    expect(result.ok).toBe(false);
  });

  it("rejects oversized multi-column layouts", () => {
    expect(
      calculate({
        itemCount: 24,
        columns: 4,
        cellSize: 600,
        gap: 32,
      }).ok,
    ).toBe(false);
  });

  it("accepts the exact maximum canvas width", () => {
    const result = calculate({
      itemCount: 6,
      columns: 6,
      cellSize: 600,
      gap: 40,
      borderWidth: 4,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.width).toBe(4096);
  });

  it("rejects a canvas just above the maximum width", () => {
    expect(
      calculate({
        itemCount: 6,
        columns: 6,
        cellSize: 600,
        gap: 41,
        borderWidth: 4,
      }).ok,
    ).toBe(false);
  });

  it("calculates raw RGBA memory using four bytes per pixel", () => {
    const result = calculate();

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.estimatedRgbaBytes).toBe(
      result.geometry.width * result.geometry.height * 4,
    );
  });

  it("defines a maximum raw canvas memory of 64 MiB", () => {
    expect(QR_COLLAGE_LIMITS.maxDimension).toBe(4096);

    expect(QR_COLLAGE_LIMITS.maxPixels).toBe(16_777_216);

    expect(QR_COLLAGE_LIMITS.maxPixels * 4).toBe(64 * 1024 * 1024);
  });

  it("preserves the selected cell size without automatic downscaling", () => {
    const result = calculate({
      cellSize: 600,
      itemCount: 4,
      columns: 2,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.boxWidth).toBe(640);
  });

  it("provides actionable guidance for oversized layouts", () => {
    const result = calculate({
      itemCount: 24,
      columns: 1,
      cellSize: 600,
    });

    if (result.ok) throw new Error("Expected rejection");

    expect(result.error).toContain("Adjust the columns");
    expect(result.error).toContain("reduce the code size");
    expect(result.error).toContain("remove some QR codes");
  });
});

describe("Official collage branding geometry", () => {
  it("preserves the minimum outer padding", () => {
    const result = calculate({ gap: 0 });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.outerPadding).toBe(24);
  });

  it("preserves larger selected outer spacing", () => {
    const result = calculate({ gap: 80 });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.outerPadding).toBe(80);
  });

  it("reserves space for the branded footer", () => {
    const result = calculate();

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.footerHeight).toBe(54);
  });

  it("preserves the official title area", () => {
    const result = calculate({ hasTitle: true });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.top).toBe(104);
  });

  it("retains minimum top spacing without a title", () => {
    const result = calculate({
      hasTitle: false,
      gap: 0,
    });

    if (!result.ok) throw new Error(result.error);

    expect(result.geometry.top).toBe(24);
  });

  it("includes the footer and bottom spacing in canvas height", () => {
    const result = calculate();

    if (!result.ok) throw new Error(result.error);

    const g = result.geometry;

    expect(g.height).toBe(
      g.top +
      g.rows * g.boxHeight +
      (g.rows - 1) * defaults.gap +
      g.footerHeight +
      16,
    );
  });
});
