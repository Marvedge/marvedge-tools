/**
 * Marvedge Micro-SaaS — Shared Video Core Upload Validation & Platform Limits
 *
 * Single authoritative configuration for client-side video input limits
 * (distinct from working-memory budgets in memory-guard.ts).
 */

import { DEFAULT_THRESHOLD_MB, MOBILE_SAFE_THRESHOLD_MB } from "./memory-guard";

const BYTES_PER_MB = 1024 * 1024;

/**
 * Authoritative video processing limits across desktop and mobile browsers.
 * - Input file-size limits govern the selected/dropped file size.
 * - Working-memory budgets govern in-browser frame/encoding memory ceilings.
 */
export const VIDEO_CONFIG = {
  DESKTOP_MAX_FILE_SIZE_MB: 250,
  MOBILE_MAX_FILE_SIZE_MB: 150,
  DESKTOP_MAX_FILE_SIZE_BYTES: 250 * BYTES_PER_MB,
  MOBILE_MAX_FILE_SIZE_BYTES: 150 * BYTES_PER_MB,
  DESKTOP_MEMORY_BUDGET_MB: DEFAULT_THRESHOLD_MB,
  MOBILE_MEMORY_BUDGET_MB: MOBILE_SAFE_THRESHOLD_MB,
} as const;

const NON_VIDEO_EXT_REGEX =
  /\.(jpe?g|png|gif|webp|svg|bmp|ico|tiff|txt|md|json|csv|pdf|zip|tar|gz|exe|docx?|xlsx?|mp3|wav|ogg|aac|flac)$/i;

const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|mkv|ogv|avi)$/i;

export interface VideoValidationOptions {
  /** Override mobile platform detection (primarily for deterministic testing). */
  isMobile?: boolean;
  /** Override user-agent string for mobile detection. */
  userAgent?: string;
}

export interface VideoValidationResult {
  valid: boolean;
  error?: string;
  isMobile: boolean;
  maxFileSizeMb: number;
  maxFileSizeBytes: number;
}

/**
 * Detects whether the current runtime is a mobile/tablet browser.
 */
export function isMobileDevice(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" && typeof navigator.userAgent === "string"
      ? navigator.userAgent
      : "");

  if (!ua) return false;

  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }

  // Detect iPadOS desktop-mode user agents when touch points are available
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1 &&
    /Macintosh/i.test(ua)
  ) {
    return true;
  }

  return false;
}

export function getMaxVideoFileSizeMb(isMobile = isMobileDevice()): number {
  return isMobile
    ? VIDEO_CONFIG.MOBILE_MAX_FILE_SIZE_MB
    : VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_MB;
}

export function getMaxVideoFileSizeBytes(isMobile = isMobileDevice()): number {
  return isMobile
    ? VIDEO_CONFIG.MOBILE_MAX_FILE_SIZE_BYTES
    : VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_BYTES;
}

/**
 * Validates an uploaded/selected video File or Blob against type, emptiness,
 * and platform-specific size limits (250 MB desktop, 150 MB mobile).
 */
export function validateVideoFile(
  file: File | Blob | null | undefined,
  options?: VideoValidationOptions,
): VideoValidationResult {
  const mobile =
    options?.isMobile !== undefined ? options.isMobile : isMobileDevice(options?.userAgent);
  const maxFileSizeMb = getMaxVideoFileSizeMb(mobile);
  const maxFileSizeBytes = getMaxVideoFileSizeBytes(mobile);

  if (!file || !(file instanceof Blob)) {
    return {
      valid: false,
      error: "Please select a valid video file.",
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: "The selected file is empty (0 bytes). Please choose a valid video file.",
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  const mime = file.type ? file.type.toLowerCase() : "";
  const fileName = "name" in file && typeof file.name === "string" ? file.name.toLowerCase() : "";

  if (mime.startsWith("image/")) {
    return {
      valid: false,
      error: "Unsupported file type: Image files cannot be processed as video. Please select an MP4, MOV, or WebM video.",
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (mime.startsWith("audio/")) {
    return {
      valid: false,
      error: "Unsupported file type: Audio files contain no video track. Please select an MP4, MOV, or WebM video.",
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (mime.startsWith("text/") || mime === "application/json") {
    return {
      valid: false,
      error: "Unsupported file type: Text documents cannot be processed as video. Please select an MP4, MOV, or WebM video.",
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (fileName && NON_VIDEO_EXT_REGEX.test(fileName)) {
    return {
      valid: false,
      error: `Unsupported file format: "${fileName}". Please select an MP4, MOV, or WebM video.`,
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (
    mime &&
    !mime.startsWith("video/") &&
    mime !== "application/octet-stream" &&
    !VIDEO_EXT_REGEX.test(fileName)
  ) {
    return {
      valid: false,
      error: `Unsupported file type: "${mime}". Please select an MP4, MOV, or WebM video.`,
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  if (file.size > maxFileSizeBytes) {
    const actualMb = (file.size / BYTES_PER_MB).toFixed(1);
    const platformLabel = mobile ? "mobile" : "desktop";
    return {
      valid: false,
      error: `Video file is too large (${actualMb} MB). Maximum supported size on ${platformLabel} is ${maxFileSizeMb} MB.`,
      isMobile: mobile,
      maxFileSizeMb,
      maxFileSizeBytes,
    };
  }

  return {
    valid: true,
    isMobile: mobile,
    maxFileSizeMb,
    maxFileSizeBytes,
  };
}
