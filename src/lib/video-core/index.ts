/**
 * Marvedge Micro-SaaS — Shared Video Core Engine
 *
 * Reusable video infrastructure providing file probing, memory budgeting,
 * Web Worker frame quantization, GIF encoding, and seek synchronization.
 */

export type {
  VideoMetadata,
  ProbeOptions,
  EncodingOptions,
  MemoryBudgetOptions,
  MemoryBudgetEstimate,
  WorkerInMessage,
  WorkerOutMessage,
  VideoProcessResult,
  ProgressCallback,
  ProgressInfo,
  ProgressStage,
} from "./types";

// 2. Export Video Probing capabilities
export {
  probeVideo,
  canBrowserDecodeHevc,
  DEFAULT_PROBE_TIMEOUT_MS,
  type FileValidationResult,
} from "./probe";

// 3. Export Universal GIF Encoder and Palette Quantization
export { GIFEncoder, quantize, applyPalette } from "./gifenc";

// 4. Export Memory Guard & Budgeting utilities
export {
  estimateMemoryBudget,
  validateInputFileSize,
  isMobileBrowser,
  DEFAULT_THRESHOLD_MB,
  ORIGINAL_SPEC_THRESHOLD_MB,
  MOBILE_SAFE_THRESHOLD_MB,
  HARD_MEMORY_CEILING_MB,
  getAdaptiveMemoryBudget,
  computeAdaptiveBatchSize,
  MAX_DESKTOP_INPUT_FILE_SIZE_BYTES,
  MAX_MOBILE_INPUT_FILE_SIZE_BYTES,
  LARGE_INPUT_FILE_WARNING_BYTES,
  MIN_DIMENSION,
  MAX_DIMENSION,
  MAX_FPS,
  MAX_DURATION_SECONDS,
} from "./memory-guard";

export {
  seekVideo,
  createVideoWorker,
  SEEK_TIMEOUT_MS,
  encodeVideoToGif,
  type EncodeGifParams,
} from "./controller";
export {
  createOutputStorage,
  isOpfsSupported,
  isFileSystemAccessSupported,
  hasStorageQuotaHeadroom,
  type OutputStorageWriter,
  type OutputStorageMode,
  type OutputStorageOptions,
} from "./output-storage";

export {
  VIDEO_CONFIG,
  isMobileDevice,
  getMaxVideoFileSizeMb,
  getMaxVideoFileSizeBytes,
  validateVideoFile,
  type VideoValidationOptions,
  type VideoValidationResult,
} from "./validation";
