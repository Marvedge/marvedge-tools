import { z } from "zod";
import { AiGatewayError } from "./errors";
import type { SupportedVisionMimeType, VisionImageInput } from "./types";

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const ALNUM_CHAR_RE = /[\p{L}\p{N}]/gu;

function hasLoneSurrogates(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function countAlnumChars(value: string): number {
  return value.match(ALNUM_CHAR_RE)?.length ?? 0;
}

export function hasControlOrMalformedChars(value: string): boolean {
  return CONTROL_CHARS_RE.test(value) || hasLoneSurrogates(value);
}
import {
  REPURPOSER_MAX_SOURCE_CHARS,
  REPURPOSER_MIN_ALNUM_CHARS,
  REPURPOSER_MIN_SOURCE_CHARS,
} from "./repurposer";

export const MAX_TEXT_INPUT_CHARS = 40_000;
export const MIN_TEXT_INPUT_CHARS = 3;

/**
 * 24 MB binary limit (24 * 1024 * 1024 = 25,165,824 bytes).
 * Base64 overhead is ~4/3x (~33,554,432 chars, allow small whitespace headroom before strict byte check).
 */
export const MAX_AUDIO_FILE_BYTES = 24 * 1024 * 1024;
export const MAX_AUDIO_BASE64_CHARS = Math.ceil(MAX_AUDIO_FILE_BYTES / 3) * 4 + 1024;

export const MAX_SPEECH_TEXT_CHARS = 4_000;

export const SUPPORTED_VISION_TOOLS = [
  "screenshot-to-guide",
  "product-description-generator",
] as const;
export const MAX_VISION_IMAGES = 10;
export const MAX_VISION_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_VISION_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_VISION_IMAGE_BASE64_CHARS =
  Math.ceil(MAX_VISION_IMAGE_BYTES / 3) * 4 + 1024;
export const ALLOWED_VISION_MIME_TYPES: readonly SupportedVisionMimeType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const SUPPORTED_TEXT_TOOLS = [
  "youtube-title-generator",
  "content-repurposer",
  "video-summarizer",
  "product-description-generator",
  "demo-script-generator",
  "video-clips-studio",
] as const;

export const ALLOWED_SPEECH_VOICES = [
  "Kore",
  "Puck",
  "Charon",
  "Fenrir",
  "Aoede",
  "Zephyr",
  "alloy",
  "echo",
  "fable",
  "onyx",
  "nova",
  "shimmer",
] as const;

export const ALLOWED_MEDIA_MIME_TYPES = [
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/flac",
  "audio/aac",
  "audio/mp4",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

export type SupportedMediaMimeType = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];

const MIME_ALIASES: Record<string, SupportedMediaMimeType> = {
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-mpeg": "audio/mpeg",
  "audio/wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/ogg": "audio/ogg",
  "application/ogg": "audio/ogg",
  "audio/flac": "audio/flac",
  "audio/x-flac": "audio/flac",
  "audio/aac": "audio/aac",
  "audio/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/webm": "audio/webm",
  "video/mp4": "video/mp4",
  "video/webm": "video/webm",
  "video/quicktime": "video/quicktime",
};

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

function extractWrappedTextPayload(tool: string, input: string): string | null {
  if (
    tool === "youtube-title-generator" &&
    /^(?:Format|Input Type|Target Keyword|Tone):/i.test(input)
  ) {
    const match = input.match(/(?:^|\n)(?:Video Topic or Transcript|Video Topic & Rough Notes):\s*([\s\S]*)$/i);
    return match ? (match[1] ?? "").trim() : null;
  }
  if (tool === "content-repurposer" && /^Desired Voice\/Tone:/i.test(input)) {
    const match = input.match(/(?:^|\n)Source Content to Repurpose:\s*([\s\S]*)$/i);
    return match ? (match[1] ?? "").trim() : null;
  }
  if (tool === "video-summarizer" && /^Mode:\s*(?:single-pass|chunk-map|reduce)/i.test(input)) {
    const match = input.match(
      /(?:^|\n)(?:Transcript|Transcript Chunk|Ordered Chunk Summaries \(JSON\)):\s*([\s\S]*)$/i,
    );
    return match ? (match[1] ?? "").trim() : null;
  }
  return null;
}

const textRequestSchema = z.object({
  tool: z.enum(SUPPORTED_TEXT_TOOLS),
  input: z
    .string()
    .trim()
    .min(MIN_TEXT_INPUT_CHARS, `Input must be at least ${MIN_TEXT_INPUT_CHARS} characters.`)
    .max(MAX_TEXT_INPUT_CHARS, `Input exceeds ${MAX_TEXT_INPUT_CHARS.toLocaleString()} characters.`),
  systemPrompt: z
    .string()
    .trim()
    .min(1, "System prompt cannot be empty.")
    .max(20_000, "System prompt exceeds 20,000 characters.")
    .optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  maxTokens: z.number().int().min(64).max(4096).optional(),
  botToken: z.string().max(4096).optional(),
  honeypot: z.string().max(200).optional(),
});

const speechRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Speech text cannot be empty.")
    .max(MAX_SPEECH_TEXT_CHARS, `Speech text cannot exceed ${MAX_SPEECH_TEXT_CHARS} characters.`),
  voice: z.enum(ALLOWED_SPEECH_VOICES).default("Kore"),
  format: z.enum(["wav", "mp3"]).default("wav"),
  botToken: z.string().max(4096).optional(),
  honeypot: z.string().max(200).optional(),
});

const transcriptionMetaSchema = z.object({
  audio: z.string().min(1, "Audio payload is missing."),
  mime: z.string().max(120).optional().default(""),
  name: z.string().max(255).optional().default("audio"),
  botToken: z.string().max(4096).optional(),
  honeypot: z.string().max(200).optional(),
});

export interface ValidatedTextInput {
  tool: (typeof SUPPORTED_TEXT_TOOLS)[number];
  input: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  botToken?: string;
  honeypot?: string;
}

export interface ValidatedTranscriptionInput {
  audioBytes: Uint8Array;
  base64Audio: string;
  mimeType: SupportedMediaMimeType;
  filename: string;
  botToken?: string;
  honeypot?: string;
}

export interface ValidatedSpeechInput {
  text: string;
  voice: (typeof ALLOWED_SPEECH_VOICES)[number];
  format: "wav" | "mp3";
  botToken?: string;
  honeypot?: string;
}

export function validateTextRequest(raw: unknown): ValidatedTextInput {
  const parsed = textRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isTooBig = issue?.code === "too_big";
    throw new AiGatewayError(
      isTooBig ? "payload_too_large" : "validation_error",
      issue?.message || "Invalid text generation request.",
    );
  }

  const normalizedInput = parsed.data.input;
  if (
    hasControlOrMalformedChars(normalizedInput) ||
    (parsed.data.systemPrompt && hasControlOrMalformedChars(parsed.data.systemPrompt))
  ) {
    throw new AiGatewayError(
      "validation_error",
      "Input contains unsupported control or malformed characters.",
    );
  }

  const wrappedInner = extractWrappedTextPayload(parsed.data.tool, normalizedInput);
  const meaningfulTarget = wrappedInner ?? normalizedInput;
  if (
    meaningfulTarget.length < MIN_TEXT_INPUT_CHARS ||
    countAlnumChars(meaningfulTarget) < MIN_TEXT_INPUT_CHARS
  ) {
    throw new AiGatewayError(
      "validation_error",
      `Input must include at least ${MIN_TEXT_INPUT_CHARS} meaningful characters.`,
    );
  }

  if (parsed.data.tool === "content-repurposer") {
    if (
      meaningfulTarget.length < REPURPOSER_MIN_SOURCE_CHARS ||
      countAlnumChars(meaningfulTarget) < REPURPOSER_MIN_ALNUM_CHARS
    ) {
      throw new AiGatewayError(
        "validation_error",
        `Source content must include at least ${REPURPOSER_MIN_SOURCE_CHARS} meaningful characters.`,
      );
    }
    if (meaningfulTarget.length > REPURPOSER_MAX_SOURCE_CHARS) {
      throw new AiGatewayError(
        "payload_too_large",
        `Source content exceeds ${REPURPOSER_MAX_SOURCE_CHARS.toLocaleString()} characters.`,
      );
    }
  }

  return parsed.data;
}

export function validateSpeechRequest(raw: unknown): ValidatedSpeechInput {
  const parsed = speechRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isTooBig = issue?.code === "too_big";
    throw new AiGatewayError(
      isTooBig ? "payload_too_large" : "validation_error",
      issue?.message || "Invalid speech generation request.",
    );
  }
  return parsed.data;
}

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + len));
}

function isIsoBaseMediaImageBrand(brand: string): boolean {
  return brand === "avif" || brand === "avis" || brand === "heic" || brand === "heix" || brand === "mif1";
}

/**
 * Sniffs actual binary magic bytes for supported audio/video formats.
 * Rejects images, documents, executables, and unknown formats regardless of filename/MIME.
 */
export function detectMediaMimeType(
  bytes: Uint8Array,
  declaredMime?: string,
): SupportedMediaMimeType | null {
  if (bytes.length < 4) return null;

  // 1. WAV: RIFF....WAVE
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") {
    return "audio/wav";
  }

  // 2. OGG: OggS
  if (ascii(bytes, 0, 4) === "OggS") {
    return "audio/ogg";
  }

  // 3. FLAC: fLaC
  if (ascii(bytes, 0, 4) === "fLaC") {
    return "audio/flac";
  }

  // 4. WebM / Matroska: 0x1A 0x45 0xDF 0xA3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const normalizedDeclared = declaredMime ? MIME_ALIASES[declaredMime.toLowerCase().trim()] : undefined;
    return normalizedDeclared === "audio/webm" ? "audio/webm" : "video/webm";
  }

  // 5. MP3: ID3v2 header ("ID3") or MPEG frame sync
  if (ascii(bytes, 0, 3) === "ID3") {
    return "audio/mpeg";
  }
  if (bytes[0] === 0xff) {
    const b1 = bytes[1] ?? 0;
    // MPEG-1/2 Layer III frame sync: 11111111 111xxxxx where layer bits != 00
    // ADTS AAC frame sync: 11111111 1111000x (layer bits == 00)
    if ((b1 & 0xf6) === 0xf0) {
      return "audio/aac";
    }
    if ((b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0x00) {
      return "audio/mpeg";
    }
  }

  // 6. ISO Base Media File Format (MP4 / M4A / MOV): ftyp at offset 4..7
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") {
    const majorBrand = ascii(bytes, 8, 4);
    if (isIsoBaseMediaImageBrand(majorBrand)) {
      return null;
    }
    if (majorBrand === "qt  ") {
      return "video/quicktime";
    }
    if (majorBrand === "M4A " || majorBrand === "M4B ") {
      return "audio/mp4";
    }
    const normalizedDeclared = declaredMime ? MIME_ALIASES[declaredMime.toLowerCase().trim()] : undefined;
    if (normalizedDeclared === "audio/mp4" || normalizedDeclared === "video/quicktime") {
      return normalizedDeclared;
    }
    return "video/mp4";
  }

  return null;
}

function areMediaTypesCompatible(
  sniffed: SupportedMediaMimeType,
  declaredRaw: string,
): boolean {
  const clean = declaredRaw.toLowerCase().split(";")[0]?.trim() ?? "";
  if (!clean || clean === "application/octet-stream") {
    return true;
  }
  const declared = MIME_ALIASES[clean];
  if (!declared) {
    return false;
  }
  if (declared === sniffed) {
    return true;
  }
  // Allow audio/video container flexibility (e.g., video/mp4 <-> audio/mp4, video/webm <-> audio/webm, video/quicktime <-> video/mp4)
  if (
    (sniffed === "video/mp4" || sniffed === "audio/mp4" || sniffed === "video/quicktime") &&
    (declared === "video/mp4" || declared === "audio/mp4" || declared === "video/quicktime")
  ) {
    return true;
  }
  if (
    (sniffed === "video/webm" || sniffed === "audio/webm") &&
    (declared === "video/webm" || declared === "audio/webm")
  ) {
    return true;
  }
  return false;
}

function extensionForMime(mime: SupportedMediaMimeType): string {
  switch (mime) {
    case "audio/mpeg":
      return "mp3";
    case "audio/wav":
      return "wav";
    case "audio/ogg":
      return "ogg";
    case "audio/flac":
      return "flac";
    case "audio/aac":
      return "aac";
    case "audio/mp4":
      return "m4a";
    case "audio/webm":
    case "video/webm":
      return "webm";
    case "video/mp4":
      return "mp4";
    case "video/quicktime":
      return "mov";
  }
}

export function sanitizeMediaFilename(name: string, mime: SupportedMediaMimeType): string {
  const base = (name || "audio")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.[^.]+$/, "")
    .slice(0, 80);
  const safeBase = base || "audio";
  return `${safeBase}.${extensionForMime(mime)}`;
}

export function validateTranscriptionRequest(raw: unknown): ValidatedTranscriptionInput {
  const parsed = transcriptionMetaSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AiGatewayError(
      "validation_error",
      parsed.error.issues[0]?.message || "Invalid audio transcription request.",
    );
  }

  let cleanBase64 = parsed.data.audio.trim();
  const dataUriPrefix = /^data:[^;]+;base64,/i;
  if (dataUriPrefix.test(cleanBase64)) {
    cleanBase64 = cleanBase64.replace(dataUriPrefix, "");
  }
  cleanBase64 = cleanBase64.replace(/\s+/g, "");

  if (cleanBase64.length > MAX_AUDIO_BASE64_CHARS) {
    throw new AiGatewayError(
      "payload_too_large",
      "Media file exceeds the 24 MB maximum size limit.",
    );
  }

  if (cleanBase64.length === 0 || cleanBase64.length % 4 !== 0 || !BASE64_REGEX.test(cleanBase64)) {
    throw new AiGatewayError("validation_error", "Audio payload is not valid base64 data.");
  }

  const padding = cleanBase64.endsWith("==") ? 2 : cleanBase64.endsWith("=") ? 1 : 0;
  const exactByteLength = (cleanBase64.length * 3) / 4 - padding;
  if (exactByteLength <= 0) {
    throw new AiGatewayError("validation_error", "The selected audio or video file is empty.");
  }
  if (exactByteLength > MAX_AUDIO_FILE_BYTES) {
    throw new AiGatewayError(
      "payload_too_large",
      "Media file exceeds the 24 MB maximum size limit.",
    );
  }

  const audioBuffer = Buffer.from(cleanBase64, "base64");
  if (audioBuffer.byteLength === 0) {
    throw new AiGatewayError("validation_error", "The selected audio or video file is empty.");
  }
  if (audioBuffer.byteLength > MAX_AUDIO_FILE_BYTES) {
    throw new AiGatewayError(
      "payload_too_large",
      "Media file exceeds the 24 MB maximum size limit.",
    );
  }

  const audioBytes = new Uint8Array(audioBuffer.buffer, audioBuffer.byteOffset, audioBuffer.byteLength);
  const sniffedMime = detectMediaMimeType(audioBytes, parsed.data.mime);
  if (!sniffedMime) {
    throw new AiGatewayError(
      "unsupported_media_type",
      "Unsupported or invalid media file. Please upload MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, or MOV.",
    );
  }

  if (!areMediaTypesCompatible(sniffedMime, parsed.data.mime)) {
    throw new AiGatewayError(
      "unsupported_media_type",
      "The file contents do not match its declared audio or video format.",
    );
  }

  return {
    audioBytes,
    base64Audio: cleanBase64,
    mimeType: sniffedMime,
    filename: sanitizeMediaFilename(parsed.data.name, sniffedMime),
    botToken: parsed.data.botToken,
    honeypot: parsed.data.honeypot,
  };
}

const VISION_MIME_ALIASES: Record<string, SupportedVisionMimeType> = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/webp": "image/webp",
};

const visionImageItemSchema = z.object({
  data: z.string().min(1, "Screenshot image data is required."),
  mime: z.string().max(80).optional().default(""),
  name: z.string().max(160).optional().default("screenshot"),
  note: z.string().max(200, "Screenshot note cannot exceed 200 characters.").optional(),
});

const visionRequestSchema = z.object({
  tool: z.enum(SUPPORTED_VISION_TOOLS),
  format: z.enum(["sop", "tutorial"]).default("sop"),
  goal: z.string().max(8000, "Vision goal/prompt cannot exceed 8,000 characters.").optional().default(""),
  images: z
    .array(visionImageItemSchema)
    .min(1, "Upload at least 1 screenshot before generating a guide.")
    .max(MAX_VISION_IMAGES, `Upload at most ${MAX_VISION_IMAGES} screenshots per guide.`),
  temperature: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().min(128).max(4096).optional(),
  botToken: z.string().max(4096).optional(),
  honeypot: z.string().max(200).optional(),
});

export interface ValidatedVisionInput {
  tool: (typeof SUPPORTED_VISION_TOOLS)[number];
  format: "sop" | "tutorial";
  goal: string;
  images: VisionImageInput[];
  totalImageBytes: number;
  temperature?: number;
  maxTokens?: number;
  botToken?: string;
  honeypot?: string;
}

export function detectImageMagicMimeType(bytes: Uint8Array): SupportedVisionMimeType | null {
  if (bytes.length < 3) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG signature: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // WebP signature: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 4) === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

function sanitizeVisionFilename(name: string, index: number, mime: SupportedVisionMimeType): string {
  const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";
  const base = (name || `screenshot-${index}`)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.[^.]+$/, "")
    .slice(0, 64);
  return `${base || `screenshot-${index}`}.${ext}`;
}

export function validateVisionRequest(raw: unknown): ValidatedVisionInput {
  const parsed = visionRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isTooBig = issue?.code === "too_big";
    throw new AiGatewayError(
      isTooBig ? "payload_too_large" : "validation_error",
      issue?.message || "Invalid vision analysis request.",
    );
  }

  const goal = parsed.data.goal.trim();
  if (parsed.data.tool === "screenshot-to-guide" && goal.length > 500) {
    throw new AiGatewayError("validation_error", "Guide goal cannot exceed 500 characters.");
  }
  if (goal && hasControlOrMalformedChars(goal)) {
    throw new AiGatewayError(
      "validation_error",
      "Guide goal contains unsupported control or malformed characters.",
    );
  }

  const validatedImages: VisionImageInput[] = [];
  let totalImageBytes = 0;

  for (let i = 0; i < parsed.data.images.length; i++) {
    const item = parsed.data.images[i]!;
    const idx = i + 1;
    const note = item.note?.trim();
    if (note && hasControlOrMalformedChars(note)) {
      throw new AiGatewayError(
        "validation_error",
        `Screenshot ${idx} note contains unsupported control or malformed characters.`,
      );
    }

    let cleanBase64 = item.data.trim();
    const dataUriPrefix = /^data:image\/[a-z0-9.+-]+;base64,/i;
    if (dataUriPrefix.test(cleanBase64)) {
      cleanBase64 = cleanBase64.replace(dataUriPrefix, "");
    }
    cleanBase64 = cleanBase64.replace(/\s+/g, "");

    if (cleanBase64.length > MAX_VISION_IMAGE_BASE64_CHARS) {
      throw new AiGatewayError(
        "payload_too_large",
        `Screenshot ${idx} exceeds the 2 MB compressed image limit.`,
      );
    }

    if (
      cleanBase64.length === 0 ||
      cleanBase64.length % 4 !== 0 ||
      !BASE64_REGEX.test(cleanBase64)
    ) {
      throw new AiGatewayError(
        "validation_error",
        `Screenshot ${idx} is not valid base64 image data.`,
      );
    }

    const buf = Buffer.from(cleanBase64, "base64");
    if (buf.byteLength === 0) {
      throw new AiGatewayError("validation_error", `Screenshot ${idx} is empty.`);
    }
    if (buf.byteLength > MAX_VISION_IMAGE_BYTES) {
      throw new AiGatewayError(
        "payload_too_large",
        `Screenshot ${idx} exceeds the 2 MB compressed image limit.`,
      );
    }

    totalImageBytes += buf.byteLength;
    if (totalImageBytes > MAX_VISION_TOTAL_BYTES) {
      throw new AiGatewayError(
        "payload_too_large",
        "Total compressed screenshots payload exceeds the 8 MB gateway limit.",
      );
    }

    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const sniffedMime = detectImageMagicMimeType(bytes);
    if (!sniffedMime) {
      throw new AiGatewayError(
        "unsupported_media_type",
        `Screenshot ${idx} is not a supported PNG, JPG, or WebP image.`,
      );
    }

    const cleanDeclared = item.mime.toLowerCase().split(";")[0]?.trim() ?? "";
    if (cleanDeclared && cleanDeclared !== "application/octet-stream") {
      const normalizedDeclared = VISION_MIME_ALIASES[cleanDeclared];
      if (!normalizedDeclared || normalizedDeclared !== sniffedMime) {
        throw new AiGatewayError(
          "unsupported_media_type",
          `Screenshot ${idx} contents do not match its declared image format.`,
        );
      }
    }

    validatedImages.push({
      index: idx,
      name: sanitizeVisionFilename(item.name, idx, sniffedMime),
      mimeType: sniffedMime,
      base64Data: cleanBase64,
      byteLength: buf.byteLength,
      ...(note ? { note } : {}),
    });
  }

  return {
    tool: parsed.data.tool,
    format: parsed.data.format,
    goal,
    images: validatedImages,
    totalImageBytes,
    temperature: parsed.data.temperature,
    maxTokens: parsed.data.maxTokens,
    botToken: parsed.data.botToken,
    honeypot: parsed.data.honeypot,
  };
}
