import JSZip from "jszip";
import { decodeImage } from "./decodeImage";
import {
  DEFAULT_IMAGE_DECODE_LIMITS,
  assertBatchImageUploadLimits,
} from "./uploadLimits";
import { correctImageOrientation } from "./correctImageOrientation";
import { canvasToBlob, type SupportedCanvasOutputType } from "./canvasToBlob";
import { resolveUniqueFilenames } from "./compressImage";

export type ConversionFormat = SupportedCanvasOutputType;

export const SUPPORTED_CONVERTER_OUTPUT_FORMATS: readonly ConversionFormat[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export interface ConvertOptions {
  /** Target MIME format. Defaults to "image/png". */
  format?: ConversionFormat;
  /** Encoder quality between 0 and 1 for JPEG and WebP. Defaults to 0.92. */
  quality?: number;
  /**
   * Background fill color when flattening transparency.
   * Defaults to "#ffffff" for JPEG and null (alpha preserved) for PNG/WebP.
   */
  backgroundColor?: string | null;
}

export interface ConvertBatchItemInput {
  file: File;
  id?: string;
  originalFilename?: string;
}

export interface ConvertedItem {
  id: string;
  name: string;
  originalName: string;
  originalSize: number;
  convertedSize: number;
  format: ConversionFormat;
  blob: Blob;
  width: number;
  height: number;
  error?: null;
}

export interface ConversionFailure {
  id: string;
  originalName: string;
  originalSize: number;
  error: string;
  blob?: null;
}

export type ConversionResult = ConvertedItem | ConversionFailure;

export function isConvertedItem(result: ConversionResult): result is ConvertedItem {
  return result.blob !== null && result.blob !== undefined && !result.error;
}

export function isConversionFailure(result: ConversionResult): result is ConversionFailure {
  return typeof result.error === "string";
}

export function getExtensionForFormat(format: ConversionFormat): string {
  switch (format) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/png":
    default:
      return "png";
  }
}

function getBaseFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return "image";
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0) return trimmed;
  return trimmed.slice(0, lastDot);
}

/**
 * Converts a single image file or blob to the requested output format in the browser.
 * Preserves original dimensions and EXIF visual orientation.
 * Flattens transparency onto opaque white (#ffffff) for JPEG and preserves alpha for PNG/WebP.
 */
export async function convertSingleImage(
  file: File | Blob,
  options: ConvertOptions = {},
  originalFilename?: string,
  itemId?: string
): Promise<ConvertedItem> {
  const format: ConversionFormat = options.format ?? "image/png";
  if (format !== "image/png" && format !== "image/jpeg" && format !== "image/webp") {
    throw new TypeError(`Unsupported conversion output format: ${String(format)}`);
  }

  const quality = options.quality ?? 0.92;
  const rawName =
    originalFilename ?? (file && "name" in file && typeof (file as File).name === "string" ? (file as File).name : "image");
  const id =
    itemId ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const bitmap = await decodeImage(file, DEFAULT_IMAGE_DECODE_LIMITS);
  try {
    const orientedCanvas = correctImageOrientation(bitmap);
    const width = orientedCanvas.width;
    const height = orientedCanvas.height;

    const backgroundColor =
      options.backgroundColor !== undefined
        ? options.backgroundColor
        : format === "image/jpeg"
          ? "#ffffff"
          : null;

    const blob = await canvasToBlob(orientedCanvas, {
      type: format,
      quality,
      backgroundColor,
    });

    const extension = getExtensionForFormat(format);
    const name = `${getBaseFilename(rawName)}.${extension}`;

    return {
      id,
      name,
      originalName: rawName,
      originalSize: file.size,
      convertedSize: blob.size,
      format,
      blob,
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

/**
 * Converts a batch of images independently with fault tolerance.
 * Failed or corrupted files produce a ConversionFailure without aborting valid conversions.
 * Disambiguates duplicate, suffix-colliding, and case-colliding output filenames.
 */
export async function convertBatch(
  items: Array<File | ConvertBatchItemInput>,
  options: ConvertOptions = {},
  onProgress?: (completed: number, total: number) => void
): Promise<ConversionResult[]> {
  if (items.length === 0) {
    return [];
  }

  assertBatchImageUploadLimits(
    items.map((entry) =>
      entry && typeof entry === "object" && "file" in entry && entry.file
        ? (entry as ConvertBatchItemInput).file
        : (entry as File),
    ),
  );

  const results: ConversionResult[] = [];
  let completed = 0;

  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    const isInputObj = Boolean(entry && typeof entry === "object" && "file" in entry && entry.file);
    const file = isInputObj ? (entry as ConvertBatchItemInput).file : (entry as File);
    const originalName =
      isInputObj && (entry as ConvertBatchItemInput).originalFilename
        ? (entry as ConvertBatchItemInput).originalFilename!
        : file?.name || `image-${i + 1}`;
    const id =
      isInputObj && (entry as ConvertBatchItemInput).id
        ? (entry as ConvertBatchItemInput).id!
        : `conv-item-${i}-${Date.now()}`;

    try {
      const converted = await convertSingleImage(file, options, originalName, id);
      results.push(converted);
    } catch (err) {
      results.push({
        id,
        originalName,
        originalSize: typeof file?.size === "number" ? file.size : 0,
        error: err instanceof Error ? err.message : "Failed to convert image.",
      });
    }

    completed++;
    onProgress?.(completed, items.length);
  }

  const successItems = results.filter(isConvertedItem);
  if (successItems.length > 1) {
    const uniqueNames = resolveUniqueFilenames(successItems.map((it) => it.name));
    successItems.forEach((it, idx) => {
      it.name = uniqueNames[idx];
    });
  }

  return results;
}

/**
 * Packages converted images into a DEFLATE-compressed ZIP archive with unique filenames.
 */
export async function createConvertedZipArchive(
  items: ConvertedItem[],
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (items.length === 0) {
    throw new Error("No converted images to archive.");
  }

  const zip = new JSZip();
  const uniqueNames = resolveUniqueFilenames(items.map((it) => it.name));

  items.forEach((item, index) => {
    zip.file(uniqueNames[index], item.blob);
  });

  return await zip.generateAsync(
    { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
    (metadata) => onProgress?.(metadata.percent)
  );
}
