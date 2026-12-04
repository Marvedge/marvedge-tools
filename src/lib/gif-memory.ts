import {
  DEFAULT_THRESHOLD_MB,
  MOBILE_SAFE_THRESHOLD_MB,
  isMobileBrowser,
} from "./video-core/memory-guard";

export const GIF_MAX_FILE_SIZE_MB = 100;
export const GIF_MAX_FILE_SIZE_BYTES = GIF_MAX_FILE_SIZE_MB * 1024 * 1024;

export interface GifFileValidationResult {
  valid: boolean;
  error: string | null;
}

export function validateGifFile(
  file: Pick<File, "size" | "type" | "name">,
): GifFileValidationResult {
  if (file.size === 0) {
    return {
      valid: false,
      error: "The selected file is empty (0 bytes). Please upload a valid animated GIF.",
    };
  }
  if (file.type && file.type !== "image/gif" && !file.name.toLowerCase().endsWith(".gif")) {
    return {
      valid: false,
      error: "Unsupported format. Please select an animated .gif file.",
    };
  }
  if (file.size > GIF_MAX_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      valid: false,
      error: `This GIF is ${sizeMb} MB. The current upload limit is ${GIF_MAX_FILE_SIZE_MB} MB.`,
    };
  }
  return { valid: true, error: null };
}

export interface GifMemoryEstimateInput {
  fileSizeBytes: number;
  width: number;
  height: number;
  frameCount: number;
  /** Largest single frame patch pixel count (width * height); defaults to width * height */
  maxFramePixels?: number;
  /** Whether any frame uses disposalType === 3 (restore to previous), requiring a full-size snapshot */
  hasDisposal3?: boolean;
  /** Output scale percentage (20..100) */
  scale: number;
  /** Keep 1 in every `skip` frames (1..4) */
  skip: number;
  /** Output palette colors (16..256) */
  colors: number;
  /** Override mobile detection for deterministic testing */
  isMobile?: boolean;
}

export interface GifMemoryEstimate {
  outputWidth: number;
  outputHeight: number;
  keptFrames: number;
  compressedInputBytes: number;
  decodedSourceBytes: number;
  resizedOutputBytes: number;
  intermediateWorkingBytes: number;
  encoderBytes: number;
  estimatedPeakBytes: number;
  estimatedPeakMb: number;
  safeLimitMb: number;
  exceedsBudget: boolean;
}

export function getGifEncoderBytesPerPixel(colors: number): number {
  if (colors <= 16) return 0.12;
  if (colors <= 64) return 0.18;
  return 0.25;
}

/**
 * Estimates peak working memory for streaming frame-by-frame GIF compression.
 * Only one source frame patch is decoded at a time (`decompressFrame`), resized
 * immediately onto the output canvas, and released before the next frame.
 */
export function estimateGifProcessingMemory(
  input: GifMemoryEstimateInput,
): GifMemoryEstimate {
  const W = Math.max(1, input.width);
  const H = Math.max(1, input.height);
  const frameCount = Math.max(1, input.frameCount);
  const skip = Math.max(1, input.skip);
  const scale = Math.max(1, Math.min(100, input.scale));

  const outputWidth = Math.max(1, Math.round((W * scale) / 100));
  const outputHeight = Math.max(1, Math.round((H * scale) / 100));
  const keptFrames = Math.max(1, Math.ceil(frameCount / skip));

  const maxFramePixels = Math.max(1, Math.min(W * H, input.maxFramePixels ?? W * H));

  // 1. Compressed GIF ArrayBuffer retained while gifuct-js slices LZW blocks per frame
  const compressedInputBytes = Math.max(0, input.fileSizeBytes);

  // 2. Peak decoded source memory: 1 active decompressed RGBA patch + full compositing canvas (+ disposal=3 snapshot if used)
  const decodedSourceBytes =
    maxFramePixels * 4 + W * H * 4 * (input.hasDisposal3 ? 2 : 1);

  // 3. Resized output canvas
  const resizedOutputBytes = outputWidth * outputHeight * 4;

  // 4. Intermediate working buffers: patch canvas + output ImageData + delta RGB buffer (3B/px) + palette index (1B/px)
  const intermediateWorkingBytes = maxFramePixels * 4 + outputWidth * outputHeight * 8;

  // 5. GIFEncoder accumulated LZW output bytes across kept frames
  const encoderBytes = Math.round(
    outputWidth * outputHeight * keptFrames * getGifEncoderBytesPerPixel(input.colors),
  );

  const estimatedPeakBytes =
    compressedInputBytes +
    decodedSourceBytes +
    resizedOutputBytes +
    intermediateWorkingBytes +
    encoderBytes;

  const estimatedPeakMb = Math.round(estimatedPeakBytes / (1024 * 1024));
  const mobile = input.isMobile ?? isMobileBrowser();
  const safeLimitMb = mobile ? MOBILE_SAFE_THRESHOLD_MB : DEFAULT_THRESHOLD_MB;

  return {
    outputWidth,
    outputHeight,
    keptFrames,
    compressedInputBytes,
    decodedSourceBytes,
    resizedOutputBytes,
    intermediateWorkingBytes,
    encoderBytes,
    estimatedPeakBytes,
    estimatedPeakMb,
    safeLimitMb,
    exceedsBudget: estimatedPeakMb > safeLimitMb,
  };
}
