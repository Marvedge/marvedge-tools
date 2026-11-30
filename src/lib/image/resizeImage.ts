import JSZip from "jszip";
import { decodeImage } from "./decodeImage";
import { correctImageOrientation } from "./correctImageOrientation";
import { canvasToBlob, type SupportedCanvasOutputType } from "./canvasToBlob";
import { fitToTarget } from "@/lib/fit-size";

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DimensionValidationResult {
  valid: boolean;
  width: number;
  height: number;
  error?: string;
}

export const MAX_IMAGE_DIMENSION = 16384;
export const MIN_IMAGE_DIMENSION = 1;

/**
 * Validates width and height to ensure they are positive, finite integers within safe canvas limits.
 */
export function validateDimensions(
  width: unknown,
  height: unknown,
  maxDimension = MAX_IMAGE_DIMENSION
): DimensionValidationResult {
  const w = typeof width === "number" ? width : Number(width);
  const h = typeof height === "number" ? height : Number(height);

  if (!Number.isFinite(w) || isNaN(w) || !Number.isFinite(h) || isNaN(h)) {
    return {
      valid: false,
      width: Math.max(MIN_IMAGE_DIMENSION, Math.round(w) || MIN_IMAGE_DIMENSION),
      height: Math.max(MIN_IMAGE_DIMENSION, Math.round(h) || MIN_IMAGE_DIMENSION),
      error: "Width and height must be valid numbers.",
    };
  }

  const roundedW = Math.round(w);
  const roundedH = Math.round(h);

  if (roundedW < MIN_IMAGE_DIMENSION || roundedH < MIN_IMAGE_DIMENSION) {
    return {
      valid: false,
      width: Math.max(MIN_IMAGE_DIMENSION, roundedW),
      height: Math.max(MIN_IMAGE_DIMENSION, roundedH),
      error: `Dimensions must be at least ${MIN_IMAGE_DIMENSION}px.`,
    };
  }

  if (roundedW > maxDimension || roundedH > maxDimension) {
    return {
      valid: false,
      width: Math.min(maxDimension, roundedW),
      height: Math.min(maxDimension, roundedH),
      error: `Dimensions cannot exceed ${maxDimension}px.`,
    };
  }

  return {
    valid: true,
    width: roundedW,
    height: roundedH,
  };
}

/**
 * Recalculates complementary dimension when aspect ratio lock is enabled.
 */
export function calculateAspectRatioDimensions(
  w: number,
  h: number,
  origW: number,
  origH: number,
  lock: boolean,
  changed: "w" | "h"
): { width: number; height: number } {
  if (!lock || origW <= 0 || origH <= 0) {
    return {
      width: Math.max(MIN_IMAGE_DIMENSION, Math.round(w)),
      height: Math.max(MIN_IMAGE_DIMENSION, Math.round(h)),
    };
  }

  const ratio = origW / origH;

  if (changed === "w") {
    const newW = Math.max(MIN_IMAGE_DIMENSION, Math.round(w));
    const newH = Math.max(MIN_IMAGE_DIMENSION, Math.round(newW / ratio));
    return { width: newW, height: newH };
  } else {
    const newH = Math.max(MIN_IMAGE_DIMENSION, Math.round(h));
    const newW = Math.max(MIN_IMAGE_DIMENSION, Math.round(newH * ratio));
    return { width: newW, height: newH };
  }
}

/**
 * Creates a centered default crop rectangle within image boundaries,
 * optionally conforming to a target aspect ratio.
 */
export function createDefaultCropRect(
  imgW: number,
  imgH: number,
  targetAspect?: number
): CropRect {
  if (imgW <= 0 || imgH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  if (!targetAspect || targetAspect <= 0) {
    return { x: 0, y: 0, width: imgW, height: imgH };
  }

  const imgAspect = imgW / imgH;
  let cropW: number;
  let cropH: number;

  if (imgAspect > targetAspect) {
    // Image is wider than crop target: height fits, width is cropped
    cropH = imgH;
    cropW = Math.round(cropH * targetAspect);
  } else {
    // Image is taller than crop target: width fits, height is cropped
    cropW = imgW;
    cropH = Math.round(cropW / targetAspect);
  }

  cropW = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, cropW));
  cropH = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, cropH));

  const x = Math.max(0, Math.round((imgW - cropW) / 2));
  const y = Math.max(0, Math.round((imgH - cropH) / 2));

  return { x, y, width: cropW, height: cropH };
}

/**
 * Clamps a crop rectangle to ensure it stays strictly within the image bounds
 * and retains positive dimensions.
 */
export function clampCropRect(
  crop: CropRect,
  imgW: number,
  imgH: number,
  targetAspect?: number
): CropRect {
  let width = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, Math.round(crop.width)));
  let height = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, Math.round(crop.height)));

  if (targetAspect && targetAspect > 0) {
    // Maintain target aspect ratio while fitting within bounds
    if (width / height > targetAspect) {
      width = Math.round(height * targetAspect);
    } else {
      height = Math.round(width / targetAspect);
    }
    width = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, width));
    height = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, height));
  }

  let x = Math.round(crop.x);
  let y = Math.round(crop.y);

  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + width > imgW) x = Math.max(0, imgW - width);
  if (y + height > imgH) y = Math.max(0, imgH - height);

  return { x, y, width, height };
}

export interface CropAndResizeOptions {
  fit?: "cover" | "contain" | "stretch";
  backgroundColor?: string | null;
}

/**
 * Renders the cropped portion of the source canvas onto a destination canvas of size targetW x targetH.
 */
export function applyCropAndResize(
  sourceCanvas: HTMLCanvasElement,
  crop: CropRect,
  targetW: number,
  targetH: number,
  options: CropAndResizeOptions = {}
): HTMLCanvasElement {
  const { fit = "cover", backgroundColor = "#ffffff" } = options;
  const clampedCrop = clampCropRect(crop, sourceCanvas.width, sourceCanvas.height);

  const destCanvas = document.createElement("canvas");
  destCanvas.width = Math.max(1, Math.round(targetW));
  destCanvas.height = Math.max(1, Math.round(targetH));

  const ctx = destCanvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to obtain 2D canvas rendering context.");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, destCanvas.width, destCanvas.height);
  }

  if (fit === "stretch") {
    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      0,
      0,
      destCanvas.width,
      destCanvas.height
    );
  } else if (fit === "contain") {
    const scale = Math.min(
      destCanvas.width / clampedCrop.width,
      destCanvas.height / clampedCrop.height
    );
    const drawW = Math.round(clampedCrop.width * scale);
    const drawH = Math.round(clampedCrop.height * scale);
    const drawX = Math.round((destCanvas.width - drawW) / 2);
    const drawY = Math.round((destCanvas.height - drawH) / 2);

    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      drawX,
      drawY,
      drawW,
      drawH
    );
  } else {
    // Default "cover" / exact crop mapping:
    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      0,
      0,
      destCanvas.width,
      destCanvas.height
    );
  }

  return destCanvas;
}

/**
 * Disambiguates duplicate filenames by appending " (2)", " (3)", etc. before the extension.
 */
export function resolveUniqueFilenames(names: string[]): string[] {
  const counts = new Map<string, number>();
  return names.map((name) => {
    const lastDot = name.lastIndexOf(".");
    const stem = lastDot === -1 ? name : name.slice(0, lastDot);
    const ext = lastDot === -1 ? "" : name.slice(lastDot);

    const existingCount = counts.get(name) ?? 0;
    counts.set(name, existingCount + 1);

    if (existingCount === 0) {
      return name;
    }
    return `${stem} (${existingCount + 1})${ext}`;
  });
}

export function baseName(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  return lastDot === -1 ? filename : filename.slice(0, lastDot);
}

export function extFor(format: SupportedCanvasOutputType): string {
  switch (format) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

// -----------------------------------------------------------------------------
// India Document Photo and Signature Specification & Validation
// -----------------------------------------------------------------------------

export interface IndiaDocumentSpec {
  id: string;
  title: string;
  type: "photo" | "signature" | "thumb";
  width: number;
  height: number;
  minKb?: number;
  maxKb?: number;
  mm?: string;
  note?: string;
  format?: SupportedCanvasOutputType;
}

export const INDIA_DOCUMENT_PRESETS: IndiaDocumentSpec[] = [
  // Official ID & Govt Photos
  { id: "in-aadhaar", title: "Aadhaar photo", type: "photo", width: 413, height: 531, mm: "3.5×4.5 cm", note: "35×45 mm at 300 DPI, white background" },
  { id: "in-pan", title: "PAN card photo", type: "photo", width: 295, height: 413, mm: "2.5×3.5 cm", note: "Form 49A, 200 DPI" },
  { id: "in-voter", title: "Voter ID / Form 6", type: "photo", width: 413, height: 531, mm: "3.5×4.5 cm", note: "White background" },
  { id: "in-passport", title: "Indian passport-style", type: "photo", width: 413, height: 531, mm: "3.5×4.5 cm", note: "35×45 mm, light background" },
  { id: "in-sarathi-photo", title: "Driving licence (Sarathi) photo", type: "photo", width: 420, height: 525, minKb: 10, maxKb: 20, mm: "35×45 mm", note: "10–20 KB, JPG" },
  { id: "in-visa", title: "Indian visa photo", type: "photo", width: 600, height: 600, minKb: 10, maxKb: 300, note: "Square, 10–300 KB, JPG" },

  // Exam Photos
  { id: "in-ssc-photo", title: "SSC photograph", type: "photo", width: 200, height: 230, minKb: 20, maxKb: 50, mm: "3.5×4.5 cm", note: "20–50 KB, JPEG" },
  { id: "in-upsc-photo", title: "UPSC ORA photo", type: "photo", width: 110, height: 140, minKb: 20, maxKb: 40, note: "20–40 KB, JPG" },
  { id: "in-ibps-photo", title: "IBPS / banking photo", type: "photo", width: 200, height: 230, minKb: 20, maxKb: 50, note: "20–50 KB, JPG" },
  { id: "in-gate-photo", title: "GATE photo", type: "photo", width: 413, height: 531, minKb: 5, maxKb: 600, mm: "35×45 mm", note: "5–600 KB, JPG" },
  { id: "in-jee-photo", title: "NTA JEE / NEET photo", type: "photo", width: 413, height: 531, minKb: 10, maxKb: 200, note: "10–200 KB, JPG" },

  // Signatures
  { id: "in-ibps-sig", title: "IBPS / banking signature", type: "signature", width: 140, height: 60, minKb: 10, maxKb: 20, note: "10–20 KB, black ink on white paper" },
  { id: "in-sarathi-sig", title: "Sarathi signature", type: "signature", width: 256, height: 64, minKb: 10, maxKb: 20, note: "10–20 KB, clear white background" },
  { id: "in-ssc-sig", title: "SSC signature", type: "signature", width: 709, height: 236, minKb: 10, maxKb: 20, mm: "6×2 cm", note: "10–20 KB, horizontal format" },
  { id: "in-upsc-sig", title: "UPSC ORA signature", type: "signature", width: 140, height: 110, minKb: 10, maxKb: 40, note: "10–40 KB, JPG" },
  { id: "in-gate-sig", title: "GATE signature", type: "signature", width: 580, height: 180, minKb: 3, maxKb: 300, note: "3–300 KB, black/blue ink" },
  { id: "in-jee-sig", title: "NTA JEE / NEET signature", type: "signature", width: 350, height: 150, minKb: 10, maxKb: 100, note: "10–100 KB, JPG" },
  { id: "in-rrb-sig", title: "RRB signature", type: "signature", width: 140, height: 60, minKb: 30, maxKb: 49, note: "30–49 KB, JPG" },
];

export interface IndiaValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  info: string;
}

/**
 * Validates a resized image against an official Indian document specification.
 */
export function validateIndiaDocument(
  spec: IndiaDocumentSpec,
  actualWidth: number,
  actualHeight: number,
  actualBytes: number,
  format = "image/jpeg"
): IndiaValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const actualKb = Math.round((actualBytes / 1024) * 10) / 10;

  // 1. Dimension Check
  if (actualWidth !== spec.width || actualHeight !== spec.height) {
    errors.push(
      `Dimensions must be exactly ${spec.width}×${spec.height} px (current: ${actualWidth}×${actualHeight} px).`
    );
  }

  // 2. File Size (KB) Check
  if (spec.minKb != null && actualKb < spec.minKb) {
    errors.push(
      `File size (${actualKb} KB) is below the minimum portal requirement of ${spec.minKb} KB.`
    );
  }
  if (spec.maxKb != null && actualKb > spec.maxKb) {
    errors.push(
      `File size (${actualKb} KB) exceeds the portal maximum limit of ${spec.maxKb} KB.`
    );
  }

  // 3. Format Check: Indian government/exam portals almost universally require JPEG format
  if (format !== "image/jpeg") {
    warnings.push("Indian government and exam portals require JPEG format.");
  }

  const valid = errors.length === 0;
  const info = `${spec.title}: ${spec.width}×${spec.height} px${
    spec.minKb != null && spec.maxKb != null
      ? ` · ${spec.minKb}–${spec.maxKb} KB`
      : spec.maxKb != null
      ? ` · ≤ ${spec.maxKb} KB`
      : ""
  }${spec.note ? ` (${spec.note})` : ""}`;

  return { valid, errors, warnings, info };
}

// -----------------------------------------------------------------------------
// Batch Resizing Architecture
// -----------------------------------------------------------------------------

export interface BatchResizeItemInput {
  file: File;
  id?: string;
  customDimensions?: { w: number; h: number };
  crop?: CropRect;
  fit?: "cover" | "contain" | "stretch";
  kb?: number | "";
  format?: SupportedCanvasOutputType;
}

export interface ResizedItem {
  id: string;
  name: string;
  originalName: string;
  originalSize: number;
  resizedSize: number;
  originalWidth: number;
  originalHeight: number;
  resizedWidth: number;
  resizedHeight: number;
  format: SupportedCanvasOutputType;
  blob: Blob;
}

export interface ResizeFailure {
  id: string;
  originalName: string;
  originalSize: number;
  error: string;
}

export type BatchResizeResult = ResizedItem | ResizeFailure;

export function isResizedItem(res: BatchResizeResult): res is ResizedItem {
  return "blob" in res && Boolean(res.blob);
}

/**
 * Resizes a single image file with orientation correction, crop/fit application, and target file size fitting.
 */
export async function resizeSingleImage(
  file: File,
  options: {
    width: number;
    height: number;
    crop?: CropRect;
    fit?: "cover" | "contain" | "stretch";
    kb?: number | "";
    format?: SupportedCanvasOutputType;
    backgroundColor?: string | null;
  },
  id = `res-${Date.now()}`
): Promise<ResizedItem> {
  const { width, height, crop, fit = "cover", kb = "", format = "image/jpeg", backgroundColor = "#ffffff" } = options;

  const validDims = validateDimensions(width, height);
  if (!validDims.valid) {
    throw new Error(validDims.error || "Invalid dimensions.");
  }

  const targetW = validDims.width;
  const targetH = validDims.height;

  const bitmap = await decodeImage(file);
  try {
    const orientedCanvas = correctImageOrientation(bitmap);
    const origW = orientedCanvas.width;
    const origH = orientedCanvas.height;

    const cropRect = crop ?? createDefaultCropRect(origW, origH, targetW / targetH);
    const baseCanvas = applyCropAndResize(orientedCanvas, cropRect, targetW, targetH, {
      fit,
      backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
    });

    let blob: Blob;

    if (kb && kb > 0) {
      const targetBytes = Math.max(1, Math.round(kb * 1024));
      const cache = new Map<string, Blob>();

      const encode = async (q: number, scale: number) => {
        const key = `${q}|${scale}`;
        let cached = cache.get(key);
        if (!cached) {
          const scaledW = Math.max(1, Math.round(targetW * scale));
          const scaledH = Math.max(1, Math.round(targetH * scale));
          const scaledCanvas = applyCropAndResize(orientedCanvas, cropRect, scaledW, scaledH, {
            fit,
            backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
          });
          cached = await canvasToBlob(scaledCanvas, {
            type: format,
            quality: q,
            backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
          });
          cache.set(key, cached);
        }
        return { size: cached.size, blob: cached };
      };

      const fitResult = await fitToTarget(encode, targetBytes);
      const fitted = await encode(fitResult.q, fitResult.scale);
      blob = fitted.blob;
    } else {
      blob = await canvasToBlob(baseCanvas, {
        type: format,
        quality: 0.92,
        backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
      });
    }

    const extension = extFor(format);
    const name = `${baseName(file.name)}-${targetW}x${targetH}.${extension}`;

    return {
      id,
      name,
      originalName: file.name,
      originalSize: file.size,
      resizedSize: blob.size,
      originalWidth: origW,
      originalHeight: origH,
      resizedWidth: targetW,
      resizedHeight: targetH,
      format,
      blob,
    };
  } finally {
    bitmap.close();
  }
}

/**
 * Processes a batch of image files for resizing with independent fault tolerance.
 */
export async function resizeBatch(
  items: Array<File | BatchResizeItemInput>,
  defaultOptions: {
    width: number;
    height: number;
    fit?: "cover" | "contain" | "stretch";
    kb?: number | "";
    format?: SupportedCanvasOutputType;
    backgroundColor?: string | null;
  },
  onProgress?: (completed: number, total: number) => void
): Promise<BatchResizeResult[]> {
  const results: BatchResizeResult[] = [];
  let completed = 0;

  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    const isInputObj = "file" in entry && Boolean((entry as BatchResizeItemInput).file);
    const file = isInputObj ? entry.file : (entry as File);
    const id = isInputObj && entry.id ? entry.id : `res-item-${i}-${Date.now()}`;

    const itemW = isInputObj && entry.customDimensions ? entry.customDimensions.w : defaultOptions.width;
    const itemH = isInputObj && entry.customDimensions ? entry.customDimensions.h : defaultOptions.height;
    const itemCrop = isInputObj ? entry.crop : undefined;
    const itemFit = isInputObj && entry.fit ? entry.fit : defaultOptions.fit;
    const itemKb = isInputObj && entry.kb !== undefined ? entry.kb : defaultOptions.kb;
    const itemFormat = isInputObj && entry.format ? entry.format : defaultOptions.format;

    try {
      const resized = await resizeSingleImage(
        file,
        {
          width: itemW,
          height: itemH,
          crop: itemCrop,
          fit: itemFit,
          kb: itemKb,
          format: itemFormat,
          backgroundColor: defaultOptions.backgroundColor,
        },
        id
      );
      results.push(resized);
    } catch (err) {
      results.push({
        id,
        originalName: file.name,
        originalSize: file.size,
        error: err instanceof Error ? err.message : "Failed to resize image.",
      });
    }

    completed++;
    onProgress?.(completed, items.length);
  }

  // Disambiguate duplicate output names
  const successItems = results.filter(isResizedItem);
  if (successItems.length > 1) {
    const rawNames = successItems.map((it) => it.name);
    const uniqueNames = resolveUniqueFilenames(rawNames);
    successItems.forEach((it, idx) => {
      it.name = uniqueNames[idx];
    });
  }

  return results;
}

/**
 * Packages all successful resized items into a ZIP archive with unique filenames.
 */
export async function createResizedZipArchive(items: ResizedItem[]): Promise<Blob> {
  if (items.length === 0) {
    throw new Error("No images to archive.");
  }

  const zip = new JSZip();
  const rawNames = items.map((it) => it.name);
  const uniqueNames = resolveUniqueFilenames(rawNames);

  items.forEach((item, idx) => {
    zip.file(uniqueNames[idx], item.blob);
  });

  return await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}
