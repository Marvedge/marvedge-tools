/**
 * Subtitle cue splitting, validation, speaker attribution, and SRT / WebVTT serialization.
 */

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface ProviderTranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export const MAX_CUE_CHARS = 84;
export const MAX_CUE_WORDS = 12;

export function formatTimestamp(sec: number, separator: "," | "."): string {
  const safeSec = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;

  const hh = hours.toString().padStart(2, "0");
  const mm = mins.toString().padStart(2, "0");
  const ss = secs.toString().padStart(2, "0");
  const mmm = ms.toString().padStart(3, "0");

  return `${hh}:${mm}:${ss}${separator}${mmm}`;
}

const SPEAKER_LINE_RE =
  /^\[?([A-Za-z][A-Za-z0-9 _.-]{0,28}|Speaker\s*\d+)\]?:\s+([\s\S]+)$/i;

interface ParsedTurn {
  speaker?: string;
  text: string;
}

function splitTurns(rawText: string): ParsedTurn[] {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const turns: ParsedTurn[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const match = trimmed.match(SPEAKER_LINE_RE);
    if (match) {
      const speaker = match[1]?.replace(/\s+/g, " ").trim();
      const body = match[2]?.trim() ?? "";
      if (body) {
        turns.push({ speaker, text: body });
      }
      continue;
    }

    const prev = turns[turns.length - 1];
    if (prev && !prev.speaker) {
      prev.text = `${prev.text} ${trimmed}`;
    } else {
      turns.push({ text: trimmed });
    }
  }

  return turns;
}

/**
 * Splits text into readable subtitle chunks respecting sentence boundaries,
 * word boundaries (never cutting a word in the middle), and char/word limits.
 */
export function splitTextIntoCueChunks(
  text: string,
  maxChars = MAX_CUE_CHARS,
  maxWords = MAX_CUE_WORDS,
): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  // Split at sentence endings (. ! ?) when followed by whitespace/end, preserving punctuation.
  const sentences = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [normalized];
  const chunks: string[] = [];

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    const words = sentence.split(/\s+/).filter(Boolean);
    let currentWords: string[] = [];
    let currentLen = 0;

    for (const word of words) {
      const nextLen = currentWords.length === 0 ? word.length : currentLen + 1 + word.length;
      if (
        currentWords.length > 0 &&
        (currentWords.length >= maxWords || nextLen > maxChars)
      ) {
        chunks.push(currentWords.join(" "));
        currentWords = [word];
        currentLen = word.length;
      } else {
        currentWords.push(word);
        currentLen = nextLen;
      }
    }

    if (currentWords.length > 0) {
      chunks.push(currentWords.join(" "));
    }
  }

  return chunks;
}

function allocateTimedChunks(
  chunks: Array<{ text: string; speaker?: string }>,
  startSec: number,
  endSec: number,
): SubtitleCue[] {
  if (chunks.length === 0) return [];

  const totalDuration = Math.max(0.1, endSec - startSec);
  const totalWeight = chunks.reduce((acc, c) => acc + Math.max(1, c.text.length), 0);

  let cursor = startSec;
  return chunks.map((chunk, idx) => {
    const isLast = idx === chunks.length - 1;
    const sliceDur = isLast
      ? Math.max(0.05, endSec - cursor)
      : (Math.max(1, chunk.text.length) / totalWeight) * totalDuration;
    const cueStart = cursor;
    const cueEnd = isLast ? Math.max(cueStart + 0.05, endSec) : cueStart + sliceDur;
    cursor = cueEnd;

    return {
      start: Number(cueStart.toFixed(3)),
      end: Number(cueEnd.toFixed(3)),
      text: chunk.text,
      ...(chunk.speaker ? { speaker: chunk.speaker } : {}),
    };
  });
}

/**
 * Builds ordered, non-overlapping subtitle cues.
 * When provider segments exist, preserves their start/end bounds and speaker attribution
 * without inventing timing beyond splitting oversized segments across their actual interval.
 */
export function buildCues(
  text: string,
  duration: number,
  segments?: ProviderTranscriptSegment[],
): SubtitleCue[] {
  if (segments && segments.length > 0) {
    const validSegments = segments
      .filter(
        (seg) =>
          typeof seg.text === "string" &&
          seg.text.trim().length > 0 &&
          Number.isFinite(seg.start) &&
          Number.isFinite(seg.end) &&
          seg.end > Math.max(0, seg.start),
      )
      .map((seg) => ({
        start: Math.max(0, seg.start),
        end: seg.end,
        text: seg.text.trim(),
        ...(seg.speaker?.trim() ? { speaker: seg.speaker.trim() } : {}),
      }))
      .sort((a, b) => a.start - b.start || a.end - b.end);

    if (validSegments.length > 0) {
      const cues: SubtitleCue[] = [];
      let prevEnd = 0;

      for (const seg of validSegments) {
        const clampedStart = Math.max(seg.start, prevEnd);
        const clampedEnd = Math.max(clampedStart + 0.05, seg.end);
        const turns = splitTurns(seg.text);
        const chunkItems: Array<{ text: string; speaker?: string }> = [];

        for (const turn of turns) {
          const speaker = seg.speaker || turn.speaker;
          for (const part of splitTextIntoCueChunks(turn.text)) {
            chunkItems.push({ text: part, ...(speaker ? { speaker } : {}) });
          }
        }

        const timed = allocateTimedChunks(chunkItems, clampedStart, clampedEnd);
        for (const cue of timed) {
          cues.push(cue);
          prevEnd = cue.end;
        }
      }

      if (cues.length > 0) {
        return cues;
      }
    }
  }

  const turns = splitTurns(text);
  const chunkItems: Array<{ text: string; speaker?: string }> = [];

  for (const turn of turns) {
    for (const part of splitTextIntoCueChunks(turn.text)) {
      chunkItems.push({ text: part, ...(turn.speaker ? { speaker: turn.speaker } : {}) });
    }
  }

  if (chunkItems.length === 0) {
    return [];
  }

  const safeDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : Math.max(3, chunkItems.length * 2.5);

  return allocateTimedChunks(chunkItems, 0, safeDuration);
}

export interface CueValidationResult {
  valid: boolean;
  errors: Record<number, string>;
  summary: string | null;
}

export function validateSubtitleCues(cues: SubtitleCue[]): CueValidationResult {
  const errors: Record<number, string> = {};

  if (!Array.isArray(cues) || cues.length === 0) {
    return {
      valid: false,
      errors,
      summary: "No subtitle cues available to export.",
    };
  }

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]!;
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end)) {
      errors[i] = `Cue #${i + 1} has an invalid timestamp.`;
      continue;
    }
    if (cue.start < 0) {
      errors[i] = `Cue #${i + 1} start time cannot be negative.`;
      continue;
    }
    if (cue.end <= cue.start) {
      errors[i] = `Cue #${i + 1} end time must be greater than start time.`;
      continue;
    }
    if (!cue.text || !cue.text.trim()) {
      errors[i] = `Cue #${i + 1} caption text cannot be empty.`;
      continue;
    }
    if (i > 0) {
      const prev = cues[i - 1]!;
      if (Number.isFinite(prev.end) && cue.start + 0.0005 < prev.end) {
        errors[i] = `Cue #${i + 1} overlaps or precedes Cue #${i} (${prev.end.toFixed(2)}s).`;
      }
    }
  }

  const firstIdx = Object.keys(errors)[0];
  return {
    valid: firstIdx === undefined,
    errors,
    summary: firstIdx !== undefined ? errors[Number(firstIdx)]! : null,
  };
}

/**
 * Sanitizes cue text so blank lines (\n\n) or literal "-->" cannot break SRT or WebVTT syntax.
 */
export function sanitizeCueTextForExport(rawText: string, format: "srt" | "vtt"): string {
  const lines = rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/-->/g, "→").trim())
    .filter(Boolean);

  if (lines.length === 0) return "";

  if (format === "vtt") {
    return lines
      .map((line) =>
        /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/i.test(line) ? `\u200B${line}` : line,
      )
      .join("\n");
  }

  return lines.join("\n");
}

function sanitizeSpeakerLabel(rawSpeaker?: string): string | null {
  if (!rawSpeaker) return null;
  const cleaned = rawSpeaker
    .replace(/[\r\n<>]/g, " ")
    .replace(/-->/g, "→")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || null;
}

export function formatSrt(cues: SubtitleCue[]): string {
  const validCues = cues.filter(
    (c) =>
      Number.isFinite(c.start) &&
      Number.isFinite(c.end) &&
      c.start >= 0 &&
      c.end > c.start &&
      Boolean(sanitizeCueTextForExport(c.text, "srt")),
  );

  if (validCues.length === 0) return "";

  return validCues
    .map((c, i) => {
      const body = sanitizeCueTextForExport(c.text, "srt");
      const speaker = sanitizeSpeakerLabel(c.speaker);
      const rendered = speaker ? `${speaker}: ${body}` : body;
      return `${i + 1}\n${formatTimestamp(c.start, ",")} --> ${formatTimestamp(c.end, ",")}\n${rendered}\n`;
    })
    .join("\n");
}

export function formatVtt(cues: SubtitleCue[]): string {
  const validCues = cues.filter(
    (c) =>
      Number.isFinite(c.start) &&
      Number.isFinite(c.end) &&
      c.start >= 0 &&
      c.end > c.start &&
      Boolean(sanitizeCueTextForExport(c.text, "vtt")),
  );

  if (validCues.length === 0) {
    return "WEBVTT\n\n";
  }

  return (
    "WEBVTT\n\n" +
    validCues
      .map((c) => {
        const body = sanitizeCueTextForExport(c.text, "vtt");
        const speaker = sanitizeSpeakerLabel(c.speaker);
        const rendered = speaker ? `<v ${speaker}>${body}` : body;
        return `${formatTimestamp(c.start, ".")} --> ${formatTimestamp(c.end, ".")}\n${rendered}\n`;
      })
      .join("\n")
  );
}

export function formatPlainTranscript(cues: SubtitleCue[]): string {
  return cues
    .map((c) => {
      const text = c.text.replace(/\s+/g, " ").trim();
      if (!text) return "";
      const speaker = sanitizeSpeakerLabel(c.speaker);
      return speaker ? `${speaker}: ${text}` : text;
    })
    .filter(Boolean)
    .join("\n");
}
