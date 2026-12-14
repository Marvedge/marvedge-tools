import { describe, expect, it } from "vitest";
import {
  MAX_COMPRESSION_PASSES,
  MIN_OUTPUT_HEIGHT,
  isWithinTarget,
  nextCompressionPass,
  pickBestAttempt,
  pickStartHeight,
  planTargetBitrates,
} from "@/lib/video-core/compress-to-target";

const KB = 1024;

describe("Video Compressor target-size planning (B0004)", () => {
  it("gives the whole budget to video when the file has no audio", () => {
    // 197.7 KB sample clip, 5 s, no audio, Balanced (50%)
    const target = 0.5 * 202_447;
    const { videoBitrate, audioBitrate } = planTargetBitrates({ targetBytes: target, durationSec: 5, hasAudio: false });
    expect(audioBitrate).toBe(0);
    const plannedBytes = (videoBitrate * 5) / 8;
    expect(plannedBytes).toBeLessThanOrEqual(target);
    expect(plannedBytes).toBeGreaterThan(target * 0.95);
  });

  it("reserves a small audio share when the file has audio", () => {
    const target = 7.83 * KB * KB;
    const { videoBitrate, audioBitrate } = planTargetBitrates({ targetBytes: target, durationSec: 14.2, hasAudio: true });
    expect(audioBitrate).toBeGreaterThanOrEqual(24_000);
    expect(audioBitrate).toBeLessThanOrEqual(96_000);
    expect(((videoBitrate + audioBitrate) * 14.2) / 8).toBeLessThanOrEqual(target);
  });

  it("keeps the chosen resolution when the bitrate is high enough and lowers it when it is not", () => {
    expect(pickStartHeight(4_000_000, 1920, 1080, 720)).toBe(720);
    const low = pickStartHeight(80_000, 640, 360, 720);
    expect(low).toBeLessThan(360);
    expect(low).toBeGreaterThanOrEqual(MIN_OUTPUT_HEIGHT);
    expect(low % 2).toBe(0);
  });

  it("never upscales above the source height", () => {
    expect(pickStartHeight(10_000_000, 640, 360, 1080)).toBe(360);
  });

  it("stops when the result is within 90 to 100% of the target", () => {
    expect(isWithinTarget(95, 100)).toBe(true);
    expect(isWithinTarget(101, 100)).toBe(false);
    expect(isWithinTarget(80, 100)).toBe(false);
    expect(nextCompressionPass([{ videoBitrate: 100_000, height: 720, bytes: 96 }], 100)).toBeNull();
  });

  it("raises the bitrate after an undershoot and lowers it after an overshoot", () => {
    const up = nextCompressionPass([{ videoBitrate: 100_000, height: 720, bytes: 50 }], 100)!;
    expect(up.videoBitrate).toBeGreaterThan(100_000);
    const down = nextCompressionPass([{ videoBitrate: 100_000, height: 720, bytes: 150 }], 100)!;
    expect(down.videoBitrate).toBeLessThan(100_000);
    expect(down.height).toBe(720);
  });

  it("lowers the resolution when a lower bitrate no longer shrinks the file", () => {
    const next = nextCompressionPass(
      [
        { videoBitrate: 100_000, height: 360, bytes: 128 },
        { videoBitrate: 75_000, height: 360, bytes: 127 },
      ],
      100,
    )!;
    expect(next.height).toBeLessThan(360);
  });

  it("gives up after the maximum number of passes", () => {
    const attempts = Array.from({ length: MAX_COMPRESSION_PASSES }, (_, i) => ({
      videoBitrate: 100_000 - i,
      height: 360,
      bytes: 200,
    }));
    expect(nextCompressionPass(attempts, 100)).toBeNull();
  });

  it("returns the closest attempt under the target, or the smallest if none fit", () => {
    const fits = pickBestAttempt(
      [
        { videoBitrate: 1, height: 1, bytes: 120 },
        { videoBitrate: 2, height: 1, bytes: 85 },
        { videoBitrate: 3, height: 1, bytes: 97 },
      ],
      100,
    );
    expect(fits?.bytes).toBe(97);
    const none = pickBestAttempt(
      [
        { videoBitrate: 1, height: 1, bytes: 130 },
        { videoBitrate: 2, height: 1, bytes: 110 },
      ],
      100,
    );
    expect(none?.bytes).toBe(110);
  });
});
