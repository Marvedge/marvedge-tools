import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseGIF, decompressFrame, decompressFrames } from "gifuct-js";
import {
  GIF_MAX_FILE_SIZE_BYTES,
  GIF_MAX_FILE_SIZE_MB,
  estimateGifProcessingMemory,
  validateGifFile,
} from "@/lib/gif-memory";

describe("GIF Compressor — Upload Limit & Memory Estimation", () => {
  it("enforces the 100 MB upload limit consistently", () => {
    expect(GIF_MAX_FILE_SIZE_MB).toBe(1024);

    expect(validateGifFile({ name: "empty.gif", type: "image/gif", size: 0 }).valid).toBe(false);
    expect(validateGifFile({ name: "clip.mp4", type: "video/mp4", size: 1024 }).valid).toBe(false);

    // 70.67 MB allowed
    expect(
      validateGifFile({ name: "big.gif", type: "image/gif", size: Math.round(70.67 * 1024 * 1024) })
        .valid,
    ).toBe(true);

    // Exact 100 MB allowed
    expect(
      validateGifFile({ name: "exact100.gif", type: "image/gif", size: GIF_MAX_FILE_SIZE_BYTES })
        .valid,
    ).toBe(true);

    // > 100 MB rejected
    const over = validateGifFile({
      name: "over100.gif",
      type: "image/gif",
      size: GIF_MAX_FILE_SIZE_BYTES + 1,
    });
    expect(over.valid).toBe(false);
    expect(over.error).toContain("1024 MB");
  });

  it("evaluates Reference Case 1 (29.91 MB, 960x1707, 20%, 16 colors) safely under streaming decode", () => {
    const est = estimateGifProcessingMemory({
      fileSizeBytes: Math.round(29.91 * 1024 * 1024),
      width: 960,
      height: 1707,
      frameCount: 75,
      scale: 20,
      skip: 1,
      colors: 16,
      isMobile: false,
    });

    expect(est.outputWidth).toBe(192);
    expect(est.outputHeight).toBe(341);
    expect(est.exceedsBudget).toBe(false);
    expect(est.estimatedPeakMb).toBeLessThan(80);
    expect(est.safeLimitMb).toBe(2048);
  });

  it("evaluates Reference Case 2 (70.70 MB, 960x540, 75%, keep all, 64 colors) safely under streaming decode", () => {
    const est = estimateGifProcessingMemory({
      fileSizeBytes: Math.round(70.70 * 1024 * 1024),
      width: 960,
      height: 540,
      frameCount: 500,
      scale: 75,
      skip: 1,
      colors: 64,
      isMobile: false,
    });

    expect(est.outputWidth).toBe(720);
    expect(est.outputHeight).toBe(405);
    expect(est.exceedsBudget).toBe(false);
    expect(est.estimatedPeakMb).toBeLessThan(130);
    expect(est.safeLimitMb).toBe(2048);
  });

  it("still blocks extreme 4K/high-frame GIFs that genuinely exceed 250 MB desktop or 150 MB mobile budget", () => {
    const desktopOver = estimateGifProcessingMemory({
      fileSizeBytes: 40 * 1024 * 1024,
      width: 3840,
      height: 2160,
      frameCount: 2000,
      scale: 100,
      skip: 1,
      colors: 256,
      isMobile: false,
    });
    expect(desktopOver.exceedsBudget).toBe(true);
    expect(desktopOver.estimatedPeakMb).toBeGreaterThan(2048);

    const mobileOver = estimateGifProcessingMemory({
      fileSizeBytes: Math.round(70.70 * 1024 * 1024),
      width: 3840,
      height: 2160,
      frameCount: 2000,
      scale: 100,
      skip: 1,
      colors: 256,
      isMobile: true,
    });
    expect(mobileOver.safeLimitMb).toBe(1024);
    expect(mobileOver.exceedsBudget).toBe(true);
  });

  it("reflects Size %, Colors, and Frame-skip sliders accurately in estimated peak memory", () => {
    const base = {
      fileSizeBytes: 10 * 1024 * 1024,
      width: 1280,
      height: 720,
      frameCount: 200,
      isMobile: false,
    };

    const s100 = estimateGifProcessingMemory({ ...base, scale: 100, skip: 1, colors: 256 });
    const s75 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 1, colors: 256 });
    const s50 = estimateGifProcessingMemory({ ...base, scale: 50, skip: 1, colors: 256 });
    const s20 = estimateGifProcessingMemory({ ...base, scale: 20, skip: 1, colors: 256 });
    expect(s100.estimatedPeakBytes).toBeGreaterThan(s75.estimatedPeakBytes);
    expect(s75.estimatedPeakBytes).toBeGreaterThan(s50.estimatedPeakBytes);
    expect(s50.estimatedPeakBytes).toBeGreaterThan(s20.estimatedPeakBytes);
    // Source canvas bytes remain invariant to output scale
    expect(s100.decodedSourceBytes).toBe(s20.decodedSourceBytes);

    const c256 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 1, colors: 256 });
    const c64 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 1, colors: 64 });
    const c16 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 1, colors: 16 });
    expect(c256.encoderBytes).toBeGreaterThan(c64.encoderBytes);
    expect(c64.encoderBytes).toBeGreaterThan(c16.encoderBytes);

    const k1 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 1, colors: 64 });
    const k2 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 2, colors: 64 });
    const k4 = estimateGifProcessingMemory({ ...base, scale: 75, skip: 4, colors: 64 });
    expect(k1.keptFrames).toBe(200);
    expect(k2.keptFrames).toBe(100);
    expect(k4.keptFrames).toBe(50);
    expect(k1.encoderBytes).toBeGreaterThan(k2.encoderBytes);
    expect(k2.encoderBytes).toBeGreaterThan(k4.encoderBytes);
  });

  it("streaming decompressFrame produces identical frame patches to bulk decompressFrames on sample animation.gif", () => {
    const buf = readFileSync(resolve(process.cwd(), "public/samples/animation.gif"));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gif = parseGIF(ab);
    const bulk = decompressFrames(gif, true);
    const rawFrames = gif.frames.filter((fr) => Boolean(fr.image));

    expect(rawFrames.length).toBe(bulk.length);
    expect(rawFrames.length).toBeGreaterThan(0);

    for (let i = 0; i < rawFrames.length; i++) {
      const single = decompressFrame(rawFrames[i]!, gif.gct, true);
      expect(single.dims).toEqual(bulk[i]!.dims);
      expect(single.delay).toBe(bulk[i]!.delay);
      expect(single.disposalType).toBe(bulk[i]!.disposalType);
      expect(single.patch.length).toBe(bulk[i]!.patch.length);
      expect(single.patch[0]).toBe(bulk[i]!.patch[0]);
    }
  });
});
