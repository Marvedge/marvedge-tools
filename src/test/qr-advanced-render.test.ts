import { describe, expect, it } from "vitest";
import {
  getQrGeometry,
  getLinearGradientPoints,
  normalizeGradientRotation,
  normalizeQrLogoScale,
  getQrLogoGeometry,
  isValidQrColor,
  getQrRelativeLuminance,
  getQrContrastRatio,
  validateQrContrast,
  QR_MIN_CONTRAST_RATIO,
  QR_RENDER_LIMITS,
  type QrFrame,
} from "../lib/qr-advanced-render";

describe("QR rendering geometry", () => {
  it("calculates the default matrix size correctly", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
    });

    expect(result.matrixSize).toBe(512);
    expect(result.cell).toBeCloseTo(512 / 21);
  });

  it("uses four quiet-zone modules by default", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
    });

    expect(result.margin).toBe(4);
    expect(result.quietZone).toBeGreaterThanOrEqual(result.cell * 4);
  });

  it("supports a custom quiet zone", () => {
    const result = getQrGeometry(29, {
      size: 512,
      frame: "none",
      margin: 8,
    });

    expect(result.margin).toBe(8);
    expect(result.quietZone).toBeGreaterThanOrEqual(result.cell * 8);
  });

  it("enforces the minimum quiet zone", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
      margin: 0,
    });

    expect(result.margin).toBe(QR_RENDER_LIMITS.minMargin);
  });

  it("enforces the maximum quiet zone", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
      margin: 100,
    });

    expect(result.margin).toBe(QR_RENDER_LIMITS.maxMargin);
  });

  it("enforces the minimum matrix size", () => {
    const result = getQrGeometry(21, {
      size: 20,
      frame: "none",
    });

    expect(result.matrixSize).toBe(QR_RENDER_LIMITS.minSize);
  });

  it("enforces the maximum matrix size", () => {
    const result = getQrGeometry(21, {
      size: 10000,
      frame: "none",
    });

    expect(result.matrixSize).toBe(QR_RENDER_LIMITS.maxSize);
  });

  it("uses a fallback for non-finite settings", () => {
    const result = getQrGeometry(21, {
      size: Number.NaN,
      frame: "none",
      margin: Number.POSITIVE_INFINITY,
      pixelRatio: Number.NaN,
    });

    expect(result.matrixSize).toBe(512);
    expect(result.margin).toBe(4);
    expect(result.pixelRatio).toBe(2);
  });

  it("produces a square layout without a frame", () => {
    const result = getQrGeometry(25, {
      size: 512,
      frame: "none",
    });

    expect(result.width).toBe(result.height);
    expect(result.pad).toBe(result.quietZone);
    expect(result.bannerH).toBe(0);
  });

  it("adds padding for the border frame", () => {
    const result = getQrGeometry(25, {
      size: 512,
      frame: "border",
    });

    expect(result.pad).toBeGreaterThan(result.quietZone);
  });

  it("adds vertical space for the banner", () => {
    const result = getQrGeometry(25, {
      size: 512,
      frame: "banner",
    });

    expect(result.bannerH).toBeGreaterThan(0);
    expect(result.height).toBe(result.width + result.bannerH);
  });

  it("reserves space for the circular badge border", () => {
    const result = getQrGeometry(25, {
      size: 512,
      frame: "badge",
    });

    const protectedRadius = (result.matrixSize + result.quietZone * 2) / Math.SQRT2;

    const strokeWidth = Math.max(4, result.matrixSize * 0.016);

    const innerRadius = result.width / 2 - strokeWidth * 1.5;

    expect(innerRadius).toBeGreaterThanOrEqual(protectedRadius);
  });

  it("supports a one-times pixel ratio", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
      pixelRatio: 1,
    });

    expect(result.pixelRatio).toBe(1);
    expect(result.pixelWidth).toBe(result.width);
  });

  it("supports a two-times pixel ratio", () => {
    const result = getQrGeometry(21, {
      size: 512,
      frame: "none",
      pixelRatio: 2,
    });

    expect(result.pixelRatio).toBe(2);
    expect(result.pixelWidth).toBe(result.width * 2);
  });

  const frames: QrFrame[] = ["none", "border", "banner", "badge"];

  it.each(frames)("limits raster dimensions for the %s frame", (frame) => {
    const result = getQrGeometry(21, {
      size: 4096,
      frame,
      margin: 16,
      pixelRatio: 2,
    });

    expect(result.pixelWidth).toBeLessThanOrEqual(4096);

    expect(result.pixelHeight).toBeLessThanOrEqual(4096);

    expect(result.pixelWidth).toBeGreaterThan(0);
    expect(result.pixelHeight).toBeGreaterThan(0);
  });

  it.each([21, 25, 29, 57, 97, 177])(
    "supports valid matrix dimensions of %i modules",
    (modules) => {
      const result = getQrGeometry(modules, {
        size: 512,
        frame: "none",
      });

      expect(result.cell).toBeCloseTo(512 / modules);

      expect(result.quietZone).toBeGreaterThanOrEqual(result.cell * 4);
    },
  );

  it.each([0, 20, 22, 178, 21.5, Number.NaN])(
    "rejects invalid matrix dimensions: %s",
    (modules) => {
      expect(() =>
        getQrGeometry(modules, {
          size: 512,
          frame: "none",
        }),
      ).toThrow("Invalid QR matrix dimensions.");
    },
  );
});

describe("QR gradient calculations", () => {
  it.each([
    [0, 0],
    [90, 90],
    [180, 180],
    [270, 270],
    [360, 0],
    [450, 90],
    [720, 0],
    [-90, 270],
    [-450, 270],
  ])("normalizes rotation %s to %s", (input, expected) => {
    expect(normalizeGradientRotation(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "handles invalid rotation %s",
    (rotation) => {
      expect(normalizeGradientRotation(rotation)).toBe(0);
    },
  );

  it("calculates a horizontal gradient", () => {
    const points = getLinearGradientPoints(0, 0, 100, 0);

    expect(points.x1).toBeCloseTo(0);
    expect(points.y1).toBeCloseTo(50);
    expect(points.x2).toBeCloseTo(100);
    expect(points.y2).toBeCloseTo(50);
  });

  it("calculates a vertical gradient", () => {
    const points = getLinearGradientPoints(0, 0, 100, 90);

    expect(points.x1).toBeCloseTo(50);
    expect(points.y1).toBeCloseTo(0);
    expect(points.x2).toBeCloseTo(50);
    expect(points.y2).toBeCloseTo(100);
  });

  it("calculates a reversed horizontal gradient", () => {
    const points = getLinearGradientPoints(0, 0, 100, 180);

    expect(points.x1).toBeCloseTo(100);
    expect(points.y1).toBeCloseTo(50);
    expect(points.x2).toBeCloseTo(0);
    expect(points.y2).toBeCloseTo(50);
  });

  it("calculates a reversed vertical gradient", () => {
    const points = getLinearGradientPoints(0, 0, 100, 270);

    expect(points.x1).toBeCloseTo(50);
    expect(points.y1).toBeCloseTo(100);
    expect(points.x2).toBeCloseTo(50);
    expect(points.y2).toBeCloseTo(0);
  });

  it("covers the complete matrix diagonally", () => {
    const points = getLinearGradientPoints(0, 0, 100, 45);

    expect(points.x1).toBeCloseTo(0);
    expect(points.y1).toBeCloseTo(0);
    expect(points.x2).toBeCloseTo(100);
    expect(points.y2).toBeCloseTo(100);
  });

  it("accounts for matrix offsets", () => {
    const points = getLinearGradientPoints(20, 30, 100, 0);

    expect(points.x1).toBeCloseTo(20);
    expect(points.y1).toBeCloseTo(80);
    expect(points.x2).toBeCloseTo(120);
    expect(points.y2).toBeCloseTo(80);
  });

  it("keeps the gradient centered on the QR matrix", () => {
    const points = getLinearGradientPoints(20, 40, 200, 123);

    expect((points.x1 + points.x2) / 2).toBeCloseTo(120);
    expect((points.y1 + points.y2) / 2).toBeCloseTo(140);
  });

  it("produces equivalent coordinates for equivalent angles", () => {
    const first = getLinearGradientPoints(0, 0, 512, 45);
    const second = getLinearGradientPoints(0, 0, 512, 405);

    expect(first).toEqual(second);
  });
});

describe("QR logo geometry", () => {
  it("uses the default logo scale", () => {
    expect(normalizeQrLogoScale()).toBe(0.18);
  });

  it("enforces the minimum logo scale", () => {
    expect(normalizeQrLogoScale(0.01)).toBe(0.08);
  });

  it("enforces the maximum logo scale", () => {
    expect(normalizeQrLogoScale(0.9)).toBe(0.22);
  });

  it.each([0.08, 0.12, 0.18, 0.22])("preserves a valid logo scale of %s", (scale) => {
    expect(normalizeQrLogoScale(scale)).toBe(scale);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "handles invalid logo scale %s",
    (scale) => {
      expect(normalizeQrLogoScale(scale)).toBe(0.18);
    },
  );

  it("calculates the default logo size", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100);

    expect(result.size).toBeCloseTo(90);
    expect(result.scale).toBe(0.18);
  });

  it("calculates a custom logo size", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100, 0.2);

    expect(result.size).toBeCloseTo(100);
  });

  it("centers the logo inside the matrix", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100, 0.2);

    expect(result.x).toBeCloseTo(200);
    expect(result.y).toBeCloseTo(200);
  });

  it("accounts for matrix offsets", () => {
    const result = getQrLogoGeometry(30, 50, 500, 100, 100, 0.2);

    expect(result.x).toBeCloseTo(230);
    expect(result.y).toBeCloseTo(250);
  });

  it("preserves a square image", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100, 0.2);

    expect(result.drawWidth).toBeCloseTo(100);
    expect(result.drawHeight).toBeCloseTo(100);
  });

  it("preserves a landscape image aspect ratio", () => {
    const result = getQrLogoGeometry(0, 0, 500, 200, 100, 0.2);

    expect(result.drawWidth).toBeCloseTo(100);
    expect(result.drawHeight).toBeCloseTo(50);
  });

  it("preserves a portrait image aspect ratio", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 200, 0.2);

    expect(result.drawWidth).toBeCloseTo(50);
    expect(result.drawHeight).toBeCloseTo(100);
  });

  it("centers a landscape image vertically", () => {
    const result = getQrLogoGeometry(0, 0, 500, 200, 100, 0.2);

    expect(result.drawX).toBeCloseTo(200);
    expect(result.drawY).toBeCloseTo(225);
  });

  it("centers a portrait image horizontally", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 200, 0.2);

    expect(result.drawX).toBeCloseTo(225);
    expect(result.drawY).toBeCloseTo(200);
  });

  it("calculates proportional logo padding", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100, 0.2);

    expect(result.padding).toBeCloseTo(14);
  });

  it("keeps the padded logo inside the matrix", () => {
    const result = getQrLogoGeometry(0, 0, 500, 100, 100, 0.22);

    expect(result.x - result.padding).toBeGreaterThanOrEqual(0);

    expect(result.y - result.padding).toBeGreaterThanOrEqual(0);

    expect(result.x + result.size + result.padding).toBeLessThanOrEqual(500);

    expect(result.y + result.size + result.padding).toBeLessThanOrEqual(500);
  });

  it.each([
    [0, 100, 100],
    [-500, 100, 100],
    [500, 0, 100],
    [500, 100, 0],
    [500, -100, 100],
    [500, 100, -100],
    [Number.NaN, 100, 100],
    [500, Number.POSITIVE_INFINITY, 100],
    [500, 100, Number.NaN],
  ])("rejects invalid dimensions %s, %s, %s", (matrixSize, width, height) => {
    expect(() => getQrLogoGeometry(0, 0, matrixSize, width, height)).toThrow(
      "Invalid QR logo dimensions.",
    );
  });
});

describe("QR colour contrast", () => {
  it.each(["#000000", "#ffffff", "#ABCDEF", "#002147"])("accepts valid colour %s", (color) => {
    expect(isValidQrColor(color)).toBe(true);
  });

  it.each(["#fff", "ffffff", "#gggggg", "red", "", "#000000ff"])(
    "rejects invalid colour %s",
    (color) => {
      expect(isValidQrColor(color)).toBe(false);
    },
  );

  it("calculates black luminance", () => {
    expect(getQrRelativeLuminance("#000000")).toBe(0);
  });

  it("calculates white luminance", () => {
    expect(getQrRelativeLuminance("#ffffff")).toBeCloseTo(1);
  });

  it("calculates red luminance", () => {
    expect(getQrRelativeLuminance("#ff0000")).toBeCloseTo(0.2126);
  });

  it("calculates green luminance", () => {
    expect(getQrRelativeLuminance("#00ff00")).toBeCloseTo(0.7152);
  });

  it("calculates blue luminance", () => {
    expect(getQrRelativeLuminance("#0000ff")).toBeCloseTo(0.0722);
  });

  it("rejects invalid luminance input", () => {
    expect(() => getQrRelativeLuminance("invalid")).toThrow("Invalid QR colour.");
  });

  it("calculates maximum black and white contrast", () => {
    expect(getQrContrastRatio("#000000", "#ffffff")).toBeCloseTo(21);
  });

  it("calculates identical colour contrast", () => {
    expect(getQrContrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1);
  });

  it("calculates contrast symmetrically", () => {
    expect(getQrContrastRatio("#002147", "#ffffff")).toBeCloseTo(
      getQrContrastRatio("#ffffff", "#002147"),
    );
  });

  it("uses the selected minimum contrast threshold", () => {
    expect(QR_MIN_CONTRAST_RATIO).toBe(4.5);
  });

  it("accepts strong foreground contrast", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#ffffff",
    });

    expect(result.valid).toBe(true);
    expect(result.minimumRatio).toBeCloseTo(21);
    expect(result.warnings).toHaveLength(0);
  });

  it("warns about low foreground contrast", () => {
    const result = validateQrContrast({
      fg: "#aaaaaa",
      bg: "#ffffff",
    });

    expect(result.valid).toBe(false);
    expect(result.minimumRatio).toBeLessThan(QR_MIN_CONTRAST_RATIO);

    expect(result.warnings.join(" ")).toContain("low contrast");
  });

  it("warns about inverted colours", () => {
    const result = validateQrContrast({
      fg: "#ffffff",
      bg: "#000000",
    });

    expect(result.valid).toBe(false);
    expect(result.minimumRatio).toBeCloseTo(21);

    expect(result.warnings.join(" ")).toContain("should be darker");
  });

  it("rejects invalid foreground colours", () => {
    const result = validateQrContrast({
      fg: "black",
      bg: "#ffffff",
    });

    expect(result.valid).toBe(false);
    expect(result.minimumRatio).toBe(0);
  });

  it("rejects invalid background colours", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "white",
    });

    expect(result.valid).toBe(false);
    expect(result.minimumRatio).toBe(0);
  });

  it("accepts a high contrast linear gradient", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#ffffff",
      gradient: {
        type: "linear",
        startColor: "#000000",
        endColor: "#002147",
        rotation: 45,
      },
    });

    expect(result.valid).toBe(true);

    expect(result.minimumRatio).toBeCloseTo(getQrContrastRatio("#002147", "#ffffff"));
  });

  it("warns about a low contrast radial gradient", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#ffffff",
      gradient: {
        type: "radial",
        startColor: "#000000",
        endColor: "#eeeeee",
        rotation: 0,
      },
    });

    expect(result.valid).toBe(false);

    expect(result.warnings.join(" ")).toContain("Gradient end has low contrast");
  });

  it("validates independent outer eye colours", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#ffffff",
      outerEyeColor: "#dddddd",
    });

    expect(result.valid).toBe(false);

    expect(result.warnings.join(" ")).toContain("Outer eye has low contrast");
  });

  it("validates independent inner eye colours", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#ffffff",
      innerEyeColor: "#eeeeee",
    });

    expect(result.valid).toBe(false);

    expect(result.warnings.join(" ")).toContain("Inner eye has low contrast");
  });

  it("evaluates transparent backgrounds against white", () => {
    const result = validateQrContrast({
      fg: "#000000",
      bg: "#000000",
      transparent: true,
    });

    expect(result.valid).toBe(true);
    expect(result.minimumRatio).toBeCloseTo(21);

    expect(result.warnings.join(" ")).toContain("evaluated against white");
  });
});
