/**
 * Target-size video compression (B0004).
 *
 * MediaRecorder treats `videoBitsPerSecond` as a loose hint, so the output size depended on the
 * content rather than on the chosen preset (a 50% preset gave 4% on a screen recording). This
 * module encodes with WebCodecs through Mediabunny instead: VP9 in constant-bitrate mode lands
 * close to the requested bitrate, and a short correction loop re-encodes when the result misses
 * the target. Encoding runs faster than real time and does not need the tab to play the video.
 *
 * The planning helpers are pure so they can be unit tested without a browser.
 */

export type CompressionContainer = "webm" | "mp4";

export interface CompressionAttempt {
  videoBitrate: number;
  height: number;
  bytes: number;
}

export interface CompressionPlanInput {
  targetBytes: number;
  durationSec: number;
  hasAudio: boolean;
}

/** Container overhead and the size of the first key frame, reserved from the budget. */
const CONTAINER_OVERHEAD = 0.02;
/** Below this many bits per pixel per frame the encoder cannot go lower, so the frame is shrunk. */
export const MIN_BITS_PER_PIXEL = 0.02;
export const MIN_OUTPUT_HEIGHT = 144;
export const MIN_VIDEO_BITRATE = 20_000;
/** A result between these fractions of the target is accepted. */
export const TARGET_TOLERANCE_LOW = 0.9;
export const TARGET_TOLERANCE_HIGH = 1.0;
export const MAX_COMPRESSION_PASSES = 4;
const ASSUMED_FPS = 30;

/** Split the byte budget into video and audio bitrates. Audio only gets a share if the file has audio. */
export function planTargetBitrates({ targetBytes, durationSec, hasAudio }: CompressionPlanInput) {
  if (targetBytes <= 0 || durationSec <= 0) return { videoBitrate: 0, audioBitrate: 0 };
  const totalBitrate = (targetBytes * 8 * (1 - CONTAINER_OVERHEAD)) / durationSec;
  const audioBitrate = hasAudio
    ? Math.round(Math.min(96_000, Math.max(24_000, totalBitrate * 0.1)))
    : 0;
  const videoBitrate = Math.max(MIN_VIDEO_BITRATE, Math.floor(totalBitrate - audioBitrate));
  return { videoBitrate, audioBitrate };
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Highest even output height not above maxHeight whose bits per pixel stays above the floor. */
export function pickStartHeight(
  videoBitrate: number,
  sourceWidth: number,
  sourceHeight: number,
  maxHeight: number,
): number {
  if (sourceWidth <= 0 || sourceHeight <= 0) return even(maxHeight);
  const aspect = sourceWidth / sourceHeight;
  let height = even(Math.min(maxHeight, sourceHeight));
  const bpp = (h: number) => videoBitrate / (h * aspect * h * ASSUMED_FPS);
  while (height > MIN_OUTPUT_HEIGHT && bpp(height) < MIN_BITS_PER_PIXEL) {
    height = even(height * 0.75);
  }
  return Math.max(height, Math.min(MIN_OUTPUT_HEIGHT, even(sourceHeight)));
}

export function isWithinTarget(bytes: number, targetBytes: number): boolean {
  const ratio = bytes / targetBytes;
  return ratio >= TARGET_TOLERANCE_LOW && ratio <= TARGET_TOLERANCE_HIGH;
}

/**
 * Decide the next pass from the attempts so far, or null when done.
 * Too big: lower the bitrate. If lowering the bitrate no longer helps (the encoder is at its
 * floor), shrink the frame. Too small: raise the bitrate.
 */
export function nextCompressionPass(
  attempts: CompressionAttempt[],
  targetBytes: number,
): { videoBitrate: number; height: number } | null {
  const last = attempts[attempts.length - 1];
  if (!last || attempts.length >= MAX_COMPRESSION_PASSES) return null;
  if (isWithinTarget(last.bytes, targetBytes)) return null;
  const ratio = last.bytes / targetBytes;
  const prev = attempts[attempts.length - 2];
  const bitrateStopped =
    ratio > 1 && prev !== undefined && prev.height === last.height && ratio > (prev.bytes / targetBytes) * 0.95;
  if (bitrateStopped && last.height > MIN_OUTPUT_HEIGHT) {
    return { videoBitrate: last.videoBitrate, height: even(last.height * 0.75) };
  }
  return {
    videoBitrate: Math.max(MIN_VIDEO_BITRATE, Math.floor((last.videoBitrate / ratio) * 0.97)),
    height: last.height,
  };
}

/** Best attempt: the closest one that fits the target, else the smallest one. */
export function pickBestAttempt<T extends CompressionAttempt>(attempts: T[], targetBytes: number): T | null {
  if (!attempts.length) return null;
  const fitting = attempts.filter((a) => a.bytes <= targetBytes);
  if (fitting.length) return fitting.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  return attempts.reduce((a, b) => (b.bytes < a.bytes ? b : a));
}

export interface CompressToTargetOptions {
  targetBytes: number;
  maxHeight: number;
  container: CompressionContainer;
  signal?: AbortSignal;
  onProgress?: (fraction: number, message: string) => void;
}

export interface CompressToTargetResult {
  blob: Blob;
  height: number;
  passes: number;
  hitTarget: boolean;
  videoBitrate: number;
  audioBitrate: number;
}

/** True when this browser can run the WebCodecs path for the given container. */
export async function canCompressToTarget(container: CompressionContainer): Promise<boolean> {
  if (typeof window === "undefined" || typeof VideoEncoder === "undefined") return false;
  try {
    const mb = await import("mediabunny");
    if (container === "mp4") {
      return (await mb.canEncodeVideo("avc")) && (await mb.canEncodeAudio("aac"));
    }
    return (await mb.canEncodeVideo("vp9")) && (await mb.canEncodeAudio("opus"));
  } catch {
    return false;
  }
}

export async function compressToTargetSize(
  file: Blob,
  { targetBytes, maxHeight, container, signal, onProgress }: CompressToTargetOptions,
): Promise<CompressToTargetResult> {
  const mb = await import("mediabunny");
  const probe = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const durationSec = await probe.computeDuration();
    const videoTrack = await probe.getPrimaryVideoTrack();
    const audioTrack = await probe.getPrimaryAudioTrack();
    if (!videoTrack) throw new Error("This file has no video track.");
    if (!(durationSec > 0)) throw new Error("Could not read the video duration.");

    const { videoBitrate, audioBitrate } = planTargetBitrates({
      targetBytes,
      durationSec,
      hasAudio: Boolean(audioTrack),
    });
    const videoCodec = container === "mp4" ? "avc" : "vp9";
    const audioCodec = container === "mp4" ? "aac" : "opus";

    const attempts: (CompressionAttempt & { blob: Blob })[] = [];
    let pass: { videoBitrate: number; height: number } | null = {
      videoBitrate,
      height: pickStartHeight(videoBitrate, videoTrack.displayWidth, videoTrack.displayHeight, maxHeight),
    };

    while (pass) {
      if (signal?.aborted) throw new DOMException("Compression cancelled", "AbortError");
      const passIndex = attempts.length;
      const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
      const target = new mb.BufferTarget();
      const output = new mb.Output({
        format: container === "mp4" ? new mb.Mp4OutputFormat({ fastStart: "in-memory" }) : new mb.WebMOutputFormat(),
        target,
      });
      const conversion = await mb.Conversion.init({
        input,
        output,
        video: {
          codec: videoCodec,
          height: pass.height,
          forceTranscode: true,
          quality: new mb.Quality({ bitrate: pass.videoBitrate, bitrateMode: "constant" }),
        },
        audio: audioTrack
          ? { codec: audioCodec, quality: new mb.Quality({ bitrate: audioBitrate }) }
          : { discard: true },
      });
      if (!conversion.isValid) {
        input.dispose();
        throw new Error("This browser cannot re-encode this video. Try another browser or format.");
      }
      conversion.onProgress = (progress) => {
        const overall = Math.min(0.99, (passIndex + progress) / (passIndex + 1.5));
        onProgress?.(
          overall,
          passIndex === 0 ? "Compressing your video..." : `Fine-tuning to hit the target size (pass ${passIndex + 1})...`,
        );
      };
      const onAbort = () => void conversion.cancel();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        await conversion.execute();
      } catch (e) {
        if (signal?.aborted) throw new DOMException("Compression cancelled", "AbortError");
        throw e;
      } finally {
        signal?.removeEventListener("abort", onAbort);
        input.dispose();
      }
      const buffer = target.buffer;
      if (!buffer || !buffer.byteLength) throw new Error("The compressed video is empty. Please try again.");
      const blob = new Blob([buffer], { type: container === "mp4" ? "video/mp4" : "video/webm" });
      attempts.push({ videoBitrate: pass.videoBitrate, height: pass.height, bytes: blob.size, blob });
      pass = nextCompressionPass(attempts, targetBytes);
    }

    const best = pickBestAttempt(attempts, targetBytes)!;
    return {
      blob: best.blob,
      height: best.height,
      passes: attempts.length,
      hitTarget: isWithinTarget(best.bytes, targetBytes),
      videoBitrate: best.videoBitrate,
      audioBitrate,
    };
  } finally {
    probe.dispose();
  }
}
