import type { QrRenderOptions } from "./qr-advanced-render";

export type QrLayoutMode = "print" | "collage";

export interface QrLayoutOptions {
  mode: QrLayoutMode;
  size: number;
  foreground?: string;
}

/**
 * Derives layout-specific rendering options without mutating
 * the original QR design configuration.
 */
export function createQrLayoutRenderOptions(
  design: QrRenderOptions,
  layout: QrLayoutOptions,
): QrRenderOptions {
  const isPrint = layout.mode === "print";

  return {
    ...design,

    // Individual collage colors override the base foreground.
    fg: layout.foreground ?? design.fg,

    // Print and collage have independent border controls.
    frame: "none",

    // Preserve the layout's requested rendering size.
    size: layout.size,

    // Logos always require high error correction.
    level: design.logo ? "H" : design.level,

    // Printing uses an opaque background.
    transparent: isPrint ? false : (design.transparent ?? false),

    bg: isPrint && design.transparent ? "#FFFFFF" : design.bg,

    // Avoid unnecessary canvas multiplication in large collages.
    pixelRatio: isPrint ? 2 : 1,
  };
}

/**
 * Conservative application limits for collage canvas allocation.
 * These limits reduce excessive memory consumption but do not
 * guarantee that every browser can allocate the resulting canvas.
 */
export const QR_COLLAGE_LIMITS = {
  maxItems: 24,
  maxColumns: 6,
  minCellSize: 160,
  maxCellSize: 600,
  maxGap: 80,
  minBorderWidth: 2,
  maxBorderWidth: 20,
  maxDimension: 4096,
  maxPixels: 4096 * 4096,
} as const;

export interface QrCollageGeometryOptions {
  itemCount: number;
  columns: number;
  cellSize: number;
  gap: number;
  borderOn: boolean;
  borderWidth: number;
  hasTitle: boolean;
}

export interface QrCollageGeometry {
  columns: number;
  rows: number;
  padding: number;
  captionHeight: number;
  outerPadding: number;
  footerHeight: number;
  boxWidth: number;
  boxHeight: number;
  top: number;
  width: number;
  height: number;
  pixelCount: number;
  estimatedRgbaBytes: number;
}

export type QrCollageGeometryResult =
  | {
      ok: true;
      geometry: QrCollageGeometry;
    }
  | {
      ok: false;
      error: string;
    };

function isIntegerInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Calculates collage dimensions before allocating a canvas.
 * Invalid or oversized layouts are rejected without silently
 * reducing the user's selected QR code size.
 */
export function getQrCollageGeometry(options: QrCollageGeometryOptions): QrCollageGeometryResult {
  const limits = QR_COLLAGE_LIMITS;

  if (!isIntegerInRange(options.itemCount, 1, limits.maxItems)) {
    return {
      ok: false,
      error: "A collage must contain between 1 and 24 QR codes.",
    };
  }

  if (!isIntegerInRange(options.columns, 1, limits.maxColumns)) {
    return {
      ok: false,
      error: "Choose between 1 and 6 collage columns.",
    };
  }

  if (!isIntegerInRange(options.cellSize, limits.minCellSize, limits.maxCellSize)) {
    return {
      ok: false,
      error: "Choose a QR code size between 160 and 600 pixels.",
    };
  }

  if (!isIntegerInRange(options.gap, 0, limits.maxGap)) {
    return {
      ok: false,
      error: "Choose a collage gap between 0 and 80 pixels.",
    };
  }

  if (
    options.borderOn &&
    !isIntegerInRange(options.borderWidth, limits.minBorderWidth, limits.maxBorderWidth)
  ) {
    return {
      ok: false,
      error: "Choose a border width between 2 and 20 pixels.",
    };
  }

  const columns = Math.min(options.columns, options.itemCount);

  const rows = Math.ceil(options.itemCount / columns);

  const padding = options.borderOn ? options.borderWidth + 14 : 10;

  const captionHeight = 44;
  const boxWidth = options.cellSize + padding * 2;
  const boxHeight = boxWidth + captionHeight;
  // Preserve the official collage layout and branded footer.
  const outerPadding = Math.max(24, options.gap);
  const top = options.hasTitle ? 104 : outerPadding;
  const footerHeight = 54;

  const width =
    columns * boxWidth +
    Math.max(0, columns - 1) * options.gap +
    outerPadding * 2;

  const height =
    top +
    rows * boxHeight +
    Math.max(0, rows - 1) * options.gap +
    footerHeight +
    16;

  const pixelCount = width * height;

  if (
    width > limits.maxDimension ||
    height > limits.maxDimension ||
    pixelCount > limits.maxPixels
  ) {
    return {
      ok: false,
      error:
        `The collage would be ${width} x ${height} pixels. ` +
        `The maximum supported dimensions are ` +
        `${limits.maxDimension} x ${limits.maxDimension} pixels. ` +
        "Adjust the columns, reduce the code size or gap, or remove some QR codes.",
    };
  }

  return {
    ok: true,
    geometry: {
      columns,
      rows,
      padding,
      captionHeight,
      outerPadding,
      footerHeight,
      boxWidth,
      boxHeight,
      top,
      width,
      height,
      pixelCount,
      estimatedRgbaBytes: pixelCount * 4,
    },
  };
}
