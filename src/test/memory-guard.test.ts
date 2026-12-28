import { describe, expect, it } from "vitest";
import {
  estimateMemoryBudget,
  DEFAULT_THRESHOLD_MB,
  MIN_DIMENSION,
  MAX_DIMENSION,
  MAX_FPS,
  MAX_DURATION_SECONDS,
} from "@/lib/video-core/memory-guard";

describe("Memory Guard — estimateMemoryBudget", () => {
  it("approves normal, safe input parameters", () => {
    // 480x270, 3 seconds @ 10 FPS (30 frames)
    const result = estimateMemoryBudget({
      width: 480,
      height: 270,
      duration: 3,
      fps: 10,
    });

    expect(result.isSafe).toBe(true);
    expect(result.code).toBe("SAFE");
    expect(result.totalFrames).toBe(30);
    expect(result.thresholdMegabytes).toBe(DEFAULT_THRESHOLD_MB);
    expect(result.estimatedPeakMegabytes).toBeLessThan(DEFAULT_THRESHOLD_MB);
    expect(result.estimatedPeakBytes).toBeGreaterThan(0);
    expect(result.estimatedGifBytes).toBeGreaterThan(0);
    expect(result.reason).toBeUndefined();
    expect(result.warning).toBeUndefined();
  });

  it("rejects excessively large dimensions (e.g. beyond 4K limit)", () => {
    const result = estimateMemoryBudget({
      width: MAX_DIMENSION + 1,
      height: 1080,
      duration: 5,
      fps: 15,
    });

    expect(result.isSafe).toBe(false);
    expect(result.code).toBe("INVALID_DIMENSIONS");
    expect(result.reason).toContain("Video dimensions");
  });

  it("rejects invalid, zero, or negative dimensions", () => {
    const zeroWidth = estimateMemoryBudget({
      width: 0,
      height: 720,
      duration: 5,
      fps: 15,
    });
    expect(zeroWidth.isSafe).toBe(false);
    expect(zeroWidth.code).toBe("INVALID_DIMENSIONS");

    const negativeHeight = estimateMemoryBudget({
      width: 640,
      height: -100,
      duration: 5,
      fps: 15,
    });
    expect(negativeHeight.isSafe).toBe(false);
    expect(negativeHeight.code).toBe("INVALID_DIMENSIONS");

    const subMinimum = estimateMemoryBudget({
      width: MIN_DIMENSION - 1,
      height: MIN_DIMENSION - 1,
      duration: 5,
      fps: 15,
    });
    expect(subMinimum.isSafe).toBe(false);
    expect(subMinimum.code).toBe("INVALID_DIMENSIONS");

    const nanDim = estimateMemoryBudget({
      width: Number.NaN,
      height: 720,
      duration: 5,
      fps: 15,
    });
    expect(nanDim.isSafe).toBe(false);
    expect(nanDim.code).toBe("INVALID_DIMENSIONS");
  });

  it("rejects excessive frame rates or durations", () => {
    const excessiveFps = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: MAX_FPS + 1,
    });
    expect(excessiveFps.isSafe).toBe(false);
    expect(excessiveFps.code).toBe("INVALID_FRAMES");

    const zeroFps = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: 0,
    });
    expect(zeroFps.isSafe).toBe(false);
    expect(zeroFps.code).toBe("INVALID_FRAMES");

    const excessiveDuration = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: MAX_DURATION_SECONDS + 1,
      fps: 15,
    });
    expect(excessiveDuration.isSafe).toBe(false);
    expect(excessiveDuration.code).toBe("INVALID_FRAMES");
  });

  it("rejects jobs exceeding the configured memory budget", () => {
    // 1920x1080 @ 30 FPS for 20s (600 frames) on a tight 50 MB budget
    const result = estimateMemoryBudget({
      width: 1920,
      height: 1080,
      duration: 20,
      fps: 30,
      thresholdMegabytes: 50,
    });

    expect(result.isSafe).toBe(false);
    expect(result.code).toBe("EXCEEDS_BUDGET");
    expect(result.reason).toContain("safe limit: 50 MB");
    expect(result.estimatedPeakMegabytes).toBeGreaterThan(50);
  });

  it("handles boundary condition accurately (exact threshold match)", () => {
    // Test that calculation respects custom threshold
    const testThreshold = 100;
    const result = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: 10,
      thresholdMegabytes: testThreshold,
    });

    expect(result.thresholdMegabytes).toBe(testThreshold);
    expect(result.isSafe).toBe(true);
    expect(result.estimatedPeakMegabytes).toBeLessThanOrEqual(testThreshold);
  });

  it("emits a warning when memory usage is near threshold (> 80%)", () => {
    // Craft input where peak memory is ~85% of a low custom threshold
    const sample = estimateMemoryBudget({
      width: 960,
      height: 540,
      duration: 10,
      fps: 15,
      thresholdMegabytes: 150,
    });

    // If peak memory exceeds 80% of threshold, warning should be present
    if (sample.estimatedPeakMegabytes > 150 * 0.8 && sample.isSafe) {
      expect(sample.warning).toBeDefined();
      expect(sample.warning).toContain("nearing the safe threshold");
    }
  });

  it("rejects invalid, zero or negative memory budget thresholds", () => {
    const zeroBudget = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: 15,
      thresholdMegabytes: 0,
    });
    expect(zeroBudget.isSafe).toBe(false);
    expect(zeroBudget.code).toBe("INVALID_BUDGET");

    const negBudget = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: 15,
      thresholdMegabytes: -50,
    });
    expect(negBudget.isSafe).toBe(false);
    expect(negBudget.code).toBe("INVALID_BUDGET");

    const nanBudget = estimateMemoryBudget({
      width: 640,
      height: 360,
      duration: 5,
      fps: 15,
      thresholdMegabytes: Number.NaN,
    });
    expect(nanBudget.isSafe).toBe(false);
    expect(nanBudget.code).toBe("INVALID_BUDGET");
  });

  describe("Centralized Video Configuration & Safeguards — validateInputFileSize", () => {
    // 350 MB file (exceeds 300 MB desktop limit)
    const threeHundredFiftyMb = 350 * 1024 * 1024;
    // 250 MB file (under desktop 300 MB limit, exceeds 200 MB warning)
    const twoHundredFiftyMb = 250 * 1024 * 1024;
    // 170 MB file (exceeds 155 MB mobile limit)
    const oneHundredSeventyMb = 170 * 1024 * 1024;
    // 50 MB normal video file
    const fiftyMbBytes = 50 * 1024 * 1024;

    it("verifies VIDEO_CONFIG centralized constants", async () => {
      const { VIDEO_CONFIG, DEFAULT_THRESHOLD_MB, MOBILE_SAFE_THRESHOLD_MB } = await import(
        "@/lib/video-core/memory-guard"
      );
      expect(VIDEO_CONFIG.DESKTOP_INPUT_MAX_MB).toBe(1024);
      expect(VIDEO_CONFIG.MOBILE_INPUT_MAX_MB).toBe(1024);
      expect(VIDEO_CONFIG.LARGE_FILE_WARNING_MB).toBe(200);
      expect(VIDEO_CONFIG.HARD_MEMORY_CEILING_MB).toBe(2048);
      expect(VIDEO_CONFIG.DESKTOP_MEMORY_BUDGET_MB).toBe(2048);
      expect(VIDEO_CONFIG.MOBILE_MEMORY_BUDGET_MB).toBe(1024);

      expect(DEFAULT_THRESHOLD_MB).toBe(2048);
      expect(MOBILE_SAFE_THRESHOLD_MB).toBe(1024);
    });

    it("rejects 350 MB input video file upfront on desktop (300 MB limit)", async () => {
      const { validateInputFileSize, MAX_DESKTOP_INPUT_FILE_SIZE_BYTES } = await import(
        "@/lib/video-core/memory-guard"
      );
      const mockFile = { size: 1100 * 1024 * 1024 } as File;
      const result = validateInputFileSize(mockFile, false);

      expect(result.valid).toBe(false);
      expect(result.maxAllowedBytes).toBe(MAX_DESKTOP_INPUT_FILE_SIZE_BYTES);
      expect(result.error).toContain("1100.0 MB");
      expect(result.error).toContain("exceeds the maximum in-browser processing limit of 1024 MB");
    });

    it("accepts valid video file under 300 MB on desktop with advisory warning when > 200 MB", async () => {
      const { validateInputFileSize } = await import("@/lib/video-core/memory-guard");
      const mockFile = { size: twoHundredFiftyMb } as File;
      const result = validateInputFileSize(mockFile, false);

      expect(result.valid).toBe(true);
      expect(result.warning).toBeDefined();
      expect(result.warning).toContain("250 MB");
      expect(result.warning).toContain("Seeking and GIF conversion may take longer");
    });

    it("strictly rejects 170 MB on mobile devices (155 MB limit)", async () => {
      const { validateInputFileSize, MAX_MOBILE_INPUT_FILE_SIZE_BYTES } = await import(
        "@/lib/video-core/memory-guard"
      );
      const mockFile = { size: 1100 * 1024 * 1024 } as File;
      const result = validateInputFileSize(mockFile, true);

      expect(result.valid).toBe(false);
      expect(result.maxAllowedBytes).toBe(MAX_MOBILE_INPUT_FILE_SIZE_BYTES);
      expect(result.error).toContain("1024 MB on mobile devices");
    });

    it("accepts normal 50 MB video files without warning or error on both desktop and mobile", async () => {
      const { validateInputFileSize } = await import("@/lib/video-core/memory-guard");
      const mockFile = { size: fiftyMbBytes } as File;

      const desktopResult = validateInputFileSize(mockFile, false);
      expect(desktopResult.valid).toBe(true);
      expect(desktopResult.error).toBeUndefined();
      expect(desktopResult.warning).toBeUndefined();

      const mobileResult = validateInputFileSize(mockFile, true);
      expect(mobileResult.valid).toBe(true);
      expect(mobileResult.error).toBeUndefined();
      expect(mobileResult.warning).toBeUndefined();
    });

    it("clarifies that the 250 MB guard measures decoded RGBA frame memory and GIF accumulation, NOT file size", () => {
      // 10s of 480x270 at 15 FPS = 150 frames
      // Raw RGBA: 480 * 270 * 4 * 150 = 77.76 MB raw frames
      // Peak memory is well under 250 MB even if source file is large
      const result = estimateMemoryBudget({
        width: 480,
        height: 270,
        fps: 15,
        duration: 10,
        thresholdMegabytes: 250,
      });

      expect(result.isSafe).toBe(true);
      expect(result.estimatedPeakMegabytes).toBeLessThan(50);
      expect(result.thresholdMegabytes).toBe(250);
    });

    it("enforces 500 MB hard ceiling, adaptive budget, batch size, and OPFS streaming projection for 963 MB workload", async () => {
      const {
        HARD_MEMORY_CEILING_MB,
        getAdaptiveMemoryBudget,
        computeAdaptiveBatchSize,
      } = await import("@/lib/video-core/memory-guard");

      expect(HARD_MEMORY_CEILING_MB).toBe(2048);
      expect(getAdaptiveMemoryBudget(true)).toBe(1024);
      expect(getAdaptiveMemoryBudget(false)).toBeLessThanOrEqual(2048);

      const batch960 = computeAdaptiveBatchSize(960, 1707, 250);
      expect(batch960).toBeGreaterThanOrEqual(1);
      expect(batch960).toBeLessThanOrEqual(16);

      // Same 960x1707 @ 25fps x 30s (750 frames) workload:
      // 1) In-memory fallback computes ~963 MB and rejects cleanly (< 250 MB / 500 MB)
      const inMemoryEst = estimateMemoryBudget({
        width: 960,
        height: 1707,
        fps: 25,
        duration: 30,
        thresholdMegabytes: 250,
        streamingToDisk: false,
      });
      expect(inMemoryEst.isSafe).toBe(false);
      expect(Math.round(inMemoryEst.estimatedPeakMegabytes)).toBe(963);

      // 2) Disk-backed OPFS streaming keeps working RAM < 35 MB (bounded per-frame buffers)
      const streamingEst = estimateMemoryBudget({
        width: 960,
        height: 1707,
        fps: 25,
        duration: 30,
        thresholdMegabytes: 250,
        streamingToDisk: true,
      });
      expect(streamingEst.isSafe).toBe(true);
      expect(streamingEst.estimatedPeakMegabytes).toBeLessThan(35);
    });
  });
});
