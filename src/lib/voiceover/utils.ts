import {
  MAX_GENERATED_AUDIO_BYTES,
  SCRIPT_TAKE_TARGET_CHARACTERS,
  VOICEOVER_STUDIO_CONFIG,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_HEADER_BYTE_LENGTH,
  WAV_SAMPLE_RATE_HZ,
} from "./config";
import type {
  GatewaySimulationMode,
  ScriptMetrics,
  ScriptTakeChunk,
  VoiceoverGenerateRequest,
  VoiceProfile,
} from "./types";

const AVERAGE_WORDS_PER_SECOND = 2.5; // ~150 words per minute narration cadence

const HTML_TAG_PATTERN =
  /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/i;

const SSML_TAG_PATTERN =
  /<\/?(?:speak|break|prosody|emphasis|say-as|phoneme|sub|audio|p|s|voice|mstts|lang|lexicon|mark|par|seq|media)\b[^>]*>/i;

function isValidBase64DataCharCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 43 || // +
    code === 47 // /
  );
}

/**
 * Validates strict base64 syntax in linear O(n) time without recursive regex groups,
 * avoiding V8 RegExp stack overflow ("Maximum call stack size exceeded") on multi-MB WAV payloads.
 */
function isStrictBase64String(normalized: string): boolean {
  const len = normalized.length;
  if (len === 0 || len % 4 !== 0) {
    return false;
  }

  let paddingCount = 0;
  if (normalized.charCodeAt(len - 1) === 61) {
    paddingCount = normalized.charCodeAt(len - 2) === 61 ? 2 : 1;
  }

  const dataEnd = len - paddingCount;
  if (dataEnd <= 0) {
    return false;
  }

  for (let i = 0; i < dataEnd; i += 1) {
    if (!isValidBase64DataCharCode(normalized.charCodeAt(i))) {
      return false;
    }
  }

  return true;
}

export interface PlainTextInspectionResult {
  hasHtml: boolean;
  hasSsml: boolean;
  detectedTag: string | null;
  strippedText: string;
}

export function inspectPlainTextScript(input: string): PlainTextInspectionResult {
  const ssmlMatch = input.match(SSML_TAG_PATTERN);
  const htmlMatch = input.match(HTML_TAG_PATTERN);
  const strippedText = input
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    hasHtml: Boolean(htmlMatch),
    hasSsml: Boolean(ssmlMatch),
    detectedTag: ssmlMatch?.[0] ?? htmlMatch?.[0] ?? null,
    strippedText,
  };
}

/**
 * Counts Unicode code points in `text` without allocating an intermediate array,
 * ensuring astral-plane characters (surrogate pairs) are counted consistently as single characters.
 */
export function countScriptCharacters(text: string): number {
  let count = 0;
  for (const _codePoint of text) {
    void _codePoint;
    count += 1;
  }
  return count;
}

/**
 * Splits a script into word-boundary-safe takes of at most `maxTakeLength` Unicode code points
 * (default 500 characters). Prefers paragraph, sentence, clause, and whitespace word boundaries,
 * and falls back to a Unicode code-point-safe split at `maxTakeLength` when a single unbroken
 * token exceeds `maxTakeLength` so surrogate pairs are never split in half.
 */
export function splitScriptIntoTakes(
  scriptText: string,
  maxTakeLength: number = SCRIPT_TAKE_TARGET_CHARACTERS
): ScriptTakeChunk[] {
  const normalized = scriptText.trim();
  if (normalized.length === 0) {
    return [];
  }

  if (!Number.isInteger(maxTakeLength) || maxTakeLength < 10) {
    throw new Error(`Invalid maxTakeLength: ${maxTakeLength}`);
  }

  const codePoints = Array.from(normalized);

  if (codePoints.length <= maxTakeLength) {
    const wordCount = normalized.split(/\s+/).filter(Boolean).length;
    return [
      {
        takeIndex: 0,
        totalTakes: 1,
        text: normalized,
        characterCount: codePoints.length,
        wordCount,
      },
    ];
  }

  const rawChunks: string[] = [];
  let cursor = 0;

  while (cursor < codePoints.length) {
    // Skip any leading whitespace between takes
    while (cursor < codePoints.length && /\s/.test(codePoints[cursor]!)) {
      cursor += 1;
    }
    if (cursor >= codePoints.length) {
      break;
    }

    const remaining = codePoints.length - cursor;
    if (remaining <= maxTakeLength) {
      const tail = codePoints.slice(cursor).join("").trim();
      if (tail.length > 0) {
        rawChunks.push(tail);
      }
      break;
    }

    const candidateWindow = codePoints.slice(cursor, cursor + maxTakeLength);
    const nextCharAfterWindow = codePoints[cursor + maxTakeLength] ?? "";

    // If the window naturally ends at a whitespace boundary, take the whole window
    if (/\s/.test(nextCharAfterWindow)) {
      const exactChunk = candidateWindow.join("").trim();
      if (exactChunk.length > 0) {
        rawChunks.push(exactChunk);
      }
      cursor += maxTakeLength;
      continue;
    }

    // Prefer splitting at paragraph break, then sentence punctuation followed by whitespace,
    // then clause punctuation followed by whitespace, then last whitespace in the window.
    let splitOffset = -1;
    const minPreferredOffset = Math.floor(maxTakeLength * 0.45);

    // 1. Check paragraph newline break
    for (let i = candidateWindow.length - 1; i >= minPreferredOffset; i -= 1) {
      if (candidateWindow[i] === "\n") {
        splitOffset = i;
        break;
      }
    }

    // 2. Check sentence-ending punctuation (. ! ?) followed by whitespace
    if (splitOffset === -1) {
      for (let i = candidateWindow.length - 1; i >= minPreferredOffset; i -= 1) {
        const ch = candidateWindow[i];
        const prev = i > 0 ? candidateWindow[i - 1] : "";
        if (/\s/.test(ch ?? "") && /[.!?]/.test(prev ?? "")) {
          splitOffset = i;
          break;
        }
      }
    }

    // 3. Check clause punctuation (, ; :) followed by whitespace
    if (splitOffset === -1) {
      for (let i = candidateWindow.length - 1; i >= minPreferredOffset; i -= 1) {
        const ch = candidateWindow[i];
        const prev = i > 0 ? candidateWindow[i - 1] : "";
        if (/\s/.test(ch ?? "") && /[,;:]/.test(prev ?? "")) {
          splitOffset = i;
          break;
        }
      }
    }

    // 4. Fallback to the last whitespace anywhere in the candidate window (preserves word boundary)
    if (splitOffset === -1) {
      for (let i = candidateWindow.length - 1; i > 0; i -= 1) {
        if (/\s/.test(candidateWindow[i] ?? "")) {
          splitOffset = i;
          break;
        }
      }
    }

    // 5. Unicode code-point-safe fallback split when an unbroken token exceeds maxTakeLength
    if (splitOffset <= 0) {
      splitOffset = maxTakeLength;
    }

    const chunkText = candidateWindow.slice(0, splitOffset).join("").trim();
    if (chunkText.length === 0) {
      throw new Error("Produced an empty script fragment during multi-take chunking.");
    }
    rawChunks.push(chunkText);
    cursor += splitOffset;
  }

  const totalTakes = rawChunks.length;
  return rawChunks.map((text, index) => ({
    takeIndex: index,
    totalTakes,
    text,
    characterCount: countScriptCharacters(text),
    wordCount: text.split(/\s+/).filter(Boolean).length,
  }));
}

export function computeScriptMetrics(
  scriptText: string,
  maxTakeLength: number = SCRIPT_TAKE_TARGET_CHARACTERS
): ScriptMetrics {
  const characterCount = countScriptCharacters(scriptText);
  const trimmed = scriptText.trim();
  const trimmedCharacterCount = countScriptCharacters(trimmed);
  const isEmpty = trimmedCharacterCount === 0;

  const wordCount = isEmpty ? 0 : trimmed.split(/\s+/).length;
  const paragraphCount = isEmpty
    ? 0
    : trimmed
        .split(/\r?\n+/)
        .filter((paragraph) => paragraph.trim().length > 0).length;

  const estimatedDurationSeconds = isEmpty
    ? 0
    : Math.max(1, Math.round(wordCount / AVERAGE_WORDS_PER_SECOND));

  let takeCount = 0;
  if (!isEmpty) {
    try {
      takeCount = splitScriptIntoTakes(trimmed, maxTakeLength).length;
    } catch {
      takeCount = Math.max(1, Math.ceil(trimmedCharacterCount / maxTakeLength));
    }
  }

  return {
    characterCount,
    trimmedCharacterCount,
    wordCount,
    paragraphCount,
    estimatedDurationSeconds,
    takeCount,
    isEmpty,
  };
}

export function computeDeterministicChecksum(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function formatDurationMmSs(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "--:--";
  }
  const wholeSeconds = Math.floor(totalSeconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
}

export interface Base64DecodeResult {
  ok: true;
  bytes: Uint8Array;
}

export interface Base64DecodeFailure {
  ok: false;
  reason: string;
}

/**
 * Strictly validates and decodes a base64 audio string into a Uint8Array.
 * Rejects empty strings, data-URI prefixes with malformed bodies, invalid characters,
 * invalid padding, or oversized decoded buffers.
 */
export function validateAndDecodeBase64Audio(
  base64Input: unknown,
  maxBytes: number = MAX_GENERATED_AUDIO_BYTES
): Base64DecodeResult | Base64DecodeFailure {
  if (typeof base64Input !== "string") {
    return {
      ok: false,
      reason: "Base64 audio payload must be a string.",
    };
  }

  const trimmed = base64Input.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: "Base64 audio payload cannot be empty.",
    };
  }

  const normalized = trimmed.replace(/\s+/g, "");
  if (!isStrictBase64String(normalized)) {
    return {
      ok: false,
      reason: "Malformed base64 encoding in audio payload.",
    };
  }

  const estimatedBytes = Math.floor((normalized.length * 3) / 4);
  if (estimatedBytes > maxBytes) {
    return {
      ok: false,
      reason: `Decoded audio size (${estimatedBytes.toLocaleString()} bytes) exceeds the ${maxBytes.toLocaleString()}-byte safety limit.`,
    };
  }

  let bytes: Uint8Array;
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(normalized, "base64");
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    const binaryString = atob(normalized);
    bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i += 1) {
      bytes[i] = binaryString.charCodeAt(i);
    }
  }

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      reason: "Decoded audio buffer is empty (0 bytes).",
    };
  }

  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      reason: `Decoded audio buffer (${bytes.byteLength.toLocaleString()} bytes) exceeds the ${maxBytes.toLocaleString()}-byte safety limit.`,
    };
  }

  return {
    ok: true,
    bytes,
  };
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      "base64"
    );
  }
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export interface WavHeaderMetadata {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataByteLength: number;
  dataByteOffset: number;
}

export type WavParseResult =
  | {
      ok: true;
      metadata: WavHeaderMetadata;
      pcmData: Uint8Array;
    }
  | {
      ok: false;
      reason: string;
    };

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );
}

export function isRiffWavBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < WAV_HEADER_BYTE_LENGTH) {
    return false;
  }
  return readFourCC(bytes, 0) === "RIFF" && readFourCC(bytes, 8) === "WAVE";
}

/**
 * Constructs a canonical 44-byte RIFF/WAVE header for Linear PCM audio.
 * Defaults to 24,000 Hz, 16-bit, mono (1 channel).
 */
export function buildWavHeader(
  pcmDataByteLength: number,
  options?: {
    sampleRate?: number;
    channels?: number;
    bitDepth?: number;
  }
): Uint8Array {
  const sampleRate = options?.sampleRate ?? WAV_SAMPLE_RATE_HZ;
  const channels = options?.channels ?? WAV_CHANNELS;
  const bitDepth = options?.bitDepth ?? WAV_BIT_DEPTH;

  if (!Number.isInteger(pcmDataByteLength) || pcmDataByteLength <= 0) {
    throw new Error("PCM data byte length must be a positive integer.");
  }
  if (pcmDataByteLength % ((channels * bitDepth) / 8) !== 0) {
    throw new Error(
      `PCM data byte length (${pcmDataByteLength}) must align to frame block size (${(channels * bitDepth) / 8} bytes).`
    );
  }

  const blockAlign = (channels * bitDepth) / 8;
  const byteRate = sampleRate * blockAlign;
  const riffChunkSize = 36 + pcmDataByteLength;

  const header = new Uint8Array(WAV_HEADER_BYTE_LENGTH);
  const view = new DataView(header.buffer);

  // "RIFF" chunk descriptor
  header.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, riffChunkSize, true);
  header.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"

  // "fmt " sub-chunk
  header.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true); // PCM fmt chunk size = 16
  view.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  // "data" sub-chunk
  header.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, pcmDataByteLength, true);

  return header;
}

/**
 * Wraps raw 16-bit mono 24 kHz PCM bytes in a valid 44-byte RIFF/WAVE container.
 */
export function wrapPcmInWavContainer(
  pcmData: Uint8Array,
  options?: {
    sampleRate?: number;
    channels?: number;
    bitDepth?: number;
  }
): Uint8Array {
  const header = buildWavHeader(pcmData.byteLength, options);
  const wavBytes = new Uint8Array(header.byteLength + pcmData.byteLength);
  wavBytes.set(header, 0);
  wavBytes.set(pcmData, header.byteLength);
  return wavBytes;
}

/**
 * Parses and validates a WAV buffer, verifying RIFF/WAVE markers, Linear PCM format,
 * sample rate, channel count, bit depth, block alignment, and data length.
 * Returns the stripped raw PCM payload.
 */
export function parseAndValidateWavBuffer(
  wavBytes: Uint8Array,
  expected?: {
    sampleRate?: number;
    channels?: number;
    bitDepth?: number;
  }
): WavParseResult {
  const targetSampleRate = expected?.sampleRate ?? WAV_SAMPLE_RATE_HZ;
  const targetChannels = expected?.channels ?? WAV_CHANNELS;
  const targetBitDepth = expected?.bitDepth ?? WAV_BIT_DEPTH;

  if (wavBytes.byteLength < WAV_HEADER_BYTE_LENGTH) {
    return {
      ok: false,
      reason: `WAV buffer is too short (${wavBytes.byteLength} bytes); minimum valid WAV header is 44 bytes.`,
    };
  }

  if (readFourCC(wavBytes, 0) !== "RIFF" || readFourCC(wavBytes, 8) !== "WAVE") {
    return {
      ok: false,
      reason: "Invalid WAV container: missing RIFF/WAVE header markers.",
    };
  }

  const view = new DataView(
    wavBytes.buffer,
    wavBytes.byteOffset,
    wavBytes.byteLength
  );

  let offset = 12;
  let fmtFound = false;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;

  let dataFound = false;
  let dataByteLength = 0;
  let dataByteOffset = 0;

  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = readFourCC(wavBytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkDataStart + chunkSize > wavBytes.byteLength) {
      return {
        ok: false,
        reason: `WAV chunk "${chunkId}" declares ${chunkSize} bytes, which exceeds remaining buffer length (${wavBytes.byteLength - chunkDataStart} bytes).`,
      };
    }

    if (chunkId === "fmt ") {
      if (chunkSize < 16) {
        return {
          ok: false,
          reason: `WAV fmt chunk size (${chunkSize}) is invalid for PCM audio.`,
        };
      }
      fmtFound = true;
      audioFormat = view.getUint16(chunkDataStart, true);
      channels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      byteRate = view.getUint32(chunkDataStart + 8, true);
      blockAlign = view.getUint16(chunkDataStart + 12, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === "data") {
      dataFound = true;
      dataByteLength = chunkSize;
      dataByteOffset = chunkDataStart;
      break;
    }

    // Advance to next chunk (word-aligned)
    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (!fmtFound || !dataFound) {
    return {
      ok: false,
      reason: "Invalid WAV container: missing required fmt or data sub-chunk.",
    };
  }

  if (audioFormat !== 1) {
    return {
      ok: false,
      reason: `Unsupported WAV audio format (${audioFormat}); expected Linear PCM (1).`,
    };
  }

  if (sampleRate !== targetSampleRate) {
    return {
      ok: false,
      reason: `WAV sample rate mismatch: received ${sampleRate} Hz, expected ${targetSampleRate} Hz.`,
    };
  }

  if (channels !== targetChannels) {
    return {
      ok: false,
      reason: `WAV channel count mismatch: received ${channels} channel(s), expected ${targetChannels} (mono).`,
    };
  }

  if (bitsPerSample !== targetBitDepth) {
    return {
      ok: false,
      reason: `WAV bit depth mismatch: received ${bitsPerSample}-bit, expected ${targetBitDepth}-bit.`,
    };
  }

  const expectedBlockAlign = (targetChannels * targetBitDepth) / 8;
  const expectedByteRate = targetSampleRate * expectedBlockAlign;
  if (blockAlign !== expectedBlockAlign || byteRate !== expectedByteRate) {
    return {
      ok: false,
      reason: `WAV header byteRate (${byteRate}) or blockAlign (${blockAlign}) is inconsistent with ${targetSampleRate} Hz ${targetBitDepth}-bit mono PCM.`,
    };
  }

  if (dataByteLength <= 0 || dataByteLength % expectedBlockAlign !== 0) {
    return {
      ok: false,
      reason: `WAV PCM data length (${dataByteLength} bytes) is empty or misaligned with ${expectedBlockAlign}-byte sample frames.`,
    };
  }

  const pcmData = wavBytes.slice(dataByteOffset, dataByteOffset + dataByteLength);
  return {
    ok: true,
    metadata: {
      audioFormat,
      channels,
      sampleRate,
      byteRate,
      blockAlign,
      bitsPerSample,
      dataByteLength,
      dataByteOffset,
    },
    pcmData,
  };
}

export interface AudioChunkInput {
  bytes: Uint8Array;
  mimeType?: string;
  sampleRate?: number;
  channels?: number;
  bitDepth?: number;
}

export type ExtractedPcmResult =
  | {
      ok: true;
      pcmData: Uint8Array;
      wasWavContainer: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Extracts and validates raw 24,000 Hz, 16-bit, mono PCM from a provider audio chunk.
 * - If the chunk is a WAV file (either by RIFF header or audio/wav MIME type), validates its WAV header
 *   and strips the 44-byte header before returning raw PCM data.
 * - If the chunk is raw PCM (`audio/pcm`, `audio/L16`, etc.), verifies metadata and 16-bit frame alignment,
 *   and rejects any buffer that accidentally starts with a RIFF header unless validated and stripped.
 */
export function extractValidatedPcmFromChunk(
  chunk: AudioChunkInput
): ExtractedPcmResult {
  const bytes = chunk.bytes;
  if (!bytes || bytes.byteLength === 0) {
    return {
      ok: false,
      reason: "Audio chunk is empty (0 bytes).",
    };
  }

  if (
    chunk.sampleRate !== undefined &&
    chunk.sampleRate !== WAV_SAMPLE_RATE_HZ
  ) {
    return {
      ok: false,
      reason: `Chunk sample rate (${chunk.sampleRate} Hz) does not match required ${WAV_SAMPLE_RATE_HZ} Hz.`,
    };
  }

  if (chunk.channels !== undefined && chunk.channels !== WAV_CHANNELS) {
    return {
      ok: false,
      reason: `Chunk channel count (${chunk.channels}) does not match required ${WAV_CHANNELS} (mono).`,
    };
  }

  if (chunk.bitDepth !== undefined && chunk.bitDepth !== WAV_BIT_DEPTH) {
    return {
      ok: false,
      reason: `Chunk bit depth (${chunk.bitDepth}-bit) does not match required ${WAV_BIT_DEPTH}-bit.`,
    };
  }

  const normalizedMime = (chunk.mimeType ?? "").toLowerCase().trim();
  if (normalizedMime.length > 0) {
    const isAllowedMime =
      normalizedMime.startsWith("audio/pcm") ||
      normalizedMime.startsWith("audio/l16") ||
      normalizedMime.startsWith("audio/wav") ||
      normalizedMime.startsWith("audio/x-wav") ||
      normalizedMime.startsWith("audio/wave");

    if (!isAllowedMime) {
      return {
        ok: false,
        reason: `Unsupported provider audio MIME type "${chunk.mimeType}". Expected PCM or WAV audio.`,
      };
    }

    const rateMatch = normalizedMime.match(/rate=(\d+)/i);
    if (rateMatch && Number.parseInt(rateMatch[1]!, 10) !== WAV_SAMPLE_RATE_HZ) {
      return {
        ok: false,
        reason: `MIME type rate parameter (${rateMatch[1]} Hz) does not match required ${WAV_SAMPLE_RATE_HZ} Hz.`,
      };
    }
  }

  const declaresWavMime =
    normalizedMime.startsWith("audio/wav") ||
    normalizedMime.startsWith("audio/x-wav") ||
    normalizedMime.startsWith("audio/wave");

  if (isRiffWavBuffer(bytes) || declaresWavMime) {
    const parsed = parseAndValidateWavBuffer(bytes);
    if (!parsed.ok) {
      return parsed;
    }
    return {
      ok: true,
      pcmData: parsed.pcmData,
      wasWavContainer: true,
    };
  }

  // Raw 16-bit mono PCM must have an even number of bytes (2 bytes per sample)
  if (bytes.byteLength % 2 !== 0) {
    return {
      ok: false,
      reason: `Raw 16-bit mono PCM chunk length (${bytes.byteLength} bytes) is not aligned to 2-byte sample frames.`,
    };
  }

  return {
    ok: true,
    pcmData: bytes,
    wasWavContainer: false,
  };
}

export type StitchedWavResult =
  | {
      ok: true;
      wavBytes: Uint8Array;
      pcmByteLength: number;
      takePcmByteLengths: number[];
      durationSeconds: number;
      sampleRate: 24000;
      channels: 1;
      bitDepth: 16;
    }
  | {
      ok: false;
      reason: string;
      failedTakeIndex?: number;
    };

/**
 * Validates and stitches one or more audio chunks (raw PCM or individual WAV files)
 * into a single continuous 24,000 Hz, 16-bit, mono WAV container.
 * Never concatenates complete WAV files blindly — individual WAV headers are validated and removed first.
 */
export function stitchAudioChunksToWav(
  chunks: AudioChunkInput[],
  maxTotalBytes: number = MAX_GENERATED_AUDIO_BYTES
): StitchedWavResult {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      ok: false,
      reason: "At least one audio take chunk is required to build WAV output.",
    };
  }

  const extractedPcms: Uint8Array[] = [];
  const takePcmByteLengths: number[] = [];
  let totalPcmBytes = 0;

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]!;
    const extracted = extractValidatedPcmFromChunk(chunk);
    if (!extracted.ok) {
      return {
        ok: false,
        reason: `Take ${index + 1} audio validation failed: ${extracted.reason}`,
        failedTakeIndex: index,
      };
    }

    totalPcmBytes += extracted.pcmData.byteLength;
    if (totalPcmBytes + WAV_HEADER_BYTE_LENGTH > maxTotalBytes) {
      return {
        ok: false,
        reason: `Stitched audio size (${(totalPcmBytes + WAV_HEADER_BYTE_LENGTH).toLocaleString()} bytes) exceeds the ${maxTotalBytes.toLocaleString()}-byte safety limit.`,
        failedTakeIndex: index,
      };
    }

    extractedPcms.push(extracted.pcmData);
    takePcmByteLengths.push(extracted.pcmData.byteLength);
  }

  const combinedPcm = new Uint8Array(totalPcmBytes);
  let writeOffset = 0;
  for (const pcm of extractedPcms) {
    combinedPcm.set(pcm, writeOffset);
    writeOffset += pcm.byteLength;
  }

  const wavBytes = wrapPcmInWavContainer(combinedPcm, {
    sampleRate: WAV_SAMPLE_RATE_HZ,
    channels: WAV_CHANNELS,
    bitDepth: WAV_BIT_DEPTH,
  });

  const bytesPerSecond =
    WAV_SAMPLE_RATE_HZ * WAV_CHANNELS * (WAV_BIT_DEPTH / 8);
  const durationSeconds = Number(
    (totalPcmBytes / bytesPerSecond).toFixed(2)
  );

  return {
    ok: true,
    wavBytes,
    pcmByteLength: totalPcmBytes,
    takePcmByteLengths,
    durationSeconds,
    sampleRate: WAV_SAMPLE_RATE_HZ,
    channels: WAV_CHANNELS,
    bitDepth: WAV_BIT_DEPTH,
  };
}

/**
 * Generates deterministic 24,000 Hz, 16-bit, mono PCM audio for a take in mock mode.
 * Produces a pleasant, gentle harmonic cadence scaled to the script take length so
 * the browser HTML5 audio preview and downloaded WAV file are valid and audible during QA.
 */
export function synthesizeDeterministicMockPcmTake(params: {
  text: string;
  voiceId: string;
  tone: string;
  takeIndex: number;
}): Uint8Array {
  const voiceBaseFreqMap: Record<string, number> = {
    Clara: 220,
    Mason: 277.18,
    Graham: 196,
    Hannah: 293.66,
    Grant: 246.94,
    Natalie: 329.63,
  };
  const toneModMap: Record<string, number> = {
    Natural: 1.0,
    Energetic: 1.12,
    Calm: 0.9,
    Dramatic: 0.96,
  };

  const baseFreq =
    (voiceBaseFreqMap[params.voiceId] ?? 220) *
    (toneModMap[params.tone] ?? 1.0);

  // Scale duration deterministically between 0.35s and 1.2s per take based on character count
  const clampedChars = Math.min(1000, Math.max(1, params.text.length));
  const durationSec = Number(
    (0.35 + (clampedChars / 1000) * 0.85).toFixed(2)
  );
  const totalSamples = Math.max(
    2400,
    Math.floor(WAV_SAMPLE_RATE_HZ * durationSec)
  );

  const pcmBytes = new Uint8Array(totalSamples * 2);
  const view = new DataView(pcmBytes.buffer);

  for (let sampleIdx = 0; sampleIdx < totalSamples; sampleIdx += 1) {
    const t = sampleIdx / WAV_SAMPLE_RATE_HZ;
    // Soft fade-in and fade-out envelope to prevent clicks between stitched takes
    const attack = Math.min(1, sampleIdx / (WAV_SAMPLE_RATE_HZ * 0.025));
    const release = Math.min(
      1,
      (totalSamples - 1 - sampleIdx) / (WAV_SAMPLE_RATE_HZ * 0.035)
    );
    const syllabusPulse = 0.7 + 0.3 * Math.sin(2 * Math.PI * 3.5 * t);
    const envelope = attack * release * syllabusPulse;

    const fundamental = Math.sin(2 * Math.PI * baseFreq * t);
    const fifth = 0.35 * Math.sin(2 * Math.PI * (baseFreq * 1.5) * t);
    const octave = 0.15 * Math.sin(2 * Math.PI * (baseFreq * 2) * t);

    const normalizedSample =
      ((fundamental + fifth + octave) / 1.5) * envelope * 0.25;
    const int16Sample = Math.max(
      -32768,
      Math.min(32767, Math.round(normalizedSample * 32767))
    );
    view.setInt16(sampleIdx * 2, int16Sample, true);
  }

  return pcmBytes;
}

export interface CatalogueIntegrityReport {
  isValid: boolean;
  duplicateProfileIds: string[];
  duplicateCanonicalVoiceIds: string[];
  unverifiedAccentClaims: string[];
}

export function validateVoiceCatalogueIntegrity(
  voices: VoiceProfile[],
  allowVerifiedAccents: boolean
): CatalogueIntegrityReport {
  const seenProfileIds = new Set<string>();
  const duplicateProfileIds = new Set<string>();

  const seenCanonicalIds = new Set<string>();
  const duplicateCanonicalVoiceIds = new Set<string>();

  const unverifiedAccentClaims: string[] = [];

  for (const voice of voices) {
    const normalizedId = voice.id.trim();
    if (seenProfileIds.has(normalizedId)) {
      duplicateProfileIds.add(normalizedId);
    }
    seenProfileIds.add(normalizedId);

    const normalizedCanonical = voice.canonicalProviderVoiceId.trim();
    if (seenCanonicalIds.has(normalizedCanonical)) {
      duplicateCanonicalVoiceIds.add(normalizedCanonical);
    }
    seenCanonicalIds.add(normalizedCanonical);

    if (voice.accentVerified && !allowVerifiedAccents) {
      unverifiedAccentClaims.push(voice.id);
    }
  }

  return {
    isValid:
      duplicateProfileIds.size === 0 &&
      duplicateCanonicalVoiceIds.size === 0 &&
      unverifiedAccentClaims.length === 0,
    duplicateProfileIds: Array.from(duplicateProfileIds),
    duplicateCanonicalVoiceIds: Array.from(duplicateCanonicalVoiceIds),
    unverifiedAccentClaims,
  };
}

export function applyPlaybackRateToAudioElement(
  audioElement: { playbackRate: number } | null,
  playbackRate: number,
  hasLoadedAudioStream: boolean
): boolean {
  if (
    !audioElement ||
    !hasLoadedAudioStream ||
    !Number.isFinite(playbackRate) ||
    playbackRate <= 0
  ) {
    return false;
  }
  audioElement.playbackRate = playbackRate;
  return true;
}

export interface ObjectUrlAdapter {
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

export interface ManagedObjectUrlTracker {
  getCurrentUrl: () => string | null;
  replaceWithBlob: (blob: Blob) => string;
  replaceWithUrl: (
    nextUrl: string | null,
    isObjectUrl?: boolean
  ) => string | null;
  revokeCurrent: () => void;
  getRevokedUrls: () => string[];
}

export function createObjectUrlTracker(
  adapter?: Partial<ObjectUrlAdapter>
): ManagedObjectUrlTracker {
  const revokeFn =
    adapter?.revokeObjectURL ??
    (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function"
      ? (url: string) => URL.revokeObjectURL(url)
      : () => {});

  const createFn =
    adapter?.createObjectURL ??
    (typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? (blob: Blob) => URL.createObjectURL(blob)
      : () => "blob:mock-fallback-url");

  let currentUrl: string | null = null;
  let currentIsRevocable = false;
  const revokedUrls: string[] = [];

  function revokeCurrent() {
    if (currentUrl && currentIsRevocable) {
      revokeFn(currentUrl);
      revokedUrls.push(currentUrl);
    }
    currentUrl = null;
    currentIsRevocable = false;
  }

  function replaceWithBlob(blob: Blob): string {
    revokeCurrent();
    const nextUrl = createFn(blob);
    currentUrl = nextUrl;
    currentIsRevocable = true;
    return nextUrl;
  }

  function replaceWithUrl(
    nextUrl: string | null,
    isObjectUrl = Boolean(nextUrl && nextUrl.startsWith("blob:"))
  ): string | null {
    if (currentUrl && currentUrl !== nextUrl && currentIsRevocable) {
      revokeFn(currentUrl);
      revokedUrls.push(currentUrl);
    }
    currentUrl = nextUrl;
    currentIsRevocable = Boolean(nextUrl && isObjectUrl);
    return currentUrl;
  }

  return {
    getCurrentUrl: () => currentUrl,
    replaceWithBlob,
    replaceWithUrl,
    revokeCurrent,
    getRevokedUrls: () => [...revokedUrls],
  };
}

export function buildClientGeneratePayload(params: {
  text?: string;
  script?: string;
  voiceId: string;
  tone?: string;
  toneId?: string | null;
  simulationMode?: GatewaySimulationMode;
}): VoiceoverGenerateRequest {
  const resolvedText = params.text ?? params.script ?? "";
  const resolvedTone =
    params.tone ??
    params.toneId ??
    VOICEOVER_STUDIO_CONFIG.tonePresets.defaultToneId;

  return {
    text: resolvedText,
    script: resolvedText,
    voiceId: params.voiceId,
    tone: resolvedTone,
    toneId: resolvedTone,
    localeCode: null,
    accent: null,
    synthesisSpeed: null,
    outputFormat: "wav",
    simulationMode: params.simulationMode ?? "success",
  };
}
