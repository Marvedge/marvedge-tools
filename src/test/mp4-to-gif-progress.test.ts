import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { encodeVideoToGif } from "@/lib/video-core/controller";
import type {
  WorkerInMessage,
  WorkerOutMessage,
  ProgressInfo,
} from "@/lib/video-core/types";

describe("Live Conversion Progress Bar — MP4 to GIF", () => {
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
        setTimeout(() => {
          this.onmessage?.({
            data: {
              type: "PROGRESS",
              percent: Math.round(((msg.frameIndex + 1) / msg.totalFrames) * 100),
              currentFrame: msg.frameIndex + 1,
              totalFrames: msg.totalFrames,
            },
          } as MessageEvent<WorkerOutMessage>);
        }, 5);
      }

      if (msg.type === "FINISH") {
        setTimeout(() => {
          this.onmessage?.({
            data: {
              type: "SUCCESS",
              gifBuffer: new ArrayBuffer(2048),
              totalFrames: 3,
              byteLength: 2048,
            },
          } as MessageEvent<WorkerOutMessage>);
        }, 15);
      }
    }

    terminate() {
      this.terminated = true;
    }
  }

  it("reports structured real-time progress across all stages: preparing, extracting, encoding, finalizing, complete", async () => {
    const progressHistory: ProgressInfo[] = [];
    let workerInstance: MockWorker | null = null;

    const workerFactory = () => {
      workerInstance = new MockWorker();
      return workerInstance as unknown as Worker;
    };

    const result = await encodeVideoToGif({
      video: mockVideo,
      filename: "tutorial.mp4",
      options: {
        startTime: 0,
        endTime: 0.3, // 3 frames at 10 fps
        width: 480,
        height: 270,
        fps: 10,
        colors: 128,
      },
      workerFactory,
      seekFn: vi.fn().mockResolvedValue(undefined),
      onProgress: (p) => {
        progressHistory.push({ ...p });
      },
    });

    expect(result).toBeDefined();
    expect(result.url).toBe("blob:http://localhost/mock-gif");

    // 1. Initial stage must be preparing at 0%
    expect(progressHistory[0]).toEqual(
      expect.objectContaining({
        percent: 0,
        currentFrame: 0,
        stage: "preparing",
        statusText: "Queuing up your clip...",
      }),
    );

    // 2. Extraction stage must be reached
    const extractingReport = progressHistory.find((p) => p.stage === "extracting");
    expect(extractingReport).toBeDefined();
    expect(extractingReport?.percent).toBe(20);
    expect(extractingReport?.statusText).toBe("Capturing the best frames...");

    // 3. Encoding stage must report frame-by-frame progress smoothly between 35% and 90%
    const encodingReports = progressHistory.filter((p) => p.stage === "encoding");
    expect(encodingReports.length).toBeGreaterThanOrEqual(1);
    for (const report of encodingReports) {
      expect(report.percent).toBeGreaterThanOrEqual(35);
      expect(report.percent).toBeLessThanOrEqual(90);
      expect(report.statusText).toMatch(
        /^(Crafting crisp motion\.\.\.|Bringing your GIF to life\.\.\.)$/,
      );
    }

    // 4. Finalizing stage must be reported at 95% before worker produces final blob
    const finalizingReport = progressHistory.find((p) => p.stage === "finalizing");
    expect(finalizingReport).toBeDefined();
    expect(finalizingReport?.percent).toBe(95);
    expect(finalizingReport?.statusText).toBe("Rendering the final reel...");

    // 5. Final complete stage must strictly be 100% on SUCCESS
    const finalReport = progressHistory[progressHistory.length - 1];
    expect(finalReport).toEqual(
      expect.objectContaining({
        percent: 100,
        stage: "complete",
        statusText: "Your GIF is ready to download!",
      }),
    );

    // Verify worker properly terminated
    expect((workerInstance as unknown as MockWorker)?.terminated).toBe(true);
  });

  it("never jumps to 100% before the Web Worker SUCCESS message is received", async () => {
    const progressHistory: ProgressInfo[] = [];

    class DelayedWorker extends MockWorker {
      override postMessage(msg: WorkerInMessage) {
        this.messages.push(msg);

        if (msg.type === "ADD_FRAME") {
          this.onmessage?.({
            data: {
              type: "PROGRESS",
              percent: 100, // Even if raw frame percent is 100
              currentFrame: msg.frameIndex + 1,
              totalFrames: msg.totalFrames,
            },
          } as MessageEvent<WorkerOutMessage>);
        }

        if (msg.type === "FINISH") {
          // Delay SUCCESS message to observe pre-finalization state
          setTimeout(() => {
            this.onmessage?.({
              data: {
                type: "SUCCESS",
                gifBuffer: new ArrayBuffer(1024),
                totalFrames: 2,
                byteLength: 1024,
              },
            } as MessageEvent<WorkerOutMessage>);
          }, 30);
        }
      }
    }

    const workerFactory = () => new DelayedWorker() as unknown as Worker;

    await encodeVideoToGif({
      video: mockVideo,
      filename: "test.mp4",
      options: {
        startTime: 0,
        endTime: 0.2, // 2 frames @ 10 FPS
        width: 480,
        height: 270,
        fps: 10,
        colors: 128,
      },
      workerFactory,
      seekFn: vi.fn().mockResolvedValue(undefined),
      onProgress: (p) => {
        progressHistory.push({ ...p });
      },
    });

    // Every progress report prior to the final SUCCESS report MUST be < 100%
    const reportsBeforeFinish = progressHistory.slice(0, -1);
    for (const report of reportsBeforeFinish) {
      expect(report.percent).toBeLessThan(100);
      expect(report.stage).not.toBe("complete");
    }

    // Only the very last report should be 100% Complete!
    expect(progressHistory[progressHistory.length - 1].percent).toBe(100);
    expect(progressHistory[progressHistory.length - 1].stage).toBe("complete");
  });

  it("stops progress immediately and terminates worker when cancelled via AbortSignal", async () => {
    const progressHistory: ProgressInfo[] = [];
    let workerInstance: MockWorker | null = null;
    const abortController = new AbortController();

    const workerFactory = () => {
      workerInstance = new MockWorker();
      return workerInstance as unknown as Worker;
    };

    // SeekFn that aborts on second frame
    let seekCount = 0;
    const mockSeek = vi.fn().mockImplementation(async () => {
      seekCount++;
      if (seekCount === 2) {
        abortController.abort();
      }
    });

    await expect(
      encodeVideoToGif({
        video: mockVideo,
        filename: "test.mp4",
        options: {
          startTime: 0,
          endTime: 0.5, // 5 frames
          width: 480,
          height: 270,
          fps: 10,
          colors: 128,
        },
        signal: abortController.signal,
        workerFactory,
        seekFn: mockSeek,
        onProgress: (p) => {
          progressHistory.push({ ...p });
        },
      }),
    ).rejects.toThrow("Encoding aborted by user");

    // Worker must be terminated
    expect((workerInstance as unknown as MockWorker)?.terminated).toBe(true);

    // No completion report emitted
    expect(progressHistory.some((p) => p.stage === "complete")).toBe(false);
    expect(progressHistory.some((p) => p.percent === 100)).toBe(false);
  });

  it("stops progress and terminates worker when worker emits an error", async () => {
    class FailingWorker extends MockWorker {
      override postMessage(msg: WorkerInMessage) {
        this.messages.push(msg);
        if (msg.type === "ADD_FRAME") {
          setTimeout(() => {
            this.onmessage?.({
              data: {
                type: "ERROR",
                error: "Out of memory in palette quantization",
              },
            } as MessageEvent<WorkerOutMessage>);
          }, 5);
        }
      }
    }

    let workerInstance: FailingWorker | null = null;
    const workerFactory = () => {
      workerInstance = new FailingWorker();
      return workerInstance as unknown as Worker;
    };

    const progressHistory: ProgressInfo[] = [];

    await expect(
      encodeVideoToGif({
        video: mockVideo,
        filename: "fail.mp4",
        options: {
          startTime: 0,
          endTime: 0.2,
          width: 480,
          height: 270,
          fps: 10,
          colors: 128,
        },
        workerFactory,
        seekFn: vi.fn().mockResolvedValue(undefined),
        onProgress: (p) => {
          progressHistory.push({ ...p });
        },
      }),
    ).rejects.toThrow("Out of memory in palette quantization");

    expect((workerInstance as unknown as FailingWorker)?.terminated).toBe(true);
    expect(progressHistory.some((p) => p.percent === 100)).toBe(false);
  });
});
