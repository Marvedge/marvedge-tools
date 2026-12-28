/**
 * Client- and server-safe media validation helpers for audio/video transcription.
 * Enforces the 24 MiB (25,165,824 bytes) limit and binary magic-byte checks.
 */

/** Exact 24 MiB limit (24 * 1024 * 1024 = 25,165,824 bytes). */
export const MAX_AUDIO_FILE_BYTES = 24 * 1024 * 1024;
export const MAX_AUDIO_BASE64_CHARS = Math.ceil(MAX_AUDIO_FILE_BYTES / 3) * 4 + 1024;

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

export const SUBTITLE_FILE_ACCEPT =
  "audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/aac,audio/mp4,audio/webm,video/mp4,video/webm,video/quicktime,.mp3,.wav,.ogg,.flac,.aac,.m4a,.mp4,.webm,.mov";

export const MIME_ALIASES: Record<string, SupportedMediaMimeType> = {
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

const EXTENSION_MIME_MAP: Record<string, SupportedMediaMimeType> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  aac: "audio/aac",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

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
    // ADTS AAC frame sync: 11111111 1111000x (layer bits == 00)
    if ((b1 & 0xf6) === 0xf0) {
      return "audio/aac";
    }
    // MPEG-1/2 Layer III frame sync: 11111111 111xxxxx where layer bits != 00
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

export function areMediaTypesCompatible(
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

export function extensionForMime(mime: SupportedMediaMimeType): string {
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

export type ClientMediaValidationResult =
  | {
      ok: true;
      mimeType: SupportedMediaMimeType;
    }
  | {
      ok: false;
      code: "empty" | "too_large" | "unsupported_type";
      error: string;
    };

/**
 * Validates a user-selected media File in the browser using exact size, declared MIME/extension,
 * and header magic bytes before attempting audio extraction or base64 encoding.
 */
export function validateClientMediaFile(
  file: Pick<File, "name" | "size" | "type">,
  headerBytes?: Uint8Array,
  options?: { allowOverMaxBeforeExtraction?: boolean },
): ClientMediaValidationResult {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      code: "empty",
      error: "The selected file is empty (0 bytes). Please choose a valid audio or video file.",
    };
  }

  const declaredClean = (file.type || "").toLowerCase().split(";")[0]?.trim() ?? "";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const declaredSupported =
    !declaredClean || declaredClean === "application/octet-stream"
      ? undefined
      : MIME_ALIASES[declaredClean];

  if (declaredClean && declaredClean !== "application/octet-stream" && !declaredSupported) {
    return {
      ok: false,
      code: "unsupported_type",
      error: `Unsupported file type (${declaredClean}). Please upload MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, or MOV.`,
    };
  }

  let resolvedMime: SupportedMediaMimeType | undefined = declaredSupported;

  if (headerBytes) {
    const sniffed = detectMediaMimeType(headerBytes, declaredClean);
    if (!sniffed) {
      return {
        ok: false,
        code: "unsupported_type",
        error: "Unsupported or invalid media file. Please upload MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, or MOV.",
      };
    }
    if (declaredClean && !areMediaTypesCompatible(sniffed, declaredClean)) {
      return {
        ok: false,
        code: "unsupported_type",
        error: "The file contents do not match its declared audio or video format.",
      };
    }
    resolvedMime = sniffed;
  } else if (!resolvedMime) {
    resolvedMime = EXTENSION_MIME_MAP[ext];
  }

  if (!resolvedMime) {
    return {
      ok: false,
      code: "unsupported_type",
      error: "Unsupported file format. Please upload MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, or MOV.",
    };
  }

  if (!options?.allowOverMaxBeforeExtraction && file.size > MAX_AUDIO_FILE_BYTES) {
    return {
      ok: false,
      code: "too_large",
      error: `Media file is ${(file.size / (1024 * 1024)).toFixed(2)} MiB, which exceeds the 24 MiB upload limit. Trim the clip or enable optional in-browser audio extraction first.`,
    };
  }

  return {
    ok: true,
    mimeType: resolvedMime,
  };
}
