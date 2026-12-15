/**
 * Pure client- and server-safe domain helpers for the AI Video & Media Summarizer (T-00055).
 *
 * Handles:
 * - Transcript normalization, SRT/VTT cue parsing, and validation (hard 120k char limit, zero truncation)
 * - Timestamp parsing, extraction, and strict grounding verification (zero fabricated chapters)
 * - Provider TranscriptionSegment serialization (`timingSource === "provider"` vs `"estimated"`)
 * - Boundary-aware sequential chunking (`<= 32,000` chars/chunk, preserving timestamped lines)
 * - Prompt builders for single-pass & two-stage map-reduce summarization
 * - Strict JSON output parsing, key-point deduplication, chronological chapter sorting, and Markdown export
 */

import type { TranscriptionSegment, TranscriptionTimingSource } from "./types";
import { countAlnumChars, hasControlOrMalformedChars } from "./youtube";

export const VIDEO_SUMMARIZER_MIN_CHARS = 20;
export const VIDEO_SUMMARIZER_MIN_ALNUM_CHARS = 10;
export const VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS = 36_000;
export const VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS = 32_000;
export const VIDEO_SUMMARIZER_MAX_CHARS = 120_000;
export const VIDEO_SUMMARIZER_MAX_CHUNK_COUNT = 4;

export const VIDEO_SUMMARIZER_TEXT_FILE_ACCEPT =
  ".txt,.srt,.vtt,.md,text/plain,text/markdown,text/vtt,application/x-subrip";
export const VIDEO_SUMMARIZER_MAX_TEXT_FILE_BYTES = 1024 * 1024; // 1 MiB safety limit for text/caption imports

export const VIDEO_SUMMARIZER_PRESETS = [
  {
    id: "default",
    label: "General Summary",
    desc: "TL;DR · Key points · Chapters",
  },
  {
    id: "executive",
    label: "Executive Brief",
    desc: "Concise TL;DR · Decisions · Actions",
  },
  {
    id: "lecture",
    label: "Lecture Notes",
    desc: "Structured concepts · Chapters",
  },
  {
    id: "meeting",
    label: "Meeting Action Items",
    desc: "Decisions · Owners · Action items",
  },
  {
    id: "clips",
    label: "Clips & Show Notes",
    desc: "Highlights · Timestamped chapters",
  },
] as const;

export type VideoSummaryPresetId = (typeof VIDEO_SUMMARIZER_PRESETS)[number]["id"];

export interface ExtractedTimestamp {
  seconds: number;
  raw: string;
  normalized: string;
  lineIndex: number;
}

export interface TranscriptValidationOk {
  ok: true;
  text: string;
  charCount: number;
  wordCount: number;
  timestamps: ExtractedTimestamp[];
  hasTimestamps: boolean;
}

export interface TranscriptValidationErr {
  ok: false;
  code: "empty" | "too_short" | "too_long" | "malformed";
  error: string;
}

export type TranscriptValidationResult = TranscriptValidationOk | TranscriptValidationErr;

export interface TranscriptChunk {
  index: number;
  total: number;
  text: string;
  charCount: number;
  timestamps: ExtractedTimestamp[];
  startTimestamp: string | null;
  endTimestamp: string | null;
}

export interface CallBudgetEstimate {
  strategy: "single_pass" | "map_reduce";
  chunkCount: number;
  maxChunkCount: number;
  summarizationCalls: number;
  maxSummarizationCalls: number;
  transcriptionCalls: number;
  totalCalls: number;
  maxTotalCalls: number;
  exceedsVisitorPerMinDefault: boolean;
}

export interface SummaryChapter {
  timestamp: string;
  seconds: number;
  title: string;
  summary: string;
}

export interface VideoSummaryResult {
  tldr: string;
  keyPoints: string[];
  chapters: SummaryChapter[];
  actionItems: string[];
  droppedHallucinatedChapters: number;
  hasGroundedChapters: boolean;
}

export interface ChunkSummaryResult {
  chunkIndex: number;
  totalChunks: number;
  sectionSummary: string;
  keyPoints: string[];
  chapters: SummaryChapter[];
  actionItems: string[];
  droppedHallucinatedChapters: number;
}

export type ParseSummaryResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const SRT_TIMECODE_LINE_RE =
  /^(\d{1,2}:[0-5]\d:[0-5]\d(?:[.,]\d{1,3})?|\d{1,2}:[0-5]\d(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:[0-5]\d:[0-5]\d(?:[.,]\d{1,3})?|\d{1,2}:[0-5]\d(?:[.,]\d{1,3})?)(?:[^\S\r\n].*)?$/;

/**
 * Matches a line-leading transcript timecode anchor:
 * - `[00:30] Intro`, `(01:02:15) Intro`, `00:30 Intro`, `- 00:30 Intro`
 * - Supports optional fractional milliseconds and trailing punctuation (`.`, `,`, `!`, `?`, `:`, `;`, `-`, `–`, `—`)
 *   while excluding trailing punctuation from the captured timestamp token.
 */
const LINE_TIMESTAMP_ANCHOR_RE =
  /^\s*(?:[-*•]\s+)?(?:\[\s*(\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d)(?:[.,]\d{1,3})?\s*\]|\(\s*(\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d)(?:[.,]\d{1,3})?\s*\)|(\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d)(?:[.,]\d{1,3})?)(?=$|\s|[\-–—]|(?:[.,!?;:]+(?=$|\s)))/;

/**
 * Matches explicitly bracketed `[MM:SS]` or `[HH:MM:SS]` timecode anchors appearing inline
 * (e.g. collapsed single-line caption exports) without matching spoken clock times in prose.
 */
const INLINE_TIMESTAMP_RE =
  /\[\s*(\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d)(?:[.,]\d{1,3})?\s*\](?=$|\s|[\-–—]|(?:[.,!?;:]+(?=$|\s)))/g;

const CLOCK_MERIDIEM_OR_TZ_SUFFIX_RE =
  /^\s*(?:a\.?m\.?|p\.?m\.?|utc|gmt|est|edt|cst|cdt|mst|mdt|pst|pdt|ist|cet|cest|bst|jst|aest)\b/i;

const WRAPPED_CLOCK_PREPOSITION_LINE_RE =
  /\b(?:at|by|from|to|until|till|around|before|after|between|about)\s*$/i;

/**
 * Parses `MM:SS` or `HH:MM:SS` strings (with optional brackets, fractional ms, or trailing sentence punctuation)
 * into whole non-negative seconds.
 */
export function parseTimestampSeconds(rawToken: string): number | null {
  if (typeof rawToken !== "string") return null;
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^[\[("']+/, "").replace(/[)\]"'.,!?;:]+$/, "");
  if (!cleaned) return null;
  const withoutMs = cleaned.replace(/[.,]\d{1,3}$/, "");
  const parts = withoutMs.split(":");
  if (parts.length !== 2 && parts.length !== 3) {
    return null;
  }
  const nums = parts.map((p) => {
    if (!/^\d+$/.test(p)) return Number.NaN;
    return Number.parseInt(p, 10);
  });
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }

  if (parts.length === 2) {
    const [mins, secs] = nums as [number, number];
    if (secs >= 60 || mins > 999) return null;
    return mins * 60 + secs;
  }

  const [hours, mins, secs] = nums as [number, number, number];
  if (mins >= 60 || secs >= 60 || hours > 99) return null;
  return hours * 3600 + mins * 60 + secs;
}

/**
 * Formats integer seconds canonically as `MM:SS` or `HH:MM:SS`.
 */
export function formatTimestampLabel(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.round(totalSeconds) : 0;
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Normalizes line endings and redundant blank lines while preserving line structure and timestamps.
 */
export function normalizeTranscriptText(raw: string): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Converts uploaded `.srt` / `.vtt` subtitle text into clean `[MM:SS] caption` lines,
 * or returns normalized plain text for `.txt` / `.md` files.
 */
export function normalizeImportedTextContent(rawContent: string, filename: string): string {
  const normalized = normalizeTranscriptText(rawContent);
  if (!normalized) return "";

  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const looksLikeCaptionFile =
    ext === "srt" ||
    ext === "vtt" ||
    /^WEBVTT(?:\s|$)/i.test(normalized) ||
    SRT_TIMECODE_LINE_RE.test(normalized.split("\n")[0] ?? "") ||
    normalized.includes("-->");

  if (!looksLikeCaptionFile) {
    return normalized;
  }

  const lines = normalized.split("\n");
  const out: string[] = [];
  let pendingStartLabel: string | null = null;
  let currentBlockLines: string[] = [];
  let skipMetadataBlock = false;

  const flushCue = () => {
    const joined = currentBlockLines.join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (joined) {
      out.push(pendingStartLabel ? `[${pendingStartLabel}] ${joined}` : joined);
    }
    pendingStartLabel = null;
    currentBlockLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();

    if (!trimmed) {
      skipMetadataBlock = false;
      flushCue();
      continue;
    }

    if (skipMetadataBlock) {
      continue;
    }

    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/i.test(trimmed) && out.length === 0 && !pendingStartLabel) {
      if (/^(?:STYLE|REGION|NOTE)(?:\s|$)/i.test(trimmed)) {
        skipMetadataBlock = true;
      }
      continue;
    }

    const tcMatch = trimmed.match(SRT_TIMECODE_LINE_RE);
    if (tcMatch) {
      flushCue();
      const secs = parseTimestampSeconds(tcMatch[1] ?? "");
      pendingStartLabel = secs !== null ? formatTimestampLabel(secs) : null;
      continue;
    }

    // Drop numeric SRT cue indices immediately preceding a timecode line
    if (/^\d+$/.test(trimmed) && i + 1 < lines.length && SRT_TIMECODE_LINE_RE.test(lines[i + 1]!.trim())) {
      continue;
    }

    currentBlockLines.push(trimmed);
  }

  flushCue();
  return out.length > 0 ? out.join("\n") : normalized;
}

/**
 * Extracts verified timestamps directly present as structural timecode anchors in transcript text
 * without guessing, interpolation, or misclassifying natural-language clock references in prose.
 */
export function extractSourceTimestamps(transcript: string): ExtractedTimestamp[] {
  const normalized = normalizeTranscriptText(transcript);
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const found: ExtractedTimestamp[] = [];
  let prevLineHadTimestamp = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]!;
    // Skip URLs so path/port segments aren't misread as timestamps
    if (/^https?:\/\//i.test(line.trim())) {
      prevLineHadTimestamp = false;
      continue;
    }

    let lineHadTimestamp = false;
    let scanOffset = 0;
    const lineMatch = line.match(LINE_TIMESTAMP_ANCHOR_RE);
    if (lineMatch) {
      const token = lineMatch[1] ?? lineMatch[2] ?? lineMatch[3];
      const isBareUnbracketed = Boolean(lineMatch[3]);
      const prevLine = lineIdx > 0 ? lines[lineIdx - 1]!.trim() : "";
      const isWrappedClockProse =
        isBareUnbracketed &&
        !prevLineHadTimestamp &&
        prevLine.length > 0 &&
        WRAPPED_CLOCK_PREPOSITION_LINE_RE.test(prevLine);
      const afterAnchor = line.slice(lineMatch[0].length);
      const hasClockSuffix = CLOCK_MERIDIEM_OR_TZ_SUFFIX_RE.test(afterAnchor);

      if (token && !isWrappedClockProse && !hasClockSuffix) {
        const seconds = parseTimestampSeconds(token);
        if (seconds !== null) {
          found.push({
            seconds,
            raw: token,
            normalized: formatTimestampLabel(seconds),
            lineIndex: lineIdx,
          });
          lineHadTimestamp = true;
        }
      }
      scanOffset = lineMatch[0].length;
    }

    INLINE_TIMESTAMP_RE.lastIndex = scanOffset;
    let match: RegExpExecArray | null;
    while ((match = INLINE_TIMESTAMP_RE.exec(line)) !== null) {
      const token = match[1];
      if (!token) continue;
      // Guard against inside-URL matches and clock meridiem/timezone suffixes
      const prefix = line.slice(0, match.index);
      if (/https?:\/\/\S*$/i.test(prefix)) continue;
      const afterInline = line.slice(match.index + match[0].length);
      if (CLOCK_MERIDIEM_OR_TZ_SUFFIX_RE.test(afterInline)) continue;

      const seconds = parseTimestampSeconds(token);
      if (seconds === null) continue;
      found.push({
        seconds,
        raw: token,
        normalized: formatTimestampLabel(seconds),
        lineIndex: lineIdx,
      });
      lineHadTimestamp = true;
    }

    prevLineHadTimestamp = lineHadTimestamp;
  }

  return found;
}

/**
 * Serializes AI gateway transcription output into editable transcript text.
 * Only attaches `[MM:SS]` anchors when `timingSource === "provider"` and genuine segments exist.
 * When `timingSource === "estimated"` or segments are missing, returns untimed plain text cleanly
 * and never reports estimated/spoken text as having verified source timestamps.
 */
export function formatTranscriptionToTranscript(params: {
  text: string;
  timingSource: TranscriptionTimingSource;
  segments?: TranscriptionSegment[];
}): {
  transcript: string;
  timingSource: TranscriptionTimingSource;
  hasVerifiedTimestamps: boolean;
  segmentCount: number;
} {
  const cleanFallback = normalizeTranscriptText(params.text);

  if (
    params.timingSource === "provider" &&
    Array.isArray(params.segments) &&
    params.segments.length > 0
  ) {
    const validSegments = params.segments
      .filter(
        (seg) =>
          Boolean(seg) &&
          typeof seg.text === "string" &&
          seg.text.trim().length > 0 &&
          Number.isFinite(seg.start) &&
          Number.isFinite(seg.end) &&
          seg.end > Math.max(0, seg.start),
      )
      .sort((a, b) => a.start - b.start || a.end - b.end);

    if (validSegments.length > 0) {
      const lines = validSegments.map((seg) => {
        const label = formatTimestampLabel(Math.max(0, seg.start));
        const speaker = seg.speaker?.trim();
        const body = seg.text.replace(/\s+/g, " ").trim();
        return speaker ? `[${label}] ${speaker}: ${body}` : `[${label}] ${body}`;
      });
      return {
        transcript: lines.join("\n"),
        timingSource: "provider",
        hasVerifiedTimestamps: true,
        segmentCount: validSegments.length,
      };
    }
  }

  return {
    transcript: cleanFallback,
    timingSource: "estimated",
    hasVerifiedTimestamps: false,
    segmentCount: 0,
  };
}

/**
 * Validates transcript input with explicit bounds (no silent truncation).
 */
export function validateTranscriptInput(raw: string): TranscriptValidationResult {
  const value = typeof raw === "string" ? raw : "";
  if (hasControlOrMalformedChars(value)) {
    return {
      ok: false,
      code: "malformed",
      error: "Transcript contains unsupported control or malformed characters.",
    };
  }

  const text = normalizeTranscriptText(value);
  if (!text) {
    return {
      ok: false,
      code: "empty",
      error: "Please paste a video transcript or upload an audio/video file first.",
    };
  }

  if (
    text.length < VIDEO_SUMMARIZER_MIN_CHARS ||
    countAlnumChars(text) < VIDEO_SUMMARIZER_MIN_ALNUM_CHARS
  ) {
    return {
      ok: false,
      code: "too_short",
      error: `Transcript is too short (${text.length} characters). Provide at least ${VIDEO_SUMMARIZER_MIN_CHARS} meaningful characters to summarize.`,
    };
  }

  if (text.length > VIDEO_SUMMARIZER_MAX_CHARS) {
    return {
      ok: false,
      code: "too_long",
      error: `Transcript exceeds the ${VIDEO_SUMMARIZER_MAX_CHARS.toLocaleString("en-US")}-character maximum (${text.length.toLocaleString("en-US")} characters provided). Split the transcript into separate parts instead of truncating.`,
    };
  }

  const timestamps = extractSourceTimestamps(text);
  const words = text.split(/\s+/).filter(Boolean).length;

  return {
    ok: true,
    text,
    charCount: text.length,
    wordCount: words,
    timestamps,
    hasTimestamps: timestamps.length > 0,
  };
}

function searchBoundaryInRange(
  text: string,
  rangeStart: number,
  rangeEnd: number,
): number | null {
  if (rangeEnd <= rangeStart) return null;
  const slice = text.slice(rangeStart, rangeEnd);

  // 1. Prefer paragraph break
  const paraRel = slice.lastIndexOf("\n\n");
  if (paraRel !== -1) {
    return rangeStart + paraRel + 2;
  }

  // 2. Prefer newline boundary so timestamped lines stay whole
  const lineRel = slice.lastIndexOf("\n");
  if (lineRel !== -1) {
    return rangeStart + lineRel + 1;
  }

  // 3. Prefer sentence ending (scan backwards linearly)
  for (let i = slice.length - 2; i >= 0; i--) {
    const ch = slice[i];
    const next = slice[i + 1];
    if ((ch === "." || ch === "!" || ch === "?") && (next === " " || next === "\n")) {
      return rangeStart + i + 2;
    }
  }

  // 4. Word boundary (never cut mid-word)
  const spaceRel = slice.lastIndexOf(" ");
  if (spaceRel !== -1) {
    return rangeStart + spaceRel + 1;
  }

  return null;
}

function findBoundarySplitOffset(
  text: string,
  start: number,
  maxLength: number,
  minEndOffset: number,
): number {
  const hardEnd = Math.min(text.length, start + maxLength);
  if (hardEnd >= text.length) {
    return text.length;
  }

  const requiredMin = Math.min(hardEnd, Math.max(start + 1, minEndOffset));
  const preferredFloor = Math.max(requiredMin, start + Math.floor(maxLength * 0.5));

  // Prefer natural boundaries in the upper half while respecting the 4-chunk remaining capacity floor
  const upperMatch = searchBoundaryInRange(text, preferredFloor, hardEnd);
  if (upperMatch !== null && upperMatch >= requiredMin) {
    return upperMatch;
  }

  // Fallback inside [requiredMin, hardEnd] before falling back to hard slice
  const minMatch = searchBoundaryInRange(text, requiredMin, preferredFloor);
  if (minMatch !== null && minMatch >= requiredMin) {
    return minMatch;
  }

  // Safe hard split when unbroken text has no boundary in [requiredMin, hardEnd]
  return hardEnd;
}

/**
 * Splits a normalized transcript into chronological chunks under `maxChunkChars`,
 * enforcing `VIDEO_SUMMARIZER_MAX_CHUNK_COUNT` (4 chunks) for all valid transcripts up to
 * 120,000 characters while preserving line/sentence/word boundaries and never truncating content.
 */
export function splitTranscriptIntoChunks(
  normalizedText: string,
  maxChunkChars = VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS,
  maxChunks = VIDEO_SUMMARIZER_MAX_CHUNK_COUNT,
): TranscriptChunk[] {
  const text = normalizeTranscriptText(normalizedText);
  if (!text) return [];

  const safeMax = Math.max(200, Math.trunc(maxChunkChars));
  const safeMaxChunks = Math.max(1, Math.trunc(maxChunks));
  if (text.length <= safeMax) {
    const timestamps = extractSourceTimestamps(text);
    return [
      {
        index: 0,
        total: 1,
        text,
        charCount: text.length,
        timestamps,
        startTimestamp: timestamps[0]?.normalized ?? null,
        endTimestamp: timestamps[timestamps.length - 1]?.normalized ?? null,
      },
    ];
  }

  const rawChunks: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    while (cursor < text.length && (text[cursor] === "\n" || text[cursor] === " ")) {
      cursor++;
    }
    if (cursor >= text.length) break;

    const slotsRemainingAfterThis = Math.max(0, safeMaxChunks - 1 - rawChunks.length);
    const maxRemainingCapacity = slotsRemainingAfterThis * safeMax;
    const minEndOffset = Math.max(cursor + 1, text.length - maxRemainingCapacity);

    const end = findBoundarySplitOffset(text, cursor, safeMax, minEndOffset);
    const segment = text.slice(cursor, end).trim();
    if (segment.length > 0) {
      rawChunks.push(segment);
    }
    cursor = end;
  }

  const total = rawChunks.length;
  return rawChunks.map((chunkText, index) => {
    const timestamps = extractSourceTimestamps(chunkText);
    return {
      index,
      total,
      text: chunkText,
      charCount: chunkText.length,
      timestamps,
      startTimestamp: timestamps[0]?.normalized ?? null,
      endTimestamp: timestamps[timestamps.length - 1]?.normalized ?? null,
    };
  });
}

/**
 * Computes the explicit AI gateway request budget before execution so callers
 * can understand rate-limit usage (default visitor limit is 6 requests/minute).
 */
export function calculateCallBudget(params: {
  textLength: number;
  includesTranscription?: boolean;
}): CallBudgetEstimate {
  const transcriptionCalls = params.includesTranscription ? 1 : 0;
  if (params.textLength <= VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS) {
    const totalCalls = 1 + transcriptionCalls;
    return {
      strategy: "single_pass",
      chunkCount: 1,
      maxChunkCount: 1,
      summarizationCalls: 1,
      maxSummarizationCalls: 1,
      transcriptionCalls,
      totalCalls,
      maxTotalCalls: totalCalls,
      exceedsVisitorPerMinDefault: totalCalls > 6,
    };
  }

  const chunkCount = Math.min(
    VIDEO_SUMMARIZER_MAX_CHUNK_COUNT,
    Math.max(2, Math.ceil(params.textLength / VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS)),
  );
  const maxChunkCount = VIDEO_SUMMARIZER_MAX_CHUNK_COUNT;
  const summarizationCalls = chunkCount + 1; // sequential chunk map + 1 reduce merge
  const maxSummarizationCalls = maxChunkCount + 1;
  const totalCalls = summarizationCalls + transcriptionCalls;
  const maxTotalCalls = maxSummarizationCalls + transcriptionCalls;
  return {
    strategy: "map_reduce",
    chunkCount,
    maxChunkCount,
    summarizationCalls,
    maxSummarizationCalls,
    transcriptionCalls,
    totalCalls,
    maxTotalCalls,
    exceedsVisitorPerMinDefault: maxTotalCalls > 6,
  };
}

function getPresetLabel(presetId: VideoSummaryPresetId): string {
  return (
    VIDEO_SUMMARIZER_PRESETS.find((p) => p.id === presetId)?.label ??
    "General Summary"
  );
}

function formatAllowedTimestampsHint(timestamps: ExtractedTimestamp[]): string {
  if (timestamps.length === 0) {
    return "Source timestamps: NONE AVAILABLE (you MUST return \"chapters\": []).";
  }
  const unique = Array.from(new Set(timestamps.map((t) => t.normalized)));
  const preview = unique.slice(0, 60).join(", ");
  const suffix = unique.length > 60 ? ` ... (+${unique.length - 60} more in transcript)` : "";
  return `Verified source timestamps available (${unique.length}): ${preview}${suffix}`;
}

export function buildSinglePassPromptInput(params: {
  transcript: string;
  preset: VideoSummaryPresetId;
  separateSpeaker: boolean;
  timestamps: ExtractedTimestamp[];
}): string {
  const speakerRule = params.separateSpeaker
    ? "Speaker Attribution: Preserve and name distinct speakers when present in the transcript."
    : "Speaker Attribution: Focus on ideas and decisions concisely.";

  return [
    "Mode: single-pass",
    `Preset: ${getPresetLabel(params.preset)}`,
    speakerRule,
    formatAllowedTimestampsHint(params.timestamps),
    "",
    "Transcript:",
    params.transcript,
  ].join("\n");
}

export function buildChunkMapPromptInput(params: {
  chunk: TranscriptChunk;
  preset: VideoSummaryPresetId;
  separateSpeaker: boolean;
}): string {
  const speakerRule = params.separateSpeaker
    ? "Speaker Attribution: Note distinct speaker contributions if present."
    : "Speaker Attribution: Standard topical summary.";
  const rangeLabel =
    params.chunk.startTimestamp && params.chunk.endTimestamp
      ? `${params.chunk.startTimestamp} to ${params.chunk.endTimestamp}`
      : "untimed";

  return [
    "Mode: chunk-map",
    `Chunk: ${params.chunk.index + 1} of ${params.chunk.total}`,
    `Chunk Time Range: ${rangeLabel}`,
    `Preset: ${getPresetLabel(params.preset)}`,
    speakerRule,
    formatAllowedTimestampsHint(params.chunk.timestamps),
    "",
    "Transcript Chunk:",
    params.chunk.text,
  ].join("\n");
}

export function buildReducePromptInput(params: {
  chunkSummaries: ChunkSummaryResult[];
  preset: VideoSummaryPresetId;
  separateSpeaker: boolean;
  allSourceTimestamps: ExtractedTimestamp[];
}): string {
  const speakerRule = params.separateSpeaker
    ? "Speaker Attribution: Keep distinct speaker attributions consistent across sections."
    : "Speaker Attribution: Standard topical consolidation.";

  const serializedChunks = params.chunkSummaries.map((c) => ({
    chunk: `${c.chunkIndex + 1}/${c.totalChunks}`,
    sectionSummary: c.sectionSummary,
    keyPoints: c.keyPoints,
    chapters: c.chapters.map((ch) => ({
      timestamp: ch.timestamp,
      title: ch.title,
      summary: ch.summary,
    })),
    actionItems: c.actionItems,
  }));

  return [
    "Mode: reduce",
    `Total Chunks Merged: ${params.chunkSummaries.length}`,
    `Preset: ${getPresetLabel(params.preset)}`,
    speakerRule,
    formatAllowedTimestampsHint(params.allSourceTimestamps),
    "",
    "Ordered Chunk Summaries (JSON):",
    JSON.stringify(serializedChunks, null, 2),
  ].join("\n");
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function deduplicateStrings(items: unknown[], maxItems = 12): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of items) {
    if (typeof item !== "string") continue;
    const cleaned = item.replace(/\s+/g, " ").trim();
    if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) continue;
    const key = cleaned
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }

  return result;
}

function groundChaptersAgainstTimestamps(
  rawChapters: unknown,
  sourceTimestamps: ExtractedTimestamp[],
): { chapters: SummaryChapter[]; droppedCount: number } {
  if (!Array.isArray(rawChapters) || rawChapters.length === 0) {
    return { chapters: [], droppedCount: 0 };
  }

  // Strictly forbid chapters when the source transcript contains zero verified timestamps
  if (sourceTimestamps.length === 0) {
    return { chapters: [], droppedCount: rawChapters.length };
  }

  const validSourceSeconds = Array.from(new Set(sourceTimestamps.map((t) => t.seconds))).sort(
    (a, b) => a - b,
  );

  let droppedCount = 0;
  const accepted: SummaryChapter[] = [];
  const seenSeconds = new Set<number>();

  for (const entry of rawChapters) {
    if (!entry || typeof entry !== "object") {
      droppedCount++;
      continue;
    }
    const obj = entry as {
      timestamp?: unknown;
      title?: unknown;
      summary?: unknown;
    };
    const rawTs = typeof obj.timestamp === "string" ? obj.timestamp.trim() : "";
    const parsedSeconds = parseTimestampSeconds(rawTs);
    if (parsedSeconds === null) {
      droppedCount++;
      continue;
    }

    // Require timestamp to match an observed source timestamp (within <= 2s tolerance to handle formatting rounding)
    let matchedSourceSeconds: number | null = null;
    for (const srcSec of validSourceSeconds) {
      if (Math.abs(srcSec - parsedSeconds) <= 2) {
        matchedSourceSeconds = srcSec;
        break;
      }
    }

    if (matchedSourceSeconds === null) {
      droppedCount++;
      continue;
    }

    const title = typeof obj.title === "string" ? obj.title.replace(/\s+/g, " ").trim() : "";
    const summary =
      typeof obj.summary === "string" ? obj.summary.replace(/\s+/g, " ").trim() : "";

    if (!title) {
      droppedCount++;
      continue;
    }

    if (seenSeconds.has(matchedSourceSeconds)) {
      continue;
    }
    seenSeconds.add(matchedSourceSeconds);

    accepted.push({
      seconds: matchedSourceSeconds,
      timestamp: formatTimestampLabel(matchedSourceSeconds),
      title,
      summary,
    });
  }

  accepted.sort((a, b) => a.seconds - b.seconds);
  return { chapters: accepted, droppedCount };
}

const TLDR_TERMINAL_PUNCT_RE = /[.!?।。！？]/;
const TLDR_CLOSING_WRAPPER_RE = /["')\]”’]/;
const TLDR_NON_TERMINAL_ABBR_RE =
  /(?:^|[\s([{"'“‘])(?:e\.g|i\.e|vs|v|mr|mrs|ms|dr|prof|sr|jr|st|no|fig|approx)$/i;
const TLDR_CONTEXTUAL_ETC_RE = /(?:^|[\s([{"'“‘])etc$/i;

/**
 * Enforces an explicit 2-sentence maximum / concise structure on TL;DR output
 * without splitting inside decimal numbers (e.g. `98.5%`), version identifiers (e.g. `1.2.3`),
 * or common abbreviations.
 */
export function normalizeTwoSentenceTldr(rawTldr: string): string {
  if (typeof rawTldr !== "string") return "";
  const cleaned = rawTldr.replace(/\s+/g, " ").trim();
  if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) return "";

  const sentences: string[] = [];
  let sentenceStart = 0;
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i]!;
    if (!TLDR_TERMINAL_PUNCT_RE.test(ch)) {
      i++;
      continue;
    }

    let punctEnd = i + 1;
    while (punctEnd < cleaned.length && TLDR_TERMINAL_PUNCT_RE.test(cleaned[punctEnd]!)) {
      punctEnd++;
    }

    let closeEnd = punctEnd;
    while (closeEnd < cleaned.length && TLDR_CLOSING_WRAPPER_RE.test(cleaned[closeEnd]!)) {
      closeEnd++;
    }

    const atEnd = closeEnd >= cleaned.length;
    const followedBySpace = !atEnd && /\s/.test(cleaned[closeEnd]!);

    if (!atEnd && !followedBySpace) {
      // Mid-token period such as `98.5%`, `1.2.3`, `v2.0.1-rc.1`, or `nextjs.org`
      i = closeEnd;
      continue;
    }

    if (!atEnd && ch === "." && punctEnd === i + 1) {
      const beforeDot = cleaned.slice(sentenceStart, i);
      if (TLDR_NON_TERMINAL_ABBR_RE.test(beforeDot)) {
        i = closeEnd;
        continue;
      }
      if (TLDR_CONTEXTUAL_ETC_RE.test(beforeDot)) {
        let nextIdx = closeEnd;
        while (nextIdx < cleaned.length && /\s/.test(cleaned[nextIdx]!)) {
          nextIdx++;
        }
        const nextChar = nextIdx < cleaned.length ? cleaned[nextIdx]! : "";
        if (nextChar && !/\p{Lu}/u.test(nextChar)) {
          i = closeEnd;
          continue;
        }
      }
    }

    const segment = cleaned.slice(sentenceStart, closeEnd).trim();
    if (segment && /[\p{L}\p{N}]/u.test(segment)) {
      sentences.push(segment);
      if (sentences.length >= 2) {
        return sentences.join(" ");
      }
    }

    sentenceStart = closeEnd;
    while (sentenceStart < cleaned.length && /\s/.test(cleaned[sentenceStart]!)) {
      sentenceStart++;
    }
    i = sentenceStart;
  }

  const trailing = cleaned.slice(sentenceStart).trim();
  if (trailing && /[\p{L}\p{N}]/u.test(trailing) && sentences.length < 2) {
    sentences.push(trailing);
  }

  return sentences.slice(0, 2).join(" ");
}

/**
 * Validates and parses a final structured summary response (`single-pass` or `reduce`).
 */
export function parseVideoSummaryOutput(
  rawResponse: string,
  options: { sourceTimestamps: ExtractedTimestamp[]; priorDroppedChapters?: number },
): ParseSummaryResult<VideoSummaryResult> {
  if (typeof rawResponse !== "string" || !rawResponse.trim()) {
    return { ok: false, error: "AI returned an empty summary response." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFence(rawResponse));
  } catch {
    return {
      ok: false,
      error: "AI summary response was not valid structured JSON. Please retry.",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "AI summary response had an unexpected format. Please retry.",
    };
  }

  const obj = parsed as Record<string, unknown>;
  const rawTldr = typeof obj["tldr"] === "string" ? normalizeTwoSentenceTldr(obj["tldr"]) : "";
  const keyPoints = Array.isArray(obj["keyPoints"])
    ? deduplicateStrings(obj["keyPoints"], 8)
    : [];
  const actionItems = Array.isArray(obj["actionItems"])
    ? deduplicateStrings(obj["actionItems"], 10)
    : [];

  if (!rawTldr || keyPoints.length === 0) {
    return {
      ok: false,
      error: "AI summary response was missing required TL;DR or key points. Please retry.",
    };
  }

  const { chapters, droppedCount } = groundChaptersAgainstTimestamps(
    obj["chapters"],
    options.sourceTimestamps,
  );

  return {
    ok: true,
    data: {
      tldr: rawTldr,
      keyPoints,
      chapters,
      actionItems,
      droppedHallucinatedChapters: (options.priorDroppedChapters ?? 0) + droppedCount,
      hasGroundedChapters: chapters.length > 0,
    },
  };
}

/**
 * Validates and parses a Stage-1 chunk summary JSON payload.
 */
export function parseChunkSummaryOutput(
  rawResponse: string,
  options: { chunkIndex: number; totalChunks: number; chunkTimestamps: ExtractedTimestamp[] },
): ParseSummaryResult<ChunkSummaryResult> {
  if (typeof rawResponse !== "string" || !rawResponse.trim()) {
    return {
      ok: false,
      error: `Part ${options.chunkIndex + 1} returned an empty response.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFence(rawResponse));
  } catch {
    return {
      ok: false,
      error: `Part ${options.chunkIndex + 1} response was not valid JSON.`,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: `Part ${options.chunkIndex + 1} returned an invalid structure.`,
    };
  }

  const obj = parsed as Record<string, unknown>;
  const sectionSummary =
    typeof obj["sectionSummary"] === "string"
      ? obj["sectionSummary"].replace(/\s+/g, " ").trim()
      : typeof obj["tldr"] === "string"
        ? obj["tldr"].replace(/\s+/g, " ").trim()
        : "";
  const keyPoints = Array.isArray(obj["keyPoints"])
    ? deduplicateStrings(obj["keyPoints"], 8)
    : [];
  const actionItems = Array.isArray(obj["actionItems"])
    ? deduplicateStrings(obj["actionItems"], 8)
    : [];

  if (!sectionSummary && keyPoints.length === 0) {
    return {
      ok: false,
      error: `Part ${options.chunkIndex + 1} missed summary points.`,
    };
  }

  const { chapters, droppedCount } = groundChaptersAgainstTimestamps(
    obj["chapters"],
    options.chunkTimestamps,
  );

  return {
    ok: true,
    data: {
      chunkIndex: options.chunkIndex,
      totalChunks: options.totalChunks,
      sectionSummary: sectionSummary || keyPoints[0] || "",
      keyPoints,
      chapters,
      actionItems,
      droppedHallucinatedChapters: droppedCount,
    },
  };
}

/**
 * Formats a verified summary cleanly into GitHub-flavored Markdown for clipboard copy & `.md` export.
 */
export function formatVideoSummaryAsMarkdown(
  summary: VideoSummaryResult,
  options?: { presetLabel?: string },
): string {
  const lines: string[] = [];
  if (options?.presetLabel) {
    lines.push(`# Video Summary — ${options.presetLabel}`, "");
  } else {
    lines.push("# Video Summary", "");
  }

  lines.push("## TL;DR", summary.tldr, "");

  lines.push("## Key Points");
  for (const point of summary.keyPoints) {
    lines.push(`- ${point}`);
  }
  lines.push("");

  if (summary.chapters.length > 0) {
    lines.push("## Chapters");
    for (const ch of summary.chapters) {
      lines.push(ch.summary ? `- **${ch.timestamp} — ${ch.title}**: ${ch.summary}` : `- **${ch.timestamp} — ${ch.title}**`);
    }
    lines.push("");
  }

  if (summary.actionItems.length > 0) {
    lines.push("## Action Items & Decisions");
    for (const item of summary.actionItems) {
      lines.push(`- [ ] ${item}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim() + "\n";
}
