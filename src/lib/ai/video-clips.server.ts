import "server-only";

import { AiGatewayError } from "./errors";
import type { ParsedVideoUrl, VideoClipSourceMetadata } from "./video-clips";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_THUMBNAIL_BYTES = 512 * 1024;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function formatClock(secFloat: number): string {
  const total = Math.max(0, Math.floor(secFloat));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

async function fetchWithTimeout(
  url: string,
  fetchFn: typeof fetch,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchThumbnailAsDataUrl(
  thumbnailUrl: string | undefined,
  fetchFn: typeof fetch,
): Promise<string | undefined> {
  if (!thumbnailUrl) return undefined;
  try {
    const parsed = new URL(thumbnailUrl);
    if (parsed.protocol !== "https:") return undefined;
    const res = await fetchWithTimeout(thumbnailUrl, fetchFn);
    if (!res.ok) return undefined;
    const contentType = (res.headers.get("content-type") || "").split(";")[0]?.trim().toLowerCase();
    if (!contentType || !contentType.startsWith("image/")) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_THUMBNAIL_BYTES) return undefined;
    return `data:${contentType};base64,${buf.toString("base64")}`;
  } catch {
    return undefined;
  }
}

function parseTimedTextXml(xml: string): string | undefined {
  if (!xml || !xml.includes("<text")) return undefined;
  const lines: string[] = [];
  const tagRe = /<text\b[^>]*start="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xml)) !== null) {
    const start = Number(match[1]);
    const text = decodeHtmlEntities(match[2] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text && Number.isFinite(start)) {
      lines.push(`[${formatClock(start)}] ${text}`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/**
 * Fetches real video metadata (title, creator, duration, description, thumbnail,
 * and captions when available) for a validated YouTube, Vimeo, or Loom URL.
 * Never returns hardcoded demo metadata on failure.
 */
export async function fetchVideoClipSourceMetadata(
  parsed: ParsedVideoUrl,
  fetchFn: typeof fetch = fetch,
): Promise<VideoClipSourceMetadata> {
  if (parsed.platform === "youtube") {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`;
    let oembedRes: Response;
    try {
      oembedRes = await fetchWithTimeout(oembedUrl, fetchFn);
    } catch {
      throw new AiGatewayError(
        "provider_error",
        "Unable to reach YouTube to verify this video URL. Please try again.",
        { status: 502 },
      );
    }

    if (oembedRes.status === 404 || oembedRes.status === 400) {
      throw new AiGatewayError(
        "validation_error",
        "YouTube video not found or invalid. Check the URL and try again.",
        { status: 400 },
      );
    }
    if (oembedRes.status === 401 || oembedRes.status === 403) {
      throw new AiGatewayError(
        "validation_error",
        "This YouTube video is private or embedding is restricted by the uploader.",
        { status: 400 },
      );
    }
    if (!oembedRes.ok) {
      throw new AiGatewayError(
        "provider_error",
        `Failed to fetch YouTube video metadata (HTTP ${oembedRes.status}).`,
        { status: 502 },
      );
    }

    const oembed = (await oembedRes.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

    const title = oembed.title?.trim();
    if (!title) {
      throw new AiGatewayError(
        "provider_error",
        "YouTube returned incomplete metadata for this video.",
        { status: 502 },
      );
    }

    let durationSec = parsed.isShort ? 60 : 180;
    let description: string | undefined;
    let transcript: string | undefined;

    try {
      const watchRes = await fetchWithTimeout(
        `https://www.youtube.com/watch?v=${encodeURIComponent(parsed.videoId)}`,
        fetchFn,
        {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9",
          },
        },
      );
      if (watchRes.ok) {
        const html = await watchRes.text();
        const durMatch = html.match(/"approxDurationMs":"(\d+)"/);
        if (durMatch?.[1]) {
          const ms = Number(durMatch[1]);
          if (Number.isFinite(ms) && ms > 0) {
            durationSec = Math.max(5, Math.round(ms / 1000));
          }
        }
        const descMatch = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
        if (descMatch?.[1]) {
          try {
            description = JSON.parse(`"${descMatch[1]}"`) as string;
          } catch {
            description = undefined;
          }
        }
        const capMatch = html.match(/"captionTracks":(\[.*?\])/);
        if (capMatch?.[1]) {
          try {
            const tracks = JSON.parse(capMatch[1]) as Array<{
              languageCode?: string;
              baseUrl?: string;
            }>;
            const preferred =
              tracks.find((t) => t.languageCode?.startsWith("en")) ?? tracks[0];
            if (preferred?.baseUrl && preferred.baseUrl.startsWith("https://")) {
              const capRes = await fetchWithTimeout(preferred.baseUrl, fetchFn);
              if (capRes.ok) {
                const xml = await capRes.text();
                transcript = parseTimedTextXml(xml);
              }
            }
          } catch {
            // Optional caption extraction; continue with verified title + description
          }
        }
      }
    } catch {
      // Watch page enrichment is optional; oEmbed title + author already verified
    }

    const thumbnailDataUrl = await fetchThumbnailAsDataUrl(oembed.thumbnail_url, fetchFn);

    return {
      platform: "youtube",
      videoId: parsed.videoId,
      canonicalUrl: parsed.canonicalUrl,
      embedUrl: parsed.embedUrl,
      title,
      authorName: oembed.author_name?.trim() || undefined,
      durationSec,
      description,
      transcript,
      hasTranscript: Boolean(transcript),
      thumbnailDataUrl,
      isShort: parsed.isShort,
    };
  }

  // Vimeo or Loom via official oEmbed
  const endpoint =
    parsed.platform === "vimeo"
      ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(parsed.canonicalUrl)}`
      : `https://www.loom.com/v1/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(endpoint, fetchFn);
  } catch {
    throw new AiGatewayError(
      "provider_error",
      `Unable to reach ${parsed.platform === "vimeo" ? "Vimeo" : "Loom"} to verify this video URL.`,
      { status: 502 },
    );
  }

  if (res.status === 404 || res.status === 400 || res.status === 401 || res.status === 403) {
    throw new AiGatewayError(
      "validation_error",
      `That ${parsed.platform === "vimeo" ? "Vimeo" : "Loom"} video could not be accessed (not found or private).`,
      { status: 400 },
    );
  }
  if (!res.ok) {
    throw new AiGatewayError(
      "provider_error",
      `Failed to fetch ${parsed.platform === "vimeo" ? "Vimeo" : "Loom"} metadata (HTTP ${res.status}).`,
      { status: 502 },
    );
  }

  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    duration?: number;
    description?: string;
    thumbnail_url?: string;
  };

  const title = data.title?.trim();
  if (!title) {
    throw new AiGatewayError(
      "provider_error",
      `Incomplete metadata returned for ${parsed.platform === "vimeo" ? "Vimeo" : "Loom"} video.`,
      { status: 502 },
    );
  }

  const thumbnailDataUrl = await fetchThumbnailAsDataUrl(data.thumbnail_url, fetchFn);

  return {
    platform: parsed.platform,
    videoId: parsed.videoId,
    canonicalUrl: parsed.canonicalUrl,
    embedUrl: parsed.embedUrl,
    title,
    authorName: data.author_name?.trim() || undefined,
    durationSec:
      typeof data.duration === "number" && Number.isFinite(data.duration) && data.duration > 0
        ? Math.max(5, Math.round(data.duration))
        : 180,
    description: data.description?.trim() || undefined,
    hasTranscript: false,
    thumbnailDataUrl,
    isShort: false,
  };
}
