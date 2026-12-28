/**
 * Client- and server-safe helpers for AI Content Repurposer — Video Clips Studio.
 *
 * Handles strict URL parsing (YouTube watch/Shorts/youtu.be/embed/live, Vimeo, Loom),
 * grounded prompt construction, timestamped link generation, and AI clip JSON parsing.
 */

export type VideoClipPlatform = "youtube" | "vimeo" | "loom" | "upload";

export interface ParsedVideoUrl {
  ok: true;
  platform: Exclude<VideoClipPlatform, "upload">;
  videoId: string;
  canonicalUrl: string;
  embedUrl: string;
  isShort: boolean;
}

export type ParsedVideoUrlResult =
  | ParsedVideoUrl
  | { ok: false; error: string };

export interface VideoClipSourceMetadata {
  platform: VideoClipPlatform;
  videoId: string;
  canonicalUrl: string;
  embedUrl?: string;
  title: string;
  authorName?: string;
  durationSec: number;
  description?: string;
  transcript?: string;
  hasTranscript: boolean;
  thumbnailDataUrl?: string;
  isShort?: boolean;
}

export interface ClipItem {
  id: string;
  hookTitle: string;
  viralityScore: number;
  startSec: number;
  endSec: number;
  transcript: string;
  captions: string;
  hashtags: string[];
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID_RE = /^\d{5,15}$/;
const LOOM_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Parses and validates a submitted video URL from YouTube, Vimeo, or Loom.
 */
export function parseVideoClipUrl(rawUrl: string): ParsedVideoUrlResult {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) {
    return {
      ok: false,
      error: "Please paste a YouTube, Vimeo, or Loom video URL, or upload a video file.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Invalid URL format. Paste a full https:// link from YouTube, Vimeo, or Loom.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      error: "Only http:// and https:// video links are supported.",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter(Boolean);

  // YouTube (youtube.com, m.youtube.com, youtube-nocookie.com, youtu.be)
  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "youtu.be"
  ) {
    let videoId = "";
    let isShort = false;

    if (host === "youtu.be") {
      videoId = segments[0] ?? "";
    } else if (segments[0] === "shorts" && segments[1]) {
      videoId = segments[1];
      isShort = true;
    } else if (segments[0] === "embed" && segments[1]) {
      videoId = segments[1];
    } else if (segments[0] === "live" && segments[1]) {
      videoId = segments[1];
    } else if (parsed.pathname === "/watch" || segments[0] === "watch") {
      videoId = parsed.searchParams.get("v")?.trim() ?? "";
    }

    if (!YOUTUBE_ID_RE.test(videoId)) {
      return {
        ok: false,
        error:
          "Could not extract a valid 11-character YouTube video ID. Supported formats: /watch?v=..., /shorts/..., or youtu.be/...",
      };
    }

    return {
      ok: true,
      platform: "youtube",
      videoId,
      canonicalUrl: isShort
        ? `https://www.youtube.com/shorts/${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      isShort,
    };
  }

  // Vimeo (vimeo.com/<id>, player.vimeo.com/video/<id>)
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const rawId =
      host === "player.vimeo.com" && segments[0] === "video"
        ? segments[1] ?? ""
        : segments[0] ?? "";

    if (!VIMEO_ID_RE.test(rawId)) {
      return {
        ok: false,
        error: "Could not extract a valid numeric Vimeo video ID (e.g. https://vimeo.com/894210345).",
      };
    }

    return {
      ok: true,
      platform: "vimeo",
      videoId: rawId,
      canonicalUrl: `https://vimeo.com/${rawId}`,
      embedUrl: `https://player.vimeo.com/video/${rawId}`,
      isShort: false,
    };
  }

  // Loom (loom.com/share/<id>, loom.com/embed/<id>)
  if (host === "loom.com") {
    const rawId =
      (segments[0] === "share" || segments[0] === "embed") && segments[1]
        ? segments[1]
        : "";

    if (!LOOM_ID_RE.test(rawId)) {
      return {
        ok: false,
        error: "Could not extract a valid Loom video ID (e.g. https://www.loom.com/share/...).",
      };
    }

    return {
      ok: true,
      platform: "loom",
      videoId: rawId,
      canonicalUrl: `https://www.loom.com/share/${rawId}`,
      embedUrl: `https://www.loom.com/embed/${rawId}`,
      isShort: false,
    };
  }

  return {
    ok: false,
    error:
      "Unsupported video URL. Paste a valid YouTube (watch, Shorts, or youtu.be), Vimeo, or Loom link, or upload a video file.",
  };
}

export function buildVideoClipsPromptInput(source: {
  platform: VideoClipPlatform;
  videoId: string;
  title: string;
  authorName?: string;
  durationSec: number;
  description?: string;
  transcript?: string;
}): string {
  const safeDuration = Math.max(5, Math.round(source.durationSec || 60));
  const lines = [
    `Platform: ${source.platform}`,
    `Video ID: ${source.videoId}`,
    `Video Title: ${source.title.trim() || "Untitled Video"}`,
    ...(source.authorName ? [`Creator/Channel: ${source.authorName.trim()}`] : []),
    `Duration Seconds: ${safeDuration}`,
    `Video Description: ${source.description?.trim() ? source.description.trim().slice(0, 4000) : "UNAVAILABLE"}`,
    `Transcript: ${source.transcript?.trim() ? source.transcript.trim().slice(0, 28000) : "UNAVAILABLE"}`,
  ];
  return lines.join("\n");
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenced?.[1]?.trim() ?? trimmed;
}

/**
 * Parses and validates the AI model's JSON clip response, clamping timestamps
 * strictly within the real video's duration.
 */
export function parseVideoClipsAiOutput(
  rawText: string,
  durationSec: number,
): { ok: true; clips: ClipItem[] } | { ok: false; error: string } {
  const cleaned = stripJsonCodeFence(rawText);
  if (!cleaned) {
    return { ok: false, error: "The AI returned an empty clip response. Please try again." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      error: "The AI response was not valid structured clip JSON. Please try again.",
    };
  }

  const rawClips =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as { clips?: unknown }).clips
      : Array.isArray(parsed)
        ? parsed
        : null;

  if (!Array.isArray(rawClips) || rawClips.length === 0) {
    return {
      ok: false,
      error: "No candidate clips could be extracted from this video. Please try another video or upload a recording.",
    };
  }

  const maxDuration = Math.max(5, Math.round(durationSec || 60));
  const clips: ClipItem[] = [];

  for (let i = 0; i < rawClips.length && clips.length < 5; i++) {
    const item = rawClips[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;

    const hookTitle = typeof rec.hookTitle === "string" ? rec.hookTitle.trim() : "";
    if (!hookTitle) continue;

    const rawStart = Number(rec.startSec);
    const rawEnd = Number(rec.endSec);
    let startSec = Number.isFinite(rawStart) ? Math.max(0, Math.floor(rawStart)) : 0;
    if (startSec >= maxDuration - 2) {
      startSec = Math.max(0, maxDuration - 10);
    }
    let endSec = Number.isFinite(rawEnd) ? Math.min(maxDuration, Math.ceil(rawEnd)) : Math.min(maxDuration, startSec + 15);
    if (endSec <= startSec) {
      endSec = Math.min(maxDuration, startSec + Math.min(15, maxDuration));
    }
    if (endSec <= startSec) {
      startSec = 0;
      endSec = maxDuration;
    }

    const rawScore = Number(rec.viralityScore);
    const viralityScore = Number.isFinite(rawScore)
      ? Math.min(99, Math.max(50, Math.round(rawScore)))
      : 82;

    const transcript =
      typeof rec.transcript === "string" && rec.transcript.trim()
        ? rec.transcript.trim()
        : hookTitle;
    const captions =
      typeof rec.captions === "string" && rec.captions.trim()
        ? rec.captions.trim().toUpperCase()
        : hookTitle.toUpperCase();
    const hashtags = Array.isArray(rec.hashtags)
      ? rec.hashtags
          .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
          .slice(0, 6)
          .map((h) => (h.trim().startsWith("#") ? h.trim() : `#${h.trim().replace(/\s+/g, "")}`))
      : [];

    clips.push({
      id: `clip-${clips.length + 1}`,
      hookTitle,
      viralityScore,
      startSec,
      endSec,
      transcript,
      captions,
      hashtags,
    });
  }

  if (clips.length === 0) {
    return {
      ok: false,
      error: "The AI response did not contain any valid clip entries. Please try again.",
    };
  }

  return { ok: true, clips };
}

export function buildTimestampedVideoUrl(
  source: Pick<VideoClipSourceMetadata, "platform" | "canonicalUrl" | "videoId">,
  startSec: number,
): string {
  const t = Math.max(0, Math.floor(startSec));
  if (source.platform === "youtube") {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(source.videoId)}&t=${t}s`;
  }
  if (source.platform === "vimeo") {
    return `https://vimeo.com/${encodeURIComponent(source.videoId)}#t=${t}s`;
  }
  if (source.platform === "loom") {
    return `https://www.loom.com/share/${encodeURIComponent(source.videoId)}?t=${t}`;
  }
  return source.canonicalUrl;
}
