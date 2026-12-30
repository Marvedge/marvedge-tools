import QRCode from "qrcode";
import {
  getLinearGradientPoints,
  getQrGeometry,
  getQrLogoGeometry,
  type QrGeometry,
  isValidQrColor,
  type QrShape,
  type QrCorner,
  type QrRenderOptions,
} from "./qr-advanced-render";

export function svgNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error("Invalid SVG coordinate.");
  }

  return String(Number(value.toFixed(6)));
}

export function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function svgRect(x: number, y: number, width: number, height: number, radius = 0): string {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));

  return `<rect x="${svgNumber(x)}" y="${svgNumber(y)}" width="${svgNumber(width)}" height="${svgNumber(height)}" rx="${svgNumber(r)}"/>`;
}

export function svgCircle(cx: number, cy: number, radius: number): string {
  return `<circle cx="${svgNumber(cx)}" cy="${svgNumber(cy)}" r="${svgNumber(Math.max(0, radius))}"/>`;
}

export function svgPolygon(points: ReadonlyArray<readonly [number, number]>): string {
  const coordinates = points.map(([x, y]) => `${svgNumber(x)},${svgNumber(y)}`).join(" ");

  return `<polygon points="${coordinates}"/>`;
}

export function svgRoundedPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radii: readonly [number, number, number, number],
): string {
  const limit = Math.max(0, Math.min(width / 2, height / 2));

  const clamp = (radius: number) => Math.max(0, Math.min(radius, limit));

  const tl = clamp(radii[0]);
  const tr = clamp(radii[1]);
  const br = clamp(radii[2]);
  const bl = clamp(radii[3]);

  const right = x + width;
  const bottom = y + height;

  const n = svgNumber;

  return [
    `M ${n(x + tl)} ${n(y)}`,
    `H ${n(right - tr)}`,
    `Q ${n(right)} ${n(y)} ${n(right)} ${n(y + tr)}`,
    `V ${n(bottom - br)}`,
    `Q ${n(right)} ${n(bottom)} ${n(right - br)} ${n(bottom)}`,
    `H ${n(x + bl)}`,
    `Q ${n(x)} ${n(bottom)} ${n(x)} ${n(bottom - bl)}`,
    `V ${n(y + tl)}`,
    `Q ${n(x)} ${n(y)} ${n(x + tl)} ${n(y)}`,
    "Z",
  ].join(" ");
}

export function svgCornerPath(corner: QrCorner, x: number, y: number, size: number): string {
  switch (corner) {
    case "square":
      return svgRoundedPath(x, y, size, size, [0, 0, 0, 0]);

    case "rounded": {
      const radius = size * 0.25;

      return svgRoundedPath(x, y, size, size, [radius, radius, radius, radius]);
    }

    case "circle": {
      const radius = size / 2;
      const cx = x + radius;
      const cy = y + radius;
      const n = svgNumber;

      return [
        `M ${n(cx - radius)} ${n(cy)}`,
        `A ${n(radius)} ${n(radius)} 0 1 0 ${n(cx + radius)} ${n(cy)}`,
        `A ${n(radius)} ${n(radius)} 0 1 0 ${n(cx - radius)} ${n(cy)}`,
        "Z",
      ].join(" ");
    }

    case "leaf":
      return svgRoundedPath(x, y, size, size, [size * 0.45, 0, size * 0.45, 0]);
  }
}

export function svgModule(
  shape: QrShape,
  x: number,
  y: number,
  cell: number,
  on: (dr: number, dc: number) => boolean,
): string {
  const cx = x + cell / 2;
  const cy = y + cell / 2;

  switch (shape) {
    case "square":
      return svgRect(x, y, cell, cell);

    case "dots":
      return svgCircle(cx, cy, cell * 0.42);

    case "rounded":
      return svgRect(x + cell * 0.08, y + cell * 0.08, cell * 0.84, cell * 0.84, cell * 0.38);

    case "diamond":
      return svgPolygon([
        [cx, y],
        [x + cell, cy],
        [cx, y + cell],
        [x, cy],
      ]);

    case "star": {
      const points: Array<[number, number]> = [];

      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;

        const radius = i % 2 ? cell * 0.24 : cell * 0.54;

        points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
      }

      return svgPolygon(points);
    }

    case "classy": {
      const path = svgRoundedPath(x + cell * 0.04, y + cell * 0.04, cell * 0.92, cell * 0.92, [
        cell * 0.46,
        0,
        cell * 0.46,
        0,
      ]);

      return `<path d="${path}"/>`;
    }

    case "fluid": {
      const parts = [svgRect(x, y, cell, cell, cell * 0.5)];

      if (on(0, 1)) {
        parts.push(svgRect(cx, y, cell / 2, cell));
      }

      if (on(1, 0)) {
        parts.push(svgRect(x, cy, cell, cell / 2));
      }

      return parts.join("");
    }

    case "bars": {
      const parts = [svgRect(x + cell * 0.14, y, cell * 0.72, cell, cell * 0.36)];

      if (on(1, 0)) {
        parts.push(svgRect(x + cell * 0.14, cy, cell * 0.72, cell / 2));
      }

      return parts.join("");
    }
  }
}

export interface SvgForegroundResult {
  fill: string;
  definitions: string;
}

export function safeSvgColor(color: string, fallback = "#000000"): string {
  if (isValidQrColor(color)) {
    return color;
  }

  return isValidQrColor(fallback) ? fallback : "#000000";
}

export function createSvgForeground(
  options: Pick<QrRenderOptions, "fg" | "gradient">,
  x: number,
  y: number,
  size: number,
): SvgForegroundResult {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(size) || size <= 0) {
    throw new Error("Invalid SVG gradient geometry.");
  }

  const fallback = safeSvgColor(options.fg);
  const gradient = options.gradient;

  if (!gradient) {
    return {
      fill: fallback,
      definitions: "",
    };
  }

  const start = safeSvgColor(gradient.startColor, fallback);

  const end = safeSvgColor(gradient.endColor, fallback);

  const id = "qr-foreground-gradient";

  const stops = [
    `<stop offset="0%" stop-color="${start}"/>`,
    `<stop offset="100%" stop-color="${end}"/>`,
  ].join("");

  if (gradient.type === "radial") {
    const cx = x + size / 2;
    const cy = y + size / 2;
    const radius = size / Math.SQRT2;

    const definitions = [
      `<radialGradient id="${id}"`,
      ` gradientUnits="userSpaceOnUse"`,
      ` cx="${svgNumber(cx)}"`,
      ` cy="${svgNumber(cy)}"`,
      ` r="${svgNumber(radius)}"`,
      ` color-interpolation="sRGB">`,
      stops,
      "</radialGradient>",
    ].join("");

    return {
      fill: `url(#${id})`,
      definitions,
    };
  }

  const points = getLinearGradientPoints(x, y, size, gradient.rotation);

  const definitions = [
    `<linearGradient id="${id}"`,
    ` gradientUnits="userSpaceOnUse"`,
    ` x1="${svgNumber(points.x1)}"`,
    ` y1="${svgNumber(points.y1)}"`,
    ` x2="${svgNumber(points.x2)}"`,
    ` y2="${svgNumber(points.y2)}"`,
    ` color-interpolation="sRGB">`,
    stops,
    "</linearGradient>",
  ].join("");

  return {
    fill: `url(#${id})`,
    definitions,
  };
}

export function getSvgEyeColors(
  options: Pick<QrRenderOptions, "fg" | "outerEyeColor" | "innerEyeColor">,
  foreground: string,
): {
  outerEye: string;
  innerEye: string;
} {
  const fallback = safeSvgColor(options.fg);

  return {
    outerEye: options.outerEyeColor ? safeSvgColor(options.outerEyeColor, fallback) : foreground,

    innerEye: options.innerEyeColor ? safeSvgColor(options.innerEyeColor, fallback) : foreground,
  };
}

export interface SvgMatrixResult {
  geometry: QrGeometry;
  definitions: string;
  modules: string;
  finders: string;
  reservedPath: string;
}

export function renderSvgMatrix(value: string, options: QrRenderOptions): SvgMatrixResult {
  if (!value.trim()) {
    throw new Error("QR content is required for SVG export.");
  }

  const qr = QRCode.create(value, {
    errorCorrectionLevel: options.logo ? "H" : options.level,
  });

  const n = qr.modules.size;
  const data = qr.modules.data;

  const geometry = getQrGeometry(n, options);

  const { matrixSize, cell, pad } = geometry;

  const ox = pad;
  const oy = pad;

  const foreground = createSvgForeground(options, ox, oy, matrixSize);

  const frameColor = safeSvgColor(options.fg);

  const { outerEye, innerEye } = getSvgEyeColors(options, foreground.fill);

  const definitions: string[] = [foreground.definitions];

  const modules: string[] = [];
  const finders: string[] = [];
  const reserved: string[] = [];

  const isFinder = (row: number, col: number): boolean => {
    return (row < 7 && col < 7) || (row < 7 && col >= n - 7) || (row >= n - 7 && col < 7);
  };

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

  const nstr = svgNumber;

  const rectPath = (x: number, y: number, size: number): string => {
    return [
      `M ${nstr(x)} ${nstr(y)}`,
      `H ${nstr(x + size)}`,
      `V ${nstr(y + size)}`,
      `H ${nstr(x)}`,
      "Z",
    ].join(" ");
  };

  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const x = ox + col * cell;
      const y = oy + row * cell;

      const reservedModule = isReserved(row, col);

      if (reservedModule) {
        reserved.push(rectPath(x, y, cell));
      }

      if (!data[row * n + col] || isFinder(row, col)) {
        continue;
      }

      if (reservedModule) {
        modules.push(`<g fill="${frameColor}">` + svgRect(x, y, cell, cell) + "</g>");

        continue;
      }

      const shape = svgModule(options.shape, x, y, cell, (dr, dc) =>
        isDecorativeData(row + dr, col + dc),
      );

      if (options.shape === "star") {
        const clipId = `qr-cell-${row}-${col}`;

        definitions.push(
          `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">` +
            svgRect(x, y, cell, cell) +
            "</clipPath>",
        );

        modules.push(`<g fill="${foreground.fill}" clip-path="url(#${clipId})">` + shape + "</g>");
      } else {
        modules.push(`<g fill="${foreground.fill}">` + shape + "</g>");
      }
    }
  }

  const renderFinder = (row: number, col: number): string => {
    const x = ox + col * cell;
    const y = oy + row * cell;
    const finderCorner =
      options.logo && options.corner === "square" ? "rounded" : options.corner;

    const outerPath = svgCornerPath(finderCorner, x, y, cell * 7);

    const innerCutout = svgCornerPath(finderCorner, x + cell, y + cell, cell * 5);

    const innerPath = svgCornerPath(finderCorner, x + cell * 2, y + cell * 2, cell * 3);

    return [
      `<g class="qr-finder">`,
      `<path d="${outerPath} ${innerCutout}"`,
      ` fill="${outerEye}"`,
      ` fill-rule="evenodd"/>`,
      `<path d="${innerPath}" fill="${innerEye}"/>`,
      "</g>",
    ].join("");
  };

  finders.push(renderFinder(0, 0), renderFinder(0, n - 7), renderFinder(n - 7, 0));

  return {
    geometry,
    definitions: definitions.join(""),
    modules: modules.join(""),
    finders: finders.join(""),
    reservedPath: reserved.join(" "),
  };
}

export interface SvgFrameResult {
  background: string;
  decorations: string;
}

export function renderSvgFrame(geometry: QrGeometry, options: QrRenderOptions): SvgFrameResult {
  const { matrixSize, quietZone, pad, bannerH, width, height } = geometry;

  const transparent = options.transparent === true;

  const backgroundColor = safeSvgColor(options.bg, "#ffffff");

  const foregroundColor = safeSvgColor(options.fg, "#000000");

  const n = svgNumber;

  const background = transparent
    ? ""
    : [
        `<g fill="${backgroundColor}">`,
        svgRect(0, 0, width, height, options.frame === "none" ? 0 : Math.round(matrixSize * 0.06)),
        "</g>",
      ].join("");

  const decorations: string[] = [];

  switch (options.frame) {
    case "none":
      break;

    case "border": {
      const strokeWidth = Math.max(3, matrixSize * 0.012);

      decorations.push(
        `<g fill="none" stroke="${foregroundColor}" stroke-width="${n(strokeWidth)}">`,
        svgRect(
          strokeWidth,
          strokeWidth,
          width - strokeWidth * 2,
          height - strokeWidth * 2,
          Math.round(matrixSize * 0.05),
        ),
        "</g>",
      );

      break;
    }

    case "badge": {
      const strokeWidth = Math.max(4, matrixSize * 0.016);

      const radius = Math.min(width, height) / 2 - strokeWidth;

      decorations.push(
        `<g fill="none" stroke="${foregroundColor}" stroke-width="${n(strokeWidth)}">`,
        svgCircle(width / 2, height / 2, radius),
        "</g>",
      );

      break;
    }

    case "banner": {
      const inset = (pad - quietZone) / 2;
      const bannerY = width + inset;

      const bannerHeight = bannerH - inset * 2;

      const bannerWidth = width - inset * 2;

      if (bannerHeight <= 0 || bannerWidth <= 0) {
        throw new Error("Invalid SVG banner dimensions.");
      }

      const textColor = transparent ? "#ffffff" : backgroundColor;

      decorations.push(
        `<g fill="${foregroundColor}">`,
        svgRect(inset, bannerY, bannerWidth, bannerHeight, bannerHeight * 0.3),
        "</g>",
      );

      decorations.push(
        [
          `<text x="${n(width / 2)}"`,
          ` y="${n(bannerY + bannerHeight / 2)}"`,
          ` fill="${textColor}"`,
          ` font-family="Plus Jakarta Sans, sans-serif"`,
          ` font-size="${n(Math.round(bannerH * 0.42))}"`,
          ` font-weight="800"`,
          ` text-anchor="middle"`,
          ` dominant-baseline="central">`,
          escapeSvgText("SCAN ME"),
          "</text>",
        ].join(""),
      );

      break;
    }
  }

  return {
    background,
    decorations: decorations.join(""),
  };
}

export interface SvgLogoResult {
  definitions: string;
  markup: string;
  matrixMask: string;
}

export function createSvgLogoDataUrl(image: HTMLImageElement): string {
  if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    throw new Error("QR logo image is not ready.");
  }

  if (typeof document === "undefined") {
    throw new Error("SVG logo embedding requires a browser environment.");
  }

  const maxDimension = 1024;

  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));

  const canvas = document.createElement("canvas");

  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));

  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("SVG logo rendering context is unavailable.");
  }

  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  const dataUrl = canvas.toDataURL("image/png");

  if (!dataUrl.startsWith("data:image/png;base64,")) {
    throw new Error("Unable to generate embedded PNG logo.");
  }

  return dataUrl;
}

export function renderSvgLogo(matrix: SvgMatrixResult, options: QrRenderOptions): SvgLogoResult {
  const image = options.logo;

  if (!image) {
    return {
      definitions: "",
      markup: "",
      matrixMask: "",
    };
  }

  const dataUrl = createSvgLogoDataUrl(image);

  const { matrixSize, pad, width, height } = matrix.geometry;

  const logo = getQrLogoGeometry(
    pad,
    pad,
    matrixSize,
    image.naturalWidth,
    image.naturalHeight,
    options.logoScale,
  );

  const n = svgNumber;

  const logoClipId = "qr-logo-safe-area";
  const matrixMaskId = "qr-logo-cutout";

  const matrixBoundary = [
    `M ${n(pad)} ${n(pad)}`,
    `H ${n(pad + matrixSize)}`,
    `V ${n(pad + matrixSize)}`,
    `H ${n(pad)}`,
    "Z",
  ].join(" ");

  const safeArea = [matrixBoundary, matrix.reservedPath].join(" ");

  const plate = svgRect(
    logo.x - logo.padding,
    logo.y - logo.padding,
    logo.size + logo.padding * 2,
    logo.size + logo.padding * 2,
    logo.size * 0.25,
  );

  const definitions = [
    `<clipPath id="${logoClipId}" clipPathUnits="userSpaceOnUse">`,
    `<path d="${safeArea}" clip-rule="evenodd"/>`,
    "</clipPath>",

    `<mask id="${matrixMaskId}"`,
    ` maskUnits="userSpaceOnUse"`,
    ` maskContentUnits="userSpaceOnUse"`,
    ` x="0" y="0"`,
    ` width="${n(width)}"`,
    ` height="${n(height)}"`,
    ` style="mask-type:luminance">`,

    `<g fill="#ffffff">`,
    svgRect(0, 0, width, height),
    "</g>",

    `<g fill="#000000" clip-path="url(#${logoClipId})">`,
    plate,
    "</g>",

    "</mask>",
  ].join("");

  const background = safeSvgColor(options.bg, "#ffffff");

  const backing = options.transparent ? "" : `<g fill="${background}">${plate}</g>`;

  const markup = [
    `<g class="qr-logo"`,
    ` clip-path="url(#${logoClipId})">`,

    backing,

    `<image`,
    ` x="${n(logo.drawX)}"`,
    ` y="${n(logo.drawY)}"`,
    ` width="${n(logo.drawWidth)}"`,
    ` height="${n(logo.drawHeight)}"`,
    ` preserveAspectRatio="xMidYMid meet"`,
    ` href="${escapeSvgText(dataUrl)}"/>`,

    "</g>",
  ].join("");

  return {
    definitions,
    markup,
    matrixMask: ` mask="url(#${matrixMaskId})"`,
  };
}

export interface QrSvgResult {
  svg: string;
  width: number;
  height: number;
}

export function renderQrSvg(value: string, options: QrRenderOptions): QrSvgResult {
  if (!value.trim()) {
    throw new Error("QR content is required for SVG rendering.");
  }

  const matrix = renderSvgMatrix(value, options);

  const frame = renderSvgFrame(matrix.geometry, options);

  const logo = renderSvgLogo(matrix, options);

  const { width, height, pixelWidth, pixelHeight } = matrix.geometry;

  const n = svgNumber;

  const definitions = [matrix.definitions, logo.definitions].join("");

  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,

    `<svg xmlns="http://www.w3.org/2000/svg"`,
    ` version="1.1"`,
    ` width="${pixelWidth}"`,
    ` height="${pixelHeight}"`,
    ` viewBox="0 0 ${n(width)} ${n(height)}"`,
    ` preserveAspectRatio="xMidYMid meet"`,
    ` role="img"`,
    ` aria-labelledby="qr-svg-title">`,

    `<title id="qr-svg-title">`,
    escapeSvgText("QR Code"),
    "</title>",

    definitions ? `<defs>${definitions}</defs>` : "",

    `<g class="qr-background">`,
    frame.background,
    "</g>",

    `<g class="qr-frame">`,
    frame.decorations,
    "</g>",

    `<g class="qr-matrix"${logo.matrixMask}>`,
    matrix.modules,
    "</g>",

    `<g class="qr-finders">`,
    matrix.finders,
    "</g>",

    logo.markup,

    "</svg>",
  ].join("");

  return {
    svg,
    width: pixelWidth,
    height: pixelHeight,
  };
}
