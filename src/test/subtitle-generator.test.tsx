import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SubtitleGenerator } from "@/components/tools/AiTools";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiGatewayResult, AiTranscriptionResult } from "@/lib/ai/types";
import { MAX_AUDIO_FILE_BYTES, SUBTITLE_FILE_ACCEPT, validateClientMediaFile } from "@/lib/ai/media";
import { encodeMonoPcmWav, downmixAndResampleLinear } from "@/lib/ai/audio-extract";
import { buildCues, formatSrt, formatVtt, validateSubtitleCues } from "@/lib/ai/subtitles";

const mockCheckAiStatus = vi.fn<() => Promise<GatewayStatus>>();
const mockRunTranscribe = vi.fn<
  (arg: {
    data: { audio: string; mime: string; name: string; botToken?: string; honeypot?: string };
  }) => Promise<AiGatewayResult<AiTranscriptionResult>>
>();
const mockExtractAudioInBrowser = vi.fn();
const mockLoadSample = vi.fn();

vi.mock("@/lib/ai.functions", () => ({
  checkAiStatus: () => mockCheckAiStatus(),
  runAiTool: vi.fn(),
  runTranscribe: (arg: {
    data: { audio: string; mime: string; name: string; botToken?: string; honeypot?: string };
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
    dailySpendCapUsd: 2,
  },
};

function makeWavFile(name = "demo.wav", extraBytes = 64, type = "audio/wav"): File {
  const header = new Uint8Array(Math.max(16, extraBytes));
  header.set([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]); // RIFF....WAVE
  return new File([header], name, { type });
}

function makeMp4File(name = "clip.mp4", byteLength = 1024, type = "video/mp4"): File {
  const buf = new Uint8Array(Math.min(byteLength, 64));
  buf.set([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]); // ....ftypisom
  const file = new File([buf], name, { type });
  if (byteLength > 64) {
    Object.defineProperty(file, "size", { value: byteLength });
  }
  return file;
}

function makeSuccessTranscription(
  result: AiTranscriptionResult,
  isMock = false,
): AiGatewayResult<AiTranscriptionResult> {
  return {
    ok: true,
    data: result,
    meta: {
      requestId: "req-sub-1",
      provider: isMock ? "mock" : "openai",
      model: isMock ? "marvedge-mock-v1" : "whisper-1",
      operation: "transcription",
      isMock,
      usage: { audioSeconds: 12, usageSource: isMock ? "mock" : "provider_reported" },
      cost: {
        estimatedCostMicrousd: 100,
        costStatus: "actual_usage_priced",
        reservationMicrousd: 300,
      },
    },
  };
}

async function flushUi(ms = 25) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("SubtitleGenerator UI & Integration Flows", () => {
  let container: HTMLDivElement;
  let root: Root;
  let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let createElementSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mockCheckAiStatus.mockResolvedValue(DEFAULT_STATUS);
    createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-media-url");
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const origCreateElement = document.createElement.bind(document);
    createElementSpy = vi
      .spyOn(document, "createElement")
      .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
        const el = origCreateElement(tagName, options);
        if (tagName === "audio" || tagName === "video") {
          setTimeout(() => {
            Object.defineProperty(el, "duration", { value: 12, configurable: true });
            (el as HTMLMediaElement).onloadedmetadata?.(new Event("loadedmetadata"));
          }, 0);
        }
        return el;
      }) as typeof document.createElement);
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
    createElementSpy.mockRestore();
  });

  async function renderComponent() {
    await act(async () => {
      root.render(<SubtitleGenerator />);
    });
    await flushUi(10);
  }

  function pickFileOnInput(file: File) {
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [file],
    });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("uses aligned accept types and honest upload privacy wording (never 'processed on your device')", async () => {
    await renderComponent();
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput.getAttribute("accept")).toBe(SUBTITLE_FILE_ACCEPT);
    expect(container.textContent).not.toContain("processed on your device");
    expect(container.textContent).toContain("uploaded to our configured AI gateway");
  });

  it("rejects empty (0-byte), > 24 MiB, and invalid binary files before any upload", async () => {
    await renderComponent();

    // 1. Empty 0-byte file
    const emptyWav = new File([], "empty.wav", { type: "audio/wav" });
    await act(async () => {
      pickFileOnInput(emptyWav);
    });
    await flushUi();
    expect(container.textContent).toMatch(/empty/i);
    expect(mockRunTranscribe).not.toHaveBeenCalled();

    // 2. Oversized (> 24 MiB)
    const oversized = makeMp4File("oversized.mp4", MAX_AUDIO_FILE_BYTES + 1);
    await act(async () => {
      pickFileOnInput(oversized);
    });
    await flushUi();
    expect(container.textContent).toMatch(/24 MiB/i);
    expect(mockRunTranscribe).not.toHaveBeenCalled();

    // 3. Spoofed PNG image pretending to be audio
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
    const spoofed = new File([pngBytes], "avatar.mp3", { type: "" });
    await act(async () => {
      pickFileOnInput(spoofed);
    });
    await flushUi();
    expect(container.textContent).toMatch(/Unsupported or invalid media file/i);
    expect(mockRunTranscribe).not.toHaveBeenCalled();
  });

  it("sniffs signature MIME when browser file.type is empty instead of defaulting to audio/mpeg", async () => {
    await renderComponent();
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscription({
        text: "Clean studio narration.",
        timingSource: "estimated",
      }),
    );

    const wavNoMime = makeWavFile("recording.wav", 64, "");
    await act(async () => {
      pickFileOnInput(wavNoMime);
    });
    await flushUi(40);

    expect(mockRunTranscribe).toHaveBeenCalledTimes(1);
    expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.mime).toBe("audio/wav");
    expect(container.textContent).toContain("Estimated Timestamps");
  });

  it("renders provider timestamps + multi-speaker cues and validates inline edits before export", async () => {
    await renderComponent();
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscription({
        text: "Speaker 1: Welcome back. Speaker 2: Thanks for tuning in.",
        timingSource: "provider",
        segments: [
          { start: 0.125, end: 2.455, text: "Welcome back.", speaker: "Alice" },
          { start: 2.5, end: 5.125, text: "Thanks for tuning in.", speaker: "Bob" },
        ],
      }),
    );

    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWrite },
    });

    await act(async () => {
      pickFileOnInput(makeWavFile("panel.wav"));
    });
    await flushUi(40);

    expect(container.textContent).toContain("Provider Timestamps");
    const cue1Start = container.querySelector('input[aria-label="Cue 1 start time"]') as HTMLInputElement;
    const cue1Speaker = container.querySelector('input[aria-label="Cue 1 speaker"]') as HTMLInputElement;
    expect(cue1Start.value).toBe("0.125");
    expect(cue1Speaker.value).toBe("Alice");

    // Enter invalid inverted end time -> export buttons must disable and show error
    const cue1End = container.querySelector('input[aria-label="Cue 1 end time"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(cue1End, "0.05");
      cue1End.dispatchEvent(new Event("input", { bubbles: true }));
      cue1End.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toMatch(/end time must be greater than start time/i);

    const downloadSrtBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download SRT"),
    ) as HTMLButtonElement;
    const copySrtBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy SRT"),
    ) as HTMLButtonElement;
    const copyTranscriptBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy Transcript"),
    ) as HTMLButtonElement;

    expect(downloadSrtBtn.disabled).toBe(true);
    expect(copySrtBtn.disabled).toBe(true);
    expect(copyTranscriptBtn.disabled).toBe(true);

    // Fix end time and verify exports & copy work
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(cue1End, "2.455");
      cue1End.dispatchEvent(new Event("input", { bubbles: true }));
      cue1End.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(downloadSrtBtn.disabled).toBe(false);
    await act(async () => {
      copySrtBtn.click();
    });
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining("Alice: Welcome back."));

    await act(async () => {
      copyTranscriptBtn.click();
    });
    expect(clipboardWrite).toHaveBeenLastCalledWith(expect.stringContaining("Bob: Thanks for tuning in."));

    // Clipboard error is caught cleanly
    clipboardWrite.mockRejectedValueOnce(new Error("Permission denied"));
    await act(async () => {
      copySrtBtn.click();
    });
    expect(container.textContent).toMatch(/Could not copy to clipboard/i);

    // Add and delete cue actions work cleanly
    const addCueBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add Cue"),
    ) as HTMLButtonElement;
    await act(async () => {
      addCueBtn.click();
    });
    expect(container.textContent).toContain("Subtitle Cues (3)");

    const delCue3Btn = container.querySelector('button[aria-label="Delete cue 3"]') as HTMLButtonElement;
    await act(async () => {
      delCue3Btn.click();
    });
    expect(container.textContent).toContain("Subtitle Cues (2)");
  });

  it("uses responsive mobile-first cue row layout keeping all 5 controls accessible and editable without fixed-width overflow", async () => {
    await renderComponent();
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscription({
        text: "First caption chunk with a very_long_unbroken_token_for_mobile_layout_check.",
        timingSource: "provider",
        segments: [
          {
            start: 0.5,
            end: 4.25,
            text: "First caption chunk with a very_long_unbroken_token_for_mobile_layout_check.",
            speaker: "Host",
          },
        ],
      }),
    );

    await act(async () => {
      pickFileOnInput(makeWavFile("mobile-check.wav"));
    });
    await flushUi(40);

    const row = container.querySelector('[data-testid="subtitle-cue-row-1"]') as HTMLDivElement;
    expect(row).not.toBeNull();

    // Responsive mobile two-row grid + desktop 5-column layout preserved cleanly
    expect(row.className).toContain("grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]");
    expect(row.className).toContain("sm:grid-cols-[84px_84px_110px_minmax(0,1fr)_auto]");
    expect(row.className).toContain("min-w-0");
    expect(row.className).not.toContain(" grid-cols-[84px_84px_110px_1fr_auto]");

    const startInput = container.querySelector('input[aria-label="Cue 1 start time"]') as HTMLInputElement;
    const endInput = container.querySelector('input[aria-label="Cue 1 end time"]') as HTMLInputElement;
    const speakerInput = container.querySelector('input[aria-label="Cue 1 speaker"]') as HTMLInputElement;
    const textInput = container.querySelector('input[aria-label="Cue 1 text"]') as HTMLInputElement;
    const deleteBtn = container.querySelector('button[aria-label="Delete cue 1"]') as HTMLButtonElement;

    expect(startInput).not.toBeNull();
    expect(endInput).not.toBeNull();
    expect(speakerInput).not.toBeNull();
    expect(textInput).not.toBeNull();
    expect(deleteBtn).not.toBeNull();

    expect(startInput.className).toContain("min-w-0");
    expect(endInput.className).toContain("min-w-0");
    expect(speakerInput.className).toContain("col-span-2");
    expect(speakerInput.className).toContain("sm:col-span-1");
    expect(speakerInput.className).toContain("min-w-0");
    expect(textInput.className).toContain("col-span-3");
    expect(textInput.className).toContain("sm:col-span-1");
    expect(textInput.className).toContain("min-w-0");
    expect(deleteBtn.className).toContain("shrink-0");

    // Edit text and delete cue cleanly
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(textInput, "Updated mobile caption text");
      textInput.dispatchEvent(new Event("input", { bubbles: true }));
      textInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(textInput.value).toBe("Updated mobile caption text");

    const addCueBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add Cue"),
    ) as HTMLButtonElement;
    await act(async () => {
      addCueBtn.click();
    });
    expect(container.textContent).toContain("Subtitle Cues (2)");

    await act(async () => {
      deleteBtn.click();
    });
    expect(container.textContent).toContain("Subtitle Cues (1)");
  });

  it("handles optional browser audio extraction without silent upload, supports cancellation, and blocks oversized extracted WAV", async () => {
    await renderComponent();

    const extractCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    // Toggling option alone must never trigger runTranscribe
    await act(async () => {
      extractCheckbox.click();
    });
    expect(extractCheckbox.checked).toBe(true);
    expect(mockRunTranscribe).not.toHaveBeenCalled();

    // Case 1: Successful extraction reduces 30 MiB MP4 to small WAV and then uploads WAV
    const largeVideo = makeMp4File("large-screen.mp4", 30 * 1024 * 1024);
    const smallExtractedWav = makeWavFile("large-screen-extracted.wav", 128, "audio/wav");
    mockExtractAudioInBrowser.mockResolvedValueOnce({
      file: smallExtractedWav,
      durationSeconds: 8,
      originalBytes: 30 * 1024 * 1024,
      extractedBytes: 128,
      reducedSize: true,
    });
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscription({
        text: "Noisy [music] demo with multiple cues.",
        timingSource: "estimated",
      }),
    );

    await act(async () => {
      pickFileOnInput(largeVideo);
    });
    await flushUi(50);

    expect(mockExtractAudioInBrowser).toHaveBeenCalledTimes(1);
    expect(mockRunTranscribe).toHaveBeenCalledTimes(1);
    expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.mime).toBe("audio/wav");
    expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.name).toBe("large-screen-extracted.wav");

    // Case 2: Cancel extraction in progress -> aborts and never uploads
    mockRunTranscribe.mockClear();
    let rejectPending!: (reason?: unknown) => void;
    mockExtractAudioInBrowser.mockImplementationOnce(
      (_file: File, opts?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          rejectPending = reject;
          opts?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    await act(async () => {
      pickFileOnInput(makeMp4File("cancel-me.mp4", 1024));
    });
    await flushUi(15);

    const cancelBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Cancel Extraction"),
    ) as HTMLButtonElement;
    expect(cancelBtn).toBeDefined();
    await act(async () => {
      cancelBtn.click();
    });
    await flushUi(20);
    expect(container.textContent).toContain("Audio extraction cancelled.");
    expect(mockRunTranscribe).not.toHaveBeenCalled();
    void rejectPending;

    // Case 3: Extraction throws (e.g. extracted > 24 MiB or codec error) -> error surfaced, never uploads
    mockExtractAudioInBrowser.mockRejectedValueOnce(
      new Error("Extracted mono WAV still exceeds the 24 MiB upload limit."),
    );
    await act(async () => {
      pickFileOnInput(makeMp4File("long-speech.mp4", 1024));
    });
    await flushUi(30);
    expect(container.textContent).toMatch(/exceeds the 24 MiB upload limit/i);
    expect(mockRunTranscribe).not.toHaveBeenCalled();
  });

  it("prevents duplicate submissions while a request is in flight and fixes sample caption claim", async () => {
    mockCheckAiStatus.mockResolvedValue({ ...DEFAULT_STATUS, configured: false, mode: "unconfigured" });
    const sampleWav = makeWavFile("narration.wav", 64, "audio/wav");
    mockLoadSample.mockResolvedValueOnce(sampleWav);

    await renderComponent();

    const trySampleBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Try Sample Narration"),
    ) as HTMLButtonElement;

    await act(async () => {
      trySampleBtn.click();
    });
    await flushUi(20);

    expect(container.textContent).toContain("Sample Preview");
    expect(container.textContent).not.toContain("process privately on your machine");
    expect(container.textContent).toContain("does not burn captions directly into video frames");

    // Re-render configured and simulate slow in-flight transcription -> Dropzone blocks duplicate picks
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    mockCheckAiStatus.mockResolvedValue({ ...DEFAULT_STATUS, configured: true });
    let resolveTranscribe!: (v: AiGatewayResult<AiTranscriptionResult>) => void;
    mockRunTranscribe.mockReturnValueOnce(
      new Promise((res) => {
        resolveTranscribe = res;
      }),
    );

    await renderComponent();
    await act(async () => {
      pickFileOnInput(makeWavFile("first.wav", 64));
    });
    await flushUi(20);

    // Attempt second file pick while in-flight/inspecting -> blocked cleanly
    await act(async () => {
      pickFileOnInput(makeWavFile("second.wav", 64));
    });
    await flushUi(20);
    expect(mockRunTranscribe).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveTranscribe(
        makeSuccessTranscription({ text: "Done transcribing first clip.", timingSource: "estimated" }),
      );
    });
    await flushUi(20);
    const cue1Input = container.querySelector('input[aria-label="Cue 1 text"]') as HTMLInputElement;
    expect(cue1Input.value).toBe("Done transcribing first clip.");

    // Also block duplicate submissions synchronously while file header inspection is pending
    let resolveHeader!: (buf: ArrayBuffer) => void;
    const slowFile = makeWavFile("slow-meta.wav", 64);
    vi.spyOn(slowFile, "slice").mockReturnValueOnce({
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((res) => {
          resolveHeader = res;
        }),
    } as unknown as Blob);

    await act(async () => {
      pickFileOnInput(slowFile);
      pickFileOnInput(makeWavFile("duplicate-during-inspection.wav", 64));
    });
    mockRunTranscribe.mockResolvedValueOnce(
      makeSuccessTranscription({ text: "Inspected single file.", timingSource: "estimated" }),
    );
    await act(async () => {
      resolveHeader(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69, 0, 0, 0, 0]).buffer);
    });
    await flushUi(40);
    expect(mockRunTranscribe).toHaveBeenCalledTimes(2);
    const cue1After = container.querySelector('input[aria-label="Cue 1 text"]') as HTMLInputElement;
    expect(cue1After.value).toBe("Inspected single file.");
  });

  it("refreshes Turnstile tokens on transcription failure and success, skips reset on invalid files, and surfaces site-key mismatch", async () => {
    // 1. Site-key mismatch blocks transcription before invoking runTranscribe
    mockCheckAiStatus.mockResolvedValueOnce({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
    });
    await renderComponent();
    await act(async () => {
      pickFileOnInput(makeWavFile("mismatch.wav", 64));
    });
    await flushUi(20);
    expect(container.textContent).toContain("Human Verification Misconfigured");
    expect(container.textContent).toContain("no public Turnstile site key is configured");
    expect(mockRunTranscribe).not.toHaveBeenCalled();

    // Re-mount cleanly with valid Turnstile site key
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);

    let renderOpts: { callback: (tok: string) => void } | null = null;
    let issuedCount = 0;
    const resetSpy = vi.fn(() => {
      issuedCount += 1;
      renderOpts?.callback(`ts-sub-token-${issuedCount}`);
    });
    window.turnstile = {
      render: (_el, opts) => {
        renderOpts = opts;
        issuedCount = 1;
        opts.callback("ts-sub-token-1");
        return "widget-sub-1";
      },
      reset: resetSpy,
      remove: vi.fn(),
    };
    mockCheckAiStatus.mockResolvedValue({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
      turnstileSiteKey: "site-sub-test",
    });

    try {
      await renderComponent();

      // 2. Local validation failure (empty file) must NOT reset Turnstile token
      const emptyFile = new File([], "empty.wav", { type: "audio/wav" });
      await act(async () => {
        pickFileOnInput(emptyFile);
      });
      await flushUi(20);
      expect(resetSpy).not.toHaveBeenCalled();
      expect(mockRunTranscribe).not.toHaveBeenCalled();

      // 3. Transcription failure resets consumed token to ts-sub-token-2
      mockRunTranscribe.mockResolvedValueOnce({
        ok: false,
        error: {
          code: "bot_blocked",
          message: "Turnstile verification failed.",
          status: 403,
          requestId: "req-sub-err-1",
        },
      });
      await act(async () => {
        pickFileOnInput(makeWavFile("attempt1.wav", 64));
      });
      await flushUi(30);
      expect(mockRunTranscribe.mock.calls[0]?.[0]?.data.botToken).toBe("ts-sub-token-1");
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(resetSpy).toHaveBeenCalledWith("widget-sub-1");

      // 4. Retry succeeds with ts-sub-token-2 and rotates to ts-sub-token-3
      mockRunTranscribe.mockResolvedValueOnce(
        makeSuccessTranscription({ text: "Fresh token subtitle cue.", timingSource: "estimated" }),
      );
      await act(async () => {
        pickFileOnInput(makeWavFile("attempt2.wav", 64));
      });
      await flushUi(30);
      expect(mockRunTranscribe.mock.calls[1]?.[0]?.data.botToken).toBe("ts-sub-token-2");
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("Subtitle Cues (1)");

      // 5. Repeat upload uses ts-sub-token-3 (not stale token)
      mockRunTranscribe.mockResolvedValueOnce(
        makeSuccessTranscription({ text: "Third upload cue.", timingSource: "estimated" }),
      );
      await act(async () => {
        pickFileOnInput(makeWavFile("attempt3.wav", 64));
      });
      await flushUi(30);
      expect(mockRunTranscribe.mock.calls[2]?.[0]?.data.botToken).toBe("ts-sub-token-3");
      expect(resetSpy).toHaveBeenCalledTimes(3);
    } finally {
      delete window.turnstile;
    }
  });
});

describe("Subtitle helpers, media sniffing, and WAV encoding", () => {
  it("preserves provider segments without overlap and sanitizes SRT/VTT cue text", () => {
    const cues = buildCues("Ignored fallback text", 20, [
      { start: 0, end: 4, text: "WEBVTT\nHello --> world", speaker: "Host <1>" },
      { start: 3.5, end: 6, text: "NOTE stay safe" },
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[1]!.start).toBeGreaterThanOrEqual(cues[0]!.end);
    expect(validateSubtitleCues(cues).valid).toBe(true);

    const srt = formatSrt(cues);
    expect(srt).toContain("Host 1: WEBVTT");
    expect(srt).toContain("Hello → world");
    expect(srt).not.toContain("Hello --> world");

    const vtt = formatVtt(cues);
    expect(vtt).toContain("<v Host 1>\u200BWEBVTT");
    expect(vtt).toContain("\u200BNOTE stay safe");
  });

  it("rejects undersized (<4 byte) and AVIF ftyp files in validateClientMediaFile", () => {
    const tiny = new File([new Uint8Array([1, 2])], "tiny.mp3", { type: "audio/mpeg" });
    const tinyRes = validateClientMediaFile(tiny, new Uint8Array([1, 2]));
    expect(tinyRes.ok).toBe(false);

    const avifHeader = new Uint8Array([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0,
    ]); // ....ftypavif
    const avifFile = new File([avifHeader], "photo.mp4", { type: "video/mp4" });
    const avifRes = validateClientMediaFile(avifFile, avifHeader);
    expect(avifRes.ok).toBe(false);
  });

  it("downmixes stereo samples and encodes valid 16 kHz mono PCM WAV headers", () => {
    const left = new Float32Array(4800).fill(0.5);
    const right = new Float32Array(4800).fill(-0.5);
    const resampled = downmixAndResampleLinear([left, right], 48000, 16000);
    expect(resampled.length).toBe(1600);
    expect(Math.abs(resampled[0]!)).toBeLessThan(1e-5);

    const wav = new Uint8Array(encodeMonoPcmWav(new Float32Array([0, 0.5, -0.5, 0]), 16000));
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.subarray(8, 12))).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + 8);
  });
});
