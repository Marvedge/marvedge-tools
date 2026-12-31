import QRCode from "qrcode";

export type QrShape =
  "square" | "rounded" | "dots" | "diamond" | "star" | "classy" | "fluid" | "bars";
export type QrCorner = "square" | "rounded" | "circle" | "leaf";
export type QrFrame = "none" | "border" | "banner" | "badge";

export type QrGradientType = "linear" | "radial";

export interface QrGradient {
  type: QrGradientType;
  startColor: string;
  endColor: string;
  rotation: number;
}

export interface QrRenderOptions {
  fg: string;
  bg: string;
  size: number;
  level: "L" | "M" | "Q" | "H";
  shape: QrShape;
  corner: QrCorner;
  frame: QrFrame;
  logo: HTMLImageElement | null;

  gradient?: QrGradient;
  outerEyeColor?: string;
  innerEyeColor?: string;
  transparent?: boolean;
  margin?: number;
  logoScale?: number;
  pixelRatio?: number;
}

export const QR_RENDER_LIMITS = {
  minSize: 128,
  maxSize: 4096,
  minMargin: 4,
  maxMargin: 16,
  minLogoScale: 0.08,
  maxLogoScale: 0.22,
  defaultLogoScale: 0.18,
  minPixelRatio: 1,
  maxPixelRatio: 2,
} as const;

export function rr(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

export function drawModule(
  ctx: CanvasRenderingContext2D,
  shape: QrShape,
  x: number,
  y: number,
  cell: number,
  on: (dr: number, dc: number) => boolean,
) {
  const cx = x + cell / 2,
    cy = y + cell / 2;
  if (shape === "dots") {
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.42, 0, 7);
    ctx.fill();
  } else if (shape === "rounded") {
    rr(ctx, x + cell * 0.08, y + cell * 0.08, cell * 0.84, cell * 0.84, cell * 0.38);
    ctx.fill();
  } else if (shape === "diamond") {
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(x + cell, cy);
    ctx.lineTo(cx, y + cell);
    ctx.lineTo(x, cy);
    ctx.closePath();
    ctx.fill();
  } else if (shape === "star") {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5,
        rad = i % 2 ? cell * 0.24 : cell * 0.54;
      ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
  } else if (shape === "classy") {
    ctx.beginPath();
    ctx.roundRect(x + cell * 0.04, y + cell * 0.04, cell * 0.92, cell * 0.92, [
      cell * 0.46,
      0,
      cell * 0.46,
      0,
    ]);
    ctx.fill();
  } else if (shape === "fluid") {
    rr(ctx, x, y, cell, cell, cell * 0.5);
    ctx.fill();
    if (on(0, 1)) ctx.fillRect(cx, y, cell, cell);
    if (on(1, 0)) ctx.fillRect(x, cy, cell, cell);
  } else if (shape === "bars") {
    rr(ctx, x + cell * 0.14, y, cell * 0.72, cell, cell * 0.36);
    ctx.fill();
    if (on(1, 0)) ctx.fillRect(x + cell * 0.14, cy, cell * 0.72, cell);
  } else ctx.fillRect(x, y, cell + 0.5, cell + 0.5);
}

export function cornerRadii(corner: QrCorner, s: number): number | number[] {
  if (corner === "square") return 0;
  if (corner === "circle") return s / 2;
  if (corner === "leaf") return [s * 0.45, 0, s * 0.45, 0];
  return s * 0.25;
}

export interface QrGeometry {
  matrixSize: number;
  cell: number;
  margin: number;
  quietZone: number;
  pad: number;
  bannerH: number;
  width: number;
  height: number;
  pixelRatio: number;
  pixelWidth: number;
  pixelHeight: number;
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  const safe = Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, safe));
}

export function getQrGeometry(
  modules: number,
  options: Pick<QrRenderOptions, "size" | "frame" | "margin" | "pixelRatio">,
): QrGeometry {
  if (!Number.isInteger(modules) || modules < 21 || modules > 177 || (modules - 21) % 4 !== 0) {
    throw new Error("Invalid QR matrix dimensions.");
  }

  const matrixSize = Math.round(
    clampNumber(options.size, QR_RENDER_LIMITS.minSize, QR_RENDER_LIMITS.maxSize, 512),
  );

  const margin = Math.round(
    clampNumber(options.margin ?? 4, QR_RENDER_LIMITS.minMargin, QR_RENDER_LIMITS.maxMargin, 4),
  );

  const cell = matrixSize / modules;
  const quietZone = Math.ceil(cell * margin);

  const framePadding =
    options.frame === "none"
      ? 0
      : options.frame === "badge"
        ? Math.ceil(
            ((Math.SQRT2 - 1) * (matrixSize + quietZone * 2)) / 2 +
              Math.max(4, matrixSize * 0.016) * 2,
          )
        : Math.ceil(matrixSize * 0.06);

  const pad = quietZone + framePadding;

  const bannerH = options.frame === "banner" ? Math.round(matrixSize * 0.18) : 0;

  const width = matrixSize + pad * 2;
  const height = width + bannerH;

  const requestedRatio = clampNumber(
    options.pixelRatio ?? 2,
    QR_RENDER_LIMITS.minPixelRatio,
    QR_RENDER_LIMITS.maxPixelRatio,
    2,
  );

  const maxDimension = 4096;
  const pixelRatio = Math.min(requestedRatio, maxDimension / Math.max(width, height));

  return {
    matrixSize,
    cell,
    margin,
    quietZone,
    pad,
    bannerH,
    width,
    height,
    pixelRatio,
    pixelWidth: Math.max(1, Math.floor(width * pixelRatio)),
    pixelHeight: Math.max(1, Math.floor(height * pixelRatio)),
  };
}

export function normalizeGradientRotation(rotation: number): number {
  if (!Number.isFinite(rotation)) return 0;
  return ((rotation % 360) + 360) % 360;
}

export function getLinearGradientPoints(x: number, y: number, size: number, rotation: number) {
  const angle = (normalizeGradientRotation(rotation) * Math.PI) / 180;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);

  const cx = x + size / 2;
  const cy = y + size / 2;

  const distance = (size / 2) * (Math.abs(dx) + Math.abs(dy));

  return {
    x1: cx - dx * distance,
    y1: cy - dy * distance,
    x2: cx + dx * distance,
    y2: cy + dy * distance,
  };
}

function safeQrColor(value: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function createQrForeground(
  ctx: CanvasRenderingContext2D,
  options: QrRenderOptions,
  x: number,
  y: number,
  size: number,
): string | CanvasGradient {
  const fallback = safeQrColor(options.fg, "#000000");
  const gradient = options.gradient;

  if (!gradient) return fallback;

  const start = safeQrColor(gradient.startColor, fallback);

  const end = safeQrColor(gradient.endColor, fallback);

  let paint: CanvasGradient;

  if (gradient.type === "radial") {
    const cx = x + size / 2;
    const cy = y + size / 2;

    paint = ctx.createRadialGradient(cx, cy, 0, cx, cy, size / Math.SQRT2);
  } else {
    const points = getLinearGradientPoints(x, y, size, gradient.rotation);

    paint = ctx.createLinearGradient(points.x1, points.y1, points.x2, points.y2);
  }

  paint.addColorStop(0, start);
  paint.addColorStop(1, end);

  return paint;
}

export const QR_MIN_CONTRAST_RATIO = 4.5;

export function isValidQrColor(color: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(color);
}

export function getQrRelativeLuminance(color: string): number {
  if (!isValidQrColor(color)) {
    throw new Error("Invalid QR colour.");
  }

  const red = parseInt(color.slice(1, 3), 16) / 255;
  const green = parseInt(color.slice(3, 5), 16) / 255;
  const blue = parseInt(color.slice(5, 7), 16) / 255;

  const linearize = (channel: number): number => {
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  };

  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
}

export function getQrContrastRatio(foreground: string, background: string): number {
  const first = getQrRelativeLuminance(foreground);
  const second = getQrRelativeLuminance(background);

  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);

  return (lighter + 0.05) / (darker + 0.05);
}

export interface QrContrastResult {
  valid: boolean;
  minimumRatio: number;
  warnings: string[];
}

export function validateQrContrast(
  options: Pick<
    QrRenderOptions,
    "fg" | "bg" | "gradient" | "outerEyeColor" | "innerEyeColor" | "transparent"
  >,
): QrContrastResult {
  const warnings: string[] = [];

  const background = options.transparent ? "#ffffff" : options.bg;

  const colors: Array<{
    label: string;
    color: string;
  }> = [
    {
      label: "Foreground",
      color: options.fg,
    },
  ];

  if (options.gradient) {
    colors.push(
      {
        label: "Gradient start",
        color: options.gradient.startColor,
      },
      {
        label: "Gradient end",
        color: options.gradient.endColor,
      },
    );
  }

  if (options.outerEyeColor) {
    colors.push({
      label: "Outer eye",
      color: options.outerEyeColor,
    });
  }

  if (options.innerEyeColor) {
    colors.push({
      label: "Inner eye",
      color: options.innerEyeColor,
    });
  }

  if (!isValidQrColor(options.bg) || colors.some(({ color }) => !isValidQrColor(color))) {
    return {
      valid: false,
      minimumRatio: 0,
      warnings: ["QR colours must use valid six-digit hexadecimal values."],
    };
  }

  let minimumRatio = Number.POSITIVE_INFINITY;
  let valid = true;

  const backgroundLuminance = getQrRelativeLuminance(background);

  for (const { label, color } of colors) {
    const ratio = getQrContrastRatio(color, background);

    minimumRatio = Math.min(minimumRatio, ratio);

    if (ratio < QR_MIN_CONTRAST_RATIO) {
      valid = false;

      warnings.push(`${label} has low contrast against the background (${ratio.toFixed(2)}:1).`);
    }

    if (getQrRelativeLuminance(color) >= backgroundLuminance) {
      valid = false;

      warnings.push(
        `${label} should be darker than the background for better scanner compatibility.`,
      );
    }
  }

  if (options.transparent) {
    warnings.push(
      "Transparent QR codes are evaluated against white. Place the exported QR code on a light, solid background.",
    );
  }

  return {
    valid,
    minimumRatio,
    warnings,
  };
}

export function normalizeQrLogoScale(scale?: number): number {
  return clampNumber(
    scale ?? QR_RENDER_LIMITS.defaultLogoScale,
    QR_RENDER_LIMITS.minLogoScale,
    QR_RENDER_LIMITS.maxLogoScale,
    QR_RENDER_LIMITS.defaultLogoScale,
  );
}

export function getQrLogoGeometry(
  x: number,
  y: number,
  matrixSize: number,
  imageWidth: number,
  imageHeight: number,
  scale?: number,
) {
  if (
    !Number.isFinite(matrixSize) ||
    matrixSize <= 0 ||
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    throw new Error("Invalid QR logo dimensions.");
  }

  const logoScale = normalizeQrLogoScale(scale);
  const size = matrixSize * logoScale;

  const logoX = x + (matrixSize - size) / 2;
  const logoY = y + (matrixSize - size) / 2;

  const padding = size * 0.14;
  const ratio = imageWidth / imageHeight;

  const drawWidth = ratio >= 1 ? size : size * ratio;

  const drawHeight = ratio >= 1 ? size / ratio : size;

  return {
    scale: logoScale,
    size,
    x: logoX,
    y: logoY,
    padding,
    drawWidth,
    drawHeight,
    drawX: logoX + (size - drawWidth) / 2,
    drawY: logoY + (size - drawHeight) / 2,
  };
}

export function drawQr(canvas: HTMLCanvasElement, value: string, o: QrRenderOptions) {
  const qr = QRCode.create(value, { errorCorrectionLevel: o.logo ? "H" : o.level });
  const n = qr.modules.size;
  const data = qr.modules.data;
  const geometry = getQrGeometry(n, o);
  const {
    matrixSize,
    pad,
    bannerH,
    width: W,
    height: H,
    pixelRatio: dpr,
    pixelWidth,
    pixelHeight,
  } = geometry;

  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  canvas.style.aspectRatio = `${W} / ${H}`;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas rendering context is unavailable.");
  }
  ctx.scale(dpr, dpr);

  const transparent = o.transparent === true;
  const background = safeQrColor(o.bg, "#ffffff");
  const frameColor = safeQrColor(o.fg, "#000000");

  ctx.clearRect(0, 0, W, H);

  if (!transparent) {
    ctx.fillStyle = background;

    if (o.frame === "none") {
      ctx.fillRect(0, 0, W, H);
    } else {
      rr(ctx, 0, 0, W, H, Math.round(matrixSize * 0.06));
      ctx.fill();
    }
  }

  const paintBackgroundPath = () => {
    ctx.save();

    if (transparent) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000000";
    } else {
      ctx.fillStyle = background;
    }

    ctx.fill();
    ctx.restore();
  };
  if (o.frame === "border") {
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = Math.max(3, matrixSize * 0.012);
    rr(
      ctx,
      ctx.lineWidth,
      ctx.lineWidth,
      W - ctx.lineWidth * 2,
      H - ctx.lineWidth * 2,
      Math.round(matrixSize * 0.05),
    );
    ctx.stroke();
  }
  if (o.frame === "badge") {
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = Math.max(4, matrixSize * 0.016);
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, Math.min(W, H) / 2 - ctx.lineWidth, 0, 7);
    ctx.stroke();
  }
  const ox = pad,
    oy = pad,
    cell = geometry.cell;
  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const foreground = createQrForeground(ctx, o, ox, oy, matrixSize);

  const outerEye = o.outerEyeColor ? safeQrColor(o.outerEyeColor, o.fg) : foreground;

  const innerEye = o.innerEyeColor ? safeQrColor(o.innerEyeColor, o.fg) : foreground;

  ctx.fillStyle = foreground;

  const isReserved = (row: number, col: number): boolean => {
    return qr.modules.isReserved(row, col) !== 0;
  };

  const isDecorativeData = (row: number, col: number): boolean => {
    return (
      row >= 0 &&
      col >= 0 &&
      row < n &&
      col < n &&
      !isReserved(row, col) &&
      !isFinder(row, col) &&
      !!data[row * n + col]
    );
  };

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!data[r * n + c] || isFinder(r, c)) {
        continue;
      }

      const x = ox + c * cell;
      const y = oy + r * cell;

      if (isReserved(r, c)) {
        ctx.fillStyle = frameColor;
        ctx.fillRect(x, y, cell, cell);
        continue;
      }

      ctx.fillStyle = foreground;

      ctx.save();

      ctx.beginPath();
      ctx.rect(x, y, cell, cell);
      ctx.clip();

      drawModule(ctx, o.shape, x, y, cell, (dr, dc) => isDecorativeData(r + dr, c + dc));

      ctx.restore();
    }
  }
  const finderCorner = o.logo && o.corner === "square" ? "rounded" : o.corner;
  const box = (x: number, y: number, s: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, s, s, cornerRadii(finderCorner, s));
    ctx.fill();
  };
  const finder = (r0: number, c0: number) => {
    const x = ox + c0 * cell,
      y = oy + r0 * cell,
      s = cell * 7;
    ctx.fillStyle = outerEye;
    box(x, y, s);

    ctx.beginPath();

    ctx.roundRect(
      x + cell,
      y + cell,
      s - cell * 2,
      s - cell * 2,
      cornerRadii(finderCorner, s - cell * 2),
    );

    paintBackgroundPath();

    ctx.fillStyle = innerEye;
    box(x + cell * 2, y + cell * 2, s - cell * 4);
  };
  finder(0, 0);
  finder(0, n - 7);
  finder(n - 7, 0);
  if (o.logo) {
    const img = o.logo;

    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error("QR logo image is not ready.");
    }

    const logo = getQrLogoGeometry(
      ox,
      oy,
      matrixSize,
      img.naturalWidth,
      img.naturalHeight,
      o.logoScale,
    );

    ctx.save();

    try {
      // Exclude reserved QR modules from the logo drawing area.
      ctx.beginPath();
      ctx.rect(ox, oy, matrixSize, matrixSize);

      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          if (!isReserved(row, col)) continue;

          ctx.rect(ox + col * cell, oy + row * cell, cell, cell);
        }
      }

      ctx.clip("evenodd");

      rr(
        ctx,
        logo.x - logo.padding,
        logo.y - logo.padding,
        logo.size + logo.padding * 2,
        logo.size + logo.padding * 2,
        logo.size * 0.25,
      );

      paintBackgroundPath();

      ctx.drawImage(img, logo.drawX, logo.drawY, logo.drawWidth, logo.drawHeight);
    } finally {
      ctx.restore();
    }
  }
  if (o.frame === "banner") {
    ctx.fillStyle = frameColor;

    const bannerInset = (pad - geometry.quietZone) / 2;
    const bannerY = W + bannerInset;
    const bannerHeight = bannerH - bannerInset * 2;

    rr(ctx, bannerInset, bannerY, W - bannerInset * 2, bannerHeight, bannerHeight * 0.3);

    ctx.fill();

    ctx.fillStyle = transparent ? "#ffffff" : background;
    ctx.font = `800 ${Math.round(bannerH * 0.42)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("SCAN ME", W / 2, bannerY + bannerHeight / 2);
  }
}
