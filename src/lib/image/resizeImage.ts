import JSZip from "jszip";
import { decodeImage } from "./decodeImage";
import {
  DEFAULT_IMAGE_DECODE_LIMITS,
  assertBatchImageUploadLimits,
} from "./uploadLimits";
import { correctImageOrientation } from "./correctImageOrientation";
import { canvasToBlob, type SupportedCanvasOutputType } from "./canvasToBlob";
import { resolveUniqueFilenames } from "./compressImage";
import { fitToTarget } from "@/lib/fit-size";

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropDragMode =
  | "move"
  | "handle-nw"
  | "handle-ne"
  | "handle-se"
  | "handle-sw"
  | "handle-n"
  | "handle-s"
  | "handle-e"
  | "handle-w";

export interface DimensionValidationResult {
  valid: boolean;
  width: number;
  height: number;
  error?: string;
}

export interface DimensionChangeResult {
  valid: boolean;
  width: number;
  height: number;
  error?: string;
}

export const MAX_IMAGE_DIMENSION = 16384;
export const MIN_IMAGE_DIMENSION = 1;
export const INTEGER_DIMENSION_ERROR = "Please enter a whole number greater than or equal to 1.";

export type CropAspectKey = "free" | "1:1" | "4:3" | "16:9" | "3:2" | "35:45";

export const PREDEFINED_CROP_ASPECTS: ReadonlyArray<{
  key: CropAspectKey;
  label: string;
  aspect: number | undefined;
}> = [
  { key: "free", label: "Free", aspect: undefined },
  { key: "1:1", label: "1:1", aspect: 1 },
  { key: "4:3", label: "4:3", aspect: 4 / 3 },
  { key: "16:9", label: "16:9", aspect: 16 / 9 },
  { key: "3:2", label: "3:2", aspect: 3 / 2 },
  { key: "35:45", label: "35:45", aspect: 35 / 45 },
];

function isBlankOrNonNumericInput(value: unknown): boolean {
  if (value === null || value === undefined || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "string" && value.trim() === "") {
    return true;
  }
  return false;
}

function parseStrictWholeNumber(value: unknown): number | null {
  if (isBlankOrNonNumericInput(value)) {
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      return null;
    }
    return value;
  }
  return null;
}

function clampSafeFallbackDimension(n: number, maxDimension: number): number {
  if (!Number.isFinite(n) || Number.isNaN(n)) {
    return MIN_IMAGE_DIMENSION;
  }
  return Math.min(maxDimension, Math.max(MIN_IMAGE_DIMENSION, Math.round(n)));
}

/**
 * Validates width and height to ensure they are positive whole numbers (>= 1)
 * within safe canvas limits without silently rounding or truncating decimals.
 */
export function validateDimensions(
  width: unknown,
  height: unknown,
  maxDimension = MAX_IMAGE_DIMENSION
): DimensionValidationResult {
  const parsedW = parseStrictWholeNumber(width);
  const parsedH = parseStrictWholeNumber(height);

  if (parsedW === null || parsedH === null) {
    return {
      valid: false,
      width: clampSafeFallbackDimension(Number(width), maxDimension),
      height: clampSafeFallbackDimension(Number(height), maxDimension),
      error: INTEGER_DIMENSION_ERROR,
    };
  }

  if (parsedW < MIN_IMAGE_DIMENSION || parsedH < MIN_IMAGE_DIMENSION) {
    return {
      valid: false,
      width: clampSafeFallbackDimension(parsedW, maxDimension),
      height: clampSafeFallbackDimension(parsedH, maxDimension),
      error: INTEGER_DIMENSION_ERROR,
    };
  }

  if (parsedW > maxDimension || parsedH > maxDimension) {
    return {
      valid: false,
      width: Math.min(maxDimension, parsedW),
      height: Math.min(maxDimension, parsedH),
      error: `Dimensions cannot exceed ${maxDimension}px.`,
    };
  }

  return {
    valid: true,
    width: parsedW,
    height: parsedH,
  };
}

/**
 * Recalculates complementary dimension when aspect ratio lock is enabled.
 */
export function calculateAspectRatioDimensions(
  w: number,
  h: number,
  origW: number,
  origH: number,
  lock: boolean,
  changed: "w" | "h"
): { width: number; height: number } {
  const safeW = Number.isFinite(w) ? Math.max(MIN_IMAGE_DIMENSION, Math.round(w)) : MIN_IMAGE_DIMENSION;
  const safeH = Number.isFinite(h) ? Math.max(MIN_IMAGE_DIMENSION, Math.round(h)) : MIN_IMAGE_DIMENSION;

  if (!lock || origW <= 0 || origH <= 0 || !Number.isFinite(origW) || !Number.isFinite(origH)) {
    return { width: safeW, height: safeH };
  }

  const ratio = origW / origH;

  if (changed === "w") {
    const newH = Math.max(MIN_IMAGE_DIMENSION, Math.round(safeW / ratio));
    return { width: safeW, height: newH };
  } else {
    const newW = Math.max(MIN_IMAGE_DIMENSION, Math.round(safeH * ratio));
    return { width: newW, height: safeH };
  }
}

/**
 * Computes and revalidates dimensions after optional aspect-ratio locking.
 * Rejects invalid, empty, negative, non-numeric, or > maxDimension inputs on either axis.
 */
export function resolveDimensionChange(
  rawChanged: unknown,
  otherDim: number | string,
  origW: number,
  origH: number,
  lock: boolean,
  changed: "w" | "h",
  maxDimension = MAX_IMAGE_DIMENSION
): DimensionChangeResult {
  const effectiveOther = lock ? MIN_IMAGE_DIMENSION : otherDim;
  const initialCheck =
    changed === "w"
      ? validateDimensions(rawChanged, effectiveOther, maxDimension)
      : validateDimensions(effectiveOther, rawChanged, maxDimension);

  if (!initialCheck.valid) {
    return {
      valid: false,
      width: initialCheck.width,
      height: initialCheck.height,
      error: initialCheck.error,
    };
  }

  const next = calculateAspectRatioDimensions(
    initialCheck.width,
    initialCheck.height,
    origW,
    origH,
    lock,
    changed
  );

  // Revalidate both dimensions after aspect-ratio calculation
  const revalidated = validateDimensions(next.width, next.height, maxDimension);
  if (!revalidated.valid) {
    return {
      valid: false,
      width: revalidated.width,
      height: revalidated.height,
      error: revalidated.error,
    };
  }

  return {
    valid: true,
    width: revalidated.width,
    height: revalidated.height,
  };
}

function clampRange(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Pure interactive crop rectangle calculator supporting movement and all 8 handles
 * with boundary clamping and optional aspect-ratio locking.
 */
export function computeNextCropRect(
  init: CropRect,
  mode: CropDragMode,
  deltaX: number,
  deltaY: number,
  imgW: number,
  imgH: number,
  aspectRatio?: number
): CropRect {
  if (imgW <= 0 || imgH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const minDim = Math.max(MIN_IMAGE_DIMENSION, Math.min(20, imgW, imgH));
  const hasAspect = typeof aspectRatio === "number" && Number.isFinite(aspectRatio) && aspectRatio > 0;

  if (mode === "move") {
    const x = clampRange(init.x + deltaX, 0, Math.max(0, imgW - init.width));
    const y = clampRange(init.y + deltaY, 0, Math.max(0, imgH - init.height));
    return {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.max(1, Math.min(imgW, Math.round(init.width))),
      height: Math.max(1, Math.min(imgH, Math.round(init.height))),
    };
  }

  const right = Math.min(imgW, init.x + init.width);
  const bottom = Math.min(imgH, init.y + init.height);
  const ratio = hasAspect ? aspectRatio! : 1;

  let newX = init.x;
  let newY = init.y;
  let newW = init.width;
  let newH = init.height;

  switch (mode) {
    case "handle-se": {
      if (hasAspect) {
        const maxW = Math.min(imgW - init.x, (imgH - init.y) * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width + deltaX, minW, maxW);
        newH = newW / ratio;
      } else {
        newW = clampRange(init.width + deltaX, minDim, imgW - init.x);
        newH = clampRange(init.height + deltaY, minDim, imgH - init.y);
      }
      break;
    }
    case "handle-sw": {
      if (hasAspect) {
        const maxW = Math.min(right, (imgH - init.y) * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width - deltaX, minW, maxW);
        newX = right - newW;
        newH = newW / ratio;
      } else {
        newW = clampRange(init.width - deltaX, minDim, right);
        newX = right - newW;
        newH = clampRange(init.height + deltaY, minDim, imgH - init.y);
      }
      break;
    }
    case "handle-ne": {
      if (hasAspect) {
        const maxW = Math.min(imgW - init.x, bottom * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width + deltaX, minW, maxW);
        newH = newW / ratio;
        newY = bottom - newH;
      } else {
        newW = clampRange(init.width + deltaX, minDim, imgW - init.x);
        newH = clampRange(init.height - deltaY, minDim, bottom);
        newY = bottom - newH;
      }
      break;
    }
    case "handle-nw": {
      if (hasAspect) {
        const maxW = Math.min(right, bottom * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width - deltaX, minW, maxW);
        newH = newW / ratio;
        newX = right - newW;
        newY = bottom - newH;
      } else {
        newW = clampRange(init.width - deltaX, minDim, right);
        newX = right - newW;
        newH = clampRange(init.height - deltaY, minDim, bottom);
        newY = bottom - newH;
      }
      break;
    }
    case "handle-e": {
      if (hasAspect) {
        const maxW = Math.min(imgW - init.x, (imgH - init.y) * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width + deltaX, minW, maxW);
        newH = newW / ratio;
      } else {
        newW = clampRange(init.width + deltaX, minDim, imgW - init.x);
      }
      break;
    }
    case "handle-w": {
      if (hasAspect) {
        const maxW = Math.min(right, (imgH - init.y) * ratio);
        const minW = Math.min(maxW, Math.max(minDim, minDim * ratio));
        newW = clampRange(init.width - deltaX, minW, maxW);
        newX = right - newW;
        newH = newW / ratio;
      } else {
        newW = clampRange(init.width - deltaX, minDim, right);
        newX = right - newW;
      }
      break;
    }
    case "handle-s": {
      if (hasAspect) {
        const maxH = Math.min(imgH - init.y, (imgW - init.x) / ratio);
        const minH = Math.min(maxH, Math.max(minDim, minDim / ratio));
        newH = clampRange(init.height + deltaY, minH, maxH);
        newW = newH * ratio;
      } else {
        newH = clampRange(init.height + deltaY, minDim, imgH - init.y);
      }
      break;
    }
    case "handle-n": {
      if (hasAspect) {
        const maxH = Math.min(bottom, (imgW - init.x) / ratio);
        const minH = Math.min(maxH, Math.max(minDim, minDim / ratio));
        newH = clampRange(init.height - deltaY, minH, maxH);
        newY = bottom - newH;
        newW = newH * ratio;
      } else {
        newH = clampRange(init.height - deltaY, minDim, bottom);
        newY = bottom - newH;
      }
      break;
    }
  }

  const finalX = Math.max(0, Math.min(imgW - 1, Math.round(newX)));
  const finalY = Math.max(0, Math.min(imgH - 1, Math.round(newY)));
  let finalW = Math.max(1, Math.min(imgW - finalX, Math.round(newW)));
  let finalH = Math.max(1, Math.min(imgH - finalY, Math.round(newH)));

  if (finalX + finalW > imgW) {
    finalW = Math.max(1, imgW - finalX);
  }
  if (finalY + finalH > imgH) {
    finalH = Math.max(1, imgH - finalY);
  }

  return { x: finalX, y: finalY, width: finalW, height: finalH };
}

/**
 * Creates a centered default crop rectangle within image boundaries,
 * optionally conforming to a target aspect ratio.
 */
export function createDefaultCropRect(
  imgW: number,
  imgH: number,
  targetAspect?: number
): CropRect {
  if (imgW <= 0 || imgH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  if (!targetAspect || targetAspect <= 0) {
    return { x: 0, y: 0, width: imgW, height: imgH };
  }

  const imgAspect = imgW / imgH;
  let cropW: number;
  let cropH: number;

  if (imgAspect > targetAspect) {
    // Image is wider than crop target: height fits, width is cropped
    cropH = imgH;
    cropW = Math.round(cropH * targetAspect);
  } else {
    // Image is taller than crop target: width fits, height is cropped
    cropW = imgW;
    cropH = Math.round(cropW / targetAspect);
  }

  cropW = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, cropW));
  cropH = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, cropH));

  const x = Math.max(0, Math.min(imgW - cropW, Math.round((imgW - cropW) / 2)));
  const y = Math.max(0, Math.min(imgH - cropH, Math.round((imgH - cropH) / 2)));

  return { x, y, width: cropW, height: cropH };
}

/**
 * Clamps a crop rectangle to ensure it stays strictly within the image bounds
 * and retains positive dimensions.
 */
export function clampCropRect(
  crop: CropRect,
  imgW: number,
  imgH: number,
  targetAspect?: number
): CropRect {
  let width = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, Math.round(crop.width)));
  let height = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, Math.round(crop.height)));

  if (targetAspect && targetAspect > 0) {
    // Maintain target aspect ratio while fitting within bounds
    if (width / height > targetAspect) {
      width = Math.round(height * targetAspect);
    } else {
      height = Math.round(width / targetAspect);
    }
    width = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgW, width));
    height = Math.max(MIN_IMAGE_DIMENSION, Math.min(imgH, height));
  }

  let x = Math.round(crop.x);
  let y = Math.round(crop.y);

  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + width > imgW) x = Math.max(0, imgW - width);
  if (y + height > imgH) y = Math.max(0, imgH - height);

  return { x, y, width, height };
}

export interface CropAndResizeOptions {
  fit?: "cover" | "contain" | "stretch";
  backgroundColor?: string | null;
}

/**
 * Renders the cropped portion of the source canvas onto a destination canvas of size targetW x targetH.
 */
export function applyCropAndResize(
  sourceCanvas: HTMLCanvasElement,
  crop: CropRect,
  targetW: number,
  targetH: number,
  options: CropAndResizeOptions = {}
): HTMLCanvasElement {
  const dimCheck = validateDimensions(targetW, targetH);
  if (!dimCheck.valid) {
    throw new Error(dimCheck.error || "Invalid target dimensions.");
  }

  const { fit = "cover", backgroundColor = "#ffffff" } = options;
  const clampedCrop = clampCropRect(crop, sourceCanvas.width, sourceCanvas.height);

  const destCanvas = document.createElement("canvas");
  destCanvas.width = dimCheck.width;
  destCanvas.height = dimCheck.height;

  const ctx = destCanvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to obtain 2D canvas rendering context.");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, destCanvas.width, destCanvas.height);
  }

  if (fit === "stretch") {
    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      0,
      0,
      destCanvas.width,
      destCanvas.height
    );
  } else if (fit === "contain") {
    const scale = Math.min(
      destCanvas.width / clampedCrop.width,
      destCanvas.height / clampedCrop.height
    );
    const drawW = Math.round(clampedCrop.width * scale);
    const drawH = Math.round(clampedCrop.height * scale);
    const drawX = Math.round((destCanvas.width - drawW) / 2);
    const drawY = Math.round((destCanvas.height - drawH) / 2);

    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      drawX,
      drawY,
      drawW,
      drawH
    );
  } else {
    // Default "cover" / exact crop mapping:
    ctx.drawImage(
      sourceCanvas,
      clampedCrop.x,
      clampedCrop.y,
      clampedCrop.width,
      clampedCrop.height,
      0,
      0,
      destCanvas.width,
      destCanvas.height
    );
  }

  return destCanvas;
}

/**
 * Disambiguates duplicate filenames using the shared collision-safe helper
 * (handles exact duplicates, pre-existing "(N)" suffixes, and case differences).
 */
export { resolveUniqueFilenames };

export function baseName(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  return lastDot === -1 ? filename : filename.slice(0, lastDot);
}

export function extFor(format: SupportedCanvasOutputType): string {
  switch (format) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

// -----------------------------------------------------------------------------
// India Document Photo and Signature Specification & Validation
// -----------------------------------------------------------------------------

export type SpecVerificationStatus =
  | "verified"
  | "live-capture"
  | "physical-print-ref"
  | "unverified";

export const INDIA_SPEC_VERIFIED_DATE = "2026-12-01";

export interface IndiaDocumentSpec {
  id: string;
  title: string;
  type: "photo" | "signature" | "thumb";
  width: number;
  height: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  minKb?: number;
  maxKb?: number;
  mm?: string;
  note?: string;
  format?: SupportedCanvasOutputType;
  verificationStatus: SpecVerificationStatus;
  sourceUrl?: string;
  verifiedDate?: string;
}

export const INDIA_DOCUMENT_PRESETS: IndiaDocumentSpec[] = [
  // Official ID & Govt Photos
  {
    id: "in-aadhaar",
    title: "Aadhaar photo (Live capture at centre)",
    type: "photo",
    width: 413,
    height: 531,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "live-capture",
    sourceUrl: "https://uidai.gov.in/en/aadhaar-seva-kendra",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "UIDAI does not support online photo uploads; photos are captured live at an Aadhaar Seva Kendra / Enrolment Centre. 3.5×4.5 cm (413×531 px at 300 DPI) is print reference only.",
  },
  {
    id: "in-pan",
    title: "PAN card photo (Protean Form 49A / DSC)",
    type: "photo",
    width: 197,
    height: 276,
    maxKb: 20,
    mm: "2.5×3.5 cm",
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://tin.tin.proteantech.in/pan/form49Adsc.html",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "2.5×3.5 cm at 200 DPI (197×276 px), ≤ 20 KB, Color JPEG. Browser Canvas exports default 72/96 DPI metadata.",
  },
  {
    id: "in-voter",
    title: "Voter ID / Form 6 (Unverified online pixels)",
    type: "photo",
    width: 413,
    height: 531,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "unverified",
    sourceUrl: "https://voters.eci.gov.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Unverified — exact pixel/KB caps could not be verified from an official ECI spec. 413×531 px is a 300 DPI reference for 3.5×4.5 cm.",
  },
  {
    id: "in-passport",
    title: "Indian passport (35×45 mm print reference)",
    type: "photo",
    width: 413,
    height: 531,
    mm: "35×45 mm",
    format: "image/jpeg",
    verificationStatus: "physical-print-ref",
    sourceUrl: "https://passportindia.gov.in/AppOnlineProject/pdf/GUIDELINES%20FOR%20CAPTURING%20PHOTOGRAPHS%20FOR%20MINORS_v2.1.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Physical 35×45 mm verified; 413×531 px (300 DPI) is print reference. Online upload pixel/KB caps unverified.",
  },
  {
    id: "in-sarathi-photo",
    title: "Driving licence (Sarathi) photo (Unverified)",
    type: "photo",
    width: 420,
    height: 525,
    minKb: 10,
    maxKb: 20,
    mm: "35×45 mm",
    format: "image/jpeg",
    verificationStatus: "unverified",
    sourceUrl: "https://sarathi.parivahan.gov.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Unverified — official Parivahan Sarathi portal pixel/KB limits could not be confirmed directly; check active portal prompt.",
  },
  {
    id: "in-visa",
    title: "Indian visa photo",
    type: "photo",
    width: 600,
    height: 600,
    minWidth: 350,
    maxWidth: 1000,
    minHeight: 350,
    maxHeight: 1000,
    minKb: 10,
    maxKb: 300,
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://indianvisaonline.gov.in/visa/VSS_IMAGE.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Square (350×350 to 1000×1000 px), 10–300 KB, JPEG (regular visa; e-Visa allows up to 1 MB).",
  },

  // Exam Photos
  {
    id: "in-ssc-photo",
    title: "SSC photograph (Live camera capture)",
    type: "photo",
    width: 413,
    height: 531,
    minKb: 20,
    maxKb: 50,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "live-capture",
    sourceUrl: "https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_STENO-LDC_2026.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Current SSC OTR applications capture a live photo via webcam/app. Legacy/scribe instructions cite 3.5×4.5 cm, 20–50 KB JPEG.",
  },
  {
    id: "in-upsc-photo",
    title: "UPSC ORA / OTR photo",
    type: "photo",
    width: 500,
    height: 500,
    minWidth: 350,
    maxWidth: 1000,
    minHeight: 350,
    maxHeight: 1000,
    minKb: 20,
    maxKb: 300,
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "350×350 to 1000×1000 px, 20–300 KB (check active exam notice if capped at 200 KB), JPG/JPEG.",
  },
  {
    id: "in-ibps-photo",
    title: "IBPS / banking photo",
    type: "photo",
    width: 200,
    height: 230,
    minKb: 20,
    maxKb: 50,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://www.ibps.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "200×230 px preferred, 20–50 KB, JPG/JPEG (recent forms also capture live photo).",
  },
  {
    id: "in-gate-photo",
    title: "GATE photo (GOAPS)",
    type: "photo",
    width: 413,
    height: 531,
    minWidth: 200,
    maxWidth: 530,
    minHeight: 260,
    maxHeight: 690,
    minKb: 5,
    maxKb: 600,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://gate2025.iitr.ac.in/photograph-and-signature.html",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "200×260 to 530×690 px (3.5×4.5 cm), 5–600 KB, JPEG/JPG.",
  },
  {
    id: "in-jee-photo",
    title: "NTA JEE / NEET photo (3.5×4.5 cm ref)",
    type: "photo",
    width: 413,
    height: 531,
    minKb: 10,
    maxKb: 200,
    mm: "3.5×4.5 cm",
    format: "image/jpeg",
    verificationStatus: "physical-print-ref",
    sourceUrl: "https://nta.ac.in/Download/Notice/Notice_20250116172121.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "10–200 KB JPG/JPEG verified; 413×531 px is 300 DPI reference for 3.5×4.5 cm (exact pixel dimensions unmandated).",
  },

  // Signatures
  {
    id: "in-pan-sig",
    title: "PAN card signature (Protean Form 49A / DSC)",
    type: "signature",
    width: 354,
    height: 157,
    maxKb: 10,
    mm: "4.5×2.0 cm",
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://tin.tin.proteantech.in/pan/form49Adsc.html",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "4.5×2.0 cm at 200 DPI (354×157 px), ≤ 10 KB, Color JPEG (browser Canvas defaults 72/96 DPI).",
  },
  {
    id: "in-ibps-sig",
    title: "IBPS / banking signature",
    type: "signature",
    width: 140,
    height: 60,
    minKb: 10,
    maxKb: 20,
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://www.ibps.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "140×60 px preferred, 10–20 KB, JPEG (black ink on white paper).",
  },
  {
    id: "in-sarathi-sig",
    title: "Sarathi signature (Unverified)",
    type: "signature",
    width: 256,
    height: 64,
    minKb: 10,
    maxKb: 20,
    format: "image/jpeg",
    verificationStatus: "unverified",
    sourceUrl: "https://sarathi.parivahan.gov.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Unverified — official Parivahan Sarathi signature pixel/KB limits could not be confirmed directly.",
  },
  {
    id: "in-ssc-sig",
    title: "SSC signature (6×2 cm reference)",
    type: "signature",
    width: 709,
    height: 236,
    minKb: 10,
    maxKb: 20,
    mm: "6.0×2.0 cm",
    format: "image/jpeg",
    verificationStatus: "physical-print-ref",
    sourceUrl: "https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_STENO-LDC_2026.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "6.0×2.0 cm, 10–20 KB JPEG verified on ssc.gov.in; 709×236 px is 300 DPI reference.",
  },
  {
    id: "in-upsc-sig",
    title: "UPSC ORA / OTR signature",
    type: "signature",
    width: 500,
    height: 500,
    minWidth: 350,
    maxWidth: 1000,
    minHeight: 350,
    maxHeight: 1000,
    minKb: 20,
    maxKb: 300,
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "350×350 to 1000×1000 px, 20–300 KB (some windows cap at 100 KB), JPG/JPEG.",
  },
  {
    id: "in-gate-sig",
    title: "GATE signature (GOAPS)",
    type: "signature",
    width: 580,
    height: 180,
    minWidth: 250,
    maxWidth: 580,
    minHeight: 80,
    maxHeight: 180,
    minKb: 3,
    maxKb: 300,
    format: "image/jpeg",
    verificationStatus: "verified",
    sourceUrl: "https://gate2025.iitr.ac.in/photograph-and-signature.html",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "250×80 to 580×180 px (aspect ratio 1:2.75 to 1:3.75), 3–300 KB, JPEG/JPG.",
  },
  {
    id: "in-jee-sig",
    title: "NTA JEE / NEET signature (Reference)",
    type: "signature",
    width: 350,
    height: 150,
    minKb: 4,
    maxKb: 30,
    mm: "3.5×1.5 cm",
    format: "image/jpeg",
    verificationStatus: "physical-print-ref",
    sourceUrl: "https://nta.ac.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Physical 3.5×1.5 cm (350×150 px is 100 px/cm ref). NEET cites 4–30 KB; JEE Main cites up to 100 KB — check bulletin.",
  },
  {
    id: "in-rrb-sig",
    title: "RRB signature (Unverified)",
    type: "signature",
    width: 140,
    height: 60,
    minKb: 30,
    maxKb: 49,
    format: "image/jpeg",
    verificationStatus: "unverified",
    sourceUrl: "https://www.rrbapply.gov.in",
    verifiedDate: INDIA_SPEC_VERIFIED_DATE,
    note: "Unverified — official RRB CEN PDF could not be retrieved directly; third-party guides cite ≥140×60 px, 30–49 KB JPEG.",
  },
];

export interface IndiaValidationResult {
  valid: boolean;
  officialComplianceVerified: boolean;
  verificationStatus: SpecVerificationStatus;
  errors: string[];
  warnings: string[];
  info: string;
}

/**
 * Validates a resized image against an Indian document preset using exact byte limits,
 * actual exported dimensions (including target-size optimizer scaling), format requirements,
 * and authoritative verification status.
 */
export function validateIndiaDocument(
  spec: IndiaDocumentSpec,
  actualWidth: number,
  actualHeight: number,
  actualBytes: number,
  format: SupportedCanvasOutputType | string = "image/jpeg"
): IndiaValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Exported output existence check
  if (actualBytes <= 0 || actualWidth <= 0 || actualHeight <= 0) {
    errors.push("Output image has not been generated yet.");
  } else {
    // 2. Actual Exported Dimension Check
    const hasRange =
      spec.minWidth != null &&
      spec.maxWidth != null &&
      spec.minHeight != null &&
      spec.maxHeight != null;

    if (hasRange) {
      if (
        actualWidth < spec.minWidth! ||
        actualWidth > spec.maxWidth! ||
        actualHeight < spec.minHeight! ||
        actualHeight > spec.maxHeight!
      ) {
        errors.push(
          `Dimensions must be between ${spec.minWidth}×${spec.minHeight} px and ${spec.maxWidth}×${spec.maxHeight} px (exported: ${actualWidth}×${actualHeight} px).`
        );
      }
    } else if (actualWidth !== spec.width || actualHeight !== spec.height) {
      errors.push(
        `Dimensions must be exactly ${spec.width}×${spec.height} px (exported: ${actualWidth}×${actualHeight} px).`
      );
    }

    // 3. Exact Byte Boundary File Size Check
    const exactKbDisplay = `${(actualBytes / 1024).toFixed(2)} KB (${actualBytes} bytes)`;
    if (spec.minKb != null && actualBytes < spec.minKb * 1024) {
      errors.push(
        `File size ${exactKbDisplay} is below the minimum requirement of ${spec.minKb} KB (${spec.minKb * 1024} bytes).`
      );
    }
    if (spec.maxKb != null && actualBytes > spec.maxKb * 1024) {
      errors.push(
        `File size ${exactKbDisplay} exceeds the maximum limit of ${spec.maxKb} KB (${spec.maxKb * 1024} bytes).`
      );
    }
  }

  // 4. Format Check (strict error so PNG cannot verify a JPEG-only portal spec)
  const requiredFormat = spec.format ?? "image/jpeg";
  if (format !== requiredFormat) {
    const reqLabel = requiredFormat === "image/jpeg" ? "JPEG" : extFor(requiredFormat).toUpperCase();
    const actualLabel =
      format === "image/jpeg"
        ? "JPEG"
        : format === "image/png"
          ? "PNG"
          : format === "image/webp"
            ? "WebP"
            : String(format).toUpperCase();
    errors.push(`Portal requires ${reqLabel} format (current: ${actualLabel}).`);
  }

  // 5. Verification Status Transparency Warnings
  if (spec.verificationStatus === "live-capture") {
    warnings.push(
      "This portal now uses live camera capture during online registration; offline file checks are reference only."
    );
  } else if (spec.verificationStatus === "unverified") {
    warnings.push(
      "Official portal specification could not be verified directly; confirm exact limits on the target portal."
    );
  } else if (spec.verificationStatus === "physical-print-ref") {
    warnings.push(
      "Official portal defines physical dimensions (cm/mm); pixel dimensions shown are a reference conversion."
    );
  }

  const valid = errors.length === 0;
  const officialComplianceVerified = valid && spec.verificationStatus === "verified";
  const info = `${spec.title}: ${spec.width}×${spec.height} px${spec.minKb != null && spec.maxKb != null
    ? ` · ${spec.minKb}–${spec.maxKb} KB`
    : spec.maxKb != null
      ? ` · ≤ ${spec.maxKb} KB`
      : ""
    }${spec.note ? ` (${spec.note})` : ""}`;

  return {
    valid,
    officialComplianceVerified,
    verificationStatus: spec.verificationStatus,
    errors,
    warnings,
    info,
  };
}

// -----------------------------------------------------------------------------
// Batch Resizing Architecture
// -----------------------------------------------------------------------------

export interface BatchResizeItemInput {
  file: File;
  id?: string;
  customDimensions?: { w: number; h: number };
  crop?: CropRect;
  fit?: "cover" | "contain" | "stretch";
  kb?: number | "";
  format?: SupportedCanvasOutputType;
}

export interface ResizedItem {
  id: string;
  name: string;
  originalName: string;
  originalSize: number;
  resizedSize: number;
  originalWidth: number;
  originalHeight: number;
  resizedWidth: number;
  resizedHeight: number;
  format: SupportedCanvasOutputType;
  blob: Blob;
}

export interface ResizeFailure {
  id: string;
  originalName: string;
  originalSize: number;
  error: string;
}

export type BatchResizeResult = ResizedItem | ResizeFailure;

export function isResizedItem(res: BatchResizeResult): res is ResizedItem {
  return "blob" in res && Boolean(res.blob);
}

/**
 * Resizes a single image file with orientation correction, crop/fit application, and target file size fitting.
 */
export async function resizeSingleImage(
  file: File,
  options: {
    width: number;
    height: number;
    crop?: CropRect;
    fit?: "cover" | "contain" | "stretch";
    kb?: number | "";
    format?: SupportedCanvasOutputType;
    backgroundColor?: string | null;
  },
  id = `res-${Date.now()}`
): Promise<ResizedItem> {
  const { width, height, crop, fit = "cover", kb = "", format = "image/jpeg", backgroundColor = "#ffffff" } = options;

  const validDims = validateDimensions(width, height);
  if (!validDims.valid) {
    throw new Error(validDims.error || "Invalid dimensions.");
  }

  const targetW = validDims.width;
  const targetH = validDims.height;

  const bitmap = await decodeImage(file, DEFAULT_IMAGE_DECODE_LIMITS);
  try {
    const orientedCanvas = correctImageOrientation(bitmap);
    const origW = orientedCanvas.width;
    const origH = orientedCanvas.height;

    const cropRect = crop ?? createDefaultCropRect(origW, origH, targetW / targetH);
    const baseCanvas = applyCropAndResize(orientedCanvas, cropRect, targetW, targetH, {
      fit,
      backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
    });

    let blob: Blob;
    let actualW = targetW;
    let actualH = targetH;

    if (kb && kb > 0) {
      const targetBytes = Math.max(1, Math.round(kb * 1024));
      const cache = new Map<string, { size: number; blob: Blob; width: number; height: number }>();

      const encode = async (q: number, scale: number) => {
        const key = `${q}|${scale}`;
        let cached = cache.get(key);
        if (!cached) {
          const scaledW = Math.max(1, Math.round(targetW * scale));
          const scaledH = Math.max(1, Math.round(targetH * scale));
          const scaledCanvas = applyCropAndResize(orientedCanvas, cropRect, scaledW, scaledH, {
            fit,
            backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
          });
          const encodedBlob = await canvasToBlob(scaledCanvas, {
            type: format,
            quality: q,
            backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
          });
          cached = { size: encodedBlob.size, blob: encodedBlob, width: scaledW, height: scaledH };
          cache.set(key, cached);
        }
        return cached;
      };

      const fitResult = await fitToTarget(encode, targetBytes);
      const fitted = await encode(fitResult.q, fitResult.scale);
      blob = fitted.blob;
      actualW = fitted.width;
      actualH = fitted.height;
    } else {
      blob = await canvasToBlob(baseCanvas, {
        type: format,
        quality: 0.92,
        backgroundColor: format === "image/jpeg" ? backgroundColor || "#ffffff" : null,
      });
    }

    const extension = extFor(format);
    const name = `${baseName(file.name)}-${actualW}x${actualH}.${extension}`;

    return {
      id,
      name,
      originalName: file.name,
      originalSize: file.size,
      resizedSize: blob.size,
      originalWidth: origW,
      originalHeight: origH,
      resizedWidth: actualW,
      resizedHeight: actualH,
      format,
      blob,
    };
  } finally {
    bitmap.close();
  }
}

/**
 * Processes a batch of image files for resizing with independent fault tolerance.
 */
export async function resizeBatch(
  items: Array<File | BatchResizeItemInput>,
  defaultOptions: {
    width: number;
    height: number;
    fit?: "cover" | "contain" | "stretch";
    kb?: number | "";
    format?: SupportedCanvasOutputType;
    backgroundColor?: string | null;
  },
  onProgress?: (completed: number, total: number) => void
): Promise<BatchResizeResult[]> {
  assertBatchImageUploadLimits(
    items.map((entry) => ("file" in entry && entry.file ? entry.file : (entry as File))),
  );

  const results: BatchResizeResult[] = [];
  let completed = 0;

  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    const isInputObj = "file" in entry && Boolean((entry as BatchResizeItemInput).file);
    const file = isInputObj ? entry.file : (entry as File);
    const id = isInputObj && entry.id ? entry.id : `res-item-${i}-${Date.now()}`;

    const itemW = isInputObj && entry.customDimensions ? entry.customDimensions.w : defaultOptions.width;
    const itemH = isInputObj && entry.customDimensions ? entry.customDimensions.h : defaultOptions.height;
    const itemCrop = isInputObj ? entry.crop : undefined;
    const itemFit = isInputObj && entry.fit ? entry.fit : defaultOptions.fit;
    const itemKb = isInputObj && entry.kb !== undefined ? entry.kb : defaultOptions.kb;
    const itemFormat = isInputObj && entry.format ? entry.format : defaultOptions.format;

    try {
      const resized = await resizeSingleImage(
        file,
        {
          width: itemW,
          height: itemH,
          crop: itemCrop,
          fit: itemFit,
          kb: itemKb,
          format: itemFormat,
          backgroundColor: defaultOptions.backgroundColor,
        },
        id
      );
      results.push(resized);
    } catch (err) {
      results.push({
        id,
        originalName: file.name,
        originalSize: file.size,
        error: err instanceof Error ? err.message : "Failed to resize image.",
      });
    }

    completed++;
    onProgress?.(completed, items.length);
  }

  // Disambiguate duplicate output names
  const successItems = results.filter(isResizedItem);
  if (successItems.length > 1) {
    const rawNames = successItems.map((it) => it.name);
    const uniqueNames = resolveUniqueFilenames(rawNames);
    successItems.forEach((it, idx) => {
      it.name = uniqueNames[idx];
    });
  }

  return results;
}

/**
 * Packages all successful resized items into a ZIP archive with unique filenames.
 */
export async function createResizedZipArchive(items: ResizedItem[]): Promise<Blob> {
  if (items.length === 0) {
    throw new Error("No images to archive.");
  }

  const zip = new JSZip();
  const rawNames = items.map((it) => it.name);
  const uniqueNames = resolveUniqueFilenames(rawNames);

  items.forEach((item, idx) => {
    zip.file(uniqueNames[idx], item.blob);
  });

  return await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}
