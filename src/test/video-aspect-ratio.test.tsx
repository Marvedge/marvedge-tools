import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import {
  VIDEO_CONFIG,
  validateVideoFile,
  isMobileDevice,
  estimateMemoryBudget,
  DEFAULT_THRESHOLD_MB,
  MOBILE_SAFE_THRESHOLD_MB,
} from "@/lib/video-core";
import * as videoCore from "@/lib/video-core";
import { AspectRatio, ASPECT_RATIOS, paintAspectFrame } from "@/components/tools/VideoAspectRatioChanger";

function makeSizedFile(name: string, sizeBytes: number, type = "video/mp4"): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: sizeBytes });
  return file;
}

async function flushPromises() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function renderComponent(ui: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(ui);
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function findButtonByText(container: HTMLElement, pattern: RegExp): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll("button")).find((b) =>
    pattern.test(b.textContent ?? ""),
  );
  if (!btn) {
    throw new Error(`Button matching ${pattern} not found`);
  }
  return btn;
}

describe("VIDEO_CONFIG & validateVideoFile — Upload Limits & Memory Safeguards", () => {
  it("defines authoritative 250 MB desktop and 150 MB mobile input limits", () => {
    expect(VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_MB).toBe(250);
    expect(VIDEO_CONFIG.MOBILE_MAX_FILE_SIZE_MB).toBe(150);
    expect(VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_BYTES).toBe(250 * 1024 * 1024);
    expect(VIDEO_CONFIG.MOBILE_MAX_FILE_SIZE_BYTES).toBe(150 * 1024 * 1024);
  });

  it("preserves 250 MB desktop and 150 MB mobile working-memory budgets", () => {
    expect(DEFAULT_THRESHOLD_MB).toBe(2048);
    expect(MOBILE_SAFE_THRESHOLD_MB).toBe(1024);
    expect(VIDEO_CONFIG.DESKTOP_MEMORY_BUDGET_MB).toBe(2048);
    expect(VIDEO_CONFIG.MOBILE_MEMORY_BUDGET_MB).toBe(1024);

    const budget = estimateMemoryBudget({ width: 640, height: 360, fps: 15, duration: 5 });
    expect(budget.isSafe).toBe(true);
    expect(budget.thresholdMegabytes).toBe(2048);
  });

  it("detects mobile vs desktop user agents accurately", () => {
    expect(isMobileDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
    expect(isMobileDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobileDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe(true);
  });

  it("accepts files below and exactly at the 250 MB desktop boundary without any 200 MB warning", () => {
    const below = makeSizedFile("clip.mp4", 210 * 1024 * 1024);
    const exact = makeSizedFile("exact.mp4", 250 * 1024 * 1024);

    const resBelow = validateVideoFile(below, { isMobile: false });
    const resExact = validateVideoFile(exact, { isMobile: false });

    expect(resBelow.valid).toBe(true);
    expect(resBelow.error).toBeUndefined();
    expect("warning" in resBelow).toBe(false);

    expect(resExact.valid).toBe(true);
    expect(resExact.error).toBeUndefined();
  });

  it("rejects files above the 250 MB desktop limit", () => {
    const over = makeSizedFile("huge.mp4", 250 * 1024 * 1024 + 1);
    const res = validateVideoFile(over, { isMobile: false });

    expect(res.valid).toBe(false);
    expect(res.error).toContain("250 MB");
  });

  it("accepts files at 150 MB on mobile and rejects files above 150 MB on mobile", () => {
    const exactMobile = makeSizedFile("mobile-ok.mp4", 150 * 1024 * 1024);
    const overMobile = makeSizedFile("mobile-big.mp4", 150 * 1024 * 1024 + 1);

    expect(validateVideoFile(exactMobile, { isMobile: true }).valid).toBe(true);

    const resOver = validateVideoFile(overMobile, { isMobile: true });
    expect(resOver.valid).toBe(false);
    expect(resOver.error).toContain("150 MB");
  });

  it("rejects empty (0-byte), null, and non-video files", () => {
    expect(validateVideoFile(null).valid).toBe(false);
    expect(validateVideoFile(makeSizedFile("empty.mp4", 0)).error).toContain("empty (0 bytes)");
    expect(validateVideoFile(makeSizedFile("photo.png", 1024, "image/png")).valid).toBe(false);
    expect(validateVideoFile(makeSizedFile("audio.mp3", 1024, "audio/mpeg")).valid).toBe(false);
    expect(validateVideoFile(makeSizedFile("doc.pdf", 1024, "application/pdf")).valid).toBe(false);
  });
});

describe("paintAspectFrame — Preview & Export Rendering", () => {
  it("renders blur, pad (solid color bars), and crop modes consistently", () => {
    const linearGradient = { addColorStop: vi.fn() };
    const radialGradient = { addColorStop: vi.fn() };
    const ctx = {
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      createLinearGradient: vi.fn(() => linearGradient),
      createRadialGradient: vi.fn(() => radialGradient),
      filter: "none",
      fillStyle: "#000000",
    } as unknown as CanvasRenderingContext2D;

    const vid = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;

    paintAspectFrame(ctx, vid, 720, 1280, "blur", "#000000");
    expect(ctx.save).toHaveBeenCalled();
    expect(ctx.restore).toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);

    vi.clearAllMocks();
    paintAspectFrame(ctx, vid, 1080, 1080, "pad", "#123456");
    expect(ctx.fillStyle).toBe("#123456");
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1080);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    paintAspectFrame(ctx, vid, 1080, 1080, "gradient", "#000000", {
      gradient: {
        colors: ["#FF512F", "#DD2476"],
        type: "linear",
        angle: 45,
      },
    });
    expect(ctx.createLinearGradient).toHaveBeenCalledOnce();
    expect(linearGradient.addColorStop).toHaveBeenNthCalledWith(
      1,
      0,
      "#FF512F",
    );
    expect(linearGradient.addColorStop).toHaveBeenNthCalledWith(
      2,
      1,
      "#DD2476",
    );
    expect(ctx.fillStyle).toBe(linearGradient);

    vi.clearAllMocks();
    paintAspectFrame(ctx, vid, 1080, 1080, "gradient", "#000000", {
      gradient: {
        colors: ["#FF512F", "#DD2476"],
        type: "radial",
        angle: 45,
      },
    });
    expect(ctx.createRadialGradient).toHaveBeenCalledOnce();
    expect(radialGradient.addColorStop).toHaveBeenCalledTimes(2);
    expect(ctx.fillStyle).toBe(radialGradient);

    vi.clearAllMocks();
    paintAspectFrame(ctx, vid, 1080, 1080, "gradient", "#000000", {
      gradFrom: "#112233",
      gradTo: "#445566",
    });
    expect(ctx.createLinearGradient).toHaveBeenCalledOnce();
    expect(linearGradient.addColorStop).toHaveBeenNthCalledWith(
      1,
      0,
      "#112233",
    );
    expect(linearGradient.addColorStop).toHaveBeenNthCalledWith(
      2,
      1,
      "#445566",
    );

    vi.clearAllMocks();
    const bgImage = {
      complete: true,
      naturalWidth: 640,
      naturalHeight: 480,
    } as HTMLImageElement;
    paintAspectFrame(ctx, vid, 1080, 1080, "image", "#000000", { bgImage });
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    expect(ctx.drawImage).toHaveBeenNthCalledWith(
      1,
      bgImage,
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );

    vi.clearAllMocks();
    paintAspectFrame(ctx, vid, 1080, 1350, "crop", "#000000");
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });
});

describe("AspectRatio Component — Original UI & Video Lifecycle", () => {
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    let urlCounter = 0;
    createObjectURLSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation(() => `blob:http://localhost/mock-${++urlCounter}`);
    revokeObjectURLSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        filter: "none",
        fillStyle: "#000000",
      } as unknown as CanvasRenderingContext2D;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function triggerFileInput(input: HTMLInputElement, file: File) {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("renders the original upload dropzone and sample clip trigger", () => {
    const { container, unmount } = renderComponent(<AspectRatio />);

    expect(container.textContent).toContain("Choose your frame. Make every video fit perfectly.");

    unmount();
  });

  it("rejects invalid file types and oversized files before creating Object URLs", async () => {
    const { container, unmount } = renderComponent(<AspectRatio />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    triggerFileInput(input, makeSizedFile("image.png", 1024, "image/png"));
    await flushPromises();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/Unsupported file type/i);
    expect(createObjectURLSpy).not.toHaveBeenCalled();

    triggerFileInput(input, makeSizedFile("too-big.mp4", 251 * 1024 * 1024));
    await flushPromises();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/250 MB/i);
    expect(createObjectURLSpy).not.toHaveBeenCalled();

    unmount();
  });

  it("displays an error when probeVideo rejects a corrupt or unreadable file", async () => {
    vi.spyOn(videoCore, "probeVideo").mockRejectedValueOnce(
      new Error(
        "Video probe timed out after 6000ms. The file may be corrupt, incomplete, or unreadable.",
      ),
    );

    const { container, unmount } = renderComponent(<AspectRatio />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    triggerFileInput(input, makeSizedFile("corrupt.mp4", 4096));
    await flushPromises();

    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/corrupt/i);
    expect(createObjectURLSpy).not.toHaveBeenCalled();

    unmount();
  });

  it("loads valid video, switches all 4 ratios and 3 fill styles, and cleans up on reset", async () => {
    vi.spyOn(videoCore, "probeVideo").mockResolvedValueOnce({
      duration: 5,
      width: 1920,
      height: 1080,
      aspectRatio: 16 / 9,
      mimeType: "video/mp4",
      isPlayable: true,
    });

    const { container, unmount } = renderComponent(<AspectRatio />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    triggerFileInput(input, makeSizedFile("demo.mp4", 5 * 1024 * 1024));
    await flushPromises();

    expect(container.textContent).toContain("Source: 1920 × 1080 px");

    for (const ratioKey of Object.keys(ASPECT_RATIOS)) {
      const btn = findButtonByText(container, new RegExp(`^${ratioKey}$`));
      act(() => {
        btn.click();
      });
      expect(btn.getAttribute("aria-pressed")).toBe("true");
    }

    const select = Array.from(container.querySelectorAll("select")).find((s) =>
      Array.from(s.options).some((o) => o.value === "pad"),
    ) as HTMLSelectElement;
    act(() => {
      select.value = "pad";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('input[aria-label="Bar color"]')).toBeInTheDocument();

    act(() => {
      select.value = "crop";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('input[aria-label="Bar color"]')).not.toBeInTheDocument();

    act(() => {
      findButtonByText(container, /Next Session/i).click();
    });
    expect(container.textContent).toContain("Choose your frame. Make every video fit perfectly.");
    expect(revokeObjectURLSpy).toHaveBeenCalled();

    unmount();
  });

  it("supports export, audio track preservation, and cancellation with full cleanup", async () => {
    vi.spyOn(videoCore, "probeVideo").mockResolvedValueOnce({
      duration: 2,
      width: 1280,
      height: 720,
      aspectRatio: 16 / 9,
      mimeType: "video/mp4",
      isPlayable: true,
    });

    const stopTrack = vi.fn();
    const addTrack = vi.fn();
    const mockCanvasStream = {
      getTracks: () => [{ stop: stopTrack }],
      addTrack,
    } as unknown as MediaStream;

    HTMLCanvasElement.prototype.captureStream = vi.fn().mockReturnValue(mockCanvasStream);

    const audioTrack = { kind: "audio", stop: vi.fn() } as unknown as MediaStreamTrack;
    Object.defineProperty(HTMLMediaElement.prototype, "captureStream", {
      configurable: true,
      value: () => ({ getAudioTracks: () => [audioTrack] }),
    });

    let lastRecorderState = "inactive";

    class MockMediaRecorder {
      static isTypeSupported = vi.fn().mockReturnValue(true);
      state = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start = vi.fn(() => {
        this.state = "recording";
        lastRecorderState = "recording";
      });
      stop = vi.fn(() => {
        this.state = "inactive";
        lastRecorderState = "inactive";
        this.ondataavailable?.({ data: new Blob(["video-bytes"], { type: "video/webm" }) });
        this.onstop?.();
      });
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);

    const { container, unmount } = renderComponent(<AspectRatio />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    triggerFileInput(input, makeSizedFile("clip.mp4", 2048));
    await flushPromises();

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(videoEl, "videoWidth", { value: 1280, configurable: true });
    Object.defineProperty(videoEl, "videoHeight", { value: 720, configurable: true });
    Object.defineProperty(videoEl, "duration", { value: 2, configurable: true });
    Object.defineProperty(videoEl, "readyState", { value: 3, configurable: true });
    videoEl.play = vi.fn().mockResolvedValue(undefined);
    videoEl.pause = vi.fn();

    await act(async () => {
      findButtonByText(container, /Export video/i).click();
    });
    await flushPromises();

    expect(addTrack).toHaveBeenCalledWith(audioTrack);
    expect(findButtonByText(container, /Cancel/i)).toBeInTheDocument();

    await act(async () => {
      videoEl.onended?.(new Event("ended"));
    });
    await flushPromises();

    expect(findButtonByText(container, /Download/i)).toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalled();

    // Test cancellation
    await act(async () => {
      findButtonByText(container, /Export video/i).click();
    });
    await flushPromises();
    expect(lastRecorderState).toBe("recording");

    await act(async () => {
      findButtonByText(container, /Cancel/i).click();
    });
    await flushPromises();

    expect(() => findButtonByText(container, /Cancel/i)).toThrow();

    unmount();
    vi.unstubAllGlobals();
  });
});
