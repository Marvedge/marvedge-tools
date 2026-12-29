import {
  composeBrandedQrCanvas,
  composeBrandedQrSvg,
  DEFAULT_QR_EXPORT_PRESENTATION,
  getAdvancedQrCardDetails,
  getQrCardGeometry,
  type QrExportPresentation,
} from "./qr-advanced-card";

import type { QrContent } from "./qr-types";

import { renderQrSvg } from "./qr-svg";
import { drawQr, QR_RENDER_LIMITS, isValidQrColor, type QrRenderOptions } from "./qr-advanced-render";

import type { QrExportFormat } from "./qr-types";

import { canvasBlob } from "../components/tools/ui";

export const QR_EXPORT_RESOLUTIONS = [256, 512, 1024, 2048, 4096] as const;

export const QR_EXPORT_MIME_TYPES = {
  png: "image/png",
  svg: "image/svg+xml",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
} as const satisfies Record<QrExportFormat, string>;

export const QR_EXPORT_EXTENSIONS = {
  png: "png",
  svg: "svg",
  jpeg: "jpg",
  pdf: "pdf",
} as const satisfies Record<QrExportFormat, string>;

export interface QrExportOptions {
  resolution?: number;
  quality?: number;
  filename?: string;
}

export interface QrExportResult {
  blob: Blob;
  filename: string;
  format: QrExportFormat;
  width: number;
  height: number;
}

export function normalizeQrExportResolution(resolution?: number): number {
  const value = resolution ?? 1024;

  if (!Number.isFinite(value)) {
    return 1024;
  }

  return Math.round(Math.min(QR_RENDER_LIMITS.maxSize, Math.max(QR_RENDER_LIMITS.minSize, value)));
}

export function normalizeQrExportQuality(quality?: number): number {
  const value = quality ?? 0.95;

  if (!Number.isFinite(value)) {
    return 0.95;
  }

  return Math.min(1, Math.max(0.1, value));
}

export function getQrExportFilename(filename: string | undefined, format: QrExportFormat): string {
  const cleaned = (filename ?? "qr-code")
    .trim()
    .replace(/\.(png|svg|jpe?g|pdf)$/i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);

  let base = cleaned || "qr-code";

  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(base)) {
    base = `qr-${base}`;
  }

  return `${base}.${QR_EXPORT_EXTENSIONS[format]}`;
}

export function createQrExportCanvas(
  value: string,
  renderOptions: QrRenderOptions,
  exportOptions: QrExportOptions = {},
  forceOpaque = false,
): HTMLCanvasElement {
  if (!value.trim()) {
    throw new Error("QR content is required for export.");
  }

  if (typeof document === "undefined") {
    throw new Error("QR image export requires a browser environment.");
  }

  const resolution = normalizeQrExportResolution(exportOptions.resolution ?? renderOptions.size);

  const canvas = document.createElement("canvas");

  const options: QrRenderOptions = {
    ...renderOptions,
    size: resolution,
    pixelRatio: 1,
  };

  if (forceOpaque) {
    options.transparent = false;

    options.bg = renderOptions.transparent
      ? "#ffffff"
      : isValidQrColor(renderOptions.bg)
        ? renderOptions.bg
        : "#ffffff";
  }

  drawQr(canvas, value, options);

  if (forceOpaque) {
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error("Canvas export context is unavailable.");
    }

    ctx.save();

    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = options.bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } finally {
      ctx.restore();
    }
  }

  return canvas;
}

export async function exportQrRaster(
  value: string,
  renderOptions: QrRenderOptions,
  format: "png" | "jpeg",
  exportOptions: QrExportOptions = {},
): Promise<QrExportResult> {
  const canvas = createQrExportCanvas(value, renderOptions, exportOptions, format === "jpeg");

  const mimeType = QR_EXPORT_MIME_TYPES[format];

  const blob = await canvasBlob(
    canvas,
    mimeType,
    format === "jpeg" ? normalizeQrExportQuality(exportOptions.quality) : undefined,
  );

  if (blob.type !== mimeType) {
    throw new Error(`The browser could not generate ${format.toUpperCase()} output.`);
  }

  if (blob.size === 0) {
    throw new Error("The generated QR export is empty.");
  }

  return {
    blob,
    filename: getQrExportFilename(exportOptions.filename, format),
    format,
    width: canvas.width,
    height: canvas.height,
  };
}

export function exportQrSvg(
  value: string,
  renderOptions: QrRenderOptions,
  exportOptions: QrExportOptions = {},
): QrExportResult {
  if (!value.trim()) {
    throw new Error("QR content is required for SVG export.");
  }

  const resolution = normalizeQrExportResolution(exportOptions.resolution ?? renderOptions.size);

  const result = renderQrSvg(value, {
    ...renderOptions,
    size: resolution,
    pixelRatio: 1,
  });

  const blob = new Blob([result.svg], {
    type: "image/svg+xml",
  });

  if (blob.size === 0 || blob.type !== "image/svg+xml") {
    throw new Error("Unable to generate SVG export.");
  }

  return {
    blob,
    filename: getQrExportFilename(exportOptions.filename, "svg"),
    format: "svg",
    width: result.width,
    height: result.height,
  };
}

export async function exportQrPdf(
  value: string,
  renderOptions: QrRenderOptions,
  exportOptions: QrExportOptions = {},
): Promise<QrExportResult> {
  if (!value.trim()) {
    throw new Error("QR content is required for PDF export.");
  }

  const raster = await exportQrRaster(
    value,
    {
      ...renderOptions,
      transparent: false,
      bg: renderOptions.transparent ? "#ffffff" : renderOptions.bg,
    },
    "png",
    exportOptions,
  );

  const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Unable to read QR image bytes."));
      }
    };

    reader.onerror = () => {
      reject(reader.error ?? new Error("QR image reading failed."));
    };

    reader.onabort = () => {
      reject(new Error("QR image reading was aborted."));
    };

    reader.readAsArrayBuffer(raster.blob);
  });

  const { PDFDocument, rgb } = await import("pdf-lib");

  const pdf = await PDFDocument.create();

  const image = await pdf.embedPng(pngBytes);

  const maxContentSize = 540;
  const padding = 24;

  const scale = maxContentSize / Math.max(image.width, image.height);

  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;

  const pageWidth = drawWidth + padding * 2;
  const pageHeight = drawHeight + padding * 2;

  const page = pdf.addPage([pageWidth, pageHeight]);

  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: rgb(1, 1, 1),
  });

  page.drawImage(image, {
    x: padding,
    y: padding,
    width: drawWidth,
    height: drawHeight,
  });

  pdf.setTitle("QR Code");
  pdf.setCreator("Marvedge Tools");
  pdf.setProducer("Marvedge Tools");

  const bytes = await pdf.save();

  const buffer = new ArrayBuffer(bytes.byteLength);

  new Uint8Array(buffer).set(bytes);

  const blob = new Blob([buffer], {
    type: "application/pdf",
  });

  if (blob.size === 0 || blob.type !== "application/pdf") {
    throw new Error("Unable to generate PDF export.");
  }

  return {
    blob,
    filename: getQrExportFilename(exportOptions.filename, "pdf"),
    format: "pdf",
    width: raster.width,
    height: raster.height,
  };
}

export async function exportQr(
  value: string,
  renderOptions: QrRenderOptions,
  format: QrExportFormat,
  exportOptions: QrExportOptions = {},
): Promise<QrExportResult> {
  if (!value.trim()) {
    throw new Error("QR content is required for export.");
  }

  switch (format) {
    case "png":
    case "jpeg":
      return exportQrRaster(value, renderOptions, format, exportOptions);

    case "svg":
      return exportQrSvg(value, renderOptions, exportOptions);

    case "pdf":
      return exportQrPdf(value, renderOptions, exportOptions);

    default: {
      const unsupportedFormat: never = format;

      throw new Error(`Unsupported QR export format: ${unsupportedFormat}`);
    }
  }
}

export interface QrPresentationExportOptions
  extends QrExportOptions {
  presentation?: QrExportPresentation;
}

/**
 * Creates a PDF containing the complete branded QR card.
 * The supplied PNG retains the original card aspect ratio.
 */
async function createBrandedQrPdf(
  png: Blob,
): Promise<Blob> {
  const pngBytes = await new Promise<ArrayBuffer>(
    (resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error("Unable to read branded QR image."));
        }
      };

      reader.onerror = () => {
        reject(
          reader.error ??
            new Error("Branded QR image reading failed."),
        );
      };

      reader.onabort = () => {
        reject(new Error("Branded QR image reading aborted."));
      };

      reader.readAsArrayBuffer(png);
    },
  );

  const { PDFDocument, rgb } = await import("pdf-lib");

  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(pngBytes);

  const padding = 24;
  const scale =
    540 / Math.max(image.width, image.height);

  const width = image.width * scale;
  const height = image.height * scale;

  const pageWidth = width + padding * 2;
  const pageHeight = height + padding * 2;

  const page = pdf.addPage([pageWidth, pageHeight]);

  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: rgb(1, 1, 1),
  });

  page.drawImage(image, {
    x: padding,
    y: padding,
    width,
    height,
  });

  pdf.setTitle("Marvedge QR Code");
  pdf.setCreator("Marvedge Tools");
  pdf.setProducer("Marvedge Tools");

  const bytes = await pdf.save();

  const buffer = new ArrayBuffer(bytes.byteLength);

  new Uint8Array(buffer).set(bytes);

  return new Blob([buffer], {
    type: "application/pdf",
  });
}

/**
 * Unified presentation-aware export interface.
 *
 * Branded output is the default.
 * Standalone output delegates to the existing export engine.
 */
export async function exportQrWithPresentation(
  value: string,
  content: QrContent,
  renderOptions: QrRenderOptions,
  format: QrExportFormat,
  exportOptions: QrPresentationExportOptions = {},
): Promise<QrExportResult> {
  if (!value.trim()) {
    throw new Error("QR content is required for export.");
  }

  const presentation =
    exportOptions.presentation ??
    DEFAULT_QR_EXPORT_PRESENTATION;

  if (presentation === "standalone") {
    return exportQr(
      value,
      renderOptions,
      format,
      exportOptions,
    );
  }

  if (presentation !== "branded") {
    throw new Error("Unsupported QR export presentation.");
  }

  const details = getAdvancedQrCardDetails(content);

  const opaqueOptions: QrRenderOptions = {
    ...renderOptions,
    transparent: false,
    bg: renderOptions.transparent
      ? "#ffffff"
      : isValidQrColor(renderOptions.bg)
        ? renderOptions.bg
        : "#ffffff",
  };

  const resolution = normalizeQrExportResolution(
    exportOptions.resolution ?? renderOptions.size,
  );

  const filename = getQrExportFilename(
    exportOptions.filename,
    format,
  );

  if (format === "svg") {
    const source = renderQrSvg(value, {
      ...opaqueOptions,
      size: resolution,
      pixelRatio: 1,
    });

    const geometry = getQrCardGeometry(
      source.width,
      source.height,
    );

    const svg = composeBrandedQrSvg(
      source.svg,
      source.width,
      source.height,
      details,
    );

    const blob = new Blob([svg], {
      type: QR_EXPORT_MIME_TYPES.svg,
    });

    if (!blob.size) {
      throw new Error("Branded SVG export is empty.");
    }

    return {
      blob,
      filename,
      format,
      width: geometry.width,
      height: geometry.height,
    };
  }

  if (
    format !== "png" &&
    format !== "jpeg" &&
    format !== "pdf"
  ) {
    throw new Error("Unsupported branded export format.");
  }

  const sourceCanvas = createQrExportCanvas(
    value,
    opaqueOptions,
    exportOptions,
    true,
  );

  const brandedCanvas = composeBrandedQrCanvas(
    sourceCanvas,
    details,
  );

  const mimeType =
    format === "jpeg"
      ? QR_EXPORT_MIME_TYPES.jpeg
      : QR_EXPORT_MIME_TYPES.png;

  const raster = await canvasBlob(
    brandedCanvas,
    mimeType,
    format === "jpeg"
      ? normalizeQrExportQuality(exportOptions.quality)
      : undefined,
  );

  if (!raster.size || raster.type !== mimeType) {
    throw new Error("Unable to generate branded QR image.");
  }

  const blob =
    format === "pdf"
      ? await createBrandedQrPdf(raster)
      : raster;

  if (
    !blob.size ||
    blob.type !== QR_EXPORT_MIME_TYPES[format]
  ) {
    throw new Error("Invalid branded QR export output.");
  }

  return {
    blob,
    filename,
    format,
    width: brandedCanvas.width,
    height: brandedCanvas.height,
  };
}
