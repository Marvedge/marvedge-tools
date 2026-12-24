import { describe, expect, it, vi } from "vitest";
import {
  buildTimestampedVideoUrl,
  buildVideoClipsPromptInput,
  parseVideoClipUrl,
  parseVideoClipsAiOutput,
} from "@/lib/ai/video-clips";
import { fetchVideoClipSourceMetadata } from "@/lib/ai/video-clips.server";

describe("Video Clips Studio — URL parsing, metadata fetch, and clip parsing", () => {
  it("parses supported YouTube Shorts, watch, youtu.be, Vimeo, and Loom URLs", () => {
    const ytShort = parseVideoClipUrl("https://www.youtube.com/shorts/qVMdwstXVHY");
    expect(ytShort).toEqual({
      ok: true,
      platform: "youtube",
      videoId: "qVMdwstXVHY",
      canonicalUrl: "https://www.youtube.com/shorts/qVMdwstXVHY",
      embedUrl: "https://www.youtube-nocookie.com/embed/qVMdwstXVHY",
      isShort: true,
    });

    const ytWatch = parseVideoClipUrl("https://www.youtube.com/watch?v=qVMdwstXVHY&t=15s");
    expect(ytWatch.ok).toBe(true);
    if (ytWatch.ok) {
      expect(ytWatch.videoId).toBe("qVMdwstXVHY");
      expect(ytWatch.canonicalUrl).toBe("https://www.youtube.com/watch?v=qVMdwstXVHY");
    }

    const ytBe = parseVideoClipUrl("https://youtu.be/qVMdwstXVHY?si=share123");
    expect(ytBe.ok).toBe(true);
    if (ytBe.ok) expect(ytBe.videoId).toBe("qVMdwstXVHY");

    const vimeo = parseVideoClipUrl("https://vimeo.com/894210345");
    expect(vimeo.ok).toBe(true);
    if (vimeo.ok) {
      expect(vimeo.platform).toBe("vimeo");
      expect(vimeo.videoId).toBe("894210345");
    }

    const loom = parseVideoClipUrl("https://www.loom.com/share/abc123def456");
    expect(loom.ok).toBe(true);
    if (loom.ok) {
      expect(loom.platform).toBe("loom");
      expect(loom.videoId).toBe("abc123def456");
    }
  });

  it("rejects empty, malformed, invalid-ID, and unsupported URLs cleanly", () => {
    expect(parseVideoClipUrl("").ok).toBe(false);
    expect(parseVideoClipUrl("not a url").ok).toBe(false);
    expect(parseVideoClipUrl("javascript:alert(1)").ok).toBe(false);
    expect(parseVideoClipUrl("https://www.youtube.com/watch?v=too-short").ok).toBe(false);
    expect(parseVideoClipUrl("https://example.com/video/123").ok).toBe(false);
  });

  it("fetches real YouTube oEmbed + watch metadata and throws on 404/403 without demo fallback", async () => {
    const parsed = parseVideoClipUrl("https://www.youtube.com/shorts/qVMdwstXVHY");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("youtube.com/oembed")) {
        return new Response(
          JSON.stringify({
            title: "How To Become An AI Engineer In 2026",
            author_name: "Erik Cupsa",
            thumbnail_url: "https://i.ytimg.com/vi/qVMdwstXVHY/hq2.jpg",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("youtube.com/watch")) {
        return new Response(
          `<html><script>"approxDurationMs":"55666","shortDescription":"AI engineering roadmap in 60 seconds"</script></html>`,
          { status: 200 },
        );
      }
      if (url.includes("i.ytimg.com")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const meta = await fetchVideoClipSourceMetadata(parsed, fakeFetch as unknown as typeof fetch);
    expect(meta.title).toBe("How To Become An AI Engineer In 2026");
    expect(meta.authorName).toBe("Erik Cupsa");
    expect(meta.durationSec).toBe(56);
    expect(meta.description).toBe("AI engineering roadmap in 60 seconds");
    expect(meta.thumbnailDataUrl).toMatch(/^data:image\/jpeg;base64,/);

    const notFoundFetch = vi.fn(async () => new Response("Not Found", { status: 404 }));
    await expect(
      fetchVideoClipSourceMetadata(parsed, notFoundFetch as unknown as typeof fetch),
    ).rejects.toThrow("YouTube video not found or invalid");
  });

  it("parses and clamps AI clip JSON strictly within video duration and rejects malformed output", () => {
    const valid = parseVideoClipsAiOutput(
      '```json\n{"clips":[{"hookTitle":"AI Roadmap","viralityScore":95,"startSec":0,"endSec":120,"transcript":"Learn AI systems","captions":"learn ai","hashtags":["ai","engineering"]}]}\n```',
      56,
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.clips).toHaveLength(1);
      expect(valid.clips[0]?.endSec).toBe(56);
      expect(valid.clips[0]?.captions).toBe("LEARN AI");
      expect(valid.clips[0]?.hashtags).toEqual(["#ai", "#engineering"]);
    }

    expect(parseVideoClipsAiOutput("not json", 56).ok).toBe(false);
    expect(parseVideoClipsAiOutput('{"clips":[]}', 56).ok).toBe(false);

    const prompt = buildVideoClipsPromptInput({
      platform: "youtube",
      videoId: "qVMdwstXVHY",
      title: "How To Become An AI Engineer In 2026",
      durationSec: 56,
    });
    expect(prompt).toContain("Video Title: How To Become An AI Engineer In 2026");
    expect(buildTimestampedVideoUrl({ platform: "youtube", videoId: "qVMdwstXVHY", canonicalUrl: "" }, 14)).toBe(
      "https://www.youtube.com/watch?v=qVMdwstXVHY&t=14s",
    );
  });
});
