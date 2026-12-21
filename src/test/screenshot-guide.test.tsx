import { Blob as NodeBufferBlob } from "node:buffer";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as aiPostRoute } from "../../app/api/ai/route";
import { ScreenshotGuide } from "@/components/tools/ScreenshotGuide";
import { createGeminiAdapter } from "@/lib/ai/adapters/gemini";
import { createMockAiAdapter } from "@/lib/ai/adapters/mock";
import { createOpenAiCompatibleAdapter } from "@/lib/ai/adapters/openai-compatible";
import { executeAiVision } from "@/lib/ai/gateway.server";
import {
  computeScaledDimensions,
  formatGuideAsHtml,
  formatGuideAsMarkdown,
  formatGuideAsRichTextHtml,
  moveScreenshotItem,
  parseScreenshotGuideResponse,
  prepareScreenshotUpload,
  SCREENSHOT_PRIVACY_REMINDER,
  validateScreenshotFile,
  type GeneratedGuide,
} from "@/lib/ai/screenshot-guide";
import { createInMemoryAccountingStore } from "@/lib/ai/store.server";
import type { AiUsageLogRecord } from "@/lib/ai/types";
import {
  detectImageMagicMimeType,
  MAX_VISION_IMAGE_BYTES,
  validateVisionRequest,
} from "@/lib/ai/validation";
import { toolFaqs } from "@/lib/tool-faqs";
import { getToolSeo } from "@/lib/tool-seo";

function makePngBytes(width = 16, height = 16): Uint8Array {
  // Minimal valid PNG signature + IHDR chunk (enough for header & magic-byte checks)
  const buf = new Uint8Array(32);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(8, 13, false); // IHDR length
  buf.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return buf;
}

function makeJpegBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
}

function makeWebpBytes(): Uint8Array {
  const buf = new Uint8Array(16);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return buf;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function makeReq(body: unknown): Request {
  return new Request("https://tools.marvedge.com/api/ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      host: "tools.marvedge.com",
      origin: "https://tools.marvedge.com",
      "user-agent": "Mozilla/5.0 Vitest",
    },
    body: JSON.stringify(body),
  });
}

describe("T-00056 — AI Screenshot-to-Guide Validation, Resizing, Vision Gateway & Exports", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...originalEnv };
    delete process.env["OPENAI_API_KEY"];
    delete process.env["LOVABLE_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    delete process.env["GOOGLE_GENERATIVE_AI_API_KEY"];
    delete process.env["DATABASE_URL"];
    delete process.env["TURNSTILE_SECRET_KEY"];
    delete process.env["AI_PREVIEW_MODE"];
    delete process.env["AI_MOCK_MODE"];
    delete process.env["AI_GATEWAY_MODE"];
    delete process.env["AI_PROVIDER"];
    process.env["IP_HASH_SALT"] = "test_salt_32_characters_minimum_length_ok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  describe("1. Multi-Image Upload Validation & Gateway Vision Schema", () => {
    it("sniffs PNG, JPEG, and WebP magic bytes cleanly and rejects SVG/spoofed files", async () => {
      expect(detectImageMagicMimeType(makePngBytes())).toBe("image/png");
      expect(detectImageMagicMimeType(makeJpegBytes())).toBe("image/jpeg");
      expect(detectImageMagicMimeType(makeWebpBytes())).toBe("image/webp");
      expect(detectImageMagicMimeType(new TextEncoder().encode("<svg></svg>"))).toBeNull();

      const pngFile = new File([makePngBytes().buffer as ArrayBuffer], "screen1.png", {
        type: "image/png",
      });
      expect(await validateScreenshotFile(pngFile)).toEqual({
        ok: true,
        mimeType: "image/png",
      });

      const spoofedSvg = new File(["<svg><script>alert(1)</script></svg>"], "fake.png", {
        type: "image/png",
      });
      const svgRes = await validateScreenshotFile(spoofedSvg);
      expect(svgRes.ok).toBe(false);

      const mismatchFile = new File([makeJpegBytes().buffer as ArrayBuffer], "photo.png", {
        type: "image/png",
      });
      const mismatchRes = await validateScreenshotFile(mismatchFile);
      expect(mismatchRes.ok).toBe(false);
    });

    it("enforces 1-10 ordered images, payload limits, and format checks in validateVisionRequest", () => {
      const valid = validateVisionRequest({
        tool: "screenshot-to-guide",
        format: "tutorial",
        goal: "Configure webhook notifications",
        images: [
          { data: toBase64(makePngBytes()), mime: "image/png", name: "first.png", note: "Open settings" },
          { data: `data:image/webp;base64,${toBase64(makeWebpBytes())}`, mime: "image/webp", name: "second.webp" },
        ],
      });
      expect(valid.format).toBe("tutorial");
      expect(valid.images.map((i) => i.index)).toEqual([1, 2]);
      expect(valid.images[0]?.name).toBe("first.png");
      expect(valid.images[1]?.name).toBe("second.webp");

      expect(() =>
        validateVisionRequest({
          tool: "screenshot-to-guide",
          format: "sop",
          images: [],
        }),
      ).toThrow(/at least 1 screenshot/i);

      const elevenImages = Array.from({ length: 11 }, (_, idx) => ({
        data: toBase64(makePngBytes()),
        mime: "image/png",
        name: `shot-${idx + 1}.png`,
      }));
      expect(() =>
        validateVisionRequest({
          tool: "screenshot-to-guide",
          format: "sop",
          images: elevenImages,
        }),
      ).toThrow(/at most 10/i);

      const hugeImage = new Uint8Array(MAX_VISION_IMAGE_BYTES + 100);
      hugeImage.set(makePngBytes(), 0);
      expect(() =>
        validateVisionRequest({
          tool: "screenshot-to-guide",
          images: [{ data: toBase64(hugeImage), mime: "image/png", name: "huge.png" }],
        }),
      ).toThrow(/2 MB/i);
    });
  });

  describe("2. Client-Side Resizing, Compression & Sequence Ordering", () => {
    it("computes aspect-preserving dimensions capped at 1280px max edge", () => {
      expect(computeScaledDimensions(3840, 2160, 1280)).toEqual({
        width: 1280,
        height: 720,
        scaled: true,
      });
      expect(computeScaledDimensions(1440, 2560, 1280)).toEqual({
        width: 720,
        height: 1280,
        scaled: true,
      });
      expect(computeScaledDimensions(1024, 768, 1280)).toEqual({
        width: 1024,
        height: 768,
        scaled: false,
      });
    });

    it("resizes and compresses large screenshots locally in the browser BEFORE submission", async () => {
      const drawCalls: Array<{ w: number; h: number }> = [];
      const closeSpy = vi.fn();

      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockResolvedValue({
          width: 2560,
          height: 1440,
          close: closeSpy,
        }),
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) => {
          drawCalls.push({ w, h });
        },
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
        this: HTMLCanvasElement,
        cb: BlobCallback,
        type?: string,
      ) {
        expect(this.width).toBe(1280);
        expect(this.height).toBe(720);
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      const bigPng = makePngBytes(2560, 1440);
      const rawFile = new File([bigPng.buffer as ArrayBuffer], "retina-5k.png", {
        type: "image/png",
      });
      const prepared = await prepareScreenshotUpload(rawFile);

      expect(prepared.originalWidth).toBe(2560);
      expect(prepared.originalHeight).toBe(1440);
      expect(prepared.width).toBe(1280);
      expect(prepared.height).toBe(720);
      expect(prepared.mimeType).toBe("image/webp");
      expect(prepared.url.startsWith("data:image/webp;base64,")).toBe(true);
      expect(prepared.resized).toBe(true);
      expect(drawCalls).toEqual([{ w: 1280, h: 720 }]);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    it("reorders screenshots cleanly without dropping items", () => {
      const moved = moveScreenshotItem(["a", "b", "c"], 0, 2);
      expect(moved).toEqual(["b", "c", "a"]);
      expect(moveScreenshotItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
      expect(moveScreenshotItem(["a", "b"], 0, 99)).toEqual(["a", "b"]);
    });
  });

  describe("3. Ordered Vision Gateway Execution (Mock, OpenAI, Gemini) & Zero Persistence", () => {
    it("analyzes ordered screenshots through executeAiVision and /api/ai without persisting images or prompts", async () => {
      process.env["AI_GATEWAY_MODE"] = "mock";
      const baseStore = createInMemoryAccountingStore();
      const recordedLogs: AiUsageLogRecord[] = [];
      const spyingStore = {
        ...baseStore,
        logUsage: async (record: AiUsageLogRecord) => {
          recordedLogs.push(record);
          return baseStore.logUsage(record);
        },
      };

      const pngB64 = toBase64(makePngBytes());
      const jpegB64 = toBase64(makeJpegBytes());
      const webpB64 = toBase64(makeWebpBytes());

      const { response } = await executeAiVision(
        {
          tool: "screenshot-to-guide",
          format: "sop",
          goal: "Invite a new team member",
          images: [
            { data: pngB64, mime: "image/png", name: "open-team.png", note: "Click Members tab" },
            { data: jpegB64, mime: "image/jpeg", name: "enter-email.jpg", note: "Enter email" },
            { data: webpB64, mime: "image/webp", name: "send-invite.webp" },
          ],
        },
        {
          req: makeReq({}),
          store: spyingStore,
        },
      );

      expect(response.ok).toBe(true);
      if (response.ok) {
        expect(response.meta.operation).toBe("vision");
        expect(response.meta.isMock).toBe(true);
        const guide = parseScreenshotGuideResponse(
          response.data.text,
          [
            { url: "data:image/png;base64,1", name: "open-team.png" },
            { url: "data:image/jpeg;base64,2", name: "enter-email.jpg" },
            { url: "data:image/webp;base64,3", name: "send-invite.webp" },
          ],
          "sop",
          "Invite a new team member",
        );
        expect(guide.steps).toHaveLength(3);
        expect(guide.steps.map((s) => s.stepNumber)).toEqual([1, 2, 3]);
        expect(guide.steps[0]?.instruction).toContain("screenshot 1 (open-team.png)");
        expect(guide.steps[1]?.instruction).toContain("screenshot 2 (enter-email.jpg)");
        expect(guide.steps[2]?.instruction).toContain("screenshot 3 (send-invite.webp)");
      }

      // No-persistence guarantee: usage log records metadata only, never image bytes or prompt content
      expect(recordedLogs).toHaveLength(1);
      const serializedLog = JSON.stringify(recordedLogs[0]);
      expect(serializedLog).not.toContain(pngB64);
      expect(serializedLog).not.toContain(jpegB64);
      expect(serializedLog).not.toContain("open-team.png");
      expect(serializedLog).not.toContain("Invite a new team member");

      // Route POST /api/ai with operation: "vision" works end-to-end in mock mode
      const routeRes = await aiPostRoute(
        makeReq({
          operation: "vision",
          tool: "screenshot-to-guide",
          format: "tutorial",
          goal: "Deploy project",
          images: [{ data: webpB64, mime: "image/webp", name: "deploy.webp" }],
        }),
      );
      expect(routeRes.status).toBe(200);
      const routeJson = (await routeRes.json()) as { ok: boolean; meta?: { operation: string } };
      expect(routeJson.ok).toBe(true);
      expect(routeJson.meta?.operation).toBe("vision");
    });

    it("sends ordered multimodal payloads for OpenAI, Lovable, and Gemini vision adapters", async () => {
      const openaiFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: "gpt-4o-mini",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "How to export analytics",
                    summary: "Export clean CSV reports in two steps.",
                    steps: [
                      {
                        stepNumber: 1,
                        screenshotIndex: 1,
                        heading: "Open Analytics",
                        instruction: "Click Analytics in the nav bar.",
                        actionLabel: "Analytics",
                        targetCoordinates: { x: 20, y: 30 },
                      },
                      {
                        stepNumber: 2,
                        screenshotIndex: 2,
                        heading: "Click Export CSV",
                        instruction: "Click Export CSV in the top right.",
                        actionLabel: "Export CSV",
                        targetCoordinates: { x: 85, y: 15 },
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 1500, completion_tokens: 180, total_tokens: 1680 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

      const openaiAdapter = createOpenAiCompatibleAdapter({
        provider: "openai",
        apiKey: "sk-test",
        baseUrl: "https://api.openai.com/v1",
        textModel: "gpt-4o-mini",
        transcriptionModel: "whisper-1",
        speechModel: "gpt-4o-mini-tts",
        fetchFn: openaiFetch as unknown as typeof fetch,
      });

      const openaiRes = await openaiAdapter.analyzeImages!(
        {
          tool: "screenshot-to-guide",
          systemPrompt: "sys",
          userPrompt: "Output Format: sop",
          images: [
            {
              index: 1,
              name: "step-one.png",
              mimeType: "image/png",
              base64Data: toBase64(makePngBytes()),
              byteLength: 32,
            },
            {
              index: 2,
              name: "step-two.webp",
              mimeType: "image/webp",
              base64Data: toBase64(makeWebpBytes()),
              byteLength: 16,
            },
          ],
        },
        new AbortController().signal,
      );

      expect(openaiRes.usage.usageSource).toBe("provider_reported");
      const sentOpenAiBody = JSON.parse(
        (openaiFetch.mock.calls[0]?.[1] as { body: string }).body,
      ) as { messages: Array<{ content: unknown }> };
      const contentParts = sentOpenAiBody.messages[1]?.content as Array<{
        type: string;
        text?: string;
        image_url?: { url: string };
      }>;
      const imageLabels = contentParts
        .filter((p) => p.type === "text" && p.text?.startsWith("Screenshot "))
        .map((p) => p.text);
      expect(imageLabels).toHaveLength(2);
      expect(imageLabels[0]).toContain("Screenshot 1 of 2 (step-one.png)");
      expect(imageLabels[1]).toContain("Screenshot 2 of 2 (step-two.webp)");

      const lovableFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: "google/gemini-2.5-flash",
            choices: [
              {
                message: {
                  content: '{"title":"Lovable ordered guide","summary":"Ordered","steps":[]}',
                },
              },
            ],
            usage: { prompt_tokens: 900, completion_tokens: 110, total_tokens: 1010 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
      const lovableAdapter = createOpenAiCompatibleAdapter({
        provider: "lovable",
        apiKey: "lv-test",
        baseUrl: "https://ai.gateway.lovable.dev/v1",
        textModel: "google/gemini-2.5-flash",
        transcriptionModel: "whisper-1",
        speechModel: "google/gemini-2.5-flash-preview-tts",
        fetchFn: lovableFetch as unknown as typeof fetch,
      });
      await lovableAdapter.analyzeImages!(
        {
          tool: "screenshot-to-guide",
          systemPrompt: "sys",
          userPrompt: "Output Format: tutorial",
          images: [
            {
              index: 1,
              name: "lovable-first.png",
              mimeType: "image/png",
              base64Data: toBase64(makePngBytes()),
              byteLength: 32,
              note: "Select Billing",
            },
            {
              index: 2,
              name: "lovable-second.webp",
              mimeType: "image/webp",
              base64Data: toBase64(makeWebpBytes()),
              byteLength: 16,
            },
          ],
        },
        new AbortController().signal,
      );
      const sentLovableBody = JSON.parse(
        (lovableFetch.mock.calls[0]?.[1] as { body: string }).body,
      ) as { messages: Array<{ content: unknown }> };
      const lovableParts = sentLovableBody.messages[1]?.content as Array<{
        type: string;
        text?: string;
        image_url?: { url: string };
      }>;
      const lovableLabels = lovableParts
        .filter((p) => p.type === "text" && p.text?.startsWith("Screenshot "))
        .map((p) => p.text);
      expect(lovableLabels).toEqual([
        "Screenshot 1 of 2 (lovable-first.png) — Context note: Select Billing:",
        "Screenshot 2 of 2 (lovable-second.webp):",
      ]);

      const geminiFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"title":"How to run","summary":"Go","steps":[]}' }] } }],
            usageMetadata: { promptTokenCount: 1100, candidatesTokenCount: 90, totalTokenCount: 1190 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
      const geminiAdapter = createGeminiAdapter({
        apiKey: "gm-test",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        textModel: "gemini-2.5-flash",
        transcriptionModel: "gemini-2.5-flash",
        speechModel: "gemini-3.8-flash-tts",
        fetchFn: geminiFetch as unknown as typeof fetch,
      });

      const geminiRes = await geminiAdapter.analyzeImages!(
        {
          tool: "screenshot-to-guide",
          systemPrompt: "sys",
          userPrompt: "Output Format: tutorial",
          images: [
            {
              index: 1,
              name: "first.jpg",
              mimeType: "image/jpeg",
              base64Data: toBase64(makeJpegBytes()),
              byteLength: 10,
            },
            {
              index: 2,
              name: "second.webp",
              mimeType: "image/webp",
              base64Data: toBase64(makeWebpBytes()),
              byteLength: 16,
            },
          ],
        },
        new AbortController().signal,
      );
      expect(geminiRes.usage.inputTokens).toBe(1100);
      const sentGeminiBody = JSON.parse(
        (geminiFetch.mock.calls[0]?.[1] as { body: string }).body,
      ) as { contents: Array<{ parts: Array<{ text?: string; inlineData?: { mimeType: string } }> }> };
      expect(sentGeminiBody.contents[0]?.parts[1]?.text).toContain("Screenshot 1 of 2 (first.jpg)");
      expect(sentGeminiBody.contents[0]?.parts[2]?.inlineData?.mimeType).toBe("image/jpeg");
      expect(sentGeminiBody.contents[0]?.parts[3]?.text).toContain("Screenshot 2 of 2 (second.webp)");
      expect(sentGeminiBody.contents[0]?.parts[4]?.inlineData?.mimeType).toBe("image/webp");
    });

    it("runs live AI mock adapter safely while still allowing explicit JSON response parsing for out-of-order steps", () => {
      const adapter = createMockAiAdapter();
      expect(adapter.supports("vision")).toBe(true);

      const rawOutOfOrder = JSON.stringify({
        title: "How to rotate keys",
        summary: "Rotate project API keys cleanly.",
        steps: [
          { stepNumber: 2, screenshotIndex: 2, heading: "Confirm rotation", instruction: "Click Rotate now." },
          { stepNumber: 1, screenshotIndex: 1, heading: "Open API Keys", instruction: "Open Settings > Keys." },
        ],
      });
      const parsed = parseScreenshotGuideResponse(
        `\`\`\`json\n${rawOutOfOrder}\n\`\`\``,
        [
          { url: "data:image/webp;base64,AAA", name: "keys.webp" },
          { url: "data:image/webp;base64,BBB", name: "confirm.webp" },
        ],
        "sop",
      );
      expect(parsed.steps[0]?.heading).toBe("Open API Keys");
      expect(parsed.steps[0]?.imageUrl).toBe("data:image/webp;base64,AAA");
      expect(parsed.steps[1]?.heading).toBe("Confirm rotation");
      expect(parsed.steps[1]?.imageUrl).toBe("data:image/webp;base64,BBB");
    });
  });

  describe("4. SOP & Tutorial Markdown + HTML Exports, XSS Escaping & Copy Consistency", () => {
    const sampleGuide: GeneratedGuide = {
      format: "sop",
      title: 'Deploy <script>alert("xss")</script> Pipeline',
      summary: "Deploy safely across staging and production.",
      prerequisites: ["Admin workspace role"],
      steps: [
        {
          id: "step-1",
          stepNumber: 1,
          heading: "Open Pipeline Settings",
          instruction: "Click Pipelines in the navigation bar.",
          tip: "Verify environment variables before proceeding.",
          imageUrl: `data:image/webp;base64,${toBase64(makeWebpBytes())}`,
          annotation: { x: 40, y: 30, label: "Pipelines" },
        },
        {
          id: "step-2",
          stepNumber: 2,
          heading: "Approve Release",
          instruction: "Click Deploy to promote the build.",
          imageUrl: "javascript:alert(1)", // unsafe URL must be dropped from exported HTML
          annotation: { x: 70, y: 60, label: "Deploy <prod>" },
        },
      ],
      verification: "Deployment badge displays Healthy.",
    };

    it("formats distinct SOP and Tutorial Markdown documents", () => {
      const sopMd = formatGuideAsMarkdown(sampleGuide, "sop");
      expect(sopMd).toContain("Standard Operating Procedure (SOP)");
      expect(sopMd).toContain("## Purpose");
      expect(sopMd).toContain("## Prerequisites");
      expect(sopMd).toContain("## Procedure Steps");
      expect(sopMd).toContain("### 1. Open Pipeline Settings *(Target: Pipelines)*");
      expect(sopMd).toContain("## Verification");
      expect(sopMd).toContain("- [ ] Deployment badge displays Healthy.");

      const tutorialMd = formatGuideAsMarkdown(sampleGuide, "tutorial");
      expect(tutorialMd).toContain("Step-by-Step Tutorial");
      expect(tutorialMd).toContain("## Overview");
      expect(tutorialMd).toContain("## What You Need Before Starting");
      expect(tutorialMd).toContain("## Walkthrough");
      expect(tutorialMd).toContain("### Step 1: Open Pipeline Settings *(Click/Focus: Pipelines)*");
      expect(tutorialMd).toContain("**Tip:** Verify environment variables before proceeding.");
      expect(tutorialMd).toContain("## Wrap-Up & Check");
    });

    it("exports escaped standalone HTML and Rich Text for both SOP and Tutorial formats", () => {
      const sopHtml = formatGuideAsHtml(sampleGuide, "sop");
      expect(sopHtml).toContain('data-guide-format="sop"');
      expect(sopHtml).toContain("Standard Operating Procedure (SOP)");
      expect(sopHtml).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
      expect(sopHtml).not.toContain('<script>alert("xss")</script>');
      expect(sopHtml).not.toContain("javascript:alert(1)");
      expect(sopHtml).toContain("Target: Deploy &lt;prod&gt;");
      expect(sopHtml).toContain("SOP Verification Check:");

      const tutorialHtml = formatGuideAsHtml(sampleGuide, "tutorial");
      expect(tutorialHtml).toContain('data-guide-format="tutorial"');
      expect(tutorialHtml).toContain("Step-by-Step Tutorial");
      expect(tutorialHtml).toContain("Before You Start");
      expect(tutorialHtml).toContain("Tutorial Wrap-Up:");

      const rich = formatGuideAsRichTextHtml(sampleGuide, "tutorial");
      expect(rich).toContain("Step-by-Step Tutorial");
      expect(rich).not.toContain("<script>");
    });

    it("keeps FAQs and SEO metadata synchronized without nonexistent blur tool or 20-image claims", () => {
      const faqs = toolFaqs["screenshot-to-guide"] ?? [];
      const faqText = JSON.stringify(faqs);
      expect(faqText).not.toContain("built-in blur tool");
      expect(faqText).not.toContain("2 to 20");
      expect(faqText).toContain("1 to 10");
      expect(faqText).toContain("Tutorial");

      const seo = getToolSeo("screenshot-to-guide");
      const seoText = JSON.stringify(seo);
      expect(seoText).toContain("1280px");
      expect(seoText).toContain("SOP & Tutorial Markdown + HTML");
    });
  });

  describe("5. Complete ScreenshotGuide UI Workflow", () => {
    it("resizes uploaded screenshots, allows reordering, submits ordered vision requests, surfaces errors, and exports SOP/Tutorial Markdown & HTML", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockResolvedValue({ width: 2400, height: 1200, close: vi.fn() }),
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
        cb: BlobCallback,
        type?: string,
      ) {
        const mime = (type as string) || "image/webp";
        const bytes = mime === "image/webp" ? makeWebpBytes() : makePngBytes();
        cb(new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
      });

      const origCreateObj = URL.createObjectURL;
      const origRevokeObj = URL.revokeObjectURL;
      const exportedBlobs: Array<{ type: string; text: string }> = [];
      URL.createObjectURL = vi.fn((blob: Blob) => {
        void blob.text().then((text) => {
          exportedBlobs.push({ type: blob.type, text });
        });
        return "blob:http://localhost/export";
      });
      URL.revokeObjectURL = vi.fn();

      const clipboardWriteText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: clipboardWriteText, write: vi.fn().mockResolvedValue(undefined) },
        configurable: true,
      });

      const anchorSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});

      const fetchMock = vi
        .fn()
        // First generate call simulates rate-limited gateway error (no fake silent fallback)
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "rate_limited",
                message: "Too many AI requests from your session.",
                status: 429,
                retryAfter: 12,
                requestId: "req-429",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          ),
        )
        // Second generate call succeeds
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "How to review reordered screens",
                  summary: "Generated directly from resized ordered screenshots.",
                  steps: [
                    {
                      stepNumber: 1,
                      screenshotIndex: 1,
                      heading: "First Step From Reordered Screen B",
                      instruction: "Inspect Screen B first.",
                      actionLabel: "Open B",
                      targetCoordinates: { x: 40, y: 40 },
                    },
                    {
                      stepNumber: 2,
                      screenshotIndex: 2,
                      heading: "Second Step From Screen A",
                      instruction: "Finish on Screen A.",
                      actionLabel: "Save A",
                      targetCoordinates: { x: 60, y: 60 },
                    },
                  ],
                  verification: "Reordered steps verified.",
                }),
              },
              meta: {
                requestId: "req-ok",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: {
                  estimatedCostMicrousd: 0,
                  costStatus: "zero_mock",
                  reservationMicrousd: 0,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      vi.stubGlobal("fetch", fetchMock);

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          await new Promise((r) => setTimeout(r, 30));
        });

        // Privacy notice states private data + non-storage explicitly
        expect(container.querySelector('[role="note"]')?.textContent).toContain(
          SCREENSHOT_PRIVACY_REMINDER,
        );

        // Clear preloaded samples and upload invalid + valid 2K images
        const clearBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Clear all"),
        );
        await act(async () => {
          clearBtn?.click();
        });

        const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
        const badSvg = new File(["<svg></svg>"], "bad.png", { type: "image/png" });
        const shotA = new File([makePngBytes(2400, 1200).buffer as ArrayBuffer], "screen-a.png", {
          type: "image/png",
        });
        const shotB = new File([makePngBytes(2400, 1200).buffer as ArrayBuffer], "screen-b.png", {
          type: "image/png",
        });

        const dt = {
          0: badSvg,
          1: shotA,
          2: shotB,
          length: 3,
          item: (i: number) => [badSvg, shotA, shotB][i] ?? null,
        } as unknown as FileList;
        Object.defineProperty(fileInput, "files", { value: dt, configurable: true });
        await act(async () => {
          fileInput.dispatchEvent(new Event("change", { bubbles: true }));
          for (
            let tick = 0;
            tick < 30 && !container.querySelector('[role="alert"]');
            tick++
          ) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });

        // Invalid SVG rejected visibly while valid 2K images resized cleanly into 2 slots
        expect(container.querySelector('[role="alert"]')?.textContent).toContain("bad.png");
        expect(container.textContent).toContain("Screenshots (2/10)");

        // Reorder: move screenshot 2 (screen-b.png) earlier -> now [screen-b.png, screen-a.png]
        const moveEarlierBtn = container.querySelector(
          'button[aria-label="Move screenshot 2 earlier"]',
        ) as HTMLButtonElement | null;
        expect(moveEarlierBtn).not.toBeNull();
        await act(async () => {
          moveEarlierBtn?.click();
        });

        // Switch format to Tutorial
        const tutorialBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Tutorial"),
        );
        await act(async () => {
          tutorialBtn?.click();
        });

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );

        // 1st click: rate-limited 429 must surface clear error alert instead of fake steps
        await act(async () => {
          generateBtn?.click();
          await new Promise((r) => setTimeout(r, 40));
        });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "Too many AI requests",
        );

        // 2nd click: succeeds and verifies payload order sent to /api/ai
        await act(async () => {
          generateBtn?.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        expect(fetchMock).toHaveBeenCalledTimes(2);
        const sentPayload = JSON.parse(
          (fetchMock.mock.calls[1]?.[1] as { body: string }).body,
        ) as {
          operation: string;
          format: string;
          images: Array<{ name: string; mime: string }>;
        };
        expect(sentPayload.operation).toBe("vision");
        expect(sentPayload.format).toBe("tutorial");
        expect(sentPayload.images.map((i) => i.name)).toEqual(["screen-b.png", "screen-a.png"]);
        expect(sentPayload.images[0]?.mime).toBe("image/webp");

        expect(container.textContent).toContain("Reordered steps verified.");

        // Export Tutorial Markdown + HTML, then switch to SOP and export SOP Markdown + HTML
        const copyMdBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Copy Markdown"),
        );
        const downloadHtmlBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "HTML",
        );

        await act(async () => {
          copyMdBtn?.click();
          downloadHtmlBtn?.click();
        });
        expect(clipboardWriteText).toHaveBeenLastCalledWith(
          expect.stringContaining("Step-by-Step Tutorial"),
        );

        const sopBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("SOP / Doc"),
        );
        await act(async () => {
          sopBtn?.click();
        });
        await act(async () => {
          copyMdBtn?.click();
          downloadHtmlBtn?.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        expect(clipboardWriteText).toHaveBeenLastCalledWith(
          expect.stringContaining("Standard Operating Procedure (SOP)"),
        );
        expect(exportedBlobs.some((b) => b.text.includes('data-guide-format="tutorial"'))).toBe(
          true,
        );
        expect(exportedBlobs.some((b) => b.text.includes('data-guide-format="sop"'))).toBe(true);
      } finally {
        anchorSpy.mockRestore();
        URL.createObjectURL = origCreateObj;
        URL.revokeObjectURL = origRevokeObj;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("resizes preloaded sample images client-side before updating state and before /api/ai network submission", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockResolvedValue({ width: 1920, height: 1080, close: vi.fn() }),
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
        this: HTMLCanvasElement,
        cb: BlobCallback,
        type?: string,
      ) {
        expect(this.width).toBe(1280);
        expect(this.height).toBe(720);
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      const samplePngBytes = makePngBytes(1920, 1080);
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          return new Response(new Uint8Array(samplePngBytes), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        if (url === "/api/ai") {
          const body = JSON.parse(String(init?.body)) as {
            images: Array<{ name: string; mime: string; data: string }>;
          };
          expect(body.images.map((i) => i.name)).toEqual([
            "domain-settings.png",
            "dns-records.png",
            "activate-ssl.png",
          ]);
          expect(body.images.every((i) => i.mime === "image/webp")).toBe(true);
          // Even if /api/ai fails, state already received the resized data URIs prior to network call
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "rate_limited",
                message: "Sample submission rate check",
                status: 429,
                requestId: "req-sample-429",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          await new Promise((r) => setTimeout(r, 30));
        });

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && fetchMock.mock.calls.length < 4; tick++) {
            await new Promise((r) => setTimeout(r, 25));
          }
        });

        // 3 sample PNG fetches + 1 /api/ai POST
        expect(fetchMock).toHaveBeenCalledTimes(4);
        const thumbImgs = Array.from(container.querySelectorAll("img")).slice(0, 3);
        expect(thumbImgs).toHaveLength(3);
        for (const img of thumbImgs) {
          expect(img.getAttribute("src")?.startsWith("data:image/webp;base64,")).toBe(true);
        }
      } finally {
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("mounts TurnstileWidget when botProtectionRequired=true and forwards botToken to /api/ai", async () => {
      process.env["AI_MOCK_MODE"] = "true";
      process.env["TURNSTILE_SECRET_KEY"] = "secret-test-key";
      process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] = "site-key-test";

      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      window.turnstile = {
        render: (_el, opts) => {
          expect(opts.sitekey).toBe("site-key-test");
          opts.callback("ts-vision-token-123");
          return "widget-sg-1";
        },
        reset: vi.fn(),
        remove: vi.fn(),
      };

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          return new Response(new Uint8Array(makePngBytes(640, 480)), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        if (url === "/api/ai") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { botToken?: string };
          expect(body.botToken).toBe("ts-vision-token-123");
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "Turnstile verified guide",
                  summary: "Verified",
                  prerequisites: [],
                  steps: [{ heading: "Step 1", instruction: "Click Settings", screenshotIndex: 1 }],
                  verification: "Done",
                }),
              },
              meta: {
                requestId: "req-ts-sg",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock", reservationMicrousd: 0 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(globalThis, "createImageBitmap").mockResolvedValue({
        width: 640,
        height: 480,
        close: vi.fn(),
      } as unknown as ImageBitmap);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          for (let tick = 0; tick < 10; tick++) {
            await new Promise((r) => setTimeout(r, 10));
          }
        });

        expect(container.textContent).toContain("Human Verification");

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && fetchMock.mock.calls.length < 4; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });

        expect(fetchMock).toHaveBeenCalledTimes(4);
        const hasTitleInput = Array.from(container.querySelectorAll("input")).some(
          (el) => el.value === "Turnstile verified guide",
        );
        expect(hasTitleInput).toBe(true);
        expect(container.textContent).toContain("Click Settings");
      } finally {
        delete window.turnstile;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("clears consumed Turnstile token, resets widget safely on failure, and retries with fresh token", async () => {
      process.env["AI_MOCK_MODE"] = "true";
      process.env["TURNSTILE_SECRET_KEY"] = "secret-sg-retry";
      process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] = "site-sg-retry";

      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      let renderOpts: { callback: (tok: string) => void } | null = null;
      const resetSpy = vi.fn(() => {
        renderOpts?.callback("ts-vision-fresh-token");
      });
      window.turnstile = {
        render: (_el, opts) => {
          renderOpts = opts;
          opts.callback("ts-vision-stale-token");
          return "widget-sg-retry";
        },
        reset: resetSpy,
        remove: vi.fn(),
      };

      const sentTokens: string[] = [];
      let aiCall = 0;
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          return new Response(new Uint8Array(makePngBytes(640, 480)), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        if (url === "/api/ai") {
          aiCall += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as { botToken?: string };
          sentTokens.push(body.botToken ?? "");
          if (aiCall === 1) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: {
                  code: "bot_blocked",
                  message: "Challenge failed.",
                  status: 403,
                  requestId: "req-sg-fail",
                },
              }),
              { status: 403, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "Recovered Turnstile Guide",
                  summary: "Recovered",
                  prerequisites: [],
                  steps: [{ heading: "Step 1", instruction: "Recovered step", screenshotIndex: 1 }],
                  verification: "Done",
                }),
              },
              meta: {
                requestId: "req-sg-ok",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock", reservationMicrousd: 0 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(globalThis, "createImageBitmap").mockResolvedValue({
        width: 640,
        height: 480,
        close: vi.fn(),
      } as unknown as ImageBitmap);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          for (let tick = 0; tick < 10; tick++) {
            await new Promise((r) => setTimeout(r, 10));
          }
        });

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );

        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && resetSpy.mock.calls.length === 0; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });
        expect(sentTokens[0]).toBe("ts-vision-stale-token");
        expect(resetSpy).toHaveBeenCalledWith("widget-sg-retry");

        // Ensure missing window.turnstile on subsequent failure does not throw when resetting
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && sentTokens.length < 2; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });
        expect(sentTokens[1]).toBe("ts-vision-fresh-token");
        expect(container.textContent).toContain("Recovered step");
      } finally {
        delete window.turnstile;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("surfaces Turnstile site-key mismatch visibly and resets consumed token after success for consecutive runs", async () => {
      process.env["AI_MOCK_MODE"] = "true";
      process.env["TURNSTILE_SECRET_KEY"] = "secret-sg-mismatch";
      delete process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"];
      delete process.env["TURNSTILE_SITE_KEY"];

      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const mismatchContainer = document.createElement("div");
      document.body.appendChild(mismatchContainer);
      const mismatchRoot = createRoot(mismatchContainer);
      try {
        await act(async () => {
          mismatchRoot.render(React.createElement(ScreenshotGuide));
          for (let tick = 0; tick < 10; tick++) {
            await new Promise((r) => setTimeout(r, 10));
          }
        });
        expect(mismatchContainer.textContent).toContain("Human Verification Unavailable");
        expect(mismatchContainer.textContent).toContain("Human Verification Misconfigured");
      } finally {
        await act(async () => {
          mismatchRoot.unmount();
        });
        mismatchContainer.remove();
      }

      process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] = "site-sg-seq";
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      let renderOpts: { callback: (tok: string) => void } | null = null;
      const resetSpy = vi.fn(() => {
        renderOpts?.callback("ts-vision-token-2");
      });
      window.turnstile = {
        render: (_el, opts) => {
          renderOpts = opts;
          opts.callback("ts-vision-token-1");
          return "widget-sg-seq";
        },
        reset: resetSpy,
        remove: vi.fn(),
      };

      const sentTokens: string[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          return new Response(new Uint8Array(makePngBytes(640, 480)), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        if (url === "/api/ai") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { botToken?: string };
          sentTokens.push(body.botToken ?? "");
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "Sequential Turnstile Guide",
                  summary: "Verified",
                  prerequisites: [],
                  steps: [{ heading: "Step 1", instruction: "Clicked", screenshotIndex: 1 }],
                  verification: "Done",
                }),
              },
              meta: {
                requestId: "req-sg-seq",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock", reservationMicrousd: 0 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(globalThis, "createImageBitmap").mockResolvedValue({
        width: 640,
        height: 480,
        close: vi.fn(),
      } as unknown as ImageBitmap);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          for (let tick = 0; tick < 10; tick++) {
            await new Promise((r) => setTimeout(r, 10));
          }
        });

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );

        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && resetSpy.mock.calls.length === 0; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });
        expect(sentTokens[0]).toBe("ts-vision-token-1");
        expect(resetSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && sentTokens.length < 2; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });
        expect(sentTokens[1]).toBe("ts-vision-token-2");
      } finally {
        delete window.turnstile;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("decodes cross-realm Node Blob sample responses safely without corrupting File bytes or burning Turnstile tokens on pre-submit failure", async () => {
      process.env["AI_MOCK_MODE"] = "true";
      process.env["TURNSTILE_SECRET_KEY"] = "secret-sg-blob";
      process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] = "site-sg-blob";

      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      let renderOpts: { callback: (tok: string) => void } | null = null;
      const resetSpy = vi.fn(() => {
        renderOpts?.callback("ts-vision-blob-reset");
      });
      window.turnstile = {
        render: (_el, opts) => {
          renderOpts = opts;
          opts.callback("ts-vision-blob-initial");
          return "widget-sg-blob";
        },
        reset: resetSpy,
        remove: vi.fn(),
      };

      const pngBytes = makePngBytes(1600, 900);
      let failFirstSample = true;
      const sentTokens: string[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          if (failFirstSample) {
            failFirstSample = false;
            return new Response("not found", { status: 404 });
          }
          // Return a node:buffer Blob explicitly (reproducing Node 22 undici Response.blob() in jsdom)
          return {
            ok: true,
            status: 200,
            blob: async () => new NodeBufferBlob([pngBytes], { type: "image/png" }),
          } as unknown as Response;
        }
        if (url === "/api/ai") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { botToken?: string };
          sentTokens.push(body.botToken ?? "");
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "Cross-Realm Blob Guide",
                  summary: "OK",
                  prerequisites: [],
                  steps: [{ heading: "Step 1", instruction: "Verified bytes", screenshotIndex: 1 }],
                  verification: "Done",
                }),
              },
              meta: {
                requestId: "req-sg-blob",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock", reservationMicrousd: 0 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(globalThis, "createImageBitmap").mockResolvedValue({
        width: 1600,
        height: 900,
        close: vi.fn(),
      } as unknown as ImageBitmap);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          for (let tick = 0; tick < 10; tick++) {
            await new Promise((r) => setTimeout(r, 10));
          }
        });

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );

        // 1. Pre-submit sample fetch failure must not call /api/ai or reset unused Turnstile token
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 20; tick++) {
            await new Promise((r) => setTimeout(r, 15));
          }
        });
        expect(sentTokens).toHaveLength(0);
        expect(resetSpy).not.toHaveBeenCalled();

        // 2. Retry succeeds with all 3 cross-realm NodeBufferBlob samples + initial Turnstile token
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && resetSpy.mock.calls.length === 0; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });
        expect(fetchMock).toHaveBeenCalledTimes(5); // 1 failed sample + 3 sample retries + 1 /api/ai
        expect(sentTokens).toEqual(["ts-vision-blob-initial"]);
        expect(resetSpy).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain("Verified bytes");
      } finally {
        delete window.turnstile;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });
  });

  describe("6. B0018 Functional Bug Regression Suite (B0018-1..B0018-4)", () => {
    it("B0018-1: supports adding, editing, clearing, reordering per-screenshot context notes and submits them in order to /api/ai", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockResolvedValue({ width: 1280, height: 720, close: vi.fn() }),
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
        cb(new Blob([makeWebpBytes().buffer as ArrayBuffer], { type: type || "image/webp" }));
      });

      const submittedImages: Array<{ name: string; note?: string }> = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/samples/screen-")) {
          return new Response(new Uint8Array(makePngBytes(1280, 720)), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        if (url === "/api/ai") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            images: Array<{ name: string; note?: string }>;
          };
          submittedImages.push(...body.images);
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                text: JSON.stringify({
                  title: "Ordered Notes Guide",
                  summary: "OK",
                  steps: body.images.map((img, i) => ({
                    stepNumber: i + 1,
                    screenshotIndex: i + 1,
                    heading: `Step ${i + 1}`,
                    instruction: img.note || `Inspect ${img.name}`,
                  })),
                }),
              },
              meta: {
                requestId: "req-notes",
                provider: "mock",
                model: "marvedge-mock-v1",
                operation: "vision",
                isMock: true,
                usage: { usageSource: "mock" },
                cost: { estimatedCostMicrousd: 0, costStatus: "zero_mock", reservationMicrousd: 0 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          await new Promise((r) => setTimeout(r, 20));
        });

        const nativeInputSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;

        const note1 = container.querySelector(
          'input[aria-label*="Context note for screenshot 1"]',
        ) as HTMLInputElement | null;
        const note2 = container.querySelector(
          'input[aria-label*="Context note for screenshot 2"]',
        ) as HTMLInputElement | null;
        const note3 = container.querySelector(
          'input[aria-label*="Context note for screenshot 3"]',
        ) as HTMLInputElement | null;
        expect(note1).not.toBeNull();
        expect(note2).not.toBeNull();
        expect(note3).not.toBeNull();

        // Add & edit notes independently; 200-char limit enforced
        await act(async () => {
          nativeInputSetter?.call(note1, "Open settings sidebar");
          note1?.dispatchEvent(new Event("input", { bubbles: true }));
          nativeInputSetter?.call(note2, "A".repeat(240));
          note2?.dispatchEvent(new Event("input", { bubbles: true }));
          nativeInputSetter?.call(note3, "Temporary note");
          note3?.dispatchEvent(new Event("input", { bubbles: true }));
        });

        expect(note1?.value).toBe("Open settings sidebar");
        expect(note2?.value).toHaveLength(200);
        expect(note3?.value).toBe("Temporary note");

        // Clear screenshot 3's note
        const clearNote3 = container.querySelector(
          'button[aria-label="Clear note for screenshot 3"]',
        ) as HTMLButtonElement | null;
        expect(clearNote3).not.toBeNull();
        await act(async () => {
          clearNote3?.click();
        });
        expect(note3?.value).toBe("");

        // Reorder screenshot 2 earlier (moves dns-records.png + its 200-char note to slot 1)
        const moveEarlierBtn = container.querySelector(
          'button[aria-label="Move screenshot 2 earlier"]',
        ) as HTMLButtonElement | null;
        await act(async () => {
          moveEarlierBtn?.click();
        });

        const reorderedNote1 = container.querySelector(
          'input[aria-label*="Context note for screenshot 1"]',
        ) as HTMLInputElement | null;
        const reorderedNote2 = container.querySelector(
          'input[aria-label*="Context note for screenshot 2"]',
        ) as HTMLInputElement | null;
        expect(reorderedNote1?.getAttribute("aria-label")).toContain("dns-records.png");
        expect(reorderedNote1?.value).toBe("A".repeat(200));
        expect(reorderedNote2?.getAttribute("aria-label")).toContain("domain-settings.png");
        expect(reorderedNote2?.value).toBe("Open settings sidebar");

        const generateBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Generate Guide",
        );
        await act(async () => {
          generateBtn?.click();
          for (let tick = 0; tick < 30 && submittedImages.length === 0; tick++) {
            await new Promise((r) => setTimeout(r, 20));
          }
        });

        expect(
          submittedImages.map(({ name, note }) => ({
            name,
            ...(note !== undefined ? { note } : {}),
          })),
        ).toEqual([
          { name: "dns-records.png", note: "A".repeat(200) },
          { name: "domain-settings.png", note: "Open settings sidebar" },
          { name: "activate-ssl.png" },
        ]);
      } finally {
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("B0018-2: allows editing prerequisites (add/edit/remove), verification, and step.tip and persists all edits into exports", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      const clipboardWriteText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: clipboardWriteText, write: vi.fn().mockResolvedValue(undefined) },
        configurable: true,
      });

      const exportedBlobs: string[] = [];
      const origCreateObj = URL.createObjectURL;
      const origRevokeObj = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn((blob: Blob) => {
        void blob.text().then((t) => exportedBlobs.push(t));
        return "blob:http://localhost/b0018-edits";
      });
      URL.revokeObjectURL = vi.fn();
      const anchorSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});

      try {
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          await new Promise((r) => setTimeout(r, 20));
        });

        const nativeInputSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        const nativeTextareaSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )?.set;

        // Add a second prerequisite, edit it, and remove the first prerequisite
        const addPrereqBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Add prerequisite"),
        );
        await act(async () => {
          addPrereqBtn?.click();
        });
        const prereq2 = container.querySelector(
          'input[aria-label="Prerequisite 2"]',
        ) as HTMLInputElement | null;
        expect(prereq2).not.toBeNull();
        await act(async () => {
          nativeInputSetter?.call(prereq2, "Cloudflare DNS access token");
          prereq2?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const removePrereq1 = container.querySelector(
          'button[aria-label="Remove prerequisite 1"]',
        ) as HTMLButtonElement | null;
        await act(async () => {
          removePrereq1?.click();
        });

        // Edit Step 1 optional tip
        const step1Tip = container.querySelector(
          'input[aria-label="Step 1 optional tip"]',
        ) as HTMLInputElement | null;
        expect(step1Tip).not.toBeNull();
        await act(async () => {
          nativeInputSetter?.call(step1Tip, "Use apex domain without https:// prefix.");
          step1Tip?.dispatchEvent(new Event("input", { bubbles: true }));
        });

        // Edit Verification check
        const verificationInput = container.querySelector(
          'textarea[aria-label="Verification check"]',
        ) as HTMLTextAreaElement | null;
        expect(verificationInput).not.toBeNull();
        await act(async () => {
          nativeTextareaSetter?.call(
            verificationInput,
            "TLS certificate shows Active in dashboard.",
          );
          verificationInput?.dispatchEvent(new Event("input", { bubbles: true }));
        });

        // Copy Markdown and Download HTML
        const copyMdBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Copy Markdown"),
        );
        const htmlBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "HTML",
        );
        await act(async () => {
          copyMdBtn?.click();
          htmlBtn?.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        const copiedMd = String(clipboardWriteText.mock.calls[0]?.[0] ?? "");
        expect(copiedMd).toContain("- Cloudflare DNS access token");
        expect(copiedMd).not.toContain("Access to your workspace domain settings");
        expect(copiedMd).toContain("> **SOP Note:** Use apex domain without https:// prefix.");
        expect(copiedMd).toContain("- [ ] TLS certificate shows Active in dashboard.");

        const exportedHtml = exportedBlobs[0] ?? "";
        expect(exportedHtml).toContain("<li>Cloudflare DNS access token</li>");
        expect(exportedHtml).toContain("Use apex domain without https:// prefix.");
        expect(exportedHtml).toContain("TLS certificate shows Active in dashboard.");
      } finally {
        anchorSpy.mockRestore();
        URL.createObjectURL = origCreateObj;
        URL.revokeObjectURL = origRevokeObj;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("B0018-3: preserves screenshot references, hotspot coordinates, styles, and responsive .screenshot-frame positioning across Markdown, Rich Text, and HTML", () => {
      const richGuide: GeneratedGuide = {
        format: "sop",
        title: "Multi-Resolution Export Fidelity",
        summary: "Tests varied screenshot dimensions, styles, unannotated steps, and missing images.",
        prerequisites: ["Editor access"],
        steps: [
          {
            id: "s-1",
            stepNumber: 1,
            screenshotIndex: 2,
            screenshotName: "mobile-portrait-400x800.webp",
            heading: "Tap Export (Reordered Shot 2)",
            instruction: "Tap the top-right Export action.",
            tip: "Confirm 2x resolution.",
            imageUrl: `data:image/webp;base64,${toBase64(makeWebpBytes())}`,
            annotation: {
              x: 84,
              y: 16,
              label: "Export",
              color: "#FF00AA",
              shape: "box",
              size: "lg",
              labelPosition: "left",
              labelTheme: "light",
              pulse: false,
              showStepNumber: true,
            },
          },
          {
            id: "s-2",
            stepNumber: 2,
            screenshotIndex: 1,
            screenshotName: "desktop-wide-1280x720.png",
            heading: "Review Unannotated Dashboard",
            instruction: "Inspect the confirmation banner.",
            imageUrl: `data:image/png;base64,${toBase64(makePngBytes(1280, 720))}`,
          },
          {
            id: "s-3",
            stepNumber: 3,
            screenshotIndex: 3,
            screenshotName: "missing-or-unsafe.png",
            heading: "Confirm Missing Image Handling",
            instruction: "Verify status without unsafe image URL.",
            imageUrl: "javascript:alert(1)",
            annotation: {
              x: 25,
              y: 72,
              label: "Status Badge",
              color: "green",
              shape: "beacon",
              size: "sm",
              labelPosition: "bottom",
              labelTheme: "match",
              pulse: true,
              showStepNumber: false,
            },
          },
        ],
        verification: "All 3 steps exported cleanly.",
      };

      // Markdown assertions
      const md = formatGuideAsMarkdown(richGuide, "sop");
      expect(md).toContain("- **Screenshot:** Screenshot 2 (mobile-portrait-400x800.webp)");
      expect(md).toContain(
        "- **Hotspot:** Export (84%, 16%) · shape: box, color: #FF00AA, size: lg, label: left/light, pulse: off, badge: numbered",
      );
      expect(md).toContain("- **Screenshot:** Screenshot 1 (desktop-wide-1280x720.png)");
      expect(md).toContain("- **Screenshot:** Screenshot 3 (missing-or-unsafe.png) *(image unavailable)*");
      expect(md).toContain(
        "- **Hotspot:** Status Badge (25%, 72%) · shape: beacon, color: green, size: sm, label: bottom/match, pulse: on, badge: dot",
      );

      // Rich Text assertions
      const rich = formatGuideAsRichTextHtml(richGuide, "sop");
      expect(rich).toContain("Screenshot 2 (mobile-portrait-400x800.webp)");
      expect(rich).toContain("Target: Export (84%, 16%) · shape: box, color: #FF00AA");
      expect(rich).toContain("Screenshot 3 (missing-or-unsafe.png) (image unavailable)");

      // Standalone HTML assertions
      const html = formatGuideAsHtml(richGuide, "sop");
      expect(html).toContain(".screenshot-frame { position: relative; display: inline-block; max-width: 100%; }");
      expect(html).toContain(".screenshot-frame img { max-width: 100%; height: auto; display: block;");
      expect(html).toContain(".hotspot-anchor { position: absolute; transform: translate(-50%, -50%);");
      expect(html).toContain('data-screenshot-index="2"');
      expect(html).toContain('data-hotspot-x="84" data-hotspot-y="16" data-hotspot-shape="box" data-hotspot-color="#FF00AA"');
      expect(html).toContain('style="left: 84%; top: 16%; flex-direction: row-reverse;"');
      expect(html).toContain("hotspot-box hotspot-size-lg");
      expect(html).toContain("data:image/webp;base64,");
      expect(html).toContain("data:image/png;base64,");
      expect(html).not.toContain("javascript:alert(1)");
      expect(html).toContain("Screenshot 3 (missing-or-unsafe.png) (image unavailable)");
      expect(html).toContain("Status Badge (25%, 72%) · shape: beacon, color: green");
    });

    it("B0018-4: reports clipboard success only when awaited copy succeeds and surfaces clear errors without success toasts on rejection or missing clipboard", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevAct = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, "clipboard");
      const origClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;

      try {
        (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class MockClipboardItem {
          constructor(public readonly items: Record<string, Blob>) {}
        };
        await act(async () => {
          root.render(React.createElement(ScreenshotGuide));
          await new Promise((r) => setTimeout(r, 20));
        });

        const copyMdBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Copy Markdown"),
        );
        const copyRichBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Copy Rich Text"),
        );

        // 1. Clipboard API success (Markdown and Rich Text)
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: vi.fn().mockResolvedValue(undefined),
            write: vi.fn().mockResolvedValue(undefined),
          },
          configurable: true,
        });
        await act(async () => {
          copyMdBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')?.textContent).toContain(
          "Copied SOP Markdown!",
        );
        expect(container.querySelector('[role="alert"]')).toBeNull();

        await act(async () => {
          copyRichBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')?.textContent).toContain(
          "Copied Rich Text! Ready to paste into Google Docs or Word.",
        );
        expect(container.querySelector('[role="alert"]')).toBeNull();

        // 2. Clipboard API rejection on Copy Markdown -> no success toast, error shown
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
          },
          configurable: true,
        });
        await act(async () => {
          copyMdBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')).toBeNull();
        expect(container.querySelector('[data-toast-variant="error"]')?.textContent).toContain(
          "Could not copy Markdown",
        );
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "Could not copy Markdown",
        );

        // 3. Rich Text write rejects, writeText fallback succeeds -> success toast shown
        Object.defineProperty(navigator, "clipboard", {
          value: {
            write: vi.fn().mockRejectedValue(new Error("ClipboardItem unsupported")),
            writeText: vi.fn().mockResolvedValue(undefined),
          },
          configurable: true,
        });
        await act(async () => {
          copyRichBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')?.textContent).toContain(
          "Copied plain-text Markdown fallback to clipboard!",
        );

        // 4. Rich Text write rejects AND writeText fallback rejects -> error shown, no success toast
        Object.defineProperty(navigator, "clipboard", {
          value: {
            write: vi.fn().mockRejectedValue(new Error("Denied")),
            writeText: vi.fn().mockRejectedValue(new Error("Denied")),
          },
          configurable: true,
        });
        await act(async () => {
          copyRichBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')).toBeNull();
        expect(container.querySelector('[data-toast-variant="error"]')?.textContent).toContain(
          "Could not copy Rich Text",
        );

        // 5. Clipboard API unavailable -> error shown, no success toast
        Object.defineProperty(navigator, "clipboard", {
          value: undefined,
          configurable: true,
        });
        await act(async () => {
          copyMdBtn?.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.querySelector('[data-toast-variant="success"]')).toBeNull();
        expect(container.querySelector('[data-toast-variant="error"]')?.textContent).toContain(
          "Clipboard access is unavailable",
        );
      } finally {
        if (origClipboardDesc) {
          Object.defineProperty(navigator, "clipboard", origClipboardDesc);
        }
        if (origClipboardItem === undefined) {
          delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
        } else {
          (globalThis as { ClipboardItem?: unknown }).ClipboardItem = origClipboardItem;
        }
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevAct;
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });
  });
});
