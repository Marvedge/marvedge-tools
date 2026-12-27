import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { seekVideo, encodeVideoToGif } from "@/lib/video-core/controller";
import type { WorkerInMessage, WorkerOutMessage } from "@/lib/video-core/types";

describe("Video Core — seekVideo", () => {
  let mockVideo: HTMLVideoElement;

  beforeEach(() => {
    mockVideo = document.createElement("video");
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves immediately if already at target timestamp and ready", async () => {
    Object.defineProperty(mockVideo, "currentTime", { value: 2.0, writable: true });
    Object.defineProperty(mockVideo, "readyState", { value: 3, writable: true });

    await expect(seekVideo(mockVideo, 2.0)).resolves.toBeUndefined();
  });

  it("resolves when onseeked event fires", async () => {
    Object.defineProperty(mockVideo, "currentTime", { value: 0.0, writable: true });
    Object.defineProperty(mockVideo, "readyState", { value: 1, writable: true });

    const seekPromise = seekVideo(mockVideo, 3.5);

    mockVideo.onseeked?.(new Event("seeked"));

    await expect(seekPromise).resolves.toBeUndefined();
    expect(mockVideo.currentTime).toBe(3.5);
  });

  it("rejects when seek times out", async () => {
    Object.defineProperty(mockVideo, "currentTime", { value: 0.0, writable: true });
    Object.defineProperty(mockVideo, "readyState", { value: 1, writable: true });

    const seekPromise = seekVideo(mockVideo, 5.0, 1000);

    vi.advanceTimersByTime(1050);

    await expect(seekPromise).rejects.toThrow("Seek to 5.00s timed out after 1000ms");
  });

  it("rejects when video fires error during seek", async () => {
    Object.defineProperty(mockVideo, "currentTime", { value: 0.0, writable: true });
    Object.defineProperty(mockVideo, "readyState", { value: 1, writable: true });

    const seekPromise = seekVideo(mockVideo, 4.0);

    mockVideo.onerror?.(new Event("error"));

    await expect(seekPromise).rejects.toThrow("Error seeking video to 4.00s");
  });
});

describe("Video Core — encodeVideoToGif Orchestration", () => {
  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:http://localhost/mock-gif");

    // Mock HTMLCanvasElement.getContext for JSDOM
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        getImageData: vi.fn().mockReturnValue({
          data: new Uint8ClampedArray(160 * 90 * 4),
        }),
      } as unknown as CanvasRenderingContext2D;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Simple Mock Worker for Controller testing */
  class MockWorker {
    public onmessage: ((e: MessageEvent<WorkerOutMessage>) => void) | null = null;
    public onerror: ((e: ErrorEvent) => void) | null = null;
    public messages: WorkerInMessage[] = [];
    public terminated = false;

    postMessage(msg: WorkerInMessage) {
      this.messages.push(msg);

      if (msg.type === "INIT") {
        // Acknowledge init
      } else if (msg.type === "ADD_FRAME") {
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
        const fakeGif = new ArrayBuffer(2048);
        this.onmessage?.(
          new MessageEvent("message", {
            data: {
              type: "SUCCESS",
              gifBuffer: fakeGif,
              totalFrames: this.messages.filter((m) => m.type === "ADD_FRAME").length,
              byteLength: fakeGif.byteLength,
            },
          }),
        );
      }
    }

    terminate() {
      this.terminated = true;
    }
  }

  it("rejects immediately if signal is already aborted", async () => {
    const video = document.createElement("video");
    const abortCtrl = new AbortController();
    abortCtrl.abort();

    await expect(
      encodeVideoToGif({
        video,
        filename: "test.mp4",
        options: {
          startTime: 0,
          endTime: 2,
          width: 320,
          height: 180,
          fps: 10,
          colors: 64,
        },
        signal: abortCtrl.signal,
      }),
    ).rejects.toThrow("Encoding aborted by user");
  });

  it("rejects if parameters exceed safe memory budget", async () => {
    const video = document.createElement("video");

    await expect(
      encodeVideoToGif({
        video,
        filename: "test.mp4",
        options: {
          startTime: 0,
          endTime: 50, // 50s at 1080p (~2425 MB) exceeds 2048 MB desktop budget
          width: 1920,
          height: 1080,
          fps: 30,
          colors: 128,
        },
      }),
    ).rejects.toThrow(/safe limit: 2048 MB/i);
  });

  it("successfully streams frames to worker, reports progress, and returns result", async () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "currentTime", { value: 0, writable: true });
    Object.defineProperty(video, "readyState", { value: 3, writable: true });

    let activeWorker: MockWorker | null = null;
    const workerFactory = () => {
      activeWorker = new MockWorker();
      return activeWorker as unknown as Worker;
    };

    const progressReports: number[] = [];

    const result = await encodeVideoToGif({
      video,
      filename: "sample-demo.mp4",
      options: {
        startTime: 0,
        endTime: 0.3, // 3 frames @ 10 FPS
        width: 160,
        height: 90,
        fps: 10,
        colors: 32,
      },
      onProgress: (p) => progressReports.push(p.percent),
      workerFactory,
      seekFn: vi.fn().mockResolvedValue(undefined),
    });

    expect(result.url).toBe("blob:http://localhost/mock-gif");
    expect(result.filename).toBe("sample-demo.gif");
    expect(result.sizeBytes).toBe(2048);
    expect(progressReports.length).toBeGreaterThan(0);
    expect(progressReports[progressReports.length - 1]).toBe(100);
    expect((activeWorker as MockWorker | null)?.terminated).toBe(true);
  });

  it("clamps seek timestamp to video duration for Variable Frame Rate (VFR) clips", async () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "currentTime", { value: 0, writable: true });
    Object.defineProperty(video, "readyState", { value: 3, writable: true });
    Object.defineProperty(video, "duration", { value: 0.25, writable: true }); // Short/VFR duration

    const seekCalls: number[] = [];
    const mockSeek = vi.fn().mockImplementation(async (_v: HTMLVideoElement, t: number) => {
      seekCalls.push(t);
    });

    await encodeVideoToGif({
      video,
      filename: "vfr-test.mp4",
      options: {
        startTime: 0,
        endTime: 0.3, // 3 frames @ 10fps: t=0, t=0.1, t=0.2
        width: 160,
        height: 90,
        fps: 10,
        colors: 16,
      },
      workerFactory: () => new MockWorker() as unknown as Worker,
      seekFn: mockSeek,
    });

    expect(seekCalls.length).toBe(3);
    // Every seek timestamp must not exceed video.duration (0.25s)
    for (const t of seekCalls) {
      expect(t).toBeLessThanOrEqual(0.25);
    }
  });

  it("enforces Mobile Safari 150MB memory ceiling when configured", async () => {
    const video = document.createElement("video");

    // 960x540 at 25fps for 20s = 500 frames. Peak memory is ~222.48 MB.
    // Passes 250 MB ceiling, but MUST fail 150 MB Mobile Safari ceiling.
    await expect(
      encodeVideoToGif({
        video,
        filename: "heavy-clip.mp4",
        options: {
          startTime: 0,
          endTime: 20,
          width: 960,
          height: 540,
          fps: 25,
          colors: 128,
          thresholdMegabytes: 150,
        },
      }),
    ).rejects.toThrow(/safe limit: 150 MB/i);
  });

  it("throws clear actionable error if 2D canvas context allocation fails", async () => {
    const video = document.createElement("video");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    await expect(
      encodeVideoToGif({
        video,
        filename: "test.mp4",
        options: {
          startTime: 0,
          endTime: 1,
          width: 320,
          height: 180,
          fps: 10,
          colors: 32,
        },
      }),
    ).rejects.toThrow("Failed to allocate 2D canvas context for frame extraction");
  });

  it("catches canvas getImageData memory failure and throws descriptive advice", async () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "currentTime", { value: 0, writable: true });
    Object.defineProperty(video, "readyState", { value: 3, writable: true });

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        getImageData: vi.fn().mockImplementation(() => {
          throw new Error("Out of memory allocation failure in canvas 2D");
        }),
      } as unknown as CanvasRenderingContext2D;
    });

    await expect(
      encodeVideoToGif({
        video,
        filename: "oom-test.mp4",
        options: {
          startTime: 0,
          endTime: 0.2,
          width: 160,
          height: 90,
          fps: 10,
          colors: 16,
        },
        workerFactory: () => new MockWorker() as unknown as Worker,
        seekFn: vi.fn().mockResolvedValue(undefined),
      }),
    ).rejects.toThrow("Memory allocation failed during frame extraction. Please lower resolution width or clip duration.");
  });

  it("safely handles long source video with trimmed duration <= 20s", async () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "currentTime", { value: 1200, writable: true });
    Object.defineProperty(video, "readyState", { value: 3, writable: true });
    Object.defineProperty(video, "duration", { value: 3600, writable: true }); // 1-hour video

    const seekCalls: number[] = [];
    const mockSeek = vi.fn().mockImplementation(async (_v: HTMLVideoElement, t: number) => {
      seekCalls.push(t);
    });

    const result = await encodeVideoToGif({
      video,
      filename: "one-hour-lecture.mp4",
      options: {
        startTime: 1200,
        endTime: 1200.2, // 2 frames @ 10fps
        width: 160,
        height: 90,
        fps: 10,
        colors: 16,
      },
      workerFactory: () => new MockWorker() as unknown as Worker,
      seekFn: mockSeek,
    });

    expect(result.filename).toBe("one-hour-lecture.gif");
    expect(seekCalls[0]).toBe(1200);
    expect(seekCalls[1]).toBe(1200.1);
  });

  it("streams real gifenc chunks with encoder.stream.reset() into OPFS and produces a valid multi-frame GIF", async () => {
    const { GIFEncoder, quantize, applyPalette } = await import("@/lib/video-core/gifenc");
    const { parseGIF, decompressFrames } = await import("gifuct-js");

    // 1. Verify real gifenc incremental streaming produces valid GIF89a frames when resetting stream per frame
    const enc = GIFEncoder() as ReturnType<typeof GIFEncoder> & { stream?: { reset: () => void } };
    const w = 16;
    const h = 16;
    const streamChunks: Uint8Array[] = [];

    for (let f = 0; f < 3; f++) {
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        rgba[i * 4] = (f * 80) % 255;
        rgba[i * 4 + 1] = 100;
        rgba[i * 4 + 2] = 200;
        rgba[i * 4 + 3] = 255;
      }
      const palette = quantize(rgba, 32);
      const index = applyPalette(rgba, palette);
      enc.writeFrame(index, w, h, { palette, delay: 100 });
      const copy = new Uint8Array(enc.bytes());
      streamChunks.push(copy);
      enc.stream?.reset();
      // Confirm stream cursor was reset to 0 after draining each frame
      expect(enc.bytes().byteLength).toBe(0);
    }
    enc.finish();
    const trailer = new Uint8Array(enc.bytes());
    streamChunks.push(trailer);

    // Combine streamed chunks and parse with gifuct-js
    const totalLen = streamChunks.reduce((acc, c) => acc + c.byteLength, 0);
    const merged = new Uint8Array(totalLen);
    let off = 0;
    for (const c of streamChunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    expect(String.fromCharCode(...merged.slice(0, 6))).toBe("GIF89a");
    expect(merged[merged.length - 1]).toBe(0x3b);
    const parsed = parseGIF(merged.buffer);
    const decodedFrames = decompressFrames(parsed, true);
    expect(decodedFrames.length).toBe(3);
  });

  it("streams 750-frame (960x1707 @ 25fps x 30s) job via mocked OPFS storage with backpressure and cleans up on abort", async () => {
    const writtenChunks: Uint8Array[] = [];
    let removedName: string | null = null;
    let writableAborted = false;

    const mockDirectory = {
      getFileHandle: vi.fn().mockResolvedValue({
        createWritable: vi.fn().mockResolvedValue({
          write: vi.fn().mockImplementation(async (data: Uint8Array) => {
            writtenChunks.push(new Uint8Array(data));
          }),
          close: vi.fn().mockResolvedValue(undefined),
          abort: vi.fn().mockImplementation(async () => {
            writableAborted = true;
          }),
        }),
        getFile: vi.fn().mockImplementation(async () => {
          const total = writtenChunks.reduce((s, c) => s + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let pos = 0;
          for (const c of writtenChunks) {
            merged.set(c, pos);
            pos += c.byteLength;
          }
          return new File([merged], "out.gif", { type: "image/gif" });
        }),
      }),
      removeEntry: vi.fn().mockImplementation(async (name: string) => {
        removedName = name;
      }),
    };

    const origStorage = navigator.storage;
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        getDirectory: vi.fn().mockResolvedValue(mockDirectory),
        estimate: vi.fn().mockResolvedValue({ quota: 10 * 1024 * 1024 * 1024, usage: 0 }),
      },
    });

    try {
      // Simulate streaming worker handling the 963 MB workload (960x1707, 25fps, 30s = 750 frames)
      class StreamingMockWorker {
        public onmessage: ((e: MessageEvent<WorkerOutMessage>) => void) | null = null;
        public onerror: ((e: ErrorEvent) => void) | null = null;
        public terminated = false;
        private frames = 0;
        postMessage(msg: WorkerInMessage) {
          if (msg.type === "ADD_FRAME") {
            this.frames++;
            const chunk = new ArrayBuffer(512);
            this.onmessage?.(
              new MessageEvent("message", {
                data: {
                  type: "CHUNK",
                  chunkBuffer: chunk,
                  frameIndex: msg.frameIndex,
                  totalFrames: msg.totalFrames,
                },
              }),
            );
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
                  gifBuffer: new ArrayBuffer(0),
                  totalFrames: this.frames,
                  byteLength: this.frames * 512,
                  streamed: true,
                },
              }),
            );
          }
        }
        terminate() {
          this.terminated = true;
        }
      }

      const video = document.createElement("video");
      Object.defineProperty(video, "currentTime", { value: 0, writable: true });
      Object.defineProperty(video, "readyState", { value: 3, writable: true });
      Object.defineProperty(video, "duration", { value: 30, writable: true });

      const result = await encodeVideoToGif({
        video,
        filename: "long-963mb-workload.mp4",
        options: {
          startTime: 0,
          endTime: 30,
          width: 960,
          height: 1707,
          fps: 25,
          colors: 128,
          thresholdMegabytes: 250,
        },
        workerFactory: () => new StreamingMockWorker() as unknown as Worker,
        seekFn: vi.fn().mockResolvedValue(undefined),
      });

      expect(result.storageMode).toBe("opfs");
      expect(result.sizeBytes).toBe(750 * 512);
      expect(writtenChunks.length).toBeLessThan(10);

      // Verify abort deletes OPFS temp file
      const abortCtrl = new AbortController();
      const abortPromise = encodeVideoToGif({
        video,
        filename: "cancel-opfs.mp4",
        options: {
          startTime: 0,
          endTime: 2,
          width: 320,
          height: 180,
          fps: 10,
          colors: 64,
        },
        signal: abortCtrl.signal,
        workerFactory: () => new StreamingMockWorker() as unknown as Worker,
        seekFn: vi.fn().mockImplementation(async () => {
          abortCtrl.abort();
        }),
      });
      await expect(abortPromise).rejects.toThrow("Encoding aborted by user");
      await new Promise((r) => setTimeout(r, 10));
      expect(writableAborted).toBe(true);
      expect(removedName).toBeTruthy();
    } finally {
      Object.defineProperty(navigator, "storage", {
        configurable: true,
        value: origStorage,
      });
    }
  }, 15000);
});
