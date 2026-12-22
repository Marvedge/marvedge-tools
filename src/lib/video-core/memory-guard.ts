/**
 * Marvedge Micro-SaaS — Shared Video Core Memory Guard
 *
 * Evaluates memory consumption for video extraction and GIF encoding before
 * processing begins, guarding against browser tab crashes and OOM (Out-of-Memory)
 * terminations on constrained devices.
 */

import type { MemoryBudgetOptions, MemoryBudgetEstimate, InputFileSizeCheckResult } from "./types";

// ============================================================================
// CENTRALIZED VIDEO CONFIGURATION (SINGLE SOURCE OF TRUTH)
// ============================================================================

/**
 * Centralized video input limits and working-memory budgets.
 * All video tools (MP4 to GIF, Shared Video Core, etc.) import from this central configuration.
 * Future limit adjustments require changing only the relevant MB values here.
 */
export const VIDEO_CONFIG = {
  /** Desktop maximum input file size in Megabytes (upload limit) */
  DESKTOP_INPUT_MAX_MB: 250,
  /** Mobile maximum input file size in Megabytes (upload limit) */
  MOBILE_INPUT_MAX_MB: 150,
  /** Advisory threshold in Megabytes to warn user about large files */
  LARGE_FILE_WARNING_MB: 200,

  /** Hard safety ceiling in Megabytes for VidCore-controlled processing allocations */
  HARD_MEMORY_CEILING_MB: 500,
  /** Desktop baseline working-memory budget in Megabytes */
  DESKTOP_MEMORY_BUDGET_MB: 250,
  /** Mobile working-memory budget in Megabytes for constrained WebKit/Blink runtimes */
  MOBILE_MEMORY_BUDGET_MB: 150,
} as const;

/** Input file size limits in bytes derived from central configuration */
export const MAX_DESKTOP_INPUT_FILE_SIZE_BYTES =
  VIDEO_CONFIG.DESKTOP_INPUT_MAX_MB * 1024 * 1024; // 250 MB
export const MAX_MOBILE_INPUT_FILE_SIZE_BYTES =
  VIDEO_CONFIG.MOBILE_INPUT_MAX_MB * 1024 * 1024; // 150 MB
export const LARGE_INPUT_FILE_WARNING_BYTES =
  VIDEO_CONFIG.LARGE_FILE_WARNING_MB * 1024 * 1024; // 200 MB

/** Hard safety ceiling and working memory budget thresholds in Megabytes */
export const HARD_MEMORY_CEILING_MB = VIDEO_CONFIG.HARD_MEMORY_CEILING_MB; // 500 MB
export const DEFAULT_THRESHOLD_MB = VIDEO_CONFIG.DESKTOP_MEMORY_BUDGET_MB; // 250 MB
export const MOBILE_SAFE_THRESHOLD_MB = VIDEO_CONFIG.MOBILE_MEMORY_BUDGET_MB; // 150 MB
export const ORIGINAL_SPEC_THRESHOLD_MB = VIDEO_CONFIG.DESKTOP_MEMORY_BUDGET_MB;

/**
 * Evaluates whether an input video file or blob is within safe size boundaries
 * for in-browser processing on the current device platform.
 */
export function validateInputFileSize(
  file: File | Blob,
  isMobile = isMobileBrowser(),
): InputFileSizeCheckResult {
  const size = file?.size ?? 0;
  const maxMb = isMobile
    ? VIDEO_CONFIG.MOBILE_INPUT_MAX_MB
    : VIDEO_CONFIG.DESKTOP_INPUT_MAX_MB;
  const maxBytes = isMobile
    ? MAX_MOBILE_INPUT_FILE_SIZE_BYTES
    : MAX_DESKTOP_INPUT_FILE_SIZE_BYTES;

  if (size > maxBytes) {
    const sizeMb = (size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      fileSizeBytes: size,
      maxAllowedBytes: maxBytes,
      isMobile,
      error: `File size (${sizeMb} MB) exceeds the maximum in-browser processing limit of ${maxMb} MB${
        isMobile ? " on mobile devices" : ""
      }. Please trim or compress your video before uploading.`,
    };
  }

  const warning =
    size >= LARGE_INPUT_FILE_WARNING_BYTES
      ? `Large video file (${(size / (1024 * 1024)).toFixed(0)} MB). Seeking and GIF conversion may take longer.`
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
 * Detects whether the current environment is running on a mobile browser
 * (iOS Safari, Android Chrome, iPadOS, etc.) with strict memory boundaries.
 */
export function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isTouchMac = navigator.maxTouchPoints > 1 && /Macintosh/.test(ua);
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || isTouchMac;
}

/** Minimum supported dimension for export in pixels */
export const MIN_DIMENSION = 16;

/** Maximum supported dimension (4K UHD) in pixels to protect canvas context allocation */
export const MAX_DIMENSION = 3840;

/** Maximum allowable frame rate for browser client processing */
export const MAX_FPS = 60;

/** Maximum allowable duration in seconds for in-browser client GIF generation */
export const MAX_DURATION_SECONDS = 60;

/**
 * Estimated ratio of compressed GIF size to raw 32-bit RGBA pixel stream.
 * Typical 256-color LZW-compressed GIFs occupy ~15% to 25% of uncompressed RGBA.
 */
export const ESTIMATED_GIF_COMPRESSION_RATIO = 0.2;

/**
 * Multiplier for transient buffer allocations during streaming execution:
 * - Canvas 2D ImageData buffer (4 bytes/px)
 * - Transferred ArrayBuffer in Worker (4 bytes/px)
 * - Worker quantization lookup & index table (~2 bytes/px)
 * - Browser video frame decode caching (~6 bytes/px)
 */
export const TRANSIENT_FRAME_BUFFER_MULTIPLIER = 4;

/**
 * Pure evaluation function that calculates memory requirements and determines
 * if the requested encoding parameters can execute safely within the memory budget.
 *
 * @param options - Video dimensions, duration, FPS, and optional memory ceiling.
 * @returns MemoryBudgetEstimate with safety decision, byte calculations, and clear reasons.
 */
/**
 * Computes an adaptive working-memory budget (in MB) strictly below the 500 MB
 * hard safety ceiling. Uses conservative fallbacks when deviceMemory is unavailable.
 */
export function getAdaptiveMemoryBudget(isMobile = isMobileBrowser()): number {
  if (isMobile) {
    return MOBILE_SAFE_THRESHOLD_MB; // 150 MB
  }
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const deviceMemGb = typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : 4;
  // Scale conservatively on high-RAM desktops while staying well below the 500 MB hard ceiling
  const adaptive = deviceMemGb >= 8 ? 400 : DEFAULT_THRESHOLD_MB;
  return Math.min(adaptive, VIDEO_CONFIG.HARD_MEMORY_CEILING_MB);
}

/**
 * Computes a bounded batch size (in frames) for streaming decode -> encode
 * so transient frame buffers stay within the working-memory budget.
 */
export function computeAdaptiveBatchSize(
  width: number,
  height: number,
  budgetMb: number = getAdaptiveMemoryBudget(),
): number {
  const frameBytes = Math.max(1, Math.round(width) * Math.round(height) * 4);
  const transientBudgetBytes = Math.max(1, budgetMb * 1024 * 1024 * 0.25);
  const rawBatch = Math.floor(transientBudgetBytes / (frameBytes * TRANSIENT_FRAME_BUFFER_MULTIPLIER));
  return Math.max(1, Math.min(16, rawBatch));
}

export function estimateMemoryBudget(options: MemoryBudgetOptions): MemoryBudgetEstimate {
  const threshold = options.thresholdMegabytes ?? DEFAULT_THRESHOLD_MB;

  // 1. Validate custom threshold
  if (!Number.isFinite(threshold) || threshold <= 0) {
    return {
      estimatedPeakBytes: 0,
      estimatedPeakMegabytes: 0,
      estimatedRawBytes: 0,
      estimatedMegabytes: 0,
      estimatedGifBytes: 0,
      totalFrames: 0,
      thresholdMegabytes: threshold,
      isSafe: false,
      code: "INVALID_BUDGET",
      reason: `Configured memory threshold must be a positive finite number (received: ${threshold}).`,
    };
  }

  const { width, height, fps, duration } = options;

  // 2. Validate Dimensions
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < MIN_DIMENSION ||
    height < MIN_DIMENSION ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION
  ) {
    return {
      estimatedPeakBytes: 0,
      estimatedPeakMegabytes: 0,
      estimatedRawBytes: 0,
      estimatedMegabytes: 0,
      estimatedGifBytes: 0,
      totalFrames: 0,
      thresholdMegabytes: threshold,
      isSafe: false,
      code: "INVALID_DIMENSIONS",
      reason: `Video dimensions (${width}x${height}) must be finite numbers between ${MIN_DIMENSION}px and ${MAX_DIMENSION}px.`,
    };
  }

  // 3. Validate Frame Rate and Duration
  if (!Number.isFinite(fps) || fps <= 0 || fps > MAX_FPS) {
    return {
      estimatedPeakBytes: 0,
      estimatedPeakMegabytes: 0,
      estimatedRawBytes: 0,
      estimatedMegabytes: 0,
      estimatedGifBytes: 0,
      totalFrames: 0,
      thresholdMegabytes: threshold,
      isSafe: false,
      code: "INVALID_FRAMES",
      reason: `Frame rate (${fps}) must be a positive number up to ${MAX_FPS} FPS.`,
    };
  }

  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION_SECONDS) {
    return {
      estimatedPeakBytes: 0,
      estimatedPeakMegabytes: 0,
      estimatedRawBytes: 0,
      estimatedMegabytes: 0,
      estimatedGifBytes: 0,
      totalFrames: 0,
      thresholdMegabytes: threshold,
      isSafe: false,
      code: "INVALID_FRAMES",
      reason: `Duration (${duration}s) must be a positive number up to ${MAX_DURATION_SECONDS} seconds.`,
    };
  }

  // 4. Calculate Frame Count and Byte Projections
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const singleFrameBytes = Math.round(width) * Math.round(height) * 4;
  const estimatedRawBytes = singleFrameBytes * totalFrames;
  const estimatedRawMb = Number((estimatedRawBytes / (1024 * 1024)).toFixed(2));

  // Estimated total compressed GIF output size (used for storage quota checks & in-memory fallback)
  const estimatedGifBytes = Math.round(estimatedRawBytes * ESTIMATED_GIF_COMPRESSION_RATIO);

  // Instantaneous transient frame buffers (Canvas + Transferable + Worker lookup + decode cache)
  const peakTransientBytes = singleFrameBytes * TRANSIENT_FRAME_BUFFER_MULTIPLIER;

  // When streaming chunks incrementally to disk-backed storage (OPFS / FSA) and resetting
  // the encoder stream per frame, RAM holds only transient buffers + current frame's encoded chunk.
  const accumulatedOutputInRam = options.streamingToDisk
    ? Math.round(singleFrameBytes * ESTIMATED_GIF_COMPRESSION_RATIO * 2)
    : estimatedGifBytes;

  const estimatedPeakBytes = peakTransientBytes + accumulatedOutputInRam;
  const estimatedPeakMb = Number((estimatedPeakBytes / (1024 * 1024)).toFixed(2));

  // 5. Safety Determination
  const isSafe = estimatedPeakMb <= threshold;

  if (!isSafe) {
    const roundedEst = Math.round(estimatedPeakMb);
    const roundedLimit = Math.round(threshold);
    return {
      estimatedPeakBytes,
      estimatedPeakMegabytes: estimatedPeakMb,
      estimatedRawBytes,
      estimatedMegabytes: estimatedRawMb,
      estimatedGifBytes,
      totalFrames,
      thresholdMegabytes: threshold,
      isSafe: false,
      code: "EXCEEDS_BUDGET",
      reason: `Your video needs more memory than this browser can safely use (converting ${Math.round(width)}×${Math.round(height)} at ${fps} fps for ${Number(duration.toFixed(1))}s). Estimated memory: ${roundedEst} MB | Safe limit: ${roundedLimit} MB. Try reducing the output width, shortening the clip, or lowering the frame rate. Your original video is unchanged.`,
    };
  }

  const warning =
    estimatedPeakMb > threshold * 0.8
      ? `Estimated peak memory (${estimatedPeakMb} MB) is nearing the safe threshold of ${threshold} MB. Processing may slow down on mobile devices.`
      : undefined;

  const result: MemoryBudgetEstimate = {
    estimatedPeakBytes,
    estimatedPeakMegabytes: estimatedPeakMb,
    estimatedRawBytes,
    estimatedMegabytes: estimatedRawMb,
    estimatedGifBytes,
    totalFrames,
    thresholdMegabytes: threshold,
    isSafe: true,
    code: "SAFE",
  };

  if (warning !== undefined) {
    result.warning = warning;
  }

  return result;
}
