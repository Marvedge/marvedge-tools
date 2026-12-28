import type { DecodeImageOptions } from "./decodeImage";

/** Shared client-side safety limits for image processing tools (Compressor, Resizer/Cropper, Format Converter). */
export const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_IMAGE_BATCH_FILES = 20; // Maximum 20 images per batch
export const MAX_IMAGE_BATCH_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MB total batch size
export const MAX_IMAGE_PIXEL_COUNT = 50_000_000; // 50 MP decoded bitmap pixel ceiling (~200 MB RGBA)
export const MAX_IMAGE_EDGE_PX = 16_384; // 16,384 px hardware 2D canvas edge ceiling

export const DEFAULT_IMAGE_DECODE_LIMITS: Readonly<Required<DecodeImageOptions>> = {
  maxFileSizeBytes: MAX_IMAGE_FILE_BYTES,
  maxPixelCount: MAX_IMAGE_PIXEL_COUNT,
  maxDimension: MAX_IMAGE_EDGE_PX,
};

export interface SingleImageUploadLimits {
  maxFileSizeBytes?: number;
}

export interface BatchImageUploadLimits extends SingleImageUploadLimits {
  maxBatchFiles?: number;
  maxBatchTotalBytes?: number;
}

export interface SingleImageUploadValidation {
  valid: boolean;
  error?: string;
}

export interface BatchImageUploadValidation {
  accepted: File[];
  rejectedErrors: string[];
  batchError: string | null;
}

export function formatUploadLimitSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Math.max(0, Math.round(bytes))} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

/**
 * Validates a single uploaded image file against empty/size boundaries before queueing or decoding.
 */
export function validateSingleImageUpload(
  file: Pick<File, "name" | "size" | "type"> | null | undefined,
  limits: SingleImageUploadLimits = {},
): SingleImageUploadValidation {
  const maxFileSizeBytes = limits.maxFileSizeBytes ?? MAX_IMAGE_FILE_BYTES;
  const maxLabel = formatUploadLimitSize(maxFileSizeBytes);

  if (!file || typeof file.size !== "number") {
    return {
      valid: false,
      error: `Please select a valid image file (maximum ${maxLabel}).`,
    };
  }

  const labelName = file.name?.trim() || "selected image";

  if (file.size <= 0) {
    return {
      valid: false,
      error: `"${labelName}" is empty (0 bytes). Please upload a valid image up to ${maxLabel}.`,
    };
  }

  if (file.size > maxFileSizeBytes) {
    return {
      valid: false,
      error: `"${labelName}" (${formatUploadLimitSize(file.size)}) exceeds the ${maxLabel} maximum file size limit.`,
    };
  }

  return { valid: true };
}

/**
 * Validates a batch of uploaded image files before entering a UI queue.
 * - Rejects batches exceeding maxBatchFiles or maxBatchTotalBytes without enqueueing them.
 * - Filters out individual empty or oversized files while keeping valid files when total limits hold.
 */
export function validateBatchImageUpload(
  files: readonly File[],
  limits: BatchImageUploadLimits = {},
): BatchImageUploadValidation {
  const maxFileSizeBytes = limits.maxFileSizeBytes ?? MAX_IMAGE_FILE_BYTES;
  const maxBatchFiles = limits.maxBatchFiles ?? MAX_IMAGE_BATCH_FILES;
  const maxBatchTotalBytes = limits.maxBatchTotalBytes ?? MAX_IMAGE_BATCH_TOTAL_BYTES;
  const maxBatchLabel = formatUploadLimitSize(maxBatchTotalBytes);

  if (files.length === 0) {
    return { accepted: [], rejectedErrors: [], batchError: null };
  }

  if (files.length > maxBatchFiles) {
    return {
      accepted: [],
      rejectedErrors: [],
      batchError: `Too many files selected (${files.length}). Maximum batch limit is ${maxBatchFiles} images and ${maxBatchLabel} total.`,
    };
  }

  const accepted: File[] = [];
  const rejectedErrors: string[] = [];
  let acceptedTotalBytes = 0;

  for (const file of files) {
    const check = validateSingleImageUpload(file, { maxFileSizeBytes });
    if (!check.valid) {
      if (check.error) rejectedErrors.push(check.error);
      continue;
    }
    accepted.push(file);
    acceptedTotalBytes += file.size;
  }

  if (accepted.length > 0 && acceptedTotalBytes > maxBatchTotalBytes) {
    return {
      accepted: [],
      rejectedErrors,
      batchError: `Selected batch (${formatUploadLimitSize(acceptedTotalBytes)}) exceeds the ${maxBatchLabel} total batch upload limit (max ${maxBatchFiles} files).`,
    };
  }

  return {
    accepted,
    rejectedErrors,
    batchError: rejectedErrors.length > 0 ? rejectedErrors.join(" ") : null,
  };
}

/**
 * Processing-layer batch limit guard used by compressBatch, resizeBatch, and convertBatch
 * so programmatic callers cannot bypass UI batch count or total size limits.
 */
export function assertBatchImageUploadLimits(
  files: ReadonlyArray<Pick<File, "size"> | null | undefined>,
  limits: BatchImageUploadLimits = {},
): void {
  const maxBatchFiles = limits.maxBatchFiles ?? MAX_IMAGE_BATCH_FILES;
  const maxBatchTotalBytes = limits.maxBatchTotalBytes ?? MAX_IMAGE_BATCH_TOTAL_BYTES;
  const maxBatchLabel = formatUploadLimitSize(maxBatchTotalBytes);

  if (files.length > maxBatchFiles) {
    throw new Error(
      `Batch contains ${files.length} files, exceeding the maximum batch limit of ${maxBatchFiles} images.`,
    );
  }

  let totalBytes = 0;
  for (const file of files) {
    if (file && typeof file.size === "number" && Number.isFinite(file.size) && file.size > 0) {
      totalBytes += file.size;
    }
  }

  if (totalBytes > maxBatchTotalBytes) {
    throw new Error(
      `Total batch size (${formatUploadLimitSize(totalBytes)}) exceeds the ${maxBatchLabel} maximum batch upload limit.`,
    );
  }
}
