/**
 * Calibrated client-side output file-size estimators for Marvedge tools.
 * Note: These compute fast pre-conversion estimates from source metadata and active
 * settings (distinct from internal working-memory budgets). Actual output sizes can
 * vary depending on frame entropy, motion, and browser codecs.
 */

export interface OutputEstimate {
  available: boolean;
  estimatedBytes: number | null;
  detail?: string;
  reason?: string;
}

export function formatEstimatedSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export interface Mp4ToGifEstimateInput {
  startSec: number;
  endSec: number;
  sourceWidth?: number | null;
  sourceHeight?: number | null;
  targetWidth: number;
  fps: number;
  colors: number;
}

/**
 * Estimates GIF file size produced by `gifenc` (quantize + applyPalette + LZW).
 * Baseline calibration: ~10% of raw 32-bit RGBA at 128 colors (3.90 MB observed on
 * 480x270 @ 15fps x 5s sample), scaled logarithmically by palette bit-depth + LCT overhead.
 */
export function estimateMp4ToGifSize(input: Mp4ToGifEstimateInput): OutputEstimate {
  const { startSec, endSec, sourceWidth, sourceHeight, targetWidth, fps, colors } = input;
  if (!sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) {
    return {
      available: false,
      estimatedBytes: null,
      reason: "Waiting for video dimensions to load.",
    };
  }
  const duration = endSec - startSec;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || duration <= 0 || startSec < 0) {
    return {
      available: false,
      estimatedBytes: null,
      reason: "Enter a valid start and end range to calculate output size.",
    };
  }
  if (!Number.isFinite(targetWidth) || targetWidth <= 0 || !Number.isFinite(fps) || fps <= 0 || !Number.isFinite(colors) || colors < 2) {
    return {
      available: false,
      estimatedBytes: null,
      reason: "Invalid output settings.",
    };
  }

  const outW = Math.round(targetWidth);
  const outH = Math.max(1, Math.round((sourceHeight / sourceWidth) * outW));
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const rawBytes = outW * outH * 4 * totalFrames;

  // LZW code width & dictionary entropy scale with log2(colors), while larger frame
  // dimensions yield longer scanline runs that LZW compresses more efficiently.
  const bitDepth = Math.max(2, Math.ceil(Math.log2(colors)));
  const colorFactor = bitDepth / 7; // 1.0 at 128 colors
  const baselineArea = 480 * 270;
  const areaScale = Math.min(1.0, Math.max(0.32, Math.pow(baselineArea / (outW * outH), 0.42)));
  const paletteEntries = Math.pow(2, bitDepth);
  const perFrameOverhead = paletteEntries * 3 + 24; // Local color table + headers
  const compressedBytes = rawBytes * 0.10 * colorFactor * areaScale + totalFrames * perFrameOverhead;

  return {
    available: true,
    estimatedBytes: Math.round(compressedBytes),
    detail: `${outW}×${outH} px · ${fps} fps · ${colors} colors · ${totalFrames} frames`,
  };
}

export interface GifCompressorEstimateInput {
  originalBytes?: number | null;
  sourceWidth?: number | null;
  sourceHeight?: number | null;
  scalePct: number;
  skipFrames: number;
  colors: number;
}

/**
 * Estimates compressed GIF output size using non-linear scaling (LZW compression
 * becomes slightly less redundant at smaller dimensions and higher frame skips).
 */
export function estimateGifCompressorSize(input: GifCompressorEstimateInput): OutputEstimate {
  const { originalBytes, sourceWidth, sourceHeight, scalePct, skipFrames, colors } = input;
  if (!originalBytes || originalBytes <= 0 || !sourceWidth || !sourceHeight) {
    return {
      available: false,
      estimatedBytes: null,
      reason: "Waiting for GIF dimensions and file size.",
    };
  }
  const scaleFactor = Math.pow(Math.max(0.1, scalePct / 100), 1.55);
  const frameFactor = Math.pow(1 / Math.max(1, skipFrames), 0.9);
  const bitDepth = Math.max(2, Math.ceil(Math.log2(Math.max(2, colors))));
  const colorFactor = 0.55 + (bitDepth / 8) * 0.45; // 64 colors (~6-bit) -> ~0.89x; 256 -> ~1.0x

  // Account for transparent-delta LZW + palette optimization; never predict >= originalBytes
  const rawEstimate = originalBytes * scaleFactor * frameFactor * colorFactor * 0.85;
  const minFloor = Math.min(originalBytes * 0.15, 16 * 1024);
  const maxCeiling = Math.max(1, Math.floor(originalBytes * 0.92));
  const estimatedBytes = Math.round(Math.min(maxCeiling, Math.max(minFloor, rawEstimate)));

  const outW = Math.max(1, Math.round(sourceWidth * (scalePct / 100)));
  const outH = Math.max(1, Math.round(sourceHeight * (scalePct / 100)));

  return {
    available: true,
    estimatedBytes,
    detail: `${outW}×${outH} px · ${skipFrames === 1 ? "all frames" : `1 in ${skipFrames} frames`} · ${colors} colors`,
  };
}

export interface AspectRatioEstimateInput {
  durationSec?: number | null;
  outWidth: number;
  outHeight: number;
  fillMode: "blur" | "pad" | "gradient" | "crop";
  hasAudio?: boolean;
  /** Default MediaRecorder target video bitrate in VideoAspectRatioChanger (4 Mbps) */
  videoBitrateBps?: number;
}

/**
 * Estimates exported video file size from `recordVideo()`'s 4 Mbps target bitrate,
 * fill style visual complexity (solid color bars and gradients compress more efficiently
 * than blurred backgrounds or full-frame crop), and clip duration.
 */
export function estimateAspectRatioVideoSize(input: AspectRatioEstimateInput): OutputEstimate {
  const {
    durationSec,
    outWidth,
    outHeight,
    fillMode,
    hasAudio = true,
    videoBitrateBps = 4_000_000,
  } = input;

  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
    return {
      available: false,
      estimatedBytes: null,
      reason: "Waiting for video duration metadata.",
    };
  }

  // MediaRecorder VP8/VP9/H.264 VBR typically settles below nominal ceiling for flat bars
  const modeComplexity =
    fillMode === "pad" ? 0.72 : fillMode === "gradient" ? 0.8 : fillMode === "blur" ? 0.9 : 0.94;
  // Normalize pixel density mildly vs 1080x1920 (2.07 MP)
  const mpRatio = Math.min(1.08, Math.max(0.75, (outWidth * outHeight) / 2_073_600));
  const effectiveVideoBps = videoBitrateBps * modeComplexity * mpRatio;
  const audioBps = hasAudio ? 128_000 : 0;
  const estimatedBytes = Math.round(((effectiveVideoBps + audioBps) / 8) * durationSec);

  return {
    available: true,
    estimatedBytes,
    detail: `${outWidth}×${outHeight} px · ${fillMode} · ${durationSec.toFixed(1)}s · ~${(effectiveVideoBps / 1_000_000).toFixed(1)} Mbps target`,
  };
}
