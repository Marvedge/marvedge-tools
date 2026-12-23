/**
 * Marvedge Micro-SaaS — Shared Video Core Controller
 *
 * Coordinates frame extraction from HTMLVideoElement, memory pre-flight budgeting,
 * zero-copy buffer transfer to Web Worker, seek timeout protection, and cancellation.
 */

import type {
  EncodingOptions,
  VideoProcessResult,
  ProgressCallback,
  WorkerOutMessage,
} from "./types";
import {
  estimateMemoryBudget,
  computeAdaptiveBatchSize,
  isMobileBrowser,
  DEFAULT_THRESHOLD_MB,
  MOBILE_SAFE_THRESHOLD_MB,
  HARD_MEMORY_CEILING_MB,
} from "./memory-guard";
import { createOutputStorage } from "./output-storage";

/** Yield one animation frame so React can paint a stage transition without fake delays */
/** Yield control back to the event loop between batches without stalling 16ms per frame */
const yieldBatch = () => new Promise<void>((r) => setTimeout(r, 0));

/** Maximum time in milliseconds to wait for a single video seek operation */
export const SEEK_TIMEOUT_MS = 5000;

/**
 * Helper to seek a video element to a specific timestamp with a timeout guard.
 */
export function seekVideo(
  video: HTMLVideoElement,
  timestamp: number,
  timeoutMs = SEEK_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // If already at timestamp within 0.04s (approx 1 frame tolerance) and ready, resolve immediately
    if (Math.abs(video.currentTime - timestamp) <= 0.04 && video.readyState >= 2) {
      return resolve();
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      video.onseeked = null;
      video.onerror = null;
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Seek to ${timestamp.toFixed(2)}s timed out after ${timeoutMs}ms.`));
    }, timeoutMs);

    video.onseeked = () => {
      cleanup();
      resolve();
    };

    video.onerror = () => {
      cleanup();
      reject(new Error(`Error seeking video to ${timestamp.toFixed(2)}s.`));
    };

    video.currentTime = timestamp;
  });
}

/**
 * Creates a Web Worker instance. Compatible with Vite's ESM module worker syntax.
 */
export function createVideoWorker(): Worker {
  return new Worker(new URL("./video.worker.ts", import.meta.url), { type: "module" });
}

export interface EncodeGifParams {
  video: HTMLVideoElement;
  filename: string;
  options: EncodingOptions;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  /** Optional custom worker factory for testing */
  workerFactory?: () => Worker;
  /** Optional custom seek function for testing */
  seekFn?: (video: HTMLVideoElement, timestamp: number) => Promise<void>;
}

/**
 * Extracts frames from an HTMLVideoElement and encodes them into a GIF via Web Worker.
 */
export async function encodeVideoToGif({
  video,
  filename,
  options,
  onProgress,
  signal,
  workerFactory = createVideoWorker,
  seekFn = seekVideo,
}: EncodeGifParams): Promise<VideoProcessResult> {
  const { startTime, endTime, width, height, fps, colors, thresholdMegabytes } = options;
  const duration = endTime - startTime;

  // 1. Check signal before starting
  if (signal?.aborted) {
    throw new DOMException("Encoding aborted by user", "AbortError");
  }

  // Cap working threshold strictly at or below centralized 500 MB hard ceiling
  const requestedThreshold =
    thresholdMegabytes ??
    (isMobileBrowser() ? MOBILE_SAFE_THRESHOLD_MB : DEFAULT_THRESHOLD_MB);
  const targetThreshold = Math.min(requestedThreshold, HARD_MEMORY_CEILING_MB);

  // 2a. Pre-flight structural & transient-buffer budget check (assumes streaming initially to project output size)
  const preBudget = estimateMemoryBudget({
    width,
    height,
    fps,
    duration,
    thresholdMegabytes: targetThreshold,
    streamingToDisk: true,
  });

  if (!preBudget.isSafe) {
    throw new Error(
      preBudget.reason ?? "Memory budget exceeded for the requested dimensions and duration.",
    );
  }

  // 2b. Initialize incremental output storage (OPFS primary -> bounded memory fallback)
  const storageWriter = await createOutputStorage({
    maxMemoryBytes: targetThreshold * 1024 * 1024,
    estimatedBytes: preBudget.estimatedGifBytes,
  });

  // 2c. Re-verify memory budget based on actual resolved storage mode
  const streamingToDisk = storageWriter.mode !== "memory";
  const budget = estimateMemoryBudget({
    width,
    height,
    fps,
    duration,
    thresholdMegabytes: targetThreshold,
    streamingToDisk,
  });

  if (!budget.isSafe) {
    await storageWriter.abort();
    throw new Error(
      budget.reason ?? "Memory budget exceeded for the requested dimensions and duration.",
    );
  }

  // 3. Prepare Canvas for Frame Extraction
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    await storageWriter.abort();
    throw new Error(
      "Failed to allocate 2D canvas context for frame extraction. Your device or browser may be low on memory.",
    );
  }

  const totalFrames = budget.totalFrames;
  const delayMs = Math.round(1000 / fps);
  const batchSize = computeAdaptiveBatchSize(width, height, targetThreshold);

  // 4. Initialize Background Web Worker
  const worker = workerFactory();

  return new Promise((resolve, reject) => {
    let settled = false;
    let ackedFrames = 0;
    let batchWaiters: Array<() => void> = [];
    let writeQueue: Promise<void> = Promise.resolve();

    const notifyBatchWaiters = () => {
      if (batchWaiters.length > 0) {
        const waiters = batchWaiters;
        batchWaiters = [];
        for (const wake of waiters) wake();
      }
    };

    const waitForBatchSlot = () =>
      new Promise<void>((res) => {
        batchWaiters.push(res);
      });

    const cleanup = (abortStorage = false) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", handleAbort);
      notifyBatchWaiters();
      worker.terminate();
      canvas.width = 0;
      canvas.height = 0;
      if (abortStorage) {
        void storageWriter.abort();
      }
    };

    const handleAbort = () => {
      try {
        worker.postMessage({ type: "ABORT" });
      } catch {
        // Worker may already be terminating
      }
      cleanup(true);
      reject(new DOMException("Encoding aborted by user", "AbortError"));
    };

    signal?.addEventListener("abort", handleAbort);

    // Initial progress notification: Preparing video
    onProgress?.({
      percent: 0,
      currentFrame: 0,
      totalFrames,
      stage: "preparing",
      statusText: "Queuing up your clip...",
    });

    worker.onmessage = (e: MessageEvent<WorkerOutMessage>) => {
      const msg = e.data;
      if (!msg || settled) return;

      switch (msg.type) {
        case "CHUNK": {
          const chunkBuf = msg.chunkBuffer;
          writeQueue = writeQueue
            .then(() => storageWriter.writeChunk(chunkBuf))
            .then(() => {
              notifyBatchWaiters();
            })
            .catch((writeErr) => {
              cleanup(true);
              reject(
                writeErr instanceof Error
                  ? writeErr
                  : new Error("Failed writing GIF chunk to storage."),
              );
            });
          break;
        }

        case "PROGRESS": {
          ackedFrames = Math.max(ackedFrames, msg.currentFrame);
          notifyBatchWaiters();

          // Scale worker frame progress across 35% to 90%
          const fraction =
            msg.totalFrames > 0 ? msg.currentFrame / msg.totalFrames : 0;
          const mappedPercent = Math.min(
            90,
            Math.max(35, Math.round(35 + fraction * 55)),
          );

          onProgress?.({
            percent: mappedPercent,
            currentFrame: msg.currentFrame,
            totalFrames: msg.totalFrames,
            stage: "encoding",
            statusText:
              mappedPercent < 65
                ? "Crafting crisp motion..."
                : "Bringing your GIF to life...",
          });
          break;
        }

        case "SUCCESS": {
          writeQueue
            .then(async () => {
              if (settled) return;
              // Backward-compatible path for non-streaming/mock workers returning gifBuffer on SUCCESS
              if (!msg.streamed && msg.gifBuffer && msg.gifBuffer.byteLength > 0) {
                await storageWriter.writeChunk(msg.gifBuffer);
              }
              const blob = await storageWriter.finalize();
              const sizeBytes = blob.size > 0 ? blob.size : msg.byteLength;
              const url = URL.createObjectURL(blob);
              const sanitizedName = filename.replace(/\.[^.]+$/, "") + ".gif";

              onProgress?.({
                percent: 100,
                currentFrame: msg.totalFrames,
                totalFrames: msg.totalFrames,
                stage: "complete",
                statusText: "Your GIF is ready to download!",
              });

              cleanup(false);
              resolve({
                blob,
                url,
                filename: sanitizedName,
                sizeBytes,
                storageMode: storageWriter.mode,
              });
            })
            .catch((finalErr) => {
              cleanup(true);
              reject(
                finalErr instanceof Error
                  ? finalErr
                  : new Error("Failed finalizing GIF output."),
              );
            });
          break;
        }

        case "ERROR": {
          cleanup(true);
          reject(new Error(msg.error));
          break;
        }

        case "ABORTED": {
          cleanup(true);
          reject(new DOMException("Encoding aborted by user", "AbortError"));
          break;
        }
      }
    };

    worker.onerror = (err) => {
      cleanup(true);
      reject(new Error(`Worker execution error: ${err.message}`));
    };

    // 5. Send INIT to Worker (enable streaming chunk output + encoder stream reset)
    worker.postMessage({
      type: "INIT",
      options: {
        width,
        height,
        colors,
        totalFrames,
        streaming: true,
      },
    });

    // 6. Adaptive Bounded-Batch Frame Extraction & Backpressure Loop
    (async () => {
      try {
        try {
          if (typeof video.pause === "function") {
            video.pause();
          }
        } catch {
          // Safe fallback for test environments
        }

        for (let i = 0; i < totalFrames; i++) {
          if (signal?.aborted || settled) {
            return;
          }

          // Backpressure: pause extraction whenever in-flight frames reach the adaptive batch limit
          while (!settled && !signal?.aborted && i - ackedFrames >= batchSize) {
            await waitForBatchSlot();
          }
          if (signal?.aborted || settled) {
            return;
          }

          if (i === 0) {
            await yieldBatch();
            if (signal?.aborted || settled) return;
            onProgress?.({
              percent: 20,
              currentFrame: 0,
              totalFrames,
              stage: "extracting",
              statusText: "Capturing the best frames...",
            });
            await yieldBatch();
            if (signal?.aborted || settled) return;
          }

          // Clamp target time for Variable Frame Rate (VFR) videos to not overshoot video bounds
          const maxTime =
            video.duration && video.duration > 0
              ? Math.min(endTime, video.duration)
              : endTime;
          const targetTime = Math.min(startTime + i / fps, maxTime);
          await seekFn(video, targetTime);

          ctx.drawImage(video, 0, 0, width, height);
          let imageData: ImageData | null;
          try {
            imageData = ctx.getImageData(0, 0, width, height);
          } catch {
            throw new Error(
              "Memory allocation failed during frame extraction. Please lower resolution width or clip duration.",
            );
          }

          // Zero-copy transfer: transfer the underlying ArrayBuffer
          const buffer = imageData.data.buffer;
          imageData = null;

          worker.postMessage(
            {
              type: "ADD_FRAME",
              frameIndex: i,
              totalFrames,
              width,
              height,
              rgbaBuffer: buffer,
              delayMs,
            },
            [buffer],
          );

          // Yield once at batch boundaries so UI & storage tasks flush cleanly
          if ((i + 1) % batchSize === 0) {
            await yieldBatch();
          }
        }

        // 7. All frames dispatched — request FINISH
        if (!settled && !signal?.aborted) {
          onProgress?.({
            percent: 95,
            currentFrame: totalFrames,
            totalFrames,
            stage: "finalizing",
            statusText: "Rendering the final reel...",
          });
          await yieldBatch();
          if (!settled && !signal?.aborted) {
            worker.postMessage({ type: "FINISH" });
          }
        }
      } catch (err) {
        cleanup(true);
        reject(err);
      }
    })();
  });
}
