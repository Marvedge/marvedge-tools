import { canvasToBlob, type SupportedCanvasOutputType } from "@/lib/image/canvasToBlob";
import { decodeImage, detectImageMimeType } from "@/lib/image/decodeImage";
import type { SupportedVisionMimeType } from "./types";

export type GuideFormat = "sop" | "tutorial";

export type HotspotPresetColor =
  | "blue"
  | "red"
  | "green"
  | "amber"
  | "purple"
  | "black";
export type HotspotColor = HotspotPresetColor | string;
export type HotspotShape = "circle" | "box" | "arrow" | "beacon";
export type HotspotSize = "sm" | "md" | "lg";
export type LabelPosition = "right" | "bottom" | "top" | "left";
export type LabelTheme = "dark" | "light" | "match";

export interface StepAnnotation {
  x: number; // percentage 0 - 100
  y: number; // percentage 0 - 100
  label?: string;
  color?: HotspotColor;
  shape?: HotspotShape;
  size?: HotspotSize;
  pulse?: boolean;
  labelPosition?: LabelPosition;
  labelTheme?: LabelTheme;
  showStepNumber?: boolean;
}

export interface GuideStep {
  id: string;
  stepNumber: number;
  screenshotIndex?: number;
  screenshotName?: string;
  heading: string;
  instruction: string;
  tip?: string;
  imageUrl?: string;
  annotation?: StepAnnotation;
}

export interface GeneratedGuide {
  format: GuideFormat;
  title: string;
  summary: string;
  prerequisites?: string[];
  steps: GuideStep[];
  verification?: string;
}

export interface PreparedScreenshot {
  id: string;
  url: string;
  mimeType: SupportedVisionMimeType;
  name: string;
  note: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  originalBytes: number;
  compressedBytes: number;
  resized: boolean;
}

export interface ScreenshotPreparationError {
  fileName: string;
  reason: string;
}

export const SCREENSHOT_GUIDE_MAX_COUNT = 10;
export const SCREENSHOT_NOTE_MAX_LENGTH = 200;
export const SCREENSHOT_GUIDE_MAX_EDGE_PX = 1280;
export const SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES = 20 * 1024 * 1024;
export const SCREENSHOT_GUIDE_MAX_PIXELS = 40_000_000;
export const SCREENSHOT_GUIDE_COMPRESS_QUALITY = 0.84;

export const SCREENSHOT_GUIDE_ACCEPTED_MIME_TYPES: readonly SupportedVisionMimeType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

const MIME_ALIASES: Record<string, SupportedVisionMimeType> = {
  "image/png": "image/png",
  "image/x-png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/webp": "image/webp",
};

export const SCREENSHOT_PRIVACY_REMINDER =
  "Privacy notice: Screenshots may contain private or sensitive information (API keys, emails, customer data). Redact sensitive regions before uploading. Marvedge does not persistently store your screenshots—resized frames are sent temporarily over HTTPS only to analyze and generate your guide.";

export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdgePx: number = SCREENSHOT_GUIDE_MAX_EDGE_PX,
): { width: number; height: number; scaled: boolean } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError("Screenshot dimensions must be positive numbers.");
  }
  const maxDim = Math.max(width, height);
  if (maxDim <= maxEdgePx) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      scaled: false,
    };
  }
  const scale = maxEdgePx / maxDim;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  };
}

export function moveScreenshotItem<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export async function validateScreenshotFile(
  file: Blob | File,
): Promise<{ ok: true; mimeType: SupportedVisionMimeType } | { ok: false; reason: string }> {
  const fileName = "name" in file && typeof file.name === "string" ? file.name : "screenshot";
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    return { ok: false, reason: `"${fileName}" is empty.` };
  }
  if (file.size > SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES) {
    return {
      ok: false,
      reason: `"${fileName}" exceeds the 20 MB upload limit per screenshot.`,
    };
  }

  let header: Uint8Array;
  try {
    header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  } catch {
    return { ok: false, reason: `"${fileName}" could not be read.` };
  }

  const detected = detectImageMimeType(header);
  if (detected !== "image/png" && detected !== "image/jpeg" && detected !== "image/webp") {
    return {
      ok: false,
      reason: `"${fileName}" is not a supported PNG, JPG, or WebP screenshot.`,
    };
  }

  const declared = (file.type || "").trim().toLowerCase();
  if (declared) {
    const mapped = MIME_ALIASES[declared];
    if (!mapped || mapped !== detected) {
      return {
        ok: false,
        reason: `"${fileName}" does not match its declared image format.`,
      };
    }
  }

  return { ok: true, mimeType: detected };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read encoded screenshot data."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to encode resized screenshot."));
    reader.readAsDataURL(blob);
  });
}

async function encodeScaledCanvas(
  canvas: HTMLCanvasElement,
  preferredTypes: SupportedCanvasOutputType[],
  quality: number,
): Promise<{ blob: Blob; mimeType: SupportedVisionMimeType }> {
  let lastError: unknown;
  for (const type of preferredTypes) {
    try {
      const blob = await canvasToBlob(canvas, {
        type,
        ...(type === "image/png" ? {} : { quality }),
      });
      return { blob, mimeType: type };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to compress resized screenshot in browser.");
}

/**
 * Validates, decodes with EXIF orientation, resizes to <= 1280px max edge,
 * and compresses a screenshot in the browser BEFORE submission to the AI gateway.
 */
export async function prepareScreenshotUpload(
  file: File | Blob,
  idPrefix = "shot",
): Promise<PreparedScreenshot> {
  const name = "name" in file && typeof file.name === "string" && file.name.trim()
    ? file.name.trim()
    : `${idPrefix}.png`;

  const check = await validateScreenshotFile(file);
  if (!check.ok) {
    throw new Error(check.reason);
  }

  const bitmap = await decodeImage(file, {
    maxFileSizeBytes: SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES,
    maxPixelCount: SCREENSHOT_GUIDE_MAX_PIXELS,
  });

  try {
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const target = computeScaledDimensions(
      originalWidth,
      originalHeight,
      SCREENSHOT_GUIDE_MAX_EDGE_PX,
    );

    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("The browser could not create a 2D canvas context to resize screenshots.");
    }
    ctx.drawImage(bitmap, 0, 0, target.width, target.height);

    const preferredOrder: SupportedCanvasOutputType[] =
      check.mimeType === "image/png"
        ? ["image/webp", "image/jpeg", "image/png"]
        : ["image/webp", "image/jpeg"];

    const encoded = await encodeScaledCanvas(
      canvas,
      preferredOrder,
      SCREENSHOT_GUIDE_COMPRESS_QUALITY,
    );
    const dataUrl = await blobToDataUrl(encoded.blob);

    return {
      id: `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: dataUrl,
      mimeType: encoded.mimeType,
      name,
      note: "",
      width: target.width,
      height: target.height,
      originalWidth,
      originalHeight,
      originalBytes: file.size,
      compressedBytes: encoded.blob.size,
      resized: target.scaled || encoded.blob.size < file.size || encoded.mimeType !== check.mimeType,
    };
  } finally {
    bitmap.close();
  }
}

export function extractDataUriParts(
  url: string,
  fallbackMime: SupportedVisionMimeType = "image/webp",
): { mimeType: SupportedVisionMimeType; base64Data: string } | null {
  const match = url.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const rawMime = match[1]!.toLowerCase();
  const mimeType: SupportedVisionMimeType =
    rawMime === "image/jpg" ? "image/jpeg" : (rawMime as SupportedVisionMimeType);
  return {
    mimeType: mimeType || fallbackMime,
    base64Data: match[2]!.replace(/\s+/g, ""),
  };
}

function clampCoord(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

const DEFAULT_PIN_COLORS: readonly HotspotPresetColor[] = ["blue", "amber", "green", "purple"];

/**
 * Parses vision output JSON and aligns steps strictly 1:1 with the ordered screenshots.
 */
export function parseScreenshotGuideResponse(
  rawText: string,
  orderedShots: ReadonlyArray<{ url: string; name: string; note?: string }>,
  format: GuideFormat,
  fallbackGoal = "",
): GeneratedGuide {
  const cleaned = stripJsonCodeFences(rawText);

  try {
    const parsed = JSON.parse(cleaned) as {
      title?: unknown;
      summary?: unknown;
      prerequisites?: unknown;
      steps?: Array<{
        stepNumber?: unknown;
        screenshotIndex?: unknown;
        heading?: unknown;
        instruction?: unknown;
        actionLabel?: unknown;
        tip?: unknown;
        targetCoordinates?: { x?: unknown; y?: unknown } | null;
      }>;
      verification?: unknown;
    };

    if (parsed && typeof parsed === "object" && Array.isArray(parsed.steps)) {
      const stepsByIndex = new Map<number, (typeof parsed.steps)[number]>();
      parsed.steps.forEach((rawStep, arrayIdx) => {
        const idxCandidate =
          typeof rawStep?.screenshotIndex === "number" && Number.isInteger(rawStep.screenshotIndex)
            ? rawStep.screenshotIndex
            : typeof rawStep?.stepNumber === "number" && Number.isInteger(rawStep.stepNumber)
              ? rawStep.stepNumber
              : arrayIdx + 1;
        if (idxCandidate >= 1 && idxCandidate <= orderedShots.length && !stepsByIndex.has(idxCandidate)) {
          stepsByIndex.set(idxCandidate, rawStep);
        }
      });

      const alignedSteps: GuideStep[] = orderedShots.map((shot, idx) => {
        const seq = idx + 1;
        const rawStep = stepsByIndex.get(seq) ?? parsed.steps?.[idx];
        const heading =
          typeof rawStep?.heading === "string" && rawStep.heading.trim()
            ? rawStep.heading.trim()
            : `Complete action on screenshot ${seq} (verify)`;
        const instruction =
          typeof rawStep?.instruction === "string" && rawStep.instruction.trim()
            ? rawStep.instruction.trim()
            : shot.note?.trim() ||
              `Review ${shot.name} and perform the highlighted action to proceed (verify).`;
        const actionLabel =
          typeof rawStep?.actionLabel === "string" && rawStep.actionLabel.trim()
            ? rawStep.actionLabel.trim().slice(0, 40)
            : `Step ${seq}`;
        const tip =
          typeof rawStep?.tip === "string" && rawStep.tip.trim() ? rawStep.tip.trim() : undefined;

        const x = clampCoord(rawStep?.targetCoordinates?.x, 35 + ((idx * 17) % 45), 3, 97);
        const y = clampCoord(rawStep?.targetCoordinates?.y, 30 + ((idx * 19) % 45), 4, 96);

        return {
          id: `step-${seq}`,
          stepNumber: seq,
          screenshotIndex: seq,
          screenshotName: shot.name,
          heading,
          instruction,
          ...(tip ? { tip } : {}),
          imageUrl: shot.url,
          annotation: {
            x,
            y,
            label: actionLabel,
            color: DEFAULT_PIN_COLORS[idx % DEFAULT_PIN_COLORS.length],
            shape: "circle",
            size: "md",
            labelPosition: "right",
            labelTheme: "dark",
            pulse: true,
            showStepNumber: true,
          },
        };
      });

      const title =
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : fallbackGoal.trim() || "Step-by-Step Workflow Guide";
      const summary =
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : `Follow the ${orderedShots.length} numbered steps below based on your ordered screenshots.`;
      const prerequisites = Array.isArray(parsed.prerequisites)
        ? parsed.prerequisites
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
            .slice(0, 6)
        : [];
      const verification =
        typeof parsed.verification === "string" && parsed.verification.trim()
          ? parsed.verification.trim()
          : undefined;

      return {
        format,
        title,
        summary,
        ...(prerequisites.length > 0 ? { prerequisites } : {}),
        steps: alignedSteps,
        ...(verification ? { verification } : {}),
      };
    }
  } catch {
    // Fall through to legacy text step extraction if a non-JSON string was returned
  }

  const titleMatch = cleaned.match(/Title:\s*(.*)/i);
  const summaryMatch = cleaned.match(/Summary:\s*([\s\S]*?)(?=Steps:|$)/i);
  const stepsRegex = /Step\s*(\d+)[:.]\s*([^\n]+)\s*\n+(?:Instruction:\s*)?([^\n]+)/gi;
  const extracted: Array<{ heading: string; instruction: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = stepsRegex.exec(cleaned)) !== null && extracted.length < orderedShots.length) {
    extracted.push({
      heading: m[2]!.trim(),
      instruction: m[3]!.replace(/^Instruction:\s*/i, "").trim(),
    });
  }

  return {
    format,
    title: titleMatch?.[1]?.trim() || fallbackGoal.trim() || "Step-by-Step Workflow Guide",
    summary:
      summaryMatch?.[1]?.trim() ||
      `Structured ${format.toUpperCase()} instructions mapped across ${orderedShots.length} screenshots.`,
    steps: orderedShots.map((shot, idx) => {
      const seq = idx + 1;
      const item = extracted[idx];
      return {
        id: `step-${seq}`,
        stepNumber: seq,
        screenshotIndex: seq,
        screenshotName: shot.name,
        heading: item?.heading || `Step ${seq}: ${shot.name.replace(/\.[^.]+$/, "")} (verify)`,
        instruction:
          item?.instruction ||
          shot.note?.trim() ||
          `Review screenshot ${seq} and complete the action on screen (verify).`,
        imageUrl: shot.url,
        annotation: {
          x: 50,
          y: 45,
          label: `Step ${seq}`,
          color: DEFAULT_PIN_COLORS[idx % DEFAULT_PIN_COLORS.length],
          shape: "circle",
          size: "md",
          labelPosition: "right",
          labelTheme: "dark",
          pulse: true,
          showStepNumber: true,
        },
      };
    }),
  };
}

const HOTSPOT_EXPORT_HEX: Record<HotspotPresetColor, string> = {
  blue: "#2563EB",
  red: "#EF4444",
  green: "#10B981",
  amber: "#F59E0B",
  purple: "#8B5CF6",
  black: "#18181B",
};

function resolveExportHotspotColorHex(color?: string): string {
  if (color && color in HOTSPOT_EXPORT_HEX) {
    return HOTSPOT_EXPORT_HEX[color as HotspotPresetColor];
  }
  if (color && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color.trim())) {
    return color.trim();
  }
  return HOTSPOT_EXPORT_HEX.blue;
}

function formatStepScreenshotRef(step: GuideStep): string | null {
  const hasIndex = typeof step.screenshotIndex === "number" && Number.isFinite(step.screenshotIndex);
  const cleanName = step.screenshotName?.trim();
  if (hasIndex && cleanName) {
    return `Screenshot ${step.screenshotIndex} (${cleanName})`;
  }
  if (hasIndex) {
    return `Screenshot ${step.screenshotIndex}`;
  }
  if (cleanName) {
    return cleanName;
  }
  if (step.imageUrl) {
    return `Screenshot for Step ${step.stepNumber}`;
  }
  return null;
}

function formatAnnotationDetailsText(ann: StepAnnotation, stepNumber: number): string {
  const label = ann.label?.trim() || `Step ${stepNumber}`;
  const shape = ann.shape || "circle";
  const color = ann.color || "blue";
  const size = ann.size || "md";
  const labelPosition = ann.labelPosition || "right";
  const labelTheme = ann.labelTheme || "dark";
  const pulse = ann.pulse ?? true;
  const showStepNumber = ann.showStepNumber ?? true;
  return `${label} (${ann.x}%, ${ann.y}%) · shape: ${shape}, color: ${color}, size: ${size}, label: ${labelPosition}/${labelTheme}, pulse: ${pulse ? "on" : "off"}, badge: ${showStepNumber ? "numbered" : "dot"}`;
}

/** Formats the generated guide cleanly as SOP Markdown or Tutorial Markdown. */
export function formatGuideAsMarkdown(
  guide: GeneratedGuide,
  format: GuideFormat = guide.format,
): string {
  const lines: string[] = [`# ${guide.title}`, ""];

  if (format === "sop") {
    lines.push("**Format:** Standard Operating Procedure (SOP)", "");
    lines.push("## Purpose", "", guide.summary, "");
    if (guide.prerequisites && guide.prerequisites.length > 0) {
      lines.push("## Prerequisites", "");
      for (const req of guide.prerequisites) {
        lines.push(`- ${req}`);
      }
      lines.push("");
    }
    lines.push("## Procedure Steps", "");
    for (const s of guide.steps) {
      const target = s.annotation?.label ? ` *(Target: ${s.annotation.label})*` : "";
      lines.push(`### ${s.stepNumber}. ${s.heading}${target}`);
      const screenshotRef = formatStepScreenshotRef(s);
      if (screenshotRef) {
        const safeImg = sanitizeExportImageUrl(s.imageUrl);
        lines.push(
          safeImg
            ? `- **Screenshot:** ${screenshotRef}`
            : `- **Screenshot:** ${screenshotRef} *(image unavailable)*`,
        );
      }
      if (s.annotation) {
        lines.push(`- **Hotspot:** ${formatAnnotationDetailsText(s.annotation, s.stepNumber)}`);
      }
      lines.push("", s.instruction);
      if (s.tip) {
        lines.push(`> **SOP Note:** ${s.tip}`);
      }
      lines.push("");
    }
    if (guide.verification) {
      lines.push("## Verification", "", `- [ ] ${guide.verification}`, "");
    }
  } else {
    lines.push("**Format:** Step-by-Step Tutorial", "");
    lines.push("## Overview", "", guide.summary, "");
    if (guide.prerequisites && guide.prerequisites.length > 0) {
      lines.push("## What You Need Before Starting", "");
      for (const req of guide.prerequisites) {
        lines.push(`- ${req}`);
      }
      lines.push("");
    }
    lines.push("## Walkthrough", "");
    for (const s of guide.steps) {
      const target = s.annotation?.label ? ` *(Click/Focus: ${s.annotation.label})*` : "";
      lines.push(`### Step ${s.stepNumber}: ${s.heading}${target}`);
      const screenshotRef = formatStepScreenshotRef(s);
      if (screenshotRef) {
        const safeImg = sanitizeExportImageUrl(s.imageUrl);
        lines.push(
          safeImg
            ? `- **Screenshot:** ${screenshotRef}`
            : `- **Screenshot:** ${screenshotRef} *(image unavailable)*`,
        );
      }
      if (s.annotation) {
        lines.push(`- **Hotspot:** ${formatAnnotationDetailsText(s.annotation, s.stepNumber)}`);
      }
      lines.push("", s.instruction);
      if (s.tip) {
        lines.push(`**Tip:** ${s.tip}`);
      }
      lines.push("");
    }
    if (guide.verification) {
      lines.push("## Wrap-Up & Check", "", guide.verification, "");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeExportImageUrl(url?: string): string | null {
  if (!url) return null;
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(url)) {
    return url;
  }
  if (/^\/samples\/[a-zA-Z0-9._-]+$/.test(url)) {
    return url;
  }
  return null;
}

/** Generates a safe, escaped HTML snippet for clipboard Rich Text copy (Google Docs / Word). */
export function formatGuideAsRichTextHtml(
  guide: GeneratedGuide,
  format: GuideFormat = guide.format,
): string {
  const formatBadge =
    format === "sop" ? "Standard Operating Procedure (SOP)" : "Step-by-Step Tutorial";
  const accentColor = format === "sop" ? "#1e40af" : "#0f766e";

  const prereqHtml =
    guide.prerequisites && guide.prerequisites.length > 0
      ? `<div style="margin: 16px 0;"><h2 style="font-size: 16px; color: ${accentColor};">${
          format === "sop" ? "Prerequisites" : "Before You Start"
        }</h2><ul>${guide.prerequisites
          .map((p) => `<li>${escapeHtml(p)}</li>`)
          .join("")}</ul></div>`
      : "";

  const verificationHtml = guide.verification
    ? `<div style="margin-top: 20px; padding: 12px; background: #f8fafc; border-left: 4px solid ${accentColor};"><strong>${
        format === "sop" ? "Verification:" : "Wrap-Up Check:"
      }</strong> ${escapeHtml(guide.verification)}</div>`
    : "";

  return `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e1e1e;">
  <p style="font-size: 12px; font-weight: bold; text-transform: uppercase; color: ${accentColor}; margin: 0 0 4px 0;">${escapeHtml(formatBadge)}</p>
  <h1 style="color: #0f172a; font-size: 24px; border-bottom: 2px solid ${accentColor}; padding-bottom: 8px; margin-top: 0;">${escapeHtml(guide.title)}</h1>
  <p style="font-size: 15px; color: #475569; background: #f8fafc; padding: 10px; border-left: 4px solid ${accentColor};">${escapeHtml(guide.summary)}</p>
  ${prereqHtml}
  ${guide.steps
    .map((s) => {
      const screenshotRef = formatStepScreenshotRef(s);
      const safeImg = sanitizeExportImageUrl(s.imageUrl);
      const hotspotDetail = s.annotation
        ? formatAnnotationDetailsText(s.annotation, s.stepNumber)
        : null;
      return `
    <div style="margin-top: 20px; margin-bottom: 16px;">
      <h2 style="color: ${accentColor}; font-size: 18px;">${
        format === "sop" ? `${s.stepNumber}.` : `Step ${s.stepNumber}:`
      } ${escapeHtml(s.heading)}</h2>
      ${
        screenshotRef
          ? `<p style="font-size: 12px; color: #475569; margin: 4px 0;"><strong>Screenshot:</strong> ${escapeHtml(screenshotRef)}${safeImg ? "" : " (image unavailable)"}</p>`
          : ""
      }
      <p style="font-size: 14px; color: #334155;">${escapeHtml(s.instruction)}</p>
      ${
        s.annotation
          ? `<div style="margin-top: 6px;"><span style="font-size: 12px; font-weight: bold; color: ${accentColor}; background: #eff6ff; display: inline-block; padding: 3px 8px; border-radius: 4px; border: 1px solid #bfdbfe;">Target: ${escapeHtml(hotspotDetail ?? "")}</span></div>`
          : ""
      }
      ${
        s.tip
          ? `<p style="font-size: 13px; color: #475569; margin-top: 6px;"><em>${
              format === "sop" ? "Note:" : "Tip:"
            } ${escapeHtml(s.tip)}</em></p>`
          : ""
      }
    </div>`;
    })
    .join("")}
  ${verificationHtml}
</div>`;
}

/** Generates a complete escaped standalone HTML document for SOP or Tutorial download. */
export function formatGuideAsHtml(
  guide: GeneratedGuide,
  format: GuideFormat = guide.format,
): string {
  const isSop = format === "sop";
  const formatLabel = isSop ? "Standard Operating Procedure (SOP)" : "Step-by-Step Tutorial";
  const accentColor = isSop ? "#2563eb" : "#0f766e";

  const prereqHtml =
    guide.prerequisites && guide.prerequisites.length > 0
      ? `<section class="meta-box"><h2>${
          isSop ? "Prerequisites" : "Before You Start"
        }</h2><ul>${guide.prerequisites
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join("")}</ul></section>`
      : "";

  const verificationHtml = guide.verification
    ? `<section class="verification"><strong>${
        isSop ? "SOP Verification Check:" : "Tutorial Wrap-Up:"
      }</strong> ${escapeHtml(guide.verification)}</section>`
    : "";

  const stepsHtml = guide.steps
    .map((s) => {
      const safeImg = sanitizeExportImageUrl(s.imageUrl);
      const screenshotRef = formatStepScreenshotRef(s);
      const ann = s.annotation;
      const targetBadge = ann?.label
        ? `<span class="target-badge">Target: ${escapeHtml(ann.label)}</span>`
        : "";
      const tipHtml = s.tip
        ? `<p class="step-tip"><strong>${isSop ? "Note:" : "Tip:"}</strong> ${escapeHtml(s.tip)}</p>`
        : "";

      let hotspotOverlayHtml = "";
      let hotspotMetaHtml = "";
      if (ann) {
        const hex = resolveExportHotspotColorHex(ann.color);
        const shape = ann.shape || "circle";
        const size = ann.size || "md";
        const pos = ann.labelPosition || "right";
        const theme = ann.labelTheme || "dark";
        const pulse = ann.pulse ?? true;
        const showNum = ann.showStepNumber ?? true;
        const pinLabel = ann.label?.trim() ? escapeHtml(ann.label.trim()) : "";

        const markerContent =
          shape === "arrow"
            ? "&#8599;"
            : showNum
              ? String(s.stepNumber)
              : "&bull;";

        const flexDir =
          pos === "left"
            ? "row-reverse"
            : pos === "top"
              ? "column-reverse"
              : pos === "bottom"
                ? "column"
                : "row";

        const labelStyle =
          theme === "light"
            ? "background: rgba(255,255,255,0.96); color: #111827; border: 1px solid #d6ccb5;"
            : theme === "match"
              ? `background: ${hex}; color: #ffffff; border: 1px solid rgba(255,255,255,0.35);`
              : "background: rgba(0,0,0,0.9); color: #ffffff; border: 1px solid rgba(255,255,255,0.2);";

        const markerHtml =
          shape === "box"
            ? `<span class="hotspot-box hotspot-size-${size}" style="border-color: ${hex}; background: ${hex}22;"><span class="hotspot-pin hotspot-pin-corner" style="background: ${hex};">${markerContent}</span></span>`
            : `<span class="hotspot-pin hotspot-size-${size}${pulse ? " hotspot-pulse" : ""}" style="background: ${hex};">${markerContent}</span>`;

        hotspotOverlayHtml = `<div class="hotspot-anchor" data-hotspot-x="${ann.x}" data-hotspot-y="${ann.y}" data-hotspot-shape="${escapeHtml(shape)}" data-hotspot-color="${escapeHtml(hex)}" style="left: ${ann.x}%; top: ${ann.y}%; flex-direction: ${flexDir};">${markerHtml}${
          pinLabel
            ? `<span class="hotspot-label" style="${labelStyle}">${pinLabel}</span>`
            : ""
        }</div>`;

        hotspotMetaHtml = `<p class="hotspot-meta"><strong>Hotspot:</strong> ${escapeHtml(formatAnnotationDetailsText(ann, s.stepNumber))}</p>`;
      }

      const screenshotBlock = safeImg
        ? `<div class="screenshot-frame"><img src="${safeImg}" alt="Step ${s.stepNumber}: ${escapeHtml(s.heading)}">${hotspotOverlayHtml}</div>`
        : screenshotRef
          ? `<p class="screenshot-missing">${escapeHtml(screenshotRef)} (image unavailable)</p>`
          : "";

      return `
  <article class="step" data-step="${s.stepNumber}"${
    typeof s.screenshotIndex === "number" ? ` data-screenshot-index="${s.screenshotIndex}"` : ""
  }>
    <div class="step-header">
      <div class="step-badge">${s.stepNumber}</div>
      <h2 class="step-title">${escapeHtml(s.heading)}</h2>
      ${targetBadge}
    </div>
    ${screenshotRef ? `<p class="screenshot-ref">${escapeHtml(screenshotRef)}</p>` : ""}
    <p class="step-instruction">${escapeHtml(s.instruction)}</p>
    ${tipHtml}
    ${hotspotMetaHtml}
    ${screenshotBlock}
  </article>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(guide.title)} — ${escapeHtml(formatLabel)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; max-width: 820px; margin: 40px auto; padding: 0 20px; color: #111827; background: #ffffff; }
    .format-pill { display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: ${accentColor}; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 9999px; padding: 4px 10px; margin-bottom: 10px; }
    h1 { font-size: 28px; margin: 0 0 10px 0; color: #0f172a; }
    .summary { font-size: 16px; color: #374151; margin: 0 0 28px 0; border-left: 3px solid ${accentColor}; padding-left: 12px; }
    .meta-box { margin-bottom: 24px; padding: 16px; border: 1px solid #e5e7eb; border-radius: 12px; background: #f8fafc; }
    .meta-box h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.04em; margin: 0 0 8px 0; color: #0f172a; }
    .meta-box ul { margin: 0; padding-left: 18px; }
    .step { margin-bottom: 32px; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; }
    .step-header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
    .step-badge { background: ${accentColor}; color: #fff; width: 26px; height: 26px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; flex-shrink: 0; }
    .step-title { font-size: 18px; font-weight: 700; margin: 0; }
    .target-badge { font-size: 12px; font-weight: 600; color: ${accentColor}; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 2px 8px; }
    .screenshot-ref, .hotspot-meta { font-size: 12px; color: #4b5563; margin: 0 0 8px 0; }
    .screenshot-missing { font-size: 12px; color: #6b7280; background: #f9fafb; border: 1px dashed #d1d5db; border-radius: 8px; padding: 10px 12px; margin: 8px 0 0 0; }
    .step-instruction { font-size: 15px; color: #374151; margin: 0 0 12px 0; }
    .step-tip { font-size: 13px; color: #4b5563; background: #f9fafb; border-left: 3px solid #d1d5db; padding: 6px 10px; margin: 0 0 14px 0; }
    .screenshot-frame { position: relative; display: inline-block; max-width: 100%; }
    .screenshot-frame img { max-width: 100%; height: auto; display: block; border-radius: 8px; border: 1px solid #d1d5db; }
    .hotspot-anchor { position: absolute; transform: translate(-50%, -50%); display: flex; align-items: center; gap: 6px; z-index: 2; pointer-events: none; max-width: 90%; }
    .hotspot-pin { display: inline-flex; align-items: center; justify-content: center; border-radius: 9999px; border: 2px solid #ffffff; color: #ffffff; font-weight: 800; box-shadow: 0 2px 8px rgba(0,0,0,0.35); flex-shrink: 0; }
    .hotspot-pin.hotspot-size-sm { width: 22px; height: 22px; font-size: 11px; }
    .hotspot-pin.hotspot-size-md { width: 28px; height: 28px; font-size: 12px; }
    .hotspot-pin.hotspot-size-lg { width: 34px; height: 34px; font-size: 14px; }
    .hotspot-box { position: relative; display: inline-flex; align-items: center; justify-content: center; border: 2px dashed; border-radius: 10px; flex-shrink: 0; max-width: 45vw; }
    .hotspot-box.hotspot-size-sm { width: 96px; height: 40px; }
    .hotspot-box.hotspot-size-md { width: 128px; height: 48px; }
    .hotspot-box.hotspot-size-lg { width: 160px; height: 64px; }
    .hotspot-pin-corner { position: absolute; top: -10px; left: -10px; width: 22px; height: 22px; font-size: 11px; }
    .hotspot-pulse { box-shadow: 0 0 0 4px rgba(255,255,255,0.45), 0 2px 8px rgba(0,0,0,0.35); }
    .hotspot-label { border-radius: 6px; padding: 2px 8px; font-size: 11px; font-weight: 700; white-space: nowrap; max-width: 40vw; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 2px 6px rgba(0,0,0,0.25); }
    .verification { margin-top: 24px; padding: 14px 16px; border-radius: 12px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 14px; }
  </style>
</head>
<body data-guide-format="${escapeHtml(format)}">
  <span class="format-pill">${escapeHtml(formatLabel)}</span>
  <h1>${escapeHtml(guide.title)}</h1>
  <p class="summary">${escapeHtml(guide.summary)}</p>
  ${prereqHtml}
  ${stepsHtml}
  ${verificationHtml}
</body>
</html>`;
}
