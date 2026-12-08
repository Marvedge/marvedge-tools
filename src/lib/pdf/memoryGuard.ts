/**
 * PDF Memory Guard & Concurrency Protection
 *
 * Evaluates uploaded PDF file sizes, combined batch sizes, and total page counts
 * before heavy in-browser pdf-lib parsing and pdfjs-dist canvas rasterization.
 */

export const PDF_MEMORY_CONFIG = {
  /**
   * 100 MB per file on desktop: parsing PDF bytes into pdf-lib's object graph plus
   * cloning ArrayBuffers for pdfjs-dist worker transfer expands memory ~3-4x,
   * staying safely within Chromium's per-tab JS heap ceiling.
   */
  DESKTOP_MAX_FILE_MB: 100,
  /**
   * 40 MB per file on mobile browsers (iOS Safari / Android Chrome) where Jetsam
   * terminates tabs under tight per-process memory limits.
   */
  MOBILE_MAX_FILE_MB: 40,

  /** Maximum combined uploaded bytes across all queued PDFs */
  DESKTOP_MAX_BATCH_MB: 200,
  MOBILE_MAX_BATCH_MB: 80,

  /** Maximum cumulative page count to keep pdf-lib page-tree copying responsive */
  DESKTOP_MAX_TOTAL_PAGES: 400,
  MOBILE_MAX_TOTAL_PAGES: 150,

  /** Advisory thresholds where processing remains allowed but warnings are surfaced */
  LARGE_FILE_WARNING_MB: 25,
  LARGE_PAGE_COUNT_WARNING: 60,

  /** Cap automatic eager thumbnail rendering per document/batch to limit simultaneous bitmaps */
  MAX_THUMBNAIL_PAGES_AUTO: 80,

  /** Thumbnail target width (px) keeping decoded RGBA backing store < 150 KB per canvas */
  THUMBNAIL_MAX_WIDTH: 220,

  /** Bounded thumbnail worker concurrency to prevent starving the UI thread */
  THUMBNAIL_CONCURRENCY: 2,
} as const;

export const MAX_DESKTOP_PDF_BYTES = PDF_MEMORY_CONFIG.DESKTOP_MAX_FILE_MB * 1024 * 1024;
export const MAX_MOBILE_PDF_BYTES = PDF_MEMORY_CONFIG.MOBILE_MAX_FILE_MB * 1024 * 1024;
export const LARGE_PDF_WARNING_BYTES = PDF_MEMORY_CONFIG.LARGE_FILE_WARNING_MB * 1024 * 1024;

export interface PdfSizeValidationResult {
  valid: boolean;
  fileSizeBytes: number;
  maxAllowedBytes: number;
  isMobile: boolean;
  warning?: string;
  error?: string;
}

export interface PdfBatchValidationResult {
  valid: boolean;
  totalBytes: number;
  maxBatchBytes: number;
  totalPages: number;
  maxTotalPages: number;
  isMobile: boolean;
  warning?: string;
  error?: string;
}

export interface PdfProcessingBudgetResult {
  isSafe: boolean;
  totalBytes: number;
  totalPages: number;
  skipEagerThumbnails: boolean;
  warning?: string;
  error?: string;
}

/**
 * Detects mobile browsers with tighter process memory limits.
 */
export function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isTouchMac = navigator.maxTouchPoints > 1 && /Macintosh/.test(ua);
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || isTouchMac;
}

/**
 * Validates an individual PDF file size before allocating buffers or parsing.
 */
export function validatePdfFileSize(
  file: Pick<File, "size" | "name">,
  isMobile = isMobileBrowser()
): PdfSizeValidationResult {
  const size = file?.size ?? 0;
  const maxMb = isMobile
    ? PDF_MEMORY_CONFIG.MOBILE_MAX_FILE_MB
    : PDF_MEMORY_CONFIG.DESKTOP_MAX_FILE_MB;
  const maxBytes = maxMb * 1024 * 1024;

  if (size > maxBytes) {
    const sizeMb = (size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      fileSizeBytes: size,
      maxAllowedBytes: maxBytes,
      isMobile,
      error: `"${file.name}" (${sizeMb} MB) exceeds the ${maxMb} MB in-browser limit${
        isMobile ? " on mobile devices" : ""
      }. Split or compress the PDF on desktop before uploading.`,
    };
  }

  const warning =
    size >= LARGE_PDF_WARNING_BYTES
      ? `Large PDF (${(size / (1024 * 1024)).toFixed(1)} MB). Parsing and thumbnail previews may take a moment.`
      : undefined;

  return {
    valid: true,
    fileSizeBytes: size,
    maxAllowedBytes: maxBytes,
    isMobile,
    warning,
  };
}

/**
 * Validates combined batch bytes and cumulative page count against memory thresholds.
 */
export function validatePdfBatchLimits(
  currentBytes: number,
  currentPages: number,
  incomingBytes: number,
  incomingPages = 0,
  isMobile = isMobileBrowser()
): PdfBatchValidationResult {
  const maxBatchMb = isMobile
    ? PDF_MEMORY_CONFIG.MOBILE_MAX_BATCH_MB
    : PDF_MEMORY_CONFIG.DESKTOP_MAX_BATCH_MB;
  const maxBatchBytes = maxBatchMb * 1024 * 1024;
  const maxTotalPages = isMobile
    ? PDF_MEMORY_CONFIG.MOBILE_MAX_TOTAL_PAGES
    : PDF_MEMORY_CONFIG.DESKTOP_MAX_TOTAL_PAGES;

  const totalBytes = Math.max(0, currentBytes) + Math.max(0, incomingBytes);
  const totalPages = Math.max(0, currentPages) + Math.max(0, incomingPages);

  if (totalBytes > maxBatchBytes) {
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      totalBytes,
      maxBatchBytes,
      totalPages,
      maxTotalPages,
      isMobile,
      error: `Combined PDF batch size (${totalMb} MB) exceeds the ${maxBatchMb} MB safe browser limit${
        isMobile ? " on mobile devices" : ""
      }. Remove a file or process in smaller batches.`,
    };
  }

  if (totalPages > maxTotalPages) {
    return {
      valid: false,
      totalBytes,
      maxBatchBytes,
      totalPages,
      maxTotalPages,
      isMobile,
      error: `Total page count (${totalPages} pages) exceeds the ${maxTotalPages}-page safe in-browser limit${
        isMobile ? " on mobile devices" : ""
      }. Split large documents into smaller batches first.`,
    };
  }

  let warning: string | undefined;
  if (totalPages >= PDF_MEMORY_CONFIG.LARGE_PAGE_COUNT_WARNING) {
    warning = `Large page count (${totalPages} pages). Thumbnails are limited or rendered lazily to keep your browser responsive.`;
  } else if (totalBytes >= LARGE_PDF_WARNING_BYTES) {
    warning = `Total uploaded PDFs (${(totalBytes / (1024 * 1024)).toFixed(
      1
    )} MB) are large; operations run sequentially to protect browser memory.`;
  }

  return {
    valid: true,
    totalBytes,
    maxBatchBytes,
    totalPages,
    maxTotalPages,
    isMobile,
    warning,
  };
}

/**
 * Evaluates processing budget for rendering thumbnails and assembling PDFs.
 */
export function evaluatePdfProcessingBudget(options: {
  totalBytes: number;
  totalPages: number;
  isMobile?: boolean;
}): PdfProcessingBudgetResult {
  const isMobile = options.isMobile ?? isMobileBrowser();
  const batchCheck = validatePdfBatchLimits(options.totalBytes, options.totalPages, 0, 0, isMobile);
  if (!batchCheck.valid) {
    return {
      isSafe: false,
      totalBytes: batchCheck.totalBytes,
      totalPages: batchCheck.totalPages,
      skipEagerThumbnails: true,
      error: batchCheck.error,
    };
  }

  const skipEagerThumbnails = options.totalPages > PDF_MEMORY_CONFIG.MAX_THUMBNAIL_PAGES_AUTO;
  const warning = skipEagerThumbnails
    ? `${options.totalPages} pages loaded. Automatic thumbnail generation is capped at ${PDF_MEMORY_CONFIG.MAX_THUMBNAIL_PAGES_AUTO} pages to save memory; you can still merge, split, and extract all pages.`
    : batchCheck.warning;

  return {
    isSafe: true,
    totalBytes: batchCheck.totalBytes,
    totalPages: batchCheck.totalPages,
    skipEagerThumbnails,
    warning,
  };
}

/**
 * Serializes expensive PDF operations (merge / split / parse) and supports cancellation.
 */
export class PdfJobController {
  private activeAbort: AbortController | null = null;
  private activeJobLabel: string | null = null;

  public isBusy(): boolean {
    return this.activeAbort !== null;
  }

  public getCurrentLabel(): string | null {
    return this.activeJobLabel;
  }

  public start(label: string): AbortSignal {
    if (this.activeAbort) {
      throw new Error(`Another PDF task ("${this.activeJobLabel}") is already in progress.`);
    }
    this.activeAbort = new AbortController();
    this.activeJobLabel = label;
    return this.activeAbort.signal;
  }

  public cancel(): void {
    if (this.activeAbort) {
      this.activeAbort.abort(new Error("PDF operation cancelled by user."));
    }
  }

  public finish(): void {
    this.activeAbort = null;
    this.activeJobLabel = null;
  }
}
