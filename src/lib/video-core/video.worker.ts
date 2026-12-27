/**
 * Marvedge Micro-SaaS — Shared Video Core Web Worker
 *
 * Runs off the main UI thread. Handles color palette quantization,
 * palette indexing, and GIF frame encoding via `gifenc`.
 * Emits progress messages after each frame is written.
 */

import { GIFEncoder, quantize, applyPalette } from "./gifenc";

import type { WorkerInMessage, WorkerOutMessage } from "./types";

type StreamableEncoder = ReturnType<typeof GIFEncoder> & {
  stream?: { reset: () => void };
};

// State held inside the worker instance
let encoder: StreamableEncoder | null = null;
let currentWidth = 0;
let currentHeight = 0;
let currentColorDepth = 128;
let framesProcessed = 0;
let isAborted = false;
let isStreaming = false;
let totalStreamedBytes = 0;
let cachedPalette: number[][] | null = null;
let prevSample: Uint8Array | null = null;
const PALETTE_REUSE_INTERVAL = 6;
const SCENE_CHANGE_THRESHOLD = 28;

function hasSceneChanged(rgba: Uint8ClampedArray): boolean {
  const len = rgba.length;
  if (len === 0) return false;
  const step = Math.max(4, Math.floor(len / 256) & ~3);
  const sampleLen = Math.ceil(len / step);
  if (!prevSample || prevSample.length !== sampleLen) {
    prevSample = new Uint8Array(sampleLen);
    for (let i = 0, j = 0; i < len; i += step, j++) {
      prevSample[j] = rgba[i];
    }
    return true;
  }
  let diffSum = 0;
  for (let i = 0, j = 0; i < len; i += step, j++) {
    diffSum += Math.abs(rgba[i] - prevSample[j]);
    prevSample[j] = rgba[i];
  }
  return diffSum / sampleLen > SCENE_CHANGE_THRESHOLD;
}

function post(msg: WorkerOutMessage, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    (self.postMessage as (message: unknown, transfer: Transferable[]) => void)(msg, transfer);
  } else {
    (self.postMessage as (message: unknown) => void)(msg);
  }
}

self.onmessage = (e: MessageEvent<WorkerInMessage>) => {
  const msg = e.data;

  if (!msg || typeof msg !== "object") return;

  switch (msg.type) {
    case "INIT": {
      isAborted = false;
      framesProcessed = 0;
      totalStreamedBytes = 0;
      cachedPalette = null;
      prevSample = null;
      currentWidth = msg.options.width;
      currentHeight = msg.options.height;
      currentColorDepth = msg.options.colors;
      isStreaming = Boolean(msg.options.streaming);

      try {
        encoder = GIFEncoder();
      } catch (err) {
        post({
          type: "ERROR",
          error: `Failed to initialize GIF encoder: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      break;
    }

    case "ADD_FRAME": {
      if (isAborted) return;

      if (!encoder) {
        post({
          type: "ERROR",
          error: "Encoder has not been initialized. Send INIT message before frames.",
        });
        return;
      }

      try {
        const { frameIndex, totalFrames, width, height, rgbaBuffer, delayMs } = msg;

        if (currentWidth > 0 && (width !== currentWidth || height !== currentHeight)) {
          post({
            type: "ERROR",
            error: `Frame dimension mismatch: expected ${currentWidth}x${currentHeight}, got ${width}x${height}`,
          });
          return;
        }

        // Wrap the transferred buffer into a typed array
        const rgbaClamped = new Uint8ClampedArray(rgbaBuffer);

        // 1. Quantize 32-bit RGBA to optimal color palette (refresh on scene change or every 6 frames)
        if (!cachedPalette || frameIndex % PALETTE_REUSE_INTERVAL === 0 || hasSceneChanged(rgbaClamped)) {
          cachedPalette = quantize(rgbaClamped, currentColorDepth);
        }
        const palette = cachedPalette;

        // 2. Map pixel colors to palette indices
        const index = applyPalette(rgbaClamped, palette);

        // 3. Write frame into GIF byte stream
        encoder.writeFrame(index, width, height, {
          palette,
          delay: delayMs,
        });

        framesProcessed++;

        // In streaming mode, drain the frame's encoded bytes immediately, transfer zero-copy
        // to storage, and reset the encoder stream cursor so worker RAM stays O(1).
        if (isStreaming) {
          const chunk = encoder.bytes();
          if (chunk.byteLength > 0) {
            const chunkBuffer = new ArrayBuffer(chunk.byteLength);
            new Uint8Array(chunkBuffer).set(chunk);
            totalStreamedBytes += chunk.byteLength;
            post(
              {
                type: "CHUNK",
                chunkBuffer,
                frameIndex,
                totalFrames,
              },
              [chunkBuffer],
            );
          }
          encoder.stream?.reset();
        }

        const percent = Math.min(100, Math.round((framesProcessed / totalFrames) * 100));

        post({
          type: "PROGRESS",
          percent,
          currentFrame: frameIndex + 1,
          totalFrames,
        });
      } catch (err) {
        post({
          type: "ERROR",
          error: `Frame encoding error: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      break;
    }

    case "FINISH": {
      if (isAborted) return;

      if (!encoder) {
        post({
          type: "ERROR",
          error: "Encoder is not initialized.",
        });
        return;
      }

      try {
        encoder.finish();
        if (isStreaming) {
          const tail = encoder.bytes();
          if (tail.byteLength > 0) {
            const tailBuffer = new ArrayBuffer(tail.byteLength);
            new Uint8Array(tailBuffer).set(tail);
            totalStreamedBytes += tail.byteLength;
            post(
              {
                type: "CHUNK",
                chunkBuffer: tailBuffer,
                frameIndex: framesProcessed,
                totalFrames: framesProcessed,
              },
              [tailBuffer],
            );
          }
          encoder.stream?.reset();
          const emptyBuffer = new ArrayBuffer(0);
          post(
            {
              type: "SUCCESS",
              gifBuffer: emptyBuffer,
              totalFrames: framesProcessed,
              byteLength: totalStreamedBytes,
              streamed: true,
            },
            [emptyBuffer],
          );
        } else {
          const bytes = encoder.bytes();
          const byteLength = bytes.byteLength;

          // Extract transferable ArrayBuffer slice
          const copyBuffer = new ArrayBuffer(byteLength);
          new Uint8Array(copyBuffer).set(bytes);

          post(
            {
              type: "SUCCESS",
              gifBuffer: copyBuffer,
              totalFrames: framesProcessed,
              byteLength,
            },
            [copyBuffer],
          );
        }

        encoder = null;
      } catch (err) {
        post({
          type: "ERROR",
          error: `Failed to finalize GIF output: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      break;
    }

    case "ABORT": {
      isAborted = true;
      encoder = null;
      framesProcessed = 0;
      post({ type: "ABORTED" });
      break;
    }
  }
};
