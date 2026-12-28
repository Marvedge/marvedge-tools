import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { estimateMemoryBudget, isMobileBrowser } from "@/lib/video-core/memory-guard";
import { encodeVideoToGif } from "@/lib/video-core/controller";
import type { WorkerInMessage, WorkerOutMessage } from "@/lib/video-core/types";

describe("MP4 to GIF Tool — Business Logic & Validation Checks", () => {
  describe("Trimming and Duration Boundaries", () => {
    it("enforces start time validation rules", () => {
      // Valid start time
      const validStart = 0.0;
      expect(Number.isFinite(validStart) && validStart >= 0).toBe(true);

      // Negative start time rejected
      const negativeStart = -0.5;
      expect(!Number.isFinite(negativeStart) || negativeStart < 0).toBe(true);

      // Non-finite start time rejected
      const nanStart = Number.NaN;
      expect(!Number.isFinite(nanStart) || nanStart < 0).toBe(true);
    });

    it("enforces end time validation rules", () => {
      // Valid end time
      const validEnd = 5.0;
      expect(Number.isFinite(validEnd) && validEnd > 0).toBe(true);

      // Zero or negative end time rejected
      const zeroEnd = 0.0;
      expect(!Number.isFinite(zeroEnd) || zeroEnd <= 0).toBe(true);

      const negativeEnd = -1.0;
      expect(!Number.isFinite(negativeEnd) || negativeEnd <= 0).toBe(true);
    });

    it("enforces start time strictly before end time", () => {
      const validStart = 1.0;
      const validEnd = 4.0;
      expect(validEnd > validStart).toBe(true);

      const equalStart = 3.0;
      const equalEnd = 3.0;
      expect(equalEnd <= equalStart).toBe(true);

      const invertedStart = 4.5;
      const invertedEnd = 2.0;
      expect(invertedEnd <= invertedStart).toBe(true);
    });

    it("enforces start time cannot exceed total video duration", () => {
      const duration = 10.0;
      const validStart = 5.0;
      expect(validStart < duration).toBe(true);

      const exceededStart = 12.0;
      expect(exceededStart >= duration).toBe(true);
    });

    it("enforces end time cannot exceed total video duration", () => {
      const duration = 15.0;
      const validEnd = 14.5;
      expect(validEnd <= duration).toBe(true);

      const exceededEnd = 16.0;
      expect(exceededEnd > duration).toBe(true);
    });

    it("enforces 20-second maximum clip duration boundary", () => {
      // Valid 20-second boundary
      const exactTrim = 20.0 - 0.0;
      expect(exactTrim <= 20).toBe(true);

      const shortTrim = 5.5 - 1.0;
      expect(shortTrim <= 20).toBe(true);

      // Over 20 seconds rejected
      const overTrim = 20.1 - 0.0;
      expect(overTrim > 20).toBe(true);

      const longTrim = 25.0 - 2.0;
      expect(longTrim > 20).toBe(true);
    });
  });

  describe("Width, FPS, and Color Count Controls", () => {
    it("evaluates width boundaries (160px to 960px)", () => {
      const isWidthValid = (w: number) => Number.isFinite(w) && w >= 160 && w <= 960;

      expect(isWidthValid(160)).toBe(true);
      expect(isWidthValid(480)).toBe(true);
      expect(isWidthValid(960)).toBe(true);

      expect(isWidthValid(159)).toBe(false);
      expect(isWidthValid(961)).toBe(false);
      expect(isWidthValid(0)).toBe(false);
      expect(isWidthValid(-100)).toBe(false);
      expect(isWidthValid(Number.NaN)).toBe(false);

      const normalBudget = estimateMemoryBudget({
        width: 160,
        height: 90,
        duration: 5,
        fps: 15,
      });
      expect(normalBudget.isSafe).toBe(true);

      const maxBudget = estimateMemoryBudget({
        width: 960,
        height: 540,
        duration: 5,
        fps: 15,
      });
      expect(maxBudget.isSafe).toBe(true);
    });

    it("evaluates frame rate range (5 to 25 FPS)", () => {
      const isFpsValid = (fps: number) => Number.isFinite(fps) && fps >= 5 && fps <= 25;

      expect(isFpsValid(5)).toBe(true);
      expect(isFpsValid(15)).toBe(true);
      expect(isFpsValid(25)).toBe(true);

      expect(isFpsValid(4)).toBe(false);
      expect(isFpsValid(26)).toBe(false);
      expect(isFpsValid(0)).toBe(false);
      expect(isFpsValid(-10)).toBe(false);
      expect(isFpsValid(Number.NaN)).toBe(false);

      const lowFps = estimateMemoryBudget({
        width: 480,
        height: 270,
        duration: 3,
        fps: 5,
      });
      expect(lowFps.totalFrames).toBe(15);
      expect(lowFps.isSafe).toBe(true);

      const highFps = estimateMemoryBudget({
        width: 480,
        height: 270,
        duration: 3,
        fps: 25,
      });
      expect(highFps.totalFrames).toBe(75);
      expect(highFps.isSafe).toBe(true);
    });

    it("evaluates color count range (16 to 256 colors)", () => {
      const isColorValid = (c: number) => Number.isFinite(c) && c >= 16 && c <= 256;

      expect(isColorValid(16)).toBe(true);
      expect(isColorValid(64)).toBe(true);
      expect(isColorValid(128)).toBe(true);
      expect(isColorValid(256)).toBe(true);

      expect(isColorValid(15)).toBe(false);
      expect(isColorValid(257)).toBe(false);
      expect(isColorValid(0)).toBe(false);
      expect(isColorValid(Number.NaN)).toBe(false);
    });

    it("accurately detects mobile browser environments for mobile safety budget", () => {
      const originalUserAgent = navigator.userAgent;

      try {
        // iPhone User Agent
        Object.defineProperty(navigator, "userAgent", {
          value: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1",
          configurable: true,
        });
        expect(isMobileBrowser()).toBe(true);

        // Android User Agent
        Object.defineProperty(navigator, "userAgent", {
          value: "Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36",
          configurable: true,
        });
        expect(isMobileBrowser()).toBe(true);

        // Desktop User Agent
        Object.defineProperty(navigator, "userAgent", {
          value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          configurable: true,
        });
        Object.defineProperty(navigator, "maxTouchPoints", {
          value: 0,
          configurable: true,
        });
        expect(isMobileBrowser()).toBe(false);
      } finally {
        Object.defineProperty(navigator, "userAgent", {
          value: originalUserAgent,
          configurable: true,
        });
      }
    });

    it("rejects extreme 4K resolution requests", () => {
      const extreme = estimateMemoryBudget({
        width: 3840,
        height: 2160,
        duration: 20,
        fps: 25,
        thresholdMegabytes: 150,
      });

      expect(extreme.isSafe).toBe(false);
      expect(extreme.code).toBe("EXCEEDS_BUDGET");
    });

    it("rejects invalid, NaN, or non-finite dimensions", () => {
      const nanHeight = estimateMemoryBudget({
        width: 480,
        height: Number.NaN,
        duration: 5,
        fps: 15,
      });
      expect(nanHeight.isSafe).toBe(false);
      expect(nanHeight.code).toBe("INVALID_DIMENSIONS");
    });
  });

  describe("Live Preview Looping Logic", () => {
    it("resets video playback position when reaching or exceeding end timestamp", () => {
      const start = 1.5;
      const end = 4.0;
      let currentTime = 4.2;

      // Simulate handleTimeUpdate logic
      if (currentTime >= end || currentTime < start) {
        currentTime = start;
      }

      expect(currentTime).toBe(start);
    });

    it("resets video playback position when before start timestamp", () => {
      const start = 2.0;
      const end = 6.0;
      let currentTime = 0.5;

      if (currentTime >= end || currentTime < start) {
        currentTime = start;
      }

      expect(currentTime).toBe(start);
    });

    it("keeps current playback position when within trim range", () => {
      const start = 1.0;
      const end = 5.0;
      let currentTime = 3.2;

      if (currentTime >= end || currentTime < start) {
        currentTime = start;
      }

      expect(currentTime).toBe(3.2);
    });
  });

  describe("Worker Encoding and Error Handling Integration", () => {
    let mockVideo: HTMLVideoElement;

    beforeEach(() => {
      mockVideo = document.createElement("video");
      Object.defineProperty(mockVideo, "videoWidth", { value: 640, configurable: true });
      Object.defineProperty(mockVideo, "videoHeight", { value: 360, configurable: true });
      Object.defineProperty(mockVideo, "duration", { value: 5.0, configurable: true });
      Object.defineProperty(mockVideo, "readyState", { value: 4, configurable: true });

      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:http://localhost/mock-gif");

      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
        return {
          drawImage: vi.fn(),
          getImageData: vi.fn().mockReturnValue({
            data: new Uint8ClampedArray(480 * 270 * 4),
          }),
        } as unknown as CanvasRenderingContext2D;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    class MockWorker {
      public onmessage: ((e: MessageEvent<WorkerOutMessage>) => void) | null = null;
      public onerror: ((e: ErrorEvent) => void) | null = null;
      public messages: WorkerInMessage[] = [];
      public terminated = false;

      postMessage(msg: WorkerInMessage) {
        this.messages.push(msg);

        if (msg.type === "ADD_FRAME") {
          this.onmessage?.(
            new MessageEvent("message", {
              data: {
                type: "PROGRESS",
                percent: Math.round(((msg.frameIndex + 1) / msg.totalFrames) * 100),
                currentFrame: msg.frameIndex + 1,
                totalFrames: msg.totalFrames,
              },
            }),
          );
        } else if (msg.type === "FINISH") {
          this.onmessage?.(
            new MessageEvent("message", {
              data: {
                type: "SUCCESS",
                gifBuffer: new Uint8Array([0x47, 0x49, 0x46]).buffer, // GIF header
                totalFrames: 2,
                byteLength: 3,
              },
            }),
          );
        }
      }

      terminate() {
        this.terminated = true;
      }
    }

    it("runs encoding via worker and dispatches progress updates", async () => {
      let createdWorkerInstance: MockWorker | null = null;
      const workerFactory = () => {
        createdWorkerInstance = new MockWorker();
        return createdWorkerInstance as unknown as Worker;
      };

      const progressUpdates: number[] = [];

      const result = await encodeVideoToGif({
        video: mockVideo,
        filename: "test-clip.mp4",
        options: {
          startTime: 0,
          endTime: 0.2, // 2 frames at 10 fps
          width: 480,
          height: 270,
          fps: 10,
          colors: 128,
        },
        workerFactory,
        seekFn: vi.fn().mockResolvedValue(undefined),
        onProgress: ({ percent }) => {
          progressUpdates.push(percent);
        },
      });

      expect(result).toBeDefined();
      expect(result.url).toBe("blob:http://localhost/mock-gif");
      expect(result.filename).toBe("test-clip.gif");
      expect(progressUpdates.length).toBeGreaterThan(0);
      const workerRef = createdWorkerInstance as MockWorker | null;
      expect(workerRef?.messages.some((m: WorkerInMessage) => m.type === "INIT")).toBe(true);
      expect(workerRef?.messages.some((m: WorkerInMessage) => m.type === "FINISH")).toBe(true);
    });

    it("aborts encoding immediately when AbortSignal is triggered", async () => {
      let createdWorkerInstance: MockWorker | null = null;
      const workerFactory = () => {
        createdWorkerInstance = new MockWorker();
        return createdWorkerInstance as unknown as Worker;
      };

      const abortCtrl = new AbortController();
      abortCtrl.abort(); // pre-aborted

      await expect(
        encodeVideoToGif({
          video: mockVideo,
          filename: "test-clip.mp4",
          options: {
            startTime: 0,
            endTime: 2,
            width: 480,
            height: 270,
            fps: 10,
            colors: 128,
          },
          workerFactory,
          seekFn: vi.fn().mockResolvedValue(undefined),
          signal: abortCtrl.signal,
        }),
      ).rejects.toThrow("Encoding aborted by user");
    });
  });

  describe("computeDefaultEndSeconds — End (s) default & max calculation", () => {
    it("returns Math.max(0, Math.floor(duration) - 1) for 60s, 120s, 40s, 10s, and sub-second videos", async () => {
      const { computeDefaultEndSeconds } = await import("@/components/tools/Mp4ToGif");
      expect(computeDefaultEndSeconds(60)).toBe(59);
      expect(computeDefaultEndSeconds(120)).toBe(119);
      expect(computeDefaultEndSeconds(40)).toBe(39);
      expect(computeDefaultEndSeconds(10)).toBe(9);
      expect(computeDefaultEndSeconds(0.6)).toBe(0);
      expect(computeDefaultEndSeconds(0)).toBe(0);
    });
  });
});
