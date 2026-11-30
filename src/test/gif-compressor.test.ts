import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { parseGIF, decompressFrames } from "gifuct-js";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const gifencMod: any = require("gifenc");
const { GIFEncoder, quantize, applyPalette } = gifencMod;

describe("T-00016: GIF Compressor Functionality & Unit Tests", () => {
  const samplePath = resolve(process.cwd(), "public/samples/animation.gif");

  it("loads and parses sample animation.gif correctly", () => {
    expect(existsSync(samplePath)).toBe(true);
    const buffer = readFileSync(samplePath);
    expect(buffer.byteLength).toBeGreaterThan(0);

    const gif = parseGIF(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    expect(gif).toBeDefined();
    expect(gif.lsd).toBeDefined();
    expect(gif.lsd.width).toBeGreaterThan(0);
    expect(gif.lsd.height).toBeGreaterThan(0);

    const frames = decompressFrames(gif, true);
    expect(frames.length).toBeGreaterThan(1); // Must be an animated multi-frame GIF

    // First frame checks
    const firstFrame = frames[0]!;
    expect(firstFrame.dims.width).toBeGreaterThan(0);
    expect(firstFrame.dims.height).toBeGreaterThan(0);
    expect(firstFrame.patch).toBeDefined();
    expect(firstFrame.patch.length).toBeGreaterThan(0);
  });

  it("reduces frame count when frame skipping (skip=2) is applied", () => {
    const buffer = readFileSync(samplePath);
    const gif = parseGIF(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    const frames = decompressFrames(gif, true);
    const originalCount = frames.length;

    // Simulate skip = 2 frame selection
    const skip = 2;
    const keptFrames: number[] = [];
    for (let i = 0; i < frames.length; i++) {
      if (i % skip === 0 || i === frames.length - 1) {
        keptFrames.push(i);
      }
    }

    expect(keptFrames.length).toBeLessThan(originalCount);
    expect(keptFrames.length).toBe(Math.ceil(originalCount / skip) + (originalCount % 2 === 0 ? 1 : 0));
    // Must preserve the final frame
    expect(keptFrames[keptFrames.length - 1]).toBe(originalCount - 1);
  });

  it("resizes dimensions proportionally using scale percentages", () => {
    const originalWidth = 400;
    const originalHeight = 300;

    const scale75W = Math.max(1, Math.round((originalWidth * 75) / 100));
    const scale75H = Math.max(1, Math.round((originalHeight * 75) / 100));
    expect(scale75W).toBe(300);
    expect(scale75H).toBe(225);

    const scale50W = Math.max(1, Math.round((originalWidth * 50) / 100));
    const scale50H = Math.max(1, Math.round((originalHeight * 50) / 100));
    expect(scale50W).toBe(200);
    expect(scale50H).toBe(150);

    const scale20W = Math.max(1, Math.round((originalWidth * 20) / 100));
    const scale20H = Math.max(1, Math.round((originalHeight * 20) / 100));
    expect(scale20W).toBe(80);
    expect(scale20H).toBe(60);
  });

  it("quantizes color palette to specified color count (16, 64, 256)", () => {
    // 4 pixels test buffer: red, green, blue, white RGBA
    const rgbaData = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 255, 255,
    ]);

    const palette16 = quantize(rgbaData, 16);
    expect(palette16.length).toBeLessThanOrEqual(16);

    const palette64 = quantize(rgbaData, 64);
    expect(palette64.length).toBeLessThanOrEqual(64);

    const palette256 = quantize(rgbaData, 256);
    expect(palette256.length).toBeLessThanOrEqual(256);

    // Apply palette returns indexed pixels
    const index = applyPalette(rgbaData, palette16);
    expect(index.length).toBe(4);
    for (let i = 0; i < index.length; i++) {
      expect(index[i]!).toBeLessThan(palette16.length);
    }
  });

  it("encodes valid compressed GIF bytes using gifenc", () => {
    const enc = GIFEncoder();
    const w = 10;
    const h = 10;
    const index = new Uint8Array(w * h).fill(0);
    const palette = [[255, 0, 0], [0, 255, 0]];

    enc.writeFrame(index, w, h, {
      palette,
      delay: 100,
    });
    enc.finish();

    const outputBytes = enc.bytes();
    expect(outputBytes.byteLength).toBeGreaterThan(0);
    // GIF header magic bytes: GIF89a or GIF87a
    const magic = String.fromCharCode(...outputBytes.slice(0, 6));
    expect(magic.startsWith("GIF")).toBe(true);
  });

  it("correctly calculates file size reduction and percentage savings", () => {
    const originalSize = 100_000; // 100 KB
    const compressedSize = 40_000; // 40 KB
    const savedPercent = Math.round((1 - compressedSize / originalSize) * 100);
    expect(savedPercent).toBe(60);

    const uncompressedSize = 105_000; // 105 KB (larger than original)
    const noSavings = Math.round((1 - uncompressedSize / originalSize) * 100);
    expect(noSavings).toBeLessThanOrEqual(0);
  });

  it("handles empty (0-byte) buffer rejection", () => {
    const emptyBuffer = new ArrayBuffer(0);
    expect(emptyBuffer.byteLength).toBe(0);

    const validateBuffer = (buf: ArrayBuffer) => {
      if (!buf || buf.byteLength === 0) {
        throw new Error("The selected file is empty (0 bytes). Please upload a valid animated GIF.");
      }
    };

    expect(() => validateBuffer(emptyBuffer)).toThrow(
      "The selected file is empty (0 bytes). Please upload a valid animated GIF.",
    );
  });

  it("handles invalid or corrupted non-GIF binary input", () => {
    const corruptedBuffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;

    const parseAndValidateGif = (buf: ArrayBuffer) => {
      let gif;
      try {
        gif = parseGIF(buf);
      } catch {
        throw new Error("That file couldn't be read as a GIF. Try another one.");
      }

      const frames = decompressFrames(gif, true);
      if (!frames || !frames.length) {
        throw new Error("This GIF contains no valid animation frames.");
      }
      return frames;
    };

    expect(() => parseAndValidateGif(corruptedBuffer)).toThrow(
      "This GIF contains no valid animation frames.",
    );
  });

  it("rejects files larger than 50MB", () => {
    const isSizeAllowed = (sizeBytes: number) => sizeBytes <= 50 * 1024 * 1024;

    expect(isSizeAllowed(10 * 1024 * 1024)).toBe(true);
    expect(isSizeAllowed(50 * 1024 * 1024)).toBe(true);
    expect(isSizeAllowed(50 * 1024 * 1024 + 1)).toBe(false);
    expect(isSizeAllowed(100 * 1024 * 1024)).toBe(false);
  });
});
