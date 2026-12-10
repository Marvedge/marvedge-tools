/**
 * Client- and server-safe helpers for the AI Content Repurposer.
 *
 * Centralizes source input limits, structured 4-channel parsing, and
 * platform-specific length/structure validation without arbitrary limits.
 */

import { countAlnumChars, hasControlOrMalformedChars } from "./youtube";

export type RepurposerChannel = "linkedin" | "twitter" | "instagram" | "newsletter";

export type RepurposerVoice =
  | "Casual"
  | "Professional"
  | "Witty"
  | "Direct"
  | "Storyteller";

/**
 * Gateway `MAX_TEXT_INPUT_CHARS` is 40,000 for the complete prompt payload
 * (`Desired Voice/Tone: ...\nSource Content to Repurpose:\n` + source).
 * Keep a 500-char headroom on client/tool source validation so valid sources
 * never get clipped silently or rejected by wrapper overhead.
 */
export const REPURPOSER_MIN_SOURCE_CHARS = 20;
export const REPURPOSER_MIN_ALNUM_CHARS = 10;
export const REPURPOSER_MAX_SOURCE_CHARS = 39_500;

/**
 * Platform limits derived from current official platform guidelines and
 * Marvedge product specifications. Revisit if any upstream platform changes limits.
 */
export const PLATFORM_LIMITS = {
  linkedin: {
    /** Official LinkedIn standard feed post maximum (LinkedIn Help Center). */
    maxChars: 3_000,
    /** Approximate characters shown before feed "See more" fold. */
    seeMorePreviewChars: 210,
  },
  twitter: {
    /** Official X (Twitter) standard post weighted character limit (X Developer Docs / twitter-text v3). */
    maxTweetChars: 280,
    /** Every URL is wrapped via X's t.co shortener and counts as 23 chars regardless of raw length. */
    urlTransformedLength: 23,
    /** Product specification for the X thread generator (`AI_PROMPTS` + SEO spec). */
    expectedTweets: 5,
  },
  instagram: {
    /** Official Instagram Feed/Reels/Carousel caption maximum (Meta / Instagram Help). */
    maxChars: 2_200,
    /** Historical Instagram hard ceiling for hashtags per post (advisory check). */
    maxHashtagsAdvisory: 30,
    /** Approximate characters shown before caption "...more" truncation. */
    seeMorePreviewChars: 125,
  },
  newsletter: {
    /**
     * Product specification in `AI_PROMPTS["content-repurposer"]` requires
     * "Preview text under 90 characters" (< 90 => max 89 characters).
     */
    maxPreviewChars: 89,
    previewStrictUpperBound: 90,
    /** Advisory mobile inbox truncation threshold for subject lines (does not fail validation). */
    recommendedSubjectMaxChars: 60,
  },
} as const;

export interface RepurposedChannels {
  linkedin: string;
  twitter: string;
  instagram: string;
  newsletter: string;
}

export const EMPTY_REPURPOSED_CHANNELS: RepurposedChannels = {
  linkedin: "",
  twitter: "",
  instagram: "",
  newsletter: "",
};

export function countWords(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export type SourceValidationResult =
  | { ok: true; source: string; charCount: number; wordCount: number }
  | { ok: false; error: string };

export function validateRepurposerSource(rawSource: string): SourceValidationResult {
  const value = typeof rawSource === "string" ? rawSource : "";
  if (hasControlOrMalformedChars(value)) {
    return {
      ok: false,
      error: "Source content contains unsupported control or malformed characters.",
    };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "Please paste source content, draft, or transcript first.",
    };
  }

  if (
    trimmed.length < REPURPOSER_MIN_SOURCE_CHARS ||
    countAlnumChars(trimmed) < REPURPOSER_MIN_ALNUM_CHARS
  ) {
    return {
      ok: false,
      error: `Source content is too short (${trimmed.length} chars). Please provide at least ${REPURPOSER_MIN_SOURCE_CHARS} meaningful characters to repurpose.`,
    };
  }

  if (trimmed.length > REPURPOSER_MAX_SOURCE_CHARS) {
    return {
      ok: false,
      error: `Source content exceeds the ${REPURPOSER_MAX_SOURCE_CHARS.toLocaleString()}-character limit (${trimmed.length.toLocaleString()} chars). Shorten your draft before repurposing.`,
    };
  }

  return {
    ok: true,
    source: trimmed,
    charCount: trimmed.length,
    wordCount: countWords(trimmed),
  };
}

export function buildRepurposerPromptInput(params: {
  voice: string;
  source: string;
}): string {
  return `Desired Voice/Tone: ${params.voice}\nSource Content to Repurpose:\n${params.source}`;
}

// ---------------------------------------------------------------------------
// X (Twitter) Weighted Character Counting (t.co + Unicode weights)
// ---------------------------------------------------------------------------

const URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_URL_PUNCT_RE = /[.,!?:;'"\])}]+$/;

function splitUrlAndTrailingPunct(match: string): { url: string; trailing: string } {
  let url = match;
  let trailing = "";

  // Strip trailing sentence punctuation, keeping balanced closing parentheses (e.g. Wikipedia links)
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (last === ")") {
      const openCount = (url.match(/\(/g) ?? []).length;
      const closeCount = (url.match(/\)/g) ?? []).length;
      if (closeCount <= openCount) break;
      url = url.slice(0, -1);
      trailing = last + trailing;
      continue;
    }
    if (TRAILING_URL_PUNCT_RE.test(last)) {
      url = url.slice(0, -1);
      trailing = last + trailing;
      continue;
    }
    break;
  }

  return { url, trailing };
}

/**
 * Mirrors X's `twitter-text` v3 weighting:
 * - Latin/ASCII and basic punctuation blocks (0x0000..0x10FF, 0x2000..0x200D,
 *   0x2010..0x201F, 0x2032..0x2037) count as 1.
 * - Emojis (including ZWJ grapheme clusters) and CJK/wide characters count as 2.
 */
function isSingleWeightCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
  );
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("en", { granularity: "grapheme" })
    : null;

function countNonUrlXWeight(segmentText: string): number {
  if (!segmentText) return 0;

  if (graphemeSegmenter) {
    let total = 0;
    for (const { segment } of graphemeSegmenter.segment(segmentText)) {
      const firstCp = segment.codePointAt(0);
      if (firstCp === undefined) continue;
      // Emoji/pictographic grapheme cluster (e.g. ZWJ families, variation selectors, keycaps) counts as 2
      if (
        segment.includes("\u200d") ||
        segment.includes("\ufe0f") ||
        !isSingleWeightCodePoint(firstCp)
      ) {
        total += 2;
      } else {
        total += 1;
      }
    }
    return total;
  }

  let total = 0;
  for (const ch of segmentText) {
    const cp = ch.codePointAt(0) ?? 0;
    total += isSingleWeightCodePoint(cp) ? 1 : 2;
  }
  return total;
}

export interface XWeightCountResult {
  weightedLength: number;
  rawLength: number;
  urlCount: number;
}

export function countXWeightedChars(text: string): XWeightCountResult {
  const input = text ?? "";
  if (!input) {
    return { weightedLength: 0, rawLength: 0, urlCount: 0 };
  }

  let weightedLength = 0;
  let urlCount = 0;
  let cursor = 0;

  for (const match of input.matchAll(URL_REGEX)) {
    const rawMatch = match[0]!;
    const idx = match.index ?? 0;
    if (idx > cursor) {
      weightedLength += countNonUrlXWeight(input.slice(cursor, idx));
    }

    const { url, trailing } = splitUrlAndTrailingPunct(rawMatch);
    if (/^https?:\/\/[A-Za-z0-9.-]+/i.test(url)) {
      urlCount += 1;
      weightedLength += PLATFORM_LIMITS.twitter.urlTransformedLength;
      weightedLength += countNonUrlXWeight(trailing);
    } else {
      weightedLength += countNonUrlXWeight(rawMatch);
    }
    cursor = idx + rawMatch.length;
  }

  if (cursor < input.length) {
    weightedLength += countNonUrlXWeight(input.slice(cursor));
  }

  return {
    weightedLength,
    rawLength: input.length,
    urlCount,
  };
}

// ---------------------------------------------------------------------------
// Resilient Multichannel Section Parsing
// ---------------------------------------------------------------------------

export interface RepurposedParseResult {
  channels: RepurposedChannels;
  foundSections: RepurposerChannel[];
  missingSections: RepurposerChannel[];
  duplicateSections: RepurposerChannel[];
  emptySections: RepurposerChannel[];
  hasStructuredHeaders: boolean;
  preamble: string;
}

const CHANNEL_HEADER_PATTERNS: Array<{ channel: RepurposerChannel; regex: RegExp }> = [
  {
    channel: "linkedin",
    regex:
      /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(?:\*\*|__)?(?:linkedin(?:\s+feed)?(?:\s+post)?)(?:\*\*|__)?(?:\s*:|\s*$)/i,
  },
  {
    channel: "twitter",
    regex:
      /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(?:\*\*|__)?(?:(?:x\s*[/|&-]\s*twitter|twitter\s*[/|&-]\s*x|x\s*\(twitter\)|twitter|x)(?:\s+thread)?(?:\s*\([^)]*\))?)(?:\*\*|__)?(?:\s*:|\s*$)/i,
  },
  {
    channel: "instagram",
    regex:
      /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(?:\*\*|__)?(?:(?:instagram|short|social(?:\s+media)?)(?:\s+caption(?:\s*&\s*hashtags)?)?)(?:\*\*|__)?(?:\s*:|\s*$)/i,
  },
  {
    channel: "newsletter",
    regex:
      /^(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(?:\*\*|__)?(?:(?:email\s+)?newsletter(?:\s+(?:draft|issue))?)(?:\*\*|__)?(?:\s*:|\s*$)/i,
  },
];

function stripOuterCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:markdown|md|txt)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return match ? (match[1] ?? "").trim() : trimmed;
}

function matchSectionHeader(
  line: string,
): { channel: RepurposerChannel; remainder: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Require either markdown heading (#), bold wrapper (**), numbered header, or explicit label at line start
  // without confusing ordinary prose sentences starting with "LinkedIn is..." or "X has...".
  const normalized = trimmed.replace(/^[-*]\s+/, "");
  const looksLikeHeader =
    /^#{1,6}\s+/.test(normalized) ||
    /^(?:\*\*|__)[^*_]+(?:\*\*|__)(?:\s*:|\s*$)/.test(normalized) ||
    /^\d+[.)]\s+/.test(normalized) ||
    /^[A-Za-z0-9 /&()-]{2,48}:/.test(normalized) ||
    /^(?:linkedin(?:\s+feed)?(?:\s+post)?|(?:x\s*[/|&-]\s*twitter|twitter\s*[/|&-]\s*x|x\s*\(twitter\)|twitter|x)(?:\s+thread)?|(?:instagram|short|social(?:\s+media)?)(?:\s+caption(?:\s*&\s*hashtags)?)?|(?:email\s+)?newsletter(?:\s+(?:draft|issue))?)$/i.test(
      normalized,
    );

  if (!looksLikeHeader) return null;

  // Reject bare prose like "X: something small" unless it matches full label cleanly before ':'
  for (const { channel, regex } of CHANNEL_HEADER_PATTERNS) {
    const match = normalized.match(regex);
    if (match) {
      const matchedPrefix = match[0]!;
      const remainder = normalized.slice(matchedPrefix.length).trim();
      // If bare single-word "X ..." didn't have heading/bold/colon/Thread, skip false positives
      if (
        channel === "twitter" &&
        !/^#{1,6}\s+|^\*\*|^__|thread|:$/i.test(matchedPrefix) &&
        normalized.toLowerCase() === "x"
      ) {
        continue;
      }
      return { channel, remainder };
    }
  }

  return null;
}

const ALL_CHANNELS: RepurposerChannel[] = ["linkedin", "twitter", "instagram", "newsletter"];

export function parseRepurposedSections(raw: string): RepurposedParseResult {
  const cleaned = stripOuterCodeFence(typeof raw === "string" ? raw : "");
  const lines = cleaned.split(/\r?\n/);

  const buckets: Record<RepurposerChannel, string[][]> = {
    linkedin: [],
    twitter: [],
    instagram: [],
    newsletter: [],
  };
  const preambleLines: string[] = [];
  const seenOrder: RepurposerChannel[] = [];
  const duplicates = new Set<RepurposerChannel>();

  let currentChannel: RepurposerChannel | null = null;
  let currentLines: string[] = [];
  let insideFence = false;

  const flushCurrent = () => {
    if (currentChannel) {
      buckets[currentChannel].push(currentLines);
    }
    currentLines = [];
  };

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      insideFence = !insideFence;
    }

    if (!insideFence) {
      const header = matchSectionHeader(line);
      if (header) {
        flushCurrent();
        if (buckets[header.channel].length > 0 || seenOrder.includes(header.channel)) {
          duplicates.add(header.channel);
        } else {
          seenOrder.push(header.channel);
        }
        currentChannel = header.channel;
        if (header.remainder) {
          currentLines.push(header.remainder);
        }
        continue;
      }
    }

    if (currentChannel) {
      currentLines.push(line);
    } else {
      preambleLines.push(line);
    }
  }
  flushCurrent();

  const channels: RepurposedChannels = { ...EMPTY_REPURPOSED_CHANNELS };
  const emptySections: RepurposerChannel[] = [];

  for (const ch of ALL_CHANNELS) {
    const entries = buckets[ch].map((partLines) => partLines.join("\n").trim());
    if (entries.length === 0) continue;
    const firstNonEmpty = entries.find((entry) => entry.length > 0) ?? "";
    channels[ch] = firstNonEmpty;
    if (!firstNonEmpty) {
      emptySections.push(ch);
    }
  }

  const foundSections = ALL_CHANNELS.filter((ch) => buckets[ch].length > 0);
  const missingSections = ALL_CHANNELS.filter((ch) => buckets[ch].length === 0);

  return {
    channels,
    foundSections,
    missingSections,
    duplicateSections: ALL_CHANNELS.filter((ch) => duplicates.has(ch)),
    emptySections,
    hasStructuredHeaders: foundSections.length > 0,
    preamble: preambleLines.join("\n").trim(),
  };
}

/**
 * Legacy-compatible parser export. By default retains unstructured-text fallback
 * when no section headers are present so older callers keep exact compatibility;
 * pass `{ fallbackToLinkedin: false }` (or use `parseRepurposedSections`) for strict gating.
 */
export function parseRepurposedText(
  raw: string,
  options?: { fallbackToLinkedin?: boolean },
): RepurposedChannels {
  const parsed = parseRepurposedSections(raw);
  const allowFallback = options?.fallbackToLinkedin ?? true;
  if (!parsed.hasStructuredHeaders && allowFallback) {
    return {
      ...EMPTY_REPURPOSED_CHANNELS,
      linkedin: typeof raw === "string" ? raw : "",
    };
  }
  return parsed.channels;
}

// ---------------------------------------------------------------------------
// Channel Validators
// ---------------------------------------------------------------------------

export interface LinkedInValidationResult {
  valid: boolean;
  characterCount: number;
  limit: number;
  remaining: number;
  exceedsSeeMoreFold: boolean;
  errors: string[];
  warnings: string[];
}

export function validateLinkedInPost(raw: string): LinkedInValidationResult {
  const text = (raw ?? "").trim();
  const characterCount = text.length;
  const limit = PLATFORM_LIMITS.linkedin.maxChars;
  const remaining = limit - characterCount;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!text) {
    errors.push("LinkedIn post is missing or empty.");
  } else if (characterCount > limit) {
    errors.push(
      `LinkedIn post exceeds the ${limit.toLocaleString()}-character limit by ${Math.abs(remaining).toLocaleString()} character${Math.abs(remaining) === 1 ? "" : "s"}.`,
    );
  } else if (characterCount > PLATFORM_LIMITS.linkedin.seeMorePreviewChars) {
    warnings.push(
      `Posts over ~${PLATFORM_LIMITS.linkedin.seeMorePreviewChars} characters fold behind LinkedIn's "…more" toggle; keep the hook in the first 2 lines.`,
    );
  }

  return {
    valid: errors.length === 0,
    characterCount,
    limit,
    remaining,
    exceedsSeeMoreFold: characterCount > PLATFORM_LIMITS.linkedin.seeMorePreviewChars,
    errors,
    warnings,
  };
}

export interface ParsedTweetValidation {
  tweetNumber: number;
  declaredNumber: number | null;
  marker: string;
  body: string;
  fullText: string;
  weightedLength: number;
  rawLength: number;
  urlCount: number;
  limit: number;
  remaining: number;
  valid: boolean;
  errors: string[];
}

export interface XThreadValidationResult {
  valid: boolean;
  tweets: ParsedTweetValidation[];
  tweetCount: number;
  expectedTweets: number;
  malformedNumbering: boolean;
  errors: string[];
  warnings: string[];
}

const TWEET_START_PATTERNS = [
  /^(?:\*\*|__)?Tweet\s*(\d+)(?:\s*\/\s*\d+)?\s*[:.)-]\s*(?:\*\*|__)?(.*)$/i,
  /^(?:\*\*|__)?(\d+)\s*\/\s*\d+\s*[:.)-]?\s*(?:\*\*|__)?(.*)$/,
  /^(?:\*\*|__)?(\d+)\/\s*(?:\*\*|__)?(.*)$/,
  /^(?:\*\*|__)?(\d+)[.)]\s*(?:\*\*|__)?(.*)$/,
];

function matchTweetStart(
  line: string,
): { declaredNumber: number; marker: string; body: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  for (const regex of TWEET_START_PATTERNS) {
    const match = trimmed.match(regex);
    if (match) {
      const declaredNumber = Number.parseInt(match[1] ?? "", 10);
      const body = (match[2] ?? "").trim();
      const markerLength = trimmed.length - body.length;
      const marker = trimmed.slice(0, markerLength).trim() || `${declaredNumber}/`;
      return { declaredNumber, marker, body };
    }
  }
  return null;
}

export function parseAndValidateXThread(raw: string): XThreadValidationResult {
  const text = (raw ?? "").trim();
  const expectedTweets = PLATFORM_LIMITS.twitter.expectedTweets;
  const tweetLimit = PLATFORM_LIMITS.twitter.maxTweetChars;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!text) {
    return {
      valid: false,
      tweets: [],
      tweetCount: 0,
      expectedTweets,
      malformedNumbering: false,
      errors: ["X / Twitter thread is missing or empty."],
      warnings,
    };
  }

  const lines = text.split(/\r?\n/);
  const rawTweets: Array<{
    declaredNumber: number;
    marker: string;
    bodyLines: string[];
    fullLines: string[];
  }> = [];
  const unnumberedLeadLines: string[] = [];

  let current: (typeof rawTweets)[number] | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const start = matchTweetStart(line);
    if (start) {
      if (current) rawTweets.push(current);
      current = {
        declaredNumber: start.declaredNumber,
        marker: start.marker,
        bodyLines: start.body ? [start.body] : [],
        fullLines: [trimmed],
      };
      continue;
    }

    if (current) {
      if (trimmed || current.bodyLines.length > 0) {
        current.bodyLines.push(trimmed);
        current.fullLines.push(trimmed);
      }
    } else if (trimmed) {
      unnumberedLeadLines.push(trimmed);
    }
  }
  if (current) rawTweets.push(current);

  let malformedNumbering = false;
  if (rawTweets.length === 0) {
    malformedNumbering = true;
    errors.push(
      `X / Twitter thread must contain ${expectedTweets} numbered tweets (e.g. 1/ ... 5/).`,
    );
    const weight = countXWeightedChars(text);
    const fallbackTweet: ParsedTweetValidation = {
      tweetNumber: 1,
      declaredNumber: null,
      marker: "",
      body: text,
      fullText: text,
      weightedLength: weight.weightedLength,
      rawLength: weight.rawLength,
      urlCount: weight.urlCount,
      limit: tweetLimit,
      remaining: tweetLimit - weight.weightedLength,
      valid: false,
      errors: [
        "Missing numbered tweet prefixes (expected 1/ through 5/).",
        ...(weight.weightedLength > tweetLimit
          ? [
              `Unnumbered block exceeds ${tweetLimit} weighted characters (${weight.weightedLength} chars).`,
            ]
          : []),
      ],
    };
    return {
      valid: false,
      tweets: [fallbackTweet],
      tweetCount: 0,
      expectedTweets,
      malformedNumbering,
      errors,
      warnings,
    };
  }

  if (unnumberedLeadLines.length > 0) {
    malformedNumbering = true;
    errors.push("X / Twitter thread contains unnumbered text before tweet 1/.");
  }

  const seenNumbers = new Set<number>();
  const tweets: ParsedTweetValidation[] = rawTweets.map((item, idx) => {
    const expectedIndex = idx + 1;
    const body = item.bodyLines.join("\n").trim();
    const fullText = item.fullLines.join("\n").trim();
    const weight = countXWeightedChars(fullText);
    const tweetErrors: string[] = [];

    if (seenNumbers.has(item.declaredNumber)) {
      malformedNumbering = true;
      tweetErrors.push(`Duplicate tweet number (${item.declaredNumber}/).`);
    } else if (item.declaredNumber !== expectedIndex) {
      malformedNumbering = true;
      tweetErrors.push(
        `Unexpected numbering: found ${item.declaredNumber}/ where ${expectedIndex}/ was expected.`,
      );
    }
    seenNumbers.add(item.declaredNumber);

    if (!body) {
      tweetErrors.push(`Tweet ${expectedIndex} is empty.`);
    } else if (weight.weightedLength > tweetLimit) {
      tweetErrors.push(
        `Tweet ${expectedIndex} exceeds ${tweetLimit} weighted characters (${weight.weightedLength}/${tweetLimit}).`,
      );
    }

    return {
      tweetNumber: expectedIndex,
      declaredNumber: item.declaredNumber,
      marker: item.marker,
      body,
      fullText,
      weightedLength: weight.weightedLength,
      rawLength: weight.rawLength,
      urlCount: weight.urlCount,
      limit: tweetLimit,
      remaining: tweetLimit - weight.weightedLength,
      valid: tweetErrors.length === 0,
      errors: tweetErrors,
    };
  });

  if (malformedNumbering) {
    errors.push("Thread numbering is malformed or out of sequence (expected 1/ through 5/).");
  }

  if (tweets.length < expectedTweets) {
    errors.push(
      `Expected ${expectedTweets} tweets in the X thread, but found ${tweets.length}.`,
    );
  } else if (tweets.length > expectedTweets) {
    errors.push(
      `Expected ${expectedTweets} tweets in the X thread, but found ${tweets.length} (${tweets.length - expectedTweets} extra).`,
    );
  }

  for (const t of tweets) {
    if (!t.valid) {
      for (const e of t.errors) {
        if (!errors.includes(e)) errors.push(e);
      }
    }
  }

  return {
    valid: errors.length === 0,
    tweets,
    tweetCount: tweets.length,
    expectedTweets,
    malformedNumbering,
    errors,
    warnings,
  };
}

export interface InstagramValidationResult {
  valid: boolean;
  characterCount: number;
  limit: number;
  remaining: number;
  hashtagCount: number;
  exceedsSeeMoreFold: boolean;
  errors: string[];
  warnings: string[];
}

const HASHTAG_REGEX = /(?:^|\s)(#[\p{L}\p{N}_]+)/gu;

export function countHashtags(text: string): number {
  const matches = (text ?? "").match(HASHTAG_REGEX);
  return matches ? matches.length : 0;
}

export function validateInstagramCaption(raw: string): InstagramValidationResult {
  const text = (raw ?? "").trim();
  const characterCount = text.length;
  const limit = PLATFORM_LIMITS.instagram.maxChars;
  const remaining = limit - characterCount;
  const hashtagCount = countHashtags(text);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!text) {
    errors.push("Instagram caption is missing or empty.");
  } else if (characterCount > limit) {
    errors.push(
      `Instagram caption exceeds the ${limit.toLocaleString()}-character limit by ${Math.abs(remaining).toLocaleString()} character${Math.abs(remaining) === 1 ? "" : "s"}.`,
    );
  }

  if (hashtagCount > PLATFORM_LIMITS.instagram.maxHashtagsAdvisory) {
    warnings.push(
      `Includes ${hashtagCount} hashtags; Instagram caps posts at ${PLATFORM_LIMITS.instagram.maxHashtagsAdvisory} hashtags.`,
    );
  } else if (text && characterCount > PLATFORM_LIMITS.instagram.seeMorePreviewChars) {
    warnings.push(
      `Captions over ~${PLATFORM_LIMITS.instagram.seeMorePreviewChars} characters fold behind "...more" in feeds.`,
    );
  }

  return {
    valid: errors.length === 0,
    characterCount,
    limit,
    remaining,
    hashtagCount,
    exceedsSeeMoreFold: characterCount > PLATFORM_LIMITS.instagram.seeMorePreviewChars,
    errors,
    warnings,
  };
}

export interface NewsletterValidationResult {
  valid: boolean;
  subject: string;
  preview: string;
  body: string;
  subjectChars: number;
  previewChars: number;
  previewMaxChars: number;
  previewRemaining: number;
  bodyChars: number;
  bodyWords: number;
  fieldValid: {
    subject: boolean;
    preview: boolean;
    body: boolean;
  };
  errors: string[];
  warnings: string[];
}

const SUBJECT_LINE_RE = /^(?:[-*]\s*)?(?:\*\*|__)?Subject(?:\s+Line)?(?:\*\*|__)?\s*:\s*(.*)$/i;
const PREVIEW_LINE_RE =
  /^(?:[-*]\s*)?(?:\*\*|__)?(?:Preview(?:\s+Text)?|Preheader)(?:\*\*|__)?\s*:\s*(.*)$/i;
const BODY_LABEL_RE = /^(?:[-*]\s*)?(?:\*\*|__)?Body(?:\*\*|__)?\s*:\s*(.*)$/i;

export function parseAndValidateNewsletter(raw: string): NewsletterValidationResult {
  const text = (raw ?? "").trim();
  const previewMaxChars = PLATFORM_LIMITS.newsletter.maxPreviewChars;
  const strictBound = PLATFORM_LIMITS.newsletter.previewStrictUpperBound;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!text) {
    return {
      valid: false,
      subject: "",
      preview: "",
      body: "",
      subjectChars: 0,
      previewChars: 0,
      previewMaxChars,
      previewRemaining: previewMaxChars,
      bodyChars: 0,
      bodyWords: 0,
      fieldValid: { subject: false, preview: false, body: false },
      errors: ["Newsletter draft is missing or empty."],
      warnings,
    };
  }

  const lines = text.split(/\r?\n/);
  let subject = "";
  let preview = "";
  const bodyLines: string[] = [];
  let seenHeaderMeta = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!subject) {
      const subjectMatch = trimmed.match(SUBJECT_LINE_RE);
      if (subjectMatch) {
        subject = (subjectMatch[1] ?? "").replace(/^\*\*|\*\*$/g, "").trim();
        seenHeaderMeta = true;
        continue;
      }
    }

    if (!preview) {
      const previewMatch = trimmed.match(PREVIEW_LINE_RE);
      if (previewMatch) {
        preview = (previewMatch[1] ?? "").replace(/^\*\*|\*\*$/g, "").trim();
        seenHeaderMeta = true;
        continue;
      }
    }

    if (bodyLines.length === 0) {
      const bodyLabelMatch = trimmed.match(BODY_LABEL_RE);
      if (bodyLabelMatch) {
        const inlineBody = (bodyLabelMatch[1] ?? "").trim();
        if (inlineBody) bodyLines.push(inlineBody);
        seenHeaderMeta = true;
        continue;
      }
    }

    if (seenHeaderMeta || (!SUBJECT_LINE_RE.test(trimmed) && !PREVIEW_LINE_RE.test(trimmed))) {
      bodyLines.push(line);
    }
  }

  const body = bodyLines.join("\n").trim();
  const subjectChars = subject.length;
  const previewChars = preview.length;
  const bodyChars = body.length;
  const bodyWords = countWords(body);

  const subjectValid = subjectChars > 0;
  const previewValid = previewChars > 0 && previewChars < strictBound;
  const bodyValid = bodyChars > 0;

  if (!subjectValid) {
    errors.push("Newsletter is missing a Subject line (expected `Subject: ...`).");
  } else if (subjectChars > PLATFORM_LIMITS.newsletter.recommendedSubjectMaxChars) {
    warnings.push(
      `Subject is ${subjectChars} characters (recommended ≤ ${PLATFORM_LIMITS.newsletter.recommendedSubjectMaxChars} chars to avoid mobile inbox truncation).`,
    );
  }

  if (previewChars === 0) {
    errors.push("Newsletter is missing Preview text (expected `Preview: ...`).");
  } else if (previewChars >= strictBound) {
    errors.push(
      `Newsletter preview text must be fewer than ${strictBound} characters (${previewChars} chars; max ${previewMaxChars}).`,
    );
  }

  if (!bodyValid) {
    errors.push("Newsletter body copy is missing or empty.");
  }

  return {
    valid: subjectValid && previewValid && bodyValid,
    subject,
    preview,
    body,
    subjectChars,
    previewChars,
    previewMaxChars,
    previewRemaining: previewMaxChars - previewChars,
    bodyChars,
    bodyWords,
    fieldValid: {
      subject: subjectValid,
      preview: previewValid,
      body: bodyValid,
    },
    errors,
    warnings,
  };
}

export interface AllChannelsValidationResult {
  linkedin: LinkedInValidationResult;
  twitter: XThreadValidationResult;
  instagram: InstagramValidationResult;
  newsletter: NewsletterValidationResult;
  allValid: boolean;
  validCount: number;
  invalidChannels: RepurposerChannel[];
}

export function validateRepurposedChannels(
  channels: RepurposedChannels,
): AllChannelsValidationResult {
  const linkedin = validateLinkedInPost(channels.linkedin);
  const twitter = parseAndValidateXThread(channels.twitter);
  const instagram = validateInstagramCaption(channels.instagram);
  const newsletter = parseAndValidateNewsletter(channels.newsletter);

  const checks: Array<[RepurposerChannel, boolean]> = [
    ["linkedin", linkedin.valid],
    ["twitter", twitter.valid],
    ["instagram", instagram.valid],
    ["newsletter", newsletter.valid],
  ];

  const invalidChannels = checks.filter(([, ok]) => !ok).map(([ch]) => ch);

  return {
    linkedin,
    twitter,
    instagram,
    newsletter,
    allValid: invalidChannels.length === 0,
    validCount: 4 - invalidChannels.length,
    invalidChannels,
  };
}
