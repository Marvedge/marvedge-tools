/**
 * Client- and server-safe helpers for the AI YouTube Title & Description Generator.
 * Handles input validation, prompt payload construction, and resilient output parsing.
 */

export type YoutubeToneOption =
  | "Curiosity"
  | "How-to"
  | "Listicle"
  | "Bold & punchy"
  | "Storytelling";

export type YoutubeVideoFormat = "long" | "shorts";
export type YoutubeInputMode = "topic" | "transcript";

export const YOUTUBE_MIN_INPUT_CHARS = 3;
export const YOUTUBE_MIN_ALNUM_CHARS = 3;
export const YOUTUBE_MAX_INPUT_CHARS = 39_500;
export const YOUTUBE_MAX_KEYWORD_CHARS = 120;
export const YOUTUBE_MIN_DISTINCT_TITLES = 3;
export const YOUTUBE_MAX_TITLES = 5;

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

export function inferYoutubeInputMode(source: string): YoutubeInputMode {
  const trimmed = source.trim();
  if (
    trimmed.length >= 600 ||
    /\[\d{1,2}:\d{2}\]|\d{1,2}:\d{2}:\d{2}/.test(trimmed) ||
    trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0).length >= 6
  ) {
    return "transcript";
  }
  return "topic";
}

export type YoutubeInputValidationResult =
  | {
      ok: true;
      source: string;
      keyword: string;
      inputMode: YoutubeInputMode;
    }
  | {
      ok: false;
      error: string;
    };

export function validateYoutubeInput(params: {
  source: string;
  keyword?: string;
  inputMode?: YoutubeInputMode | "auto";
}): YoutubeInputValidationResult {
  const rawSource = typeof params.source === "string" ? params.source : "";
  const rawKeyword = typeof params.keyword === "string" ? params.keyword : "";

  if (hasControlOrMalformedChars(rawSource)) {
    return {
      ok: false,
      error: "Input contains unsupported control or malformed characters.",
    };
  }

  if (hasControlOrMalformedChars(rawKeyword)) {
    return {
      ok: false,
      error: "Target keyword contains unsupported control or malformed characters.",
    };
  }

  const trimmedSource = rawSource.trim();
  if (!trimmedSource) {
    return {
      ok: false,
      error: "Please enter a video topic or transcript first.",
    };
  }

  if (
    trimmedSource.length < YOUTUBE_MIN_INPUT_CHARS ||
    countAlnumChars(trimmedSource) < YOUTUBE_MIN_ALNUM_CHARS
  ) {
    return {
      ok: false,
      error: `Please enter a meaningful video topic or transcript (at least ${YOUTUBE_MIN_INPUT_CHARS} characters).`,
    };
  }

  if (trimmedSource.length > YOUTUBE_MAX_INPUT_CHARS) {
    return {
      ok: false,
      error: `Topic or transcript is too long (${trimmedSource.length.toLocaleString()} characters). Maximum allowed is ${YOUTUBE_MAX_INPUT_CHARS.toLocaleString()} characters.`,
    };
  }

  const trimmedKeyword = rawKeyword.trim();
  if (trimmedKeyword.length > YOUTUBE_MAX_KEYWORD_CHARS) {
    return {
      ok: false,
      error: `Target keyword cannot exceed ${YOUTUBE_MAX_KEYWORD_CHARS} characters.`,
    };
  }

  if (trimmedKeyword.length > 0 && countAlnumChars(trimmedKeyword) < 2) {
    return {
      ok: false,
      error: "Please enter a valid target keyword or leave it blank.",
    };
  }

  const inputMode =
    params.inputMode && params.inputMode !== "auto"
      ? params.inputMode
      : inferYoutubeInputMode(trimmedSource);

  return {
    ok: true,
    source: trimmedSource,
    keyword: trimmedKeyword,
    inputMode,
  };
}

export function buildYoutubePromptInput(params: {
  format: YoutubeVideoFormat;
  keyword: string;
  tone: YoutubeToneOption;
  source: string;
  inputMode?: YoutubeInputMode;
}): string {
  const mode = params.inputMode ?? inferYoutubeInputMode(params.source);
  return `Format: ${params.format === "long" ? "Long Video (16:9)" : "YouTube Shorts (9:16)"}
Input Type: ${mode === "transcript" ? "Video Transcript" : "Video Topic & Notes"}
Target Keyword: ${params.keyword || "(infer relevant SEO keywords from input)"}
Tone: ${params.tone}
Video Topic or Transcript:
${params.source}`;
}

const NUMBERED_TITLE_LINE_RE = /^\s*(?:[-*•]\s*)?\d+[\.\):]\s+/;

function cleanTitleLine(line: string): string {
  let cleaned = line.trim();
  if (!cleaned) return "";

  if (/^(?:titles?|options?|here are.*)$/i.test(cleaned.replace(/[:*#]/g, "").trim())) {
    return "";
  }

  cleaned = cleaned
    .replace(/^\s*(?:[-*•]\s*)?\d+[\.\):]\s*/, "")
    .replace(/^\s*[-*•]\s+/, "")
    .trim();

  // Unwrap symmetrical markdown bold/italic/quote wrappers around a title
  cleaned = cleaned
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .replace(/^\*(.+)\*$/, "$1")
    .replace(/^"(.+)"$/, "$1")
    .trim();

  return cleaned;
}

function deduplicateTitles(candidates: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const rawTitle of candidates) {
    const normalizedKey = rawTitle.replace(/\s+/g, " ").trim().toLowerCase();
    if (!normalizedKey || seen.has(normalizedKey)) continue;
    seen.add(normalizedKey);
    unique.push(rawTitle.trim());
    if (unique.length >= YOUTUBE_MAX_TITLES) break;
  }

  return unique;
}

function isPlaceholderText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^\[(?:title|description|insert|placeholder)[^\]]*\]$/i.test(trimmed)) {
    return true;
  }
  return countAlnumChars(trimmed) < 3;
}

export function parseYoutubeOutput(
  raw: string,
): { titles: string[]; description: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { titles: [], description: "" };
  }

  const normalized = raw.replace(/\r\n?/g, "\n");
  const titlesMarker = "---TITLES---";
  const descriptionMarker = "---DESCRIPTION---";

  const titlesIdx = normalized.indexOf(titlesMarker);
  const descIdx = normalized.indexOf(descriptionMarker);

  if (titlesIdx !== -1 && descIdx !== -1 && titlesIdx < descIdx) {
    const titlesPart = normalized.slice(titlesIdx + titlesMarker.length, descIdx);
    const description = normalized
      .slice(descIdx + descriptionMarker.length)
      .trim();

    const rawLines = titlesPart
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const numbered = rawLines.filter((l) => NUMBERED_TITLE_LINE_RE.test(l));
    const sourceLines = numbered.length > 0 ? numbered : rawLines;

    const titles = deduplicateTitles(sourceLines.map(cleanTitleLine).filter(Boolean));
    return { titles, description };
  }

  // Fallback when explicit markers are omitted
  const lines = normalized.split("\n");
  const firstNumberedIdx = lines.findIndex((line) => NUMBERED_TITLE_LINE_RE.test(line));

  if (firstNumberedIdx === -1) {
    return { titles: [], description: "" };
  }

  const collectedTitles: string[] = [];
  let lastTitleIdx = firstNumberedIdx;

  for (let i = firstNumberedIdx; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (NUMBERED_TITLE_LINE_RE.test(line)) {
      const cleaned = cleanTitleLine(line);
      if (cleaned) {
        collectedTitles.push(cleaned);
      }
      lastTitleIdx = i;
      if (collectedTitles.length >= YOUTUBE_MAX_TITLES) {
        break;
      }
      continue;
    }

    // Allow blank lines between titles before reaching description
    if (!trimmed) continue;

    // Stop once we enter non-numbered body copy after collecting at least 3 titles
    if (collectedTitles.length >= YOUTUBE_MIN_DISTINCT_TITLES) {
      break;
    }
  }

  const titles = deduplicateTitles(collectedTitles);
  let description = "";

  if (titles.length >= YOUTUBE_MIN_DISTINCT_TITLES) {
    description = lines
      .slice(lastTitleIdx + 1)
      .join("\n")
      .replace(/^(?:---DESCRIPTION---|#{1,3}\s*Description:?|\*\*Description:?\*\*|Description:)\s*/i, "")
      .trim();
  }

  return { titles, description };
}

export type YoutubeOutputValidationResult =
  | {
      ok: true;
      titles: string[];
      description: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateParsedYoutubeOutput(
  parsed: { titles: string[]; description: string },
): YoutubeOutputValidationResult {
  const validTitles = deduplicateTitles(
    parsed.titles.filter((t) => !isPlaceholderText(t)),
  );
  const description = parsed.description.trim();

  if (
    validTitles.length < YOUTUBE_MIN_DISTINCT_TITLES ||
    validTitles.length > YOUTUBE_MAX_TITLES ||
    isPlaceholderText(description) ||
    description.length < 15
  ) {
    return {
      ok: false,
      error: "AI returned incomplete or duplicate output. Please try generating again.",
    };
  }

  return {
    ok: true,
    titles: validTitles,
    description,
  };
}
