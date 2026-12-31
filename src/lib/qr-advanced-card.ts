import type { QrCardDetails } from "./qr-card";
import type { QrContent, QrType } from "./qr-types";

export type QrExportPresentation = "branded" | "standalone";

export const DEFAULT_QR_EXPORT_PRESENTATION: QrExportPresentation =
  "branded";

export const QR_CARD_LABELS = {
  url: "Website",
  text: "Text",
  links: "List of Links",
  vcard: "Contact",
  business: "Business",
  phone: "Phone",
  email: "Email",
  sms: "SMS",
  facebook: "Facebook",
  instagram: "Instagram",
  social: "Social Media",
  whatsapp: "WhatsApp",
  video: "Video",
  images: "Images",
  mp3: "MP3",
  pdf: "PDF",
  menu: "Menu",
  coupon: "Coupon",
  review: "Review",
  forms: "Forms",
  wifi: "Wi-Fi",
  location: "Location",
  event: "Event",
  apps: "Apps",
} as const satisfies Record<QrType, string>;

const QR_CARD_DESCRIPTIONS = {
  url: "Open website",
  text: "Read text message",
  links: "Explore shared links",
  vcard: "Save contact details",
  business: "View business information",
  phone: "Make a phone call",
  email: "Compose an email",
  sms: "Send a text message",
  facebook: "Open Facebook page",
  instagram: "Open Instagram profile",
  social: "Explore social profiles",
  whatsapp: "Start a WhatsApp conversation",
  video: "Watch video",
  images: "View images",
  mp3: "Listen to audio",
  pdf: "Open PDF document",
  menu: "View menu",
  coupon: "View coupon details",
  review: "Leave a review",
  forms: "Open form",
  wifi: "Connect to Wi-Fi",
  location: "View location",
  event: "View event details",
  apps: "Open application link",
} as const satisfies Record<QrType, string>;

/**
 * Uses category-specific descriptions rather than raw payloads.
 *
 * This prevents Wi-Fi passwords, private messages, contact details,
 * URL tokens and other sensitive values from being printed as
 * visible card subtitles.
 *
 * The QR itself still contains the intended encoded information.
 */
export function getAdvancedQrCardDetails(
  content: QrContent,
): QrCardDetails {
  return {
    heading: "Scan to connect",
    label: QR_CARD_LABELS[content.type],
    detail: QR_CARD_DESCRIPTIONS[content.type],
  };
}

export function supportsQrExportTransparency(
  format: "png" | "jpeg" | "svg" | "pdf",
  presentation: QrExportPresentation,
): boolean {
  return (
    presentation === "standalone" &&
    (format === "png" || format === "svg")
  );
}

export const QR_CARD_COLORS = {
  background: "#FAF7F0",
  border: "#D6CCB5",
  container: "#FFFFFF",
  heading: "#000000",
  secondary: "#4A4740",
} as const;

export const QR_CARD_LIMITS = {
  maxDimension: 4096,
  minQrDimension: 128,
} as const;

export interface QrCardGeometry {
  width: number;
  height: number;
  qrX: number;
  qrY: number;
  qrWidth: number;
  qrHeight: number;
  padding: number;
  boxPadding: number;
  headerHeight: number;
  footerHeight: number;
  headingY: number;
  subtitleY: number;
  footerX: number;
  footerY: number;
  headingFontSize: number;
  subtitleFontSize: number;
  footerFontSize: number;
  borderWidth: number;
  radius: number;
  innerRadius: number;
  scale: number;
}

/**
 * Shared geometry for raster and vector branded exports.
 * Preserves QR aspect ratio and bounds final image dimensions.
 */
export function getQrCardGeometry(
  qrWidth: number,
  qrHeight: number,
): QrCardGeometry {
  if (
    !Number.isFinite(qrWidth) ||
    !Number.isFinite(qrHeight) ||
    qrWidth <= 0 ||
    qrHeight <= 0
  ) {
    throw new Error("Invalid QR card dimensions.");
  }

  const longestSide = Math.max(qrWidth, qrHeight);

  const designScale = Math.max(
    1,
    longestSide / 512,
  );

  const basePadding = 56 * designScale;
  const baseBoxPadding = 14 * designScale;
  const baseHeader = 94 * designScale;
  const baseFooter = 88 * designScale;

  const baseWidth = qrWidth + basePadding * 2;

  const baseHeight =
    qrHeight +
    baseHeader +
    baseBoxPadding * 2 +
    baseFooter;

  const fitScale = Math.min(
    1,
    QR_CARD_LIMITS.maxDimension /
      Math.max(baseWidth, baseHeight),
  );

  const unit = designScale * fitScale;

  const padding = basePadding * fitScale;
  const boxPadding = baseBoxPadding * fitScale;
  const headerHeight = baseHeader * fitScale;
  const footerHeight = baseFooter * fitScale;

  const displayWidth = qrWidth * fitScale;
  const displayHeight = qrHeight * fitScale;

  const width = Math.min(
    QR_CARD_LIMITS.maxDimension,
    Math.ceil(baseWidth * fitScale),
  );

  const height = Math.min(
    QR_CARD_LIMITS.maxDimension,
    Math.ceil(baseHeight * fitScale),
  );

  return {
    width,
    height,
    qrX: (width - displayWidth) / 2,
    qrY: headerHeight + boxPadding,
    qrWidth: displayWidth,
    qrHeight: displayHeight,
    padding,
    boxPadding,
    headerHeight,
    footerHeight,
    headingY: 46 * unit,
    subtitleY: 74 * unit,
    footerX: width - 28 * unit,
    footerY: height - 20 * unit,
    headingFontSize: 28 * unit,
    subtitleFontSize: 15 * unit,
    footerFontSize: 12 * unit,
    borderWidth: 2 * unit,
    radius: 24 * unit,
    innerRadius: 18 * unit,
    scale: fitScale,
  };
}

/**
 * Composes an opaque Marvedge card around an existing QR image.
 * The source canvas is not modified.
 */
export function composeBrandedQrCanvas(
  qrCanvas: HTMLCanvasElement,
  details: QrCardDetails,
): HTMLCanvasElement {
  if (typeof document === "undefined") {
    throw new Error("Branded QR export requires a browser environment.");
  }

  const geometry = getQrCardGeometry(
    qrCanvas.width,
    qrCanvas.height,
  );

  const canvas = document.createElement("canvas");

  canvas.width = geometry.width;
  canvas.height = geometry.height;

  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Unable to create branded QR canvas.");
  }

  const g = geometry;
  const colors = QR_CARD_COLORS;

  const fontFamily =
    "Inter, -apple-system, BlinkMacSystemFont, sans-serif";

  // Opaque Marvedge card background.
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, g.width, g.height);

  // Outer card border.
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = g.borderWidth;

  const inset = g.borderWidth / 2;

  ctx.beginPath();

  ctx.roundRect(
    inset,
    inset,
    g.width - g.borderWidth,
    g.height - g.borderWidth,
    g.radius,
  );

  ctx.stroke();

  // Card heading.
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = colors.heading;

  ctx.font =
    `700 ${g.headingFontSize}px ${fontFamily}`;

  ctx.fillText(
    details.heading,
    g.width / 2,
    g.headingY,
    g.width - g.padding,
  );

  // Privacy-conscious category subtitle.
  ctx.fillStyle = colors.secondary;

  ctx.font =
    `500 ${g.subtitleFontSize}px ${fontFamily}`;

  ctx.fillText(
    `${details.label}: ${details.detail}`,
    g.width / 2,
    g.subtitleY,
    g.width - g.padding,
  );

  // White inner container protects the QR quiet zone.
  ctx.fillStyle = colors.container;
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = g.borderWidth * 0.75;

  ctx.beginPath();

  ctx.roundRect(
    g.qrX - g.boxPadding,
    g.qrY - g.boxPadding,
    g.qrWidth + g.boxPadding * 2,
    g.qrHeight + g.boxPadding * 2,
    g.innerRadius,
  );

  ctx.fill();
  ctx.stroke();

  // Preserve the source QR aspect ratio.
  ctx.imageSmoothingEnabled = false;

  ctx.drawImage(
    qrCanvas,
    g.qrX,
    g.qrY,
    g.qrWidth,
    g.qrHeight,
  );

  // Original Marvedge footer.
  ctx.textAlign = "right";
  ctx.fillStyle = colors.secondary;

  ctx.font =
    `500 ${g.footerFontSize}px ${fontFamily}`;

  ctx.fillText(
    "Create your own QR code",
    g.footerX,
    g.footerY - g.footerFontSize * 1.35,
    g.width - g.padding,
  );

  ctx.fillStyle = colors.heading;

  ctx.font =
    `600 ${g.footerFontSize}px ${fontFamily}`;

  ctx.fillText(
    "marvedge.com \u2197",
    g.footerX,
    g.footerY,
    g.width - g.padding,
  );

  return canvas;
}

function escapeCardXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cardSvgNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error("Invalid branded SVG coordinate.");
  }

  return String(Number(value.toFixed(6)));
}

/**
 * Wraps an internally generated QR SVG in the Marvedge card.
 * Preserves vector paths, gradients, masks and embedded logos.
 * This function is not intended to sanitize arbitrary uploaded SVG.
 */
export function composeBrandedQrSvg(
  rawSvg: string,
  qrWidth: number,
  qrHeight: number,
  details: QrCardDetails,
): string {
  const g = getQrCardGeometry(qrWidth, qrHeight);
  const c = QR_CARD_COLORS;
  const n = cardSvgNumber;

  const source = rawSvg
    .trim()
    .replace(/^<\?xml[\s\S]*?\?>\s*/i, "");

  const root = source.match(
    /^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i,
  );

  if (!root) {
    throw new Error("Invalid generated QR SVG document.");
  }

  const attributes = root[1];
  const body = root[2];

  const viewBoxMatch = attributes.match(
    /\bviewBox\s*=\s*(["'])(.*?)\1/i,
  );

  if (!viewBoxMatch) {
    throw new Error("Generated QR SVG is missing its viewBox.");
  }

  const viewBox = viewBoxMatch[2];

  const coordinates = viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);

  if (
    coordinates.length !== 4 ||
    coordinates.some((value) => !Number.isFinite(value)) ||
    coordinates[2] <= 0 ||
    coordinates[3] <= 0
  ) {
    throw new Error("Invalid generated QR SVG viewBox.");
  }

  const heading = escapeCardXml(details.heading);

  const subtitle = escapeCardXml(
    `${details.label}: ${details.detail}`,
  );

  const inset = g.borderWidth / 2;

  const fontFamily =
    "Inter, -apple-system, BlinkMacSystemFont, sans-serif";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',

    `<svg xmlns="http://www.w3.org/2000/svg"`,
    ` width="${g.width}" height="${g.height}"`,
    ` viewBox="0 0 ${g.width} ${g.height}"`,
    ` role="img" aria-labelledby="marvedge-card-title">`,

    `<title id="marvedge-card-title">${heading}</title>`,

    // Opaque Marvedge background.
    `<rect width="${g.width}" height="${g.height}"`,
    ` fill="${c.background}"/>`,

    // Outer card border.
    `<rect x="${n(inset)}" y="${n(inset)}"`,
    ` width="${n(g.width - g.borderWidth)}"`,
    ` height="${n(g.height - g.borderWidth)}"`,
    ` rx="${n(g.radius)}" fill="none"`,
    ` stroke="${c.border}"`,
    ` stroke-width="${n(g.borderWidth)}"/>`,

    // Heading and category subtitle.
    `<g font-family="${fontFamily}" text-anchor="middle">`,

    `<text x="${n(g.width / 2)}" y="${n(g.headingY)}"`,
    ` font-size="${n(g.headingFontSize * 0.9)}"`,
    ` font-weight="700" fill="${c.heading}">`,
    heading,
    `</text>`,

    `<text x="${n(g.width / 2)}" y="${n(g.subtitleY)}"`,
    ` font-size="${n(g.subtitleFontSize * 0.9)}"`,
    ` font-weight="500" fill="${c.secondary}">`,
    subtitle,
    `</text>`,

    `</g>`,

    // White QR container.
    `<rect x="${n(g.qrX - g.boxPadding)}"`,
    ` y="${n(g.qrY - g.boxPadding)}"`,
    ` width="${n(g.qrWidth + g.boxPadding * 2)}"`,
    ` height="${n(g.qrHeight + g.boxPadding * 2)}"`,
    ` rx="${n(g.innerRadius)}"`,
    ` fill="${c.container}" stroke="${c.border}"`,
    ` stroke-width="${n(g.borderWidth * 0.75)}"/>`,

    // Rebuild the nested SVG root instead of duplicating attributes.
    `<svg x="${n(g.qrX)}" y="${n(g.qrY)}"`,
    ` width="${n(g.qrWidth)}"`,
    ` height="${n(g.qrHeight)}"`,
    ` viewBox="${escapeCardXml(viewBox)}"`,
    ` preserveAspectRatio="xMidYMid meet">`,

    body,

    `</svg>`,

    // Original Marvedge footer.
    `<g font-family="${fontFamily}" text-anchor="end">`,

    `<text x="${n(g.footerX)}"`,
    ` y="${n(g.footerY - g.footerFontSize * 1.35)}"`,
    ` font-size="${n(g.footerFontSize * 0.9)}"`,
    ` font-weight="500" fill="${c.secondary}">`,
    `Create your own QR code</text>`,

    `<text x="${n(g.footerX)}" y="${n(g.footerY)}"`,
    ` font-size="${n(g.footerFontSize * 0.9)}"`,
    ` font-weight="600" fill="${c.heading}">`,
    `marvedge.com &#8599;</text>`,

    `</g>`,
    `</svg>`,
  ].join("");
}
