import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  formatEstimatedSize,
  estimateMp4ToGifSize,
  estimateGifCompressorSize,
  estimateAspectRatioVideoSize,
} from "@/lib/output-estimate";

describe("Calibrated Live Output Size Estimators", () => {
  describe("formatEstimatedSize", () => {
    it("formats bytes, KB, MB, and GB cleanly", () => {
      expect(formatEstimatedSize(512)).toBe("512 B");
      expect(formatEstimatedSize(256 * 1024)).toBe("256.0 KB");
      expect(formatEstimatedSize(3.9 * 1024 * 1024)).toBe("3.90 MB");
      expect(formatEstimatedSize(1.5 * 1024 * 1024 * 1024)).toBe("1.50 GB");
      expect(formatEstimatedSize(-1)).toBe("Unavailable");
    });
  });

  describe("estimateMp4ToGifSize", () => {
    it("returns unavailable when dimensions or duration range are missing/invalid", () => {
      expect(
        estimateMp4ToGifSize({
          startSec: 0,
          endSec: 5,
          sourceWidth: null,
          sourceHeight: null,
          targetWidth: 480,
          fps: 15,
          colors: 128,
        }).available,
      ).toBe(false);

      expect(
        estimateMp4ToGifSize({
          startSec: 5,
          endSec: 2,
          sourceWidth: 640,
          sourceHeight: 360,
          targetWidth: 480,
          fps: 15,
          colors: 128,
        }).available,
      ).toBe(false);
    });

    it("reacts to duration, width, fps, and palette color count calibrated near real gifenc output", () => {
      const base = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 5,
        sourceWidth: 1280,
        sourceHeight: 720,
        targetWidth: 480,
        fps: 15,
        colors: 128,
      });
      expect(base.available).toBe(true);
      expect(base.estimatedBytes).toBeGreaterThan(3 * 1024 * 1024);
      expect(base.estimatedBytes).toBeLessThan(4.5 * 1024 * 1024);

      const longer = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 10,
        sourceWidth: 1280,
        sourceHeight: 720,
        targetWidth: 480,
        fps: 15,
        colors: 128,
      });
      const wider = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 5,
        sourceWidth: 1280,
        sourceHeight: 720,
        targetWidth: 720,
        fps: 15,
        colors: 128,
      });
      const fewerColors = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 5,
        sourceWidth: 1280,
        sourceHeight: 720,
        targetWidth: 480,
        fps: 15,
        colors: 32,
      });
      const higherFps = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 5,
        sourceWidth: 1280,
        sourceHeight: 720,
        targetWidth: 480,
        fps: 25,
        colors: 128,
      });

      expect(longer.estimatedBytes!).toBeGreaterThan(base.estimatedBytes!);
      expect(wider.estimatedBytes!).toBeGreaterThan(base.estimatedBytes!);
      expect(higherFps.estimatedBytes!).toBeGreaterThan(base.estimatedBytes!);
      expect(fewerColors.estimatedBytes!).toBeLessThan(base.estimatedBytes!);

      // High-res 960x1707 @ 25fps x 30s calibration check (must not 3x overestimate at ~624 MB)
      const largeEst = estimateMp4ToGifSize({
        startSec: 0,
        endSec: 30,
        sourceWidth: 1080,
        sourceHeight: 1920,
        targetWidth: 960,
        fps: 25,
        colors: 128,
      });
      const largeMb = largeEst.estimatedBytes! / (1024 * 1024);
      expect(largeMb).toBeGreaterThan(150);
      expect(largeMb).toBeLessThan(260);
    });
  });

  describe("estimateGifCompressorSize", () => {
    it("returns unavailable when file size or dimensions are missing", () => {
      expect(
        estimateGifCompressorSize({
          originalBytes: null,
          sourceWidth: 480,
          sourceHeight: 270,
          scalePct: 75,
          skipFrames: 1,
          colors: 64,
        }).available,
      ).toBe(false);
    });

    it("applies calibrated non-linear scaling across scale%, frame skip, and colors", () => {
      const orig = 2 * 1024 * 1024;
      const mid = estimateGifCompressorSize({
        originalBytes: orig,
        sourceWidth: 480,
        sourceHeight: 270,
        scalePct: 75,
        skipFrames: 1,
        colors: 64,
      });
      expect(mid.available).toBe(true);
      // 75% scale is not assumed to equal 75% reduction (it is area/LZW calibrated)
      expect(mid.estimatedBytes!).toBeGreaterThan(orig * 0.45);
      expect(mid.estimatedBytes!).toBeLessThan(orig * 0.75);

      const skipped = estimateGifCompressorSize({
        originalBytes: orig,
        sourceWidth: 480,
        sourceHeight: 270,
        scalePct: 75,
        skipFrames: 2,
        colors: 64,
      });
      const lowColors = estimateGifCompressorSize({
        originalBytes: orig,
        sourceWidth: 480,
        sourceHeight: 270,
        scalePct: 75,
        skipFrames: 1,
        colors: 16,
      });

      expect(skipped.estimatedBytes!).toBeLessThan(mid.estimatedBytes!);
      expect(lowColors.estimatedBytes!).toBeLessThan(mid.estimatedBytes!);
    });
  });

  describe("estimateAspectRatioVideoSize", () => {
    it("reflects duration, target bitrate, aspect output dims, and fill style", () => {
      expect(
        estimateAspectRatioVideoSize({
          durationSec: 0,
          outWidth: 1080,
          outHeight: 1920,
          fillMode: "blur",
        }).available,
      ).toBe(false);

      const blurEst = estimateAspectRatioVideoSize({
        durationSec: 5,
        outWidth: 1080,
        outHeight: 1920,
        fillMode: "blur",
      });
      const padEst = estimateAspectRatioVideoSize({
        durationSec: 5,
        outWidth: 1080,
        outHeight: 1920,
        fillMode: "pad",
      });
      const gradientEst = estimateAspectRatioVideoSize({
        durationSec: 5,
        outWidth: 1080,
        outHeight: 1920,
        fillMode: "gradient",
      });
      const squareEst = estimateAspectRatioVideoSize({
        durationSec: 5,
        outWidth: 1080,
        outHeight: 1080,
        fillMode: "blur",
      });

      expect(blurEst.available).toBe(true);
      expect(padEst.estimatedBytes!).toBeLessThan(blurEst.estimatedBytes!);
      expect(gradientEst.estimatedBytes!).toBeGreaterThan(padEst.estimatedBytes!);
      expect(gradientEst.estimatedBytes!).toBeLessThan(blurEst.estimatedBytes!);
      expect(squareEst.estimatedBytes!).toBeLessThan(blurEst.estimatedBytes!);
    });
  });

  describe("Tool Scope & Exclusion Guards", () => {
    it("adds ProTip to the 4 video/GIF tools, EstimatedOutputSize ONLY to 3 tools, and leaves VideoCompressor & QrCodeGenerator excluded", () => {
      const readTool = (name: string) =>
        fs.readFileSync(path.resolve(process.cwd(), "src/components/tools", name), "utf8");

      const mp4 = readTool("Mp4ToGif.tsx");
      const gif = readTool("GifCompressor.tsx");
      const aspect = readTool("VideoAspectRatioChanger.tsx");
      const vc = readTool("VideoCompressor.tsx");
      const qr = readTool("QrCodeGenerator.tsx");

      expect(mp4).toContain("<ProTip");
      expect(gif).toContain("<ProTip");
      expect(aspect).toContain("<ProTip");
      expect(vc).not.toContain("<ProTip");
      expect(qr).not.toContain("ProTip");

      expect(mp4).toContain("<EstimatedOutputSize");
      expect(gif).toContain("<EstimatedOutputSize");
      expect(aspect).toContain("<EstimatedOutputSize");
      expect(vc).not.toContain("EstimatedOutputSize");
      expect(qr).not.toContain("EstimatedOutputSize");
    });
  });
});
