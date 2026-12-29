
import JSZip from "jszip";
import { decodeImage, detectImageMimeType } from "./decodeImage";
import {
  DEFAULT_IMAGE_DECODE_LIMITS,
  assertBatchImageUploadLimits,
} from "./uploadLimits";
import { correctImageOrientation } from "./correctImageOrientation";
import {
  canvasToBlob,
  normalizeImageMime,
  type SupportedCanvasOutputType,
} from "./canvasToBlob";
import { optimizeCanvasToPng, type PngOptimizationLevel } from "./pngOptimizer";
import { extFor, baseName } from "@/components/tools/ui";

export type CompressionFormat = "image/webp" | "image/jpeg" | "image/png";
export type CompressionDefaultFormat = CompressionFormat | "auto";
export type { PngOptimizationLevel };

export interface CompressionOptions {
  quality?: number; // 0.10 to 0.95 (default 0.70) for JPEG and WebP
  format?: CompressionDefaultFormat; // default "auto" (preserves input format)
  pngLevel?: PngOptimizationLevel; // default "default" for PNG lossless optimization
  /** If true (default), falls back to JPG/PNG when WebP encoding is unsupported by the browser. */
  fallbackOnUnsupportedFormat?: boolean;
}

export interface BatchItemInput {
  file: File;
  id?: string;
  originalFilename?: string;
  options?: CompressionOptions;
}

export interface CompressedItem {
  id: string;
  name: string;
  originalName: string;
  originalSize: number;
  compressedSize: number;
  format: CompressionFormat;
  blob: Blob;
  width: number;
  height: number;
  retainedOriginal?: boolean;
  attemptedFormat?: CompressionFormat;
  attemptedSize?: number;
  fallbackApplied?: boolean;
  note?: string;
  error?: null;
}

export interface CompressionFailure {
  id: string;
  originalName: string;
  originalSize: number;
  error: string;
  blob?: null;
}

export type CompressionResult = CompressedItem | CompressionFailure;

export function isCompressedItem(
  result: CompressionResult
): result is CompressedItem {
  return result.blob !== null && result.blob !== undefined && !result.error;
}

export function isCompressionFailure(
  result: CompressionResult
): result is CompressionFailure {
  return typeof result.error === "string";
}

function toSupportedCompressionFormat(mime: string | null | undefined): CompressionFormat | null {
  const norm = normalizeImageMime(mime);
  if (norm === "image/jpeg" || norm === "image/png" || norm === "image/webp") {
    return norm;
  }
  return null;
}

/**
 * Synchronously infers the input image's CompressionFormat from its MIME type or file extension.
 * Defaults to "image/jpeg" when unknown.
 */
export function inferCompressionFormat(file: Pick<File, "type"> & { name?: string }): CompressionFormat {
  const byMime = toSupportedCompressionFormat(file?.type);
  if (byMime) return byMime;

  const name = (file?.name ?? "").trim().toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  return "image/jpeg";
}

async function detectInputCompressionFormat(file: File | Blob): Promise<CompressionFormat | null> {
  try {
    if (typeof file.slice === "function") {
      const header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      const detected = toSupportedCompressionFormat(detectImageMimeType(header));
      if (detected) return detected;
    }
  } catch {
    // Fall back to declared MIME / filename below
  }
  const byMime = toSupportedCompressionFormat(file?.type);
  if (byMime) return byMime;
  const name = "name" in file && typeof file.name === "string" ? file.name.toLowerCase() : "";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  return null;
}

function canvasHasTransparency(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function ensureMatchingMimeBlob(blob: Blob, expectedFormat: CompressionFormat): Blob {
  const actual = normalizeImageMime(blob.type);
  if (actual === expectedFormat) {
    return blob.type === expectedFormat ? blob : new Blob([blob], { type: expectedFormat });
  }
  if (!actual) {
    return new Blob([blob], { type: expectedFormat });
  }
  throw new Error(
    `Encoded output MIME type (${blob.type}) did not match expected format (${expectedFormat}).`
  );
}

/**
 * Calculates reduction metrics between original byte count and compressed byte count.
 */
export function calculateSavings(
  originalSize: number,
  compressedSize: number
): {
  savedBytes: number;
  percentReduction: number;
  isSmaller: boolean;
} {
  const diff = originalSize - compressedSize;
  const isSmaller = diff > 0;
  const savedBytes = Math.max(0, diff);

  const percentReduction =
    originalSize > 0
      ? Math.round((savedBytes / originalSize) * 100)
      : 0;

  return { savedBytes, percentReduction, isSmaller };
}

/**
 * Calculates mathematically accurate net batch totals across all processed items
 * (including any retained originals).
 */
export function calculateBatchSavings(
  items: ReadonlyArray<Pick<CompressedItem, "originalSize" | "compressedSize" | "retainedOriginal">>
): {
  totalOriginal: number;
  totalCompressed: number;
  savedBytes: number;
  increasedBytes: number;
  percentReduction: number;
  retainedCount: number;
} {
  const totalOriginal = items.reduce((acc, it) => acc + Math.max(0, it.originalSize), 0);
  const totalCompressed = items.reduce((acc, it) => acc + Math.max(0, it.compressedSize), 0);
  const netDiff = totalOriginal - totalCompressed;
  const savedBytes = Math.max(0, netDiff);
  const increasedBytes = Math.max(0, -netDiff);
  const percentReduction = totalOriginal > 0 ? Math.round((savedBytes / totalOriginal) * 100) : 0;
  const retainedCount = items.filter((it) => Boolean(it.retainedOriginal)).length;
  return {
    totalOriginal,
    totalCompressed,
    savedBytes,
    increasedBytes,
    percentReduction,
    retainedCount,
  };
}

/**
 * Disambiguates duplicate filenames by appending " (2)", " (3)", etc. before the extension.
 * Handles case-insensitive collisions (e.g. "Photo.png" and "photo.png") and collisions
 * with filenames that already contain generated numeric suffixes (e.g. "photo (2).png").
 * The first occurrence remains unnumbered.
 */
export function resolveUniqueFilenames(names: string[]): string[] {
  const usedLower = new Set<string>();
  const nextCounters = new Map<string, number>();

  return names.map((name) => {
    const lowerName = name.toLowerCase();

    if (!usedLower.has(lowerName)) {
      usedLower.add(lowerName);
      return name;
    }

    const lastDot = name.lastIndexOf(".");
    const stem = lastDot === -1 ? name : name.slice(0, lastDot);
    const ext = lastDot === -1 ? "" : name.slice(lastDot);
    const baseKey = `${stem.toLowerCase()}|${ext.toLowerCase()}`;

    let counter = nextCounters.get(baseKey) ?? 2;
    let candidate = `${stem} (${counter})${ext}`;

    while (usedLower.has(candidate.toLowerCase())) {
      counter += 1;
      candidate = `${stem} (${counter})${ext}`;
    }

    nextCounters.set(baseKey, counter + 1);
    usedLower.add(candidate.toLowerCase());

    return candidate;
  });
}

/**
 * Compresses a single image file or blob using shared image helpers.
 */
export async function compressSingleImage(
  file: File | Blob,
  options: CompressionOptions = {},
  originalFilename?: string,
  itemId?: string
): Promise<CompressedItem> {
  const inputFormat = await detectInputCompressionFormat(file);
  const requestedFormat: CompressionFormat =
    options.format && options.format !== "auto"
      ? options.format
      : (inputFormat ?? "image/jpeg");
  const quality = options.quality ?? 0.7;
  const allowFallback = options.fallbackOnUnsupportedFormat !== false;
  const rawName = originalFilename ?? (file && "name" in file ? (file as File).name : "image");
  const id =
    itemId ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const bitmap = await decodeImage(file, DEFAULT_IMAGE_DECODE_LIMITS);
  let orientedCanvas: HTMLCanvasElement | null = null;
  try {
    orientedCanvas = correctImageOrientation(bitmap);
    const width = orientedCanvas.width;
    const height = orientedCanvas.height;

    let actualFormat: CompressionFormat = requestedFormat;
    let fallbackApplied = false;
    let note: string | undefined;

    const encodeAs = async (fmt: CompressionFormat): Promise<Blob> => {
      if (fmt === "image/png") {
        const pngBlob = await optimizeCanvasToPng(orientedCanvas!, options.pngLevel ?? "default");
        return ensureMatchingMimeBlob(pngBlob, "image/png");
      }
      const outBlob = await canvasToBlob(orientedCanvas!, {
        type: fmt as SupportedCanvasOutputType,
        quality,
        backgroundColor: fmt === "image/jpeg" ? "#ffffff" : null,
      });
      return ensureMatchingMimeBlob(outBlob, fmt);
    };

    let encodedBlob: Blob;
    try {
      encodedBlob = await encodeAs(requestedFormat);
    } catch (err) {
      const isWebpUnsupported =
        requestedFormat === "image/webp" &&
        allowFallback &&
        err instanceof Error &&
        /does not support exporting image\/webp/i.test(err.message);

      if (!isWebpUnsupported) {
        throw err;
      }

      const hasAlpha = canvasHasTransparency(orientedCanvas);
      actualFormat = hasAlpha ? "image/png" : "image/jpeg";
      fallbackApplied = true;
      encodedBlob = await encodeAs(actualFormat);
      note = `Browser does not support WebP encoding; used ${extFor(actualFormat).toUpperCase()} fallback.`;
    }

    // Compare actual encoded size against the original file size.
    // Never present an inflated file as a compressed result when the original is already smaller or equal.
    if (encodedBlob.size >= file.size && inputFormat !== null) {
      const retainedBlob =
        normalizeImageMime(file.type) === inputFormat && file.type === inputFormat
          ? file
          : new Blob([file], { type: inputFormat });
      const retainedExt = extFor(inputFormat);
      const retainedName = `${baseName(rawName)}.${retainedExt}`;
      const attemptedLabel = extFor(actualFormat).toUpperCase();
      const retainedNote =
        actualFormat === inputFormat
          ? `Original file retained (${attemptedLabel} output would not reduce size).`
          : `Original ${retainedExt.toUpperCase()} retained (${attemptedLabel} output was larger).`;

      return {
        id,
        name: retainedName,
        originalName: rawName,
        originalSize: file.size,
        compressedSize: retainedBlob.size,
        format: inputFormat,
        blob: retainedBlob,
        width,
        height,
        retainedOriginal: true,
        attemptedFormat: actualFormat,
        attemptedSize: encodedBlob.size,
        fallbackApplied,
        note: note ? `${note} ${retainedNote}` : retainedNote,
      };
    }

    const extension = extFor(actualFormat);
    const name = `${baseName(rawName)}-compressed.${extension}`;

    return {
      id,
      name,
      originalName: rawName,
      originalSize: file.size,
      compressedSize: encodedBlob.size,
      format: actualFormat,
      blob: encodedBlob,
      width,
      height,
      retainedOriginal: false,
      fallbackApplied,
      ...(note ? { note } : {}),
    };
  } finally {
    if (orientedCanvas) {
      orientedCanvas.width = 0;
      orientedCanvas.height = 0;
    }
    bitmap.close();
  }
}

/**
 * Compresses a batch of image files independently.
 */
export async function compressBatch(
  files: Array<File | BatchItemInput>,
  defaultOptions: CompressionOptions = {},
  onProgress?: (completed: number, total: number) => void
): Promise<CompressionResult[]> {
  assertBatchImageUploadLimits(
    files.map((entry) =>
      "file" in entry && entry.file ? entry.file : (entry as File)
    )
  );

  const results: CompressionResult[] = [];
  let completed = 0;

  for (let i = 0; i < files.length; i++) {
    const entry = files[i];

    const isInputObj =
      "file" in entry && Boolean((entry as BatchItemInput).file);

    const file = isInputObj
      ? (entry as BatchItemInput).file
      : (entry as File);

    const itemOpts = isInputObj
      ? { ...defaultOptions, ...(entry as BatchItemInput).options }
      : defaultOptions;

    const originalName =
      isInputObj && (entry as BatchItemInput).originalFilename
        ? (entry as BatchItemInput).originalFilename!
        : file.name;

    const id =
      isInputObj && (entry as BatchItemInput).id
        ? (entry as BatchItemInput).id!
        : `item-${i}-${Date.now()}`;

    try {
      const item = await compressSingleImage(
        file,
        itemOpts,
        originalName,
        id
      );

      results.push(item);
    } catch (err) {
      results.push({
        id,
        originalName,
        originalSize: file.size,
        error:
          err instanceof Error
            ? err.message
            : "Failed to compress image.",
      });
    }

    completed++;
    onProgress?.(completed, files.length);

    // Yield between items so mobile Safari can reclaim released bitmaps/canvases and keep UI responsive.
    if (i < files.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const successItems = results.filter(isCompressedItem);

  if (successItems.length > 1) {
    const originalNames = successItems.map((item) => item.name);
    const uniqueNames = resolveUniqueFilenames(originalNames);

    successItems.forEach((item, idx) => {
      item.name = uniqueNames[idx];
    });
  }

  return results;
}

/**
 * Generates a ZIP archive containing all successfully compressed items.
 */
export async function createZipArchive(
  items: CompressedItem[],
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (items.length === 0) {
    throw new Error("No compressed files to archive.");
  }

  const zip = new JSZip();

  const uniqueNames = resolveUniqueFilenames(
    items.map((item) => item.name)
  );

  items.forEach((item, index) => {
    zip.file(uniqueNames[index], item.blob);
  });

  return await zip.generateAsync(
    {
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    },
    (metadata) => onProgress?.(metadata.percent)
  );
}
