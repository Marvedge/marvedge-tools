import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { VideoSummarizer } from "@/components/tools/VideoSummarizer";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiGatewayResult, AiTranscriptionResult } from "@/lib/ai/types";
import { MAX_AUDIO_FILE_BYTES } from "@/lib/ai/media";
import { VIDEO_SUMMARIZER_MAX_CHARS } from "@/lib/ai/video-summarizer";

const mockCheckAiStatus = vi.fn<() => Promise<GatewayStatus>>();
const mockRunAiTool = vi.fn<
  (arg: {
    data: {
      tool: string;
      input: string;
      stage?: "single" | "chunk" | "reduce";
      botToken?: string;
    };
  }) => Promise<AiGatewayResult<{ text: string }>>
>();
const mockRunTranscribe = vi.fn<
  (arg: {
    data: { audio: string; mime: string; name: string; botToken?: string };
  }) => Promise<AiGatewayResult<AiTranscriptionResult>>
>();
const mockExtractAudioInBrowser = vi.fn();
const mockLoadSample = vi.fn();

vi.mock("@/lib/ai.functions", () => ({
  checkAiStatus: () => mockCheckAiStatus(),
  runAiTool: (arg: {
    data: { tool: string; input: string; stage?: "single" | "chunk" | "reduce"; botToken?: string };
  }) => mockRunAiTool(arg),
  runTranscribe: (arg: {
    data: { audio: string; mime: string; name: string; botToken?: string };
  }) => mockRunTranscribe(arg),
  runSpeech: vi.fn(),
}));

vi.mock("@/lib/ai/audio-extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/audio-extract")>();
  return {
    ...actual,
    extractAudioInBrowser: (...args: unknown[]) => mockExtractAudioInBrowser(...args),
  };
});

vi.mock("@/lib/samples", () => ({
  loadSample: (...args: unknown[]) => mockLoadSample(...args),
}));

const DEFAULT_STATUS: GatewayStatus = {
  configured: true,
  mode: "live",
  provider: "openai",
  previewMode: false,
  botProtectionRequired: false,
  limits: {
    maxTextChars: 40_000,
    maxAudioBytes: MAX_AUDIO_FILE_BYTES,
    maxSpeechChars: 4_000,
    dailySpendCapUsd: 5,
  },
};

function makeSuccessText(text: string, isMock = false): AiGatewayResult<{ text: string }> {
  return {
    ok: true,
    data: { text },
    meta: {
      requestId: "req-vs-1",
      provider: isMock ? "mock" : "openai",
      model: isMock ? "marvedge-mock-v1" : "gpt-4o-mini",
      operation: "text",
      isMock,
      usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200, usageSource: "provider_reported" },
      cost: { estimatedCostMicrousd: 150, costStatus: "actual_usage_priced", reservationMicrousd: 400 },
    },
  };
}

function makeSuccessTranscribe(data: AiTranscriptionResult): AiGatewayResult<AiTranscriptionResult> {
  return {
    ok: true,
    data,
    meta: {
      requestId: "req-tx-1",
      provider: "openai",
      model: "whisper-1",
      operation: "transcription",
      isMock: false,
      usage: { audioSeconds: 20, usageSource: "provider_reported" },
      cost: { estimatedCostMicrousd: 200, costStatus: "actual_usage_priced", reservationMicrousd: 500 },
    },
  };
}

function makeWavFile(name = "recording.wav", extraBytes = 64, type = "audio/wav"): File {
  const header = new Uint8Array(Math.max(16, extraBytes));
  header.set([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]);
  return new File([header], name, { type });
}

function makeOversizedMp4(name = "huge.mp4", byteLength = MAX_AUDIO_FILE_BYTES + 1024): File {
  const buf = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
  const f = new File([buf], name, { type: "video/mp4" });
  Object.defineProperty(f, "size", { value: byteLength });
  return f;
}

async function flushUi(ms = 25) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("VideoSummarizer UI & End-to-End Workflows", () => {
  let container: HTMLDivElement;
  let root: Root;
  let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mockCheckAiStatus.mockResolvedValue(DEFAULT_STATUS);
    createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-media");
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
  });

  async function renderComponent() {
    await act(async () => {
      root.render(<VideoSummarizer />);
    });
    await flushUi(15);
  }

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function clickButtonContaining(label: string) {
    const btn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(label),
    ) as HTMLButtonElement | undefined;
    expect(btn).toBeDefined();
    btn!.click();
    return btn!;
  }

  it("defaults to Transcript Input, hides unimplemented YouTube/Webpage/PDF tabs, and never injects demo text silently", async () => {
    await renderComponent();

    expect(container.textContent).toContain("Transcript Input");
    expect(container.textContent).toContain("Audio / Video Upload");
    expect(container.textContent).not.toContain("YouTube Playlist");
    expect(container.textContent).not.toContain("Webpage");
    expect(container.textContent).not.toContain("PDF & Docs");

    // Clicking Generate Summary with empty transcript rejects cleanly without calling AI
    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi();
    expect(container.textContent).toMatch(/Please paste a video transcript/i);
    expect(mockRunAiTool).not.toHaveBeenCalled();
  });

  it("summarizes untimed pasted transcript and strips hallucinated chapters", async () => {
    await renderComponent();

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(
        textarea,
        "We covered migration priorities for Q1 and decided to postpone redesign until Q2.",
      );
    });

    mockRunAiTool.mockResolvedValueOnce(
      makeSuccessText(
        JSON.stringify({
          tldr: "Migration is prioritized for Q1. Redesign moves to Q2.",
          keyPoints: ["Prioritize migration", "Delay redesign until Q2"],
          chapters: [{ timestamp: "02:30", title: "Invented Chapter", summary: "Not in source" }],
          actionItems: ["Publish migration timeline"],
        }),
      ),
    );

    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi(30);

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    expect(mockRunAiTool.mock.calls[0]?.[0]?.data.stage).toBe("single");
    expect(mockRunAiTool.mock.calls[0]?.[0]?.data).not.toHaveProperty("temperature");
    expect(mockRunAiTool.mock.calls[0]?.[0]?.data).not.toHaveProperty("maxTokens");
    expect(container.textContent).toContain("Migration is prioritized for Q1.");
    expect(container.textContent).toContain("Publish migration timeline");
    expect(container.textContent).not.toContain("Invented Chapter");
    expect(container.textContent).toContain("No chapters generated");
  });

  it("supports .srt file import cleanly and rejects transcripts exceeding 120,000 chars explicitly", async () => {
    await renderComponent();

    const importInput = container.querySelector(
      'input[aria-label="Import transcript text or subtitle file"]',
    ) as HTMLInputElement;
    const srtContent = "1\n00:00:05,000 --> 00:00:09,000\nWelcome to our architecture walkthrough.\n";
    const srtFile = new File([srtContent], "walkthrough.srt", { type: "text/plain" });
    Object.defineProperty(srtFile, "text", { value: async () => srtContent });

    Object.defineProperty(importInput, "files", { configurable: true, value: [srtFile] });
    await act(async () => {
      importInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi(20);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.value).toContain("[00:05] Welcome to our architecture walkthrough.");

    // Exceed 120,000 chars -> disabled CTA & explicit warning, never truncates
    const oversized = "Word ".repeat(Math.ceil((VIDEO_SUMMARIZER_MAX_CHARS + 500) / 5));
    await act(async () => {
      setTextareaValue(textarea, oversized);
    });
    expect(container.textContent).toContain("Over 120,000-char max");
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Generate Summary"),
    ) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it("handles long transcripts via sequential map-reduce and recovers from partial chunk failure without repeating completed parts", async () => {
    await renderComponent();

    // ~45,000 chars (> 36,000 threshold => 2 map chunks + 1 reduce)
    const lines = Array.from({ length: 650 }, (_, i) => {
      const mm = String(Math.floor((i * 10) / 60)).padStart(2, "0");
      const ss = String((i * 10) % 60).padStart(2, "0");
      return `[${mm}:${ss}] Detailed team discussion point ${i} about deployment milestones.`;
    });
    const longTranscript = lines.join("\n");
    expect(longTranscript.length).toBeGreaterThan(36_000);
    expect(longTranscript.length).toBeLessThan(120_000);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textarea, longTranscript);
    });

    // Call 1 (Part 1) succeeds; Call 2 (Part 2) hits 429 rate limit
    mockRunAiTool
      .mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            sectionSummary: "Part 1 covered rollout milestones.",
            keyPoints: ["Milestone A finalized"],
            chapters: [{ timestamp: "00:00", title: "Opening", summary: "Initial plan" }],
            actionItems: ["Confirm owners"],
          }),
        ),
      )
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "rate_limited",
          message: "Rate limit reached.",
          status: 429,
          retryAfter: 15,
          requestId: "req-rate-1",
        },
      });

    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi(40);

    expect(mockRunAiTool).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Part 2 of 2 failed");
    expect(container.textContent).toContain("Completed earlier parts have been preserved");
    expect(container.textContent).toContain("1/2 parts ready");

    // Next click on Retry Part 2 executes ONLY Part 2 + final reduce (2 more calls, total 4)
    mockRunAiTool
      .mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            sectionSummary: "Part 2 finalized rollout schedule.",
            keyPoints: ["Deployment checklist approved"],
            chapters: [],
            actionItems: [],
          }),
        ),
      )
      .mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            tldr: "Rollout milestones and deployment checklist were approved across all phases. Owners are aligned on next steps.",
            keyPoints: ["Milestone A finalized", "Deployment checklist approved"],
            chapters: [{ timestamp: "00:00", title: "Opening", summary: "Initial plan" }],
            actionItems: ["Confirm owners"],
          }),
        ),
      );

    await act(async () => {
      clickButtonContaining("Retry Part 2 of 2");
    });
    await flushUi(40);

    expect(mockRunAiTool).toHaveBeenCalledTimes(4);
    expect(mockRunAiTool.mock.calls[0]?.[0]?.data.stage).toBe("chunk");
    expect(mockRunAiTool.mock.calls[3]?.[0]?.data.stage).toBe("reduce");
    expect(container.textContent).toContain("Rollout milestones and deployment checklist were approved");
    expect(container.textContent).toContain("Opening");
  });

  it("integrates Kajal's audio/video validation + Whisper segments, allows editing transcribed text, and uses the shared summarization engine", async () => {
    await renderComponent();

    await act(async () => {
      clickButtonContaining("Audio / Video Upload");
    });

    // Reject oversized MP4 before calling runTranscribe
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, "files", { configurable: true, value: [makeOversizedMp4()] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi(20);
    expect(container.textContent).toMatch(/24 MiB/i);
    expect(mockRunTranscribe).not.toHaveBeenCalled();

    // Valid WAV upload returning Whisper provider segments
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscribe({
        text: "Welcome to our demo. Pricing overview follows.",
        timingSource: "provider",
        segments: [
          { start: 0, end: 8, text: "Welcome to our demo." },
          { start: 42, end: 55, text: "Pricing overview follows." },
        ],
      }),
    );

    const wav = makeWavFile("demo.wav");
    Object.defineProperty(fileInput, "files", { configurable: true, value: [wav] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi(40);

    expect(mockRunTranscribe).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Provider Timestamps (2 segments)");

    // Transcript must be editable right after transcription
    const editableTextarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(editableTextarea.value).toContain("[00:00] Welcome to our demo.");
    expect(editableTextarea.value).toContain("[00:42] Pricing overview follows.");

    await act(async () => {
      setTextareaValue(editableTextarea, `${editableTextarea.value}\n[01:10] Edited closing note.`);
    });

    mockRunAiTool.mockResolvedValueOnce(
      makeSuccessText(
        JSON.stringify({
          tldr: "Product demo walked through features and pricing. Closed with edited summary notes.",
          keyPoints: ["Feature demo", "Pricing walkthrough", "Edited closing note"],
          chapters: [
            { timestamp: "00:00", title: "Demo Intro", summary: "Opening walkthrough" },
            { timestamp: "00:42", title: "Pricing", summary: "Tier details" },
            { timestamp: "01:10", title: "Closing", summary: "Final summary" },
          ],
          actionItems: [],
        }),
      ),
    );

    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi(30);

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    expect(mockRunAiTool.mock.calls[0]?.[0]?.data.input).toContain("Edited closing note.");
    expect(container.textContent).toContain("01:10");
    expect(container.textContent).toContain("Closing");
  });

  it("treats untimed Gemini/Lovable transcriptions honestly (omits chapters) and supports Copy & Markdown export", async () => {
    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWrite },
    });

    await renderComponent();

    await act(async () => {
      clickButtonContaining("Audio / Video Upload");
    });

    mockRunTranscribe.mockResolvedValueOnce({
      ok: true,
      data: {
        text: "We walked through onboarding improvements and Q2 release metrics without segment timings.",
        timingSource: "estimated",
      },
      meta: {
        requestId: "req-gem-1",
        provider: "gemini",
        model: "gemini-2.5-flash",
        operation: "transcription",
        isMock: false,
        usage: { inputTokens: 100, outputTokens: 20, usageSource: "provider_reported" },
        cost: { estimatedCostMicrousd: 100, costStatus: "actual_usage_priced", reservationMicrousd: 300 },
      },
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, "files", { configurable: true, value: [makeWavFile("call.wav")] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi(30);

    expect(container.textContent).toContain("Untimed Transcript");

    // Model attempts to hallucinate a chapter despite untimed transcript -> must be stripped
    mockRunAiTool.mockResolvedValueOnce(
      makeSuccessText(
        JSON.stringify({
          tldr: "Onboarding updates and Q2 metrics were reviewed. Next actions assigned.",
          keyPoints: ["Onboarding simplified", "Q2 metrics reviewed"],
          chapters: [{ timestamp: "01:00", title: "Fake Chapter", summary: "Hallucinated" }],
          actionItems: [],
        }),
      ),
    );

    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi(30);

    expect(container.textContent).toContain("No chapters generated");
    expect(container.textContent).not.toContain("Fake Chapter");

    await act(async () => {
      clickButtonContaining("Copy");
    });
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining("## TL;DR"));
    expect(clipboardWrite).not.toHaveBeenCalledWith(expect.stringContaining("## Chapters"));
  });

  it("handles browser audio extraction up to 250 MiB and reduce-stage retry recovery", async () => {
    await renderComponent();

    // Test browser extraction checkbox on Media tab
    await act(async () => {
      clickButtonContaining("Audio / Video Upload");
    });
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      checkbox.click();
    });
    expect(checkbox.checked).toBe(true);

    const largeVideo = makeOversizedMp4("webinar.mp4", 40 * 1024 * 1024);
    const extractedWav = makeWavFile("webinar-audio.wav", 128, "audio/wav");
    mockExtractAudioInBrowser.mockResolvedValueOnce({
      file: extractedWav,
      originalBytes: 40 * 1024 * 1024,
      extractedBytes: 128,
      durationSeconds: 30,
      reducedSize: true,
    });
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscribe({
        text: "Speaker review of release timeline.",
        timingSource: "estimated",
      }),
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, "files", { configurable: true, value: [largeVideo] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi(40);

    expect(mockExtractAudioInBrowser).toHaveBeenCalledTimes(1);
    expect(mockRunTranscribe).toHaveBeenCalledTimes(1);
    expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.name).toBe("webinar-audio.wav");

    // Switch to Transcript tab and test reduce-stage failure -> Retry Final Consolidation
    await act(async () => {
      clickButtonContaining("Transcript Input");
    });
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    const longBody = "Sentence discussing release readiness checkpoint.\n".repeat(820);
    expect(longBody.length).toBeGreaterThan(36_000);
    await act(async () => {
      setTextareaValue(textarea, longBody);
    });

    mockRunAiTool
      .mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            sectionSummary: "Part 1 summary.",
            keyPoints: ["Point 1"],
            chapters: [],
            actionItems: [],
          }),
        ),
      )
      .mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            sectionSummary: "Part 2 summary.",
            keyPoints: ["Point 2"],
            chapters: [],
            actionItems: [],
          }),
        ),
      )
      .mockResolvedValueOnce(makeSuccessText("Malformed non-JSON consolidation"));

    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    await flushUi(40);

    expect(mockRunAiTool).toHaveBeenCalledTimes(3);
    expect(container.textContent).toContain("2/2 parts ready");
    expect(container.textContent).toContain("Retry Final Consolidation");

    mockRunAiTool.mockResolvedValueOnce(
      makeSuccessText(
        JSON.stringify({
          tldr: "Release readiness checkpoints verified cleanly. Team is ready.",
          keyPoints: ["Point 1", "Point 2"],
          chapters: [],
          actionItems: [],
        }),
      ),
    );

    await act(async () => {
      clickButtonContaining("Retry Final Consolidation");
    });
    await flushUi(30);

    // Only 1 extra call for final consolidation (no repeated map calls!)
    expect(mockRunAiTool).toHaveBeenCalledTimes(4);
    expect(container.textContent).toContain("Release readiness checkpoints verified cleanly.");
  });

  it("refreshes Turnstile tokens on failure and success without mid-run chunk resets and surfaces site-key mismatch", async () => {
    // 1. Site-key mismatch blocks submission before invoking runAiTool or runTranscribe
    mockCheckAiStatus.mockResolvedValueOnce({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
    });
    await renderComponent();
    const mismatchArea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(mismatchArea, "Valid transcript for Turnstile mismatch verification check.");
    });
    await act(async () => {
      clickButtonContaining("Generate Summary");
    });
    expect(container.textContent).toContain("Human Verification Misconfigured");
    expect(container.textContent).toContain("no public Turnstile site key is configured");
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // Re-mount cleanly with valid Turnstile site key
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);

    let renderOpts: { callback: (tok: string) => void } | null = null;
    let issuedCount = 0;
    const resetSpy = vi.fn(() => {
      issuedCount += 1;
      renderOpts?.callback(`ts-vs-token-${issuedCount}`);
    });
    window.turnstile = {
      render: (_el, opts) => {
        renderOpts = opts;
        issuedCount = 1;
        opts.callback("ts-vs-token-1");
        return "widget-vs-1";
      },
      reset: resetSpy,
      remove: vi.fn(),
    };
    mockCheckAiStatus.mockResolvedValue({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
      turnstileSiteKey: "site-vs-test",
    });

    try {
      await renderComponent();

      // 2. Empty validation failure must NOT reset Turnstile token
      await act(async () => {
        clickButtonContaining("Generate Summary");
      });
      expect(resetSpy).not.toHaveBeenCalled();
      expect(mockRunAiTool).not.toHaveBeenCalled();

      // 3. Single-pass failure resets consumed token ts-vs-token-1 -> ts-vs-token-2
      const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
      await act(async () => {
        setTextareaValue(
          textarea,
          "Release engineering walkthrough discussing gateway controls and budget safety.",
        );
      });
      mockRunAiTool.mockResolvedValueOnce({
        ok: false,
        error: {
          code: "bot_blocked",
          message: "Bot verification failed.",
          status: 403,
          requestId: "req-vs-err-1",
        },
      });
      await act(async () => {
        clickButtonContaining("Generate Summary");
      });
      await flushUi(25);
      expect(mockRunAiTool.mock.calls[0]?.[0]?.data.botToken).toBe("ts-vs-token-1");
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(resetSpy).toHaveBeenCalledWith("widget-vs-1");

      // 4. Retry succeeds with ts-vs-token-2 and rotates to ts-vs-token-3
      mockRunAiTool.mockResolvedValueOnce(
        makeSuccessText(
          JSON.stringify({
            tldr: "Gateway controls and budget safety verified cleanly.",
            keyPoints: ["Budget caps active"],
            chapters: [],
            actionItems: [],
          }),
        ),
      );
      await act(async () => {
        clickButtonContaining("Generate Summary");
      });
      await flushUi(25);
      expect(mockRunAiTool.mock.calls[1]?.[0]?.data.botToken).toBe("ts-vs-token-2");
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("Gateway controls and budget safety verified cleanly.");

      // 5. Multi-chunk map-reduce run does NOT reset Turnstile mid-run; resets once at end (ts-vs-token-3 -> ts-vs-token-4)
      const longTranscript = "Sentence discussing release readiness checkpoint.\n".repeat(820);
      await act(async () => {
        setTextareaValue(textarea, longTranscript);
      });
      let resetCallsDuringChunk1 = -1;
      mockRunAiTool
        .mockImplementationOnce(async () => {
          resetCallsDuringChunk1 = resetSpy.mock.calls.length;
          return makeSuccessText(
            JSON.stringify({
              sectionSummary: "Chunk 1 summary.",
              keyPoints: ["K1"],
              chapters: [],
              actionItems: [],
            }),
          );
        })
        .mockResolvedValueOnce(
          makeSuccessText(
            JSON.stringify({
              sectionSummary: "Chunk 2 summary.",
              keyPoints: ["K2"],
              chapters: [],
              actionItems: [],
            }),
          ),
        )
        .mockResolvedValueOnce(
          makeSuccessText(
            JSON.stringify({
              tldr: "Long transcript consolidated cleanly.",
              keyPoints: ["K1", "K2"],
              chapters: [],
              actionItems: [],
            }),
          ),
        );

      await act(async () => {
        clickButtonContaining("Generate Summary");
      });
      await flushUi(40);
      expect(resetCallsDuringChunk1).toBe(2);
      expect(mockRunAiTool.mock.calls[2]?.[0]?.data.botToken).toBe("ts-vs-token-3");
      expect(mockRunAiTool.mock.calls[3]?.[0]?.data.botToken).toBe("ts-vs-token-3");
      expect(mockRunAiTool.mock.calls[4]?.[0]?.data.botToken).toBe("ts-vs-token-3");
      expect(resetSpy).toHaveBeenCalledTimes(3);

      // 6. Media tab transcription uses ts-vs-token-4 and rotates after completion
      await act(async () => {
        clickButtonContaining("Audio / Video Upload");
      });
      mockRunTranscribe.mockResolvedValueOnce(
        makeSuccessTranscribe({ text: "Uploaded audio sample transcript.", timingSource: "estimated" }),
      );
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(fileInput, "files", { configurable: true, value: [makeWavFile("ts-media.wav", 64)] });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await flushUi(40);
      expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.botToken).toBe("ts-vs-token-4");
      expect(resetSpy).toHaveBeenCalledTimes(4);
    } finally {
      delete window.turnstile;
    }
  });
});
