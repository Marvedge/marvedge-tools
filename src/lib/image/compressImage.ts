
import JSZip from "jszip";
import { decodeImage } from "./decodeImage";
import {
  DEFAULT_IMAGE_DECODE_LIMITS,
  assertBatchImageUploadLimits,
} from "./uploadLimits";
import { correctImageOrientation } from "./correctImageOrientation";
import { canvasToBlob, type SupportedCanvasOutputType } from "./canvasToBlob";
import { optimizeCanvasToPng, type PngOptimizationLevel } from "./pngOptimizer";
import { extFor, baseName } from "@/components/tools/ui";

export type CompressionFormat = "image/webp" | "image/jpeg" | "image/png";
export type { PngOptimizationLevel };

export interface CompressionOptions {
  quality?: number;
  format?: CompressionFormat;
  pngLevel?: PngOptimizationLevel;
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
 * Disambiguates duplicate filenames by appending " (2)", " (3)", etc.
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
  const format: CompressionFormat = options.format ?? "image/webp";
  const quality = options.quality ?? 0.7;

  const rawName =
    originalFilename ??
    (file && "name" in file ? (file as File).name : "image");

  const id =
    itemId ??
    (typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const bitmap = await decodeImage(file, DEFAULT_IMAGE_DECODE_LIMITS);

  try {
    const orientedCanvas = correctImageOrientation(bitmap);
    const width = orientedCanvas.width;
    const height = orientedCanvas.height;

    let blob: Blob;

    if (format === "image/png") {
      blob = await optimizeCanvasToPng(
        orientedCanvas,
        options.pngLevel ?? "default"
      );
    } else {
      blob = await canvasToBlob(orientedCanvas, {
        type: format as SupportedCanvasOutputType,
        quality,
        backgroundColor: format === "image/jpeg" ? "#ffffff" : null,
      });
    }

    const extension = extFor(format);
    const name = `${baseName(rawName)}-compressed.${extension}`;

    return {
      id,
      name,
      originalName: rawName,
      originalSize: file.size,
      compressedSize: blob.size,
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
