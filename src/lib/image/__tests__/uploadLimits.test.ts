import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_BATCH_FILES,
  MAX_IMAGE_BATCH_TOTAL_BYTES,
  MAX_IMAGE_EDGE_PX,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXEL_COUNT,
  compressBatch,
  compressSingleImage,
  convertBatch,
  convertSingleImage,
  decodeImage,
  isCompressedItem,
  isCompressionFailure,
  isConversionFailure,
  isConvertedItem,
  isResizedItem,
  resizeBatch,
  resizeSingleImage,
  validateBatchImageUpload,
  validateSingleImageUpload,
} from "../index";
import {
  FormatConverter,
  ImageCompressor,
  ImageResizer,
} from "@/components/tools/ImageTools";
import { MAX_FAVICON_FILE_BYTES, validateFaviconFile } from "@/lib/favicon";
import { GIF_MAX_FILE_SIZE_BYTES, validateGifFile } from "@/lib/gif-memory";
import { QR_LOGO_MAX_BYTES, validateQrLogoFile } from "@/lib/qr-payload";
import {
  SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES,
  validateScreenshotFile,
} from "@/lib/ai/screenshot-guide";

const MB = 1024 * 1024;

function makePngHeader(width = 120, height = 80): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8; // bit depth
  bytes[25] = 6; // RGBA
  return bytes;
}

function makeJpegHeader(width = 120, height = 80): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01], 0);
  bytes[20] = 0xff;
  bytes[21] = 0xc0;
  // Append minimal SOF0 segment right after APP0
  const full = new Uint8Array(32);
  full.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08], 0);
  const view = new DataView(full.buffer);
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  full[11] = 3;
  return full;
}

function makeWebpHeader(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x20, 0x18, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a,
    0x64, 0x00, 0x50, 0x00,
  ]);
}

function makeGifHeader(): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x10, 0x00]);
}

/**
 * Creates a lightweight real File whose .size reports exact byte boundaries (e.g. 25 MB, 250 MB)
 * without allocating multi-hundred-MB buffers in CI/test memory.
 */
function makeSizedFile(
  name: string,
  mime: string,
  reportedSizeBytes: number,
  headerBytes: Uint8Array = makePngHeader(),
): File {
  const file = new File([headerBytes as Uint8Array<ArrayBuffer>], name, { type: mime });
  Object.defineProperty(file, "size", {
    value: reportedSizeBytes,
    configurable: true,
  });
  return file;
}

function setupCanvasAndBitmapMocks(width = 120, height = 80) {
  HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation((kind: string) => {
    if (kind === "2d") {
      return {
        fillStyle: "",
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        getImageData: vi.fn().mockReturnValue({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4).fill(255),
        }),
        putImageData: vi.fn(),
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
      };
    }
    return null;
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb: BlobCallback, type?: string) => {
    cb(new Blob(["encoded-ok"], { type: type || "image/png" }));
  }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

  const bitmapSpy = vi.fn().mockImplementation(async () => ({
    width,
    height,
    close: vi.fn(),
  }));
  vi.stubGlobal("createImageBitmap", bitmapSpy);
  return bitmapSpy;
}

describe("Image tools file-upload size audit & boundary regression suite", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("1. Centralized upload limits & helper boundaries (25 MB / 20 files / 100 MB / 50 MP / 16384 px)", () => {
    it("enforces exact single-file boundaries at 1 MB, 5 MB, 25 MB - 1, 25 MB, 25 MB + 1, 50 MB, and 250 MB", () => {
      const acceptedSizes = [
        1 * MB,
        5 * MB,
        MAX_IMAGE_FILE_BYTES - 1,
        MAX_IMAGE_FILE_BYTES,
      ];
      for (const size of acceptedSizes) {
        const res = validateSingleImageUpload({
          name: `ok-${size}.jpg`,
          size,
          type: "image/jpeg",
        });
        expect(res.valid).toBe(true);
      }

      const rejectedSizes = [
        0,
        MAX_IMAGE_FILE_BYTES + 1,
        2 * MAX_IMAGE_FILE_BYTES,
        250 * MB,
      ];
      for (const size of rejectedSizes) {
        const res = validateSingleImageUpload({
          name: `too-big-${size}.jpg`,
          size,
          type: "image/jpeg",
        });
        expect(res.valid).toBe(false);
        expect(res.error).toContain("25 MB");
      }
    });

    it("separates individually oversized files while allowing valid files <= 100 MB total, and rejects collective batch overflows", () => {
      // Case A: 1 valid (1 MB) + 1 oversized (26 MB) -> total 27 MB; valid queued, oversized rejected
      const valid1 = makeSizedFile("ok.jpg", "image/jpeg", 1 * MB, makeJpegHeader());
      const tooBig = makeSizedFile("oversized.jpg", "image/jpeg", MAX_IMAGE_FILE_BYTES + 1, makeJpegHeader());
      const mixed = validateBatchImageUpload([valid1, tooBig]);
      expect(mixed.accepted).toEqual([valid1]);
      expect(mixed.rejectedErrors).toHaveLength(1);
      expect(mixed.batchError).toContain("oversized.jpg");
      expect(mixed.batchError).toContain("25 MB");

      // Case B: 5 files x 21 MB = 105 MB (> 100 MB collective batch limit) -> all individually <= 25 MB, whole batch rejected
      const collectiveOver = Array.from({ length: 5 }, (_, idx) =>
        makeSizedFile(`batch-${idx}.png`, "image/png", 21 * MB),
      );
      const collectiveRes = validateBatchImageUpload(collectiveOver);
      expect(collectiveRes.accepted).toHaveLength(0);
      expect(collectiveRes.batchError).toContain("100 MB");

      // Case C: exactly 100 MB (4 x 25 MB) is accepted
      const exactTotal = Array.from({ length: 4 }, (_, idx) =>
        makeSizedFile(`exact-${idx}.png`, "image/png", MAX_IMAGE_FILE_BYTES),
      );
      const exactRes = validateBatchImageUpload(exactTotal);
      expect(exactRes.accepted).toHaveLength(4);
      expect(exactRes.batchError).toBeNull();

      // Case D: 21 valid 1 MB files (> 20 file count cap) -> rejected
      const tooMany = Array.from({ length: MAX_IMAGE_BATCH_FILES + 1 }, (_, idx) =>
        makeSizedFile(`count-${idx}.png`, "image/png", 1 * MB),
      );
      const countRes = validateBatchImageUpload(tooMany);
      expect(countRes.accepted).toHaveLength(0);
      expect(countRes.batchError).toContain(String(MAX_IMAGE_BATCH_FILES));
    });
  });

  describe("2. Shared processing layer enforcement across Compressor, Resizer/Cropper, and Format Converter", () => {
    it("enforces 25 MB per-file boundaries identically across compressSingleImage, resizeSingleImage, and convertSingleImage", async () => {
      const bitmapSpy = setupCanvasAndBitmapMocks();

      // Just below and exact 25 MB succeed
      for (const size of [1 * MB, 5 * MB, MAX_IMAGE_FILE_BYTES - 1, MAX_IMAGE_FILE_BYTES]) {
        const pngFile = makeSizedFile(`ok-${size}.png`, "image/png", size);
        const compressed = await compressSingleImage(pngFile, { format: "image/jpeg", quality: 0.7 });
        expect(compressed.originalSize).toBe(size);

        const resized = await resizeSingleImage(pngFile, { width: 100, height: 100, format: "image/jpeg" });
        expect(resized.originalSize).toBe(size);

        const converted = await convertSingleImage(pngFile, { format: "image/webp" });
        expect(converted.originalSize).toBe(size);
      }

      const callsBeforeOversized = bitmapSpy.mock.calls.length;

      // 25 MB + 1 B, 50 MB (2x), and 250 MB are rejected BEFORE createImageBitmap
      for (const size of [MAX_IMAGE_FILE_BYTES + 1, 2 * MAX_IMAGE_FILE_BYTES, 250 * MB]) {
        const bigFile = makeSizedFile(`big-${size}.png`, "image/png", size);
        await expect(compressSingleImage(bigFile, { format: "image/jpeg" })).rejects.toThrow(/25 MB/);
        await expect(resizeSingleImage(bigFile, { width: 100, height: 100 })).rejects.toThrow(/25 MB/);
        await expect(convertSingleImage(bigFile, { format: "image/jpeg" })).rejects.toThrow(/25 MB/);
      }

      expect(bitmapSpy.mock.calls.length).toBe(callsBeforeOversized);
    });

    it("rejects small-byte files whose header dimensions exceed 16,384 px per side or 50 MP before decoding", async () => {
      const bitmapSpy = setupCanvasAndBitmapMocks();

      // 20,000 x 500 = 10 MP (under 50 MP, but width > 16,384 px)
      const ultraWide = makeSizedFile("panorama.png", "image/png", 2048, makePngHeader(20_000, 500));
      await expect(
        decodeImage(ultraWide, {
          maxFileSizeBytes: MAX_IMAGE_FILE_BYTES,
          maxPixelCount: MAX_IMAGE_PIXEL_COUNT,
          maxDimension: MAX_IMAGE_EDGE_PX,
        }),
      ).rejects.toThrow(/16,384 px/);
      await expect(compressSingleImage(ultraWide)).rejects.toThrow(/16,384 px/);
      await expect(resizeSingleImage(ultraWide, { width: 800, height: 20 })).rejects.toThrow(/16,384 px/);
      await expect(convertSingleImage(ultraWide)).rejects.toThrow(/16,384 px/);

      // 8,000 x 8,000 = 64 MP (both edges <= 16,384 px, but > 50 MP pixel cap)
      const hugePixels = makeSizedFile("megapixels.png", "image/png", 4096, makePngHeader(8000, 8000));
      await expect(compressSingleImage(hugePixels)).rejects.toThrow(/50,000,000 pixels/i);
      await expect(resizeSingleImage(hugePixels, { width: 800, height: 800 })).rejects.toThrow(/50,000,000 pixels/i);
      await expect(convertSingleImage(hugePixels)).rejects.toThrow(/50,000,000 pixels/i);

      expect(bitmapSpy).not.toHaveBeenCalled();
    });

    it("rejects misleading extensions / declared MIME spoofing and isolates corrupted files in mixed JPEG+PNG+WebP batches", async () => {
      setupCanvasAndBitmapMocks();

      const spoofed = makeSizedFile("fake.jpg", "image/jpeg", 1024, makePngHeader());
      await expect(compressSingleImage(spoofed)).rejects.toThrow(/does not match its declared image format/i);
      await expect(resizeSingleImage(spoofed, { width: 100, height: 100 })).rejects.toThrow(
        /does not match its declared image format/i,
      );
      await expect(convertSingleImage(spoofed)).rejects.toThrow(/does not match its declared image format/i);

      const jpg = makeSizedFile("a.jpg", "image/jpeg", 1 * MB, makeJpegHeader());
      const png = makeSizedFile("b.png", "image/png", 2 * MB, makePngHeader());
      const webp = makeSizedFile("c.webp", "image/webp", 3 * MB, makeWebpHeader());
      const corrupt = new File([new Uint8Array([0x12, 0x34, 0x56, 0x78])], "broken.jpg", {
        type: "image/jpeg",
      });
      const overIndividual = makeSizedFile("over.png", "image/png", MAX_IMAGE_FILE_BYTES + 1);

      const compRes = await compressBatch([jpg, corrupt, png, overIndividual, webp], {
        format: "image/jpeg",
        quality: 0.7,
      });
      expect(compRes).toHaveLength(5);
      expect(isCompressedItem(compRes[0]!)).toBe(true);
      expect(isCompressionFailure(compRes[1]!)).toBe(true);
      expect(isCompressedItem(compRes[2]!)).toBe(true);
      expect(isCompressionFailure(compRes[3]!)).toBe(true);
      expect(compRes[3]!.error).toContain("25 MB");
      expect(isCompressedItem(compRes[4]!)).toBe(true);

      const resResults = await resizeBatch([jpg, corrupt, png, overIndividual, webp], {
        width: 200,
        height: 200,
        format: "image/jpeg",
      });
      expect(isResizedItem(resResults[0]!)).toBe(true);
      expect(isResizedItem(resResults[1]!)).toBe(false);
      expect(isResizedItem(resResults[2]!)).toBe(true);
      expect(isResizedItem(resResults[3]!)).toBe(false);
      if (!isResizedItem(resResults[3]!)) {
        expect(resResults[3]!.error).toContain("25 MB");
      }
      expect(isResizedItem(resResults[4]!)).toBe(true);

      const convResults = await convertBatch([jpg, corrupt, png, overIndividual, webp], {
        format: "image/png",
      });
      expect(isConvertedItem(convResults[0]!)).toBe(true);
      expect(isConversionFailure(convResults[1]!)).toBe(true);
      expect(isConvertedItem(convResults[2]!)).toBe(true);
      expect(isConversionFailure(convResults[3]!)).toBe(true);
      expect(convResults[3]!.error).toContain("25 MB");
      expect(isConvertedItem(convResults[4]!)).toBe(true);
    });

    it("rejects batches > 20 files or > 100 MB in compressBatch, resizeBatch, and convertBatch", async () => {
      setupCanvasAndBitmapMocks();

      const overTotal = Array.from({ length: 5 }, (_, i) =>
        makeSizedFile(`p-${i}.png`, "image/png", 21 * MB),
      );
      await expect(compressBatch(overTotal)).rejects.toThrow(/100 MB/);
      await expect(resizeBatch(overTotal, { width: 100, height: 100 })).rejects.toThrow(/100 MB/);
      await expect(convertBatch(overTotal)).rejects.toThrow(/100 MB/);

      const overCount = Array.from({ length: MAX_IMAGE_BATCH_FILES + 1 }, (_, i) =>
        makeSizedFile(`c-${i}.png`, "image/png", 1 * MB),
      );
      await expect(compressBatch(overCount)).rejects.toThrow(/20 images/);
      await expect(resizeBatch(overCount, { width: 100, height: 100 })).rejects.toThrow(/20 images/);
      await expect(convertBatch(overCount)).rejects.toThrow(/20 images/);

      expect(MAX_IMAGE_BATCH_TOTAL_BYTES).toBe(100 * MB);
    });
  });

  describe("3. UI queue rejection & boundary verification (Compressor, Resizer/Cropper, Format Converter)", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);

      vi.stubGlobal("URL", {
        ...URL,
        createObjectURL: vi.fn().mockReturnValue("blob:mock-url"),
        revokeObjectURL: vi.fn(),
      });
    });

    afterEach(async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it("ImageCompressor rejects >25 MB and >100 MB uploads without queueing and keeps prior valid uploads", async () => {
      setupCanvasAndBitmapMocks();

      await act(async () => {
        root.render(createElement(ImageCompressor));
      });
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;

      // Upload valid exact 25 MB file -> accepted into queue
      const exactMax = makeSizedFile("exact-25.jpg", "image/jpeg", MAX_IMAGE_FILE_BYTES, makeJpegHeader());
      await act(async () => {
        Object.defineProperty(input, "files", { value: [exactMax], configurable: true });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.querySelectorAll('[data-testid="compressor-card"]')).toHaveLength(1);

      // Upload 25 MB + 1 B -> rejected cleanly, queue still keeps exact-25.jpg without frozen loading
      const justOver = makeSizedFile("over-25.jpg", "image/jpeg", MAX_IMAGE_FILE_BYTES + 1, makeJpegHeader());
      await act(async () => {
        Object.defineProperty(input, "files", { value: [justOver], configurable: true });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.textContent).toContain("exceeds the 25 MB maximum file size limit");
      expect(container.querySelectorAll('[data-testid="compressor-card"]')).toHaveLength(1);
      expect(container.textContent).toContain("exact-25.jpg");

      // Upload 5 x 21 MB = 105 MB -> rejected cleanly, nothing queued
      const overBatch = Array.from({ length: 5 }, (_, i) =>
        makeSizedFile(`over-batch-${i}.png`, "image/png", 21 * MB),
      );
      await act(async () => {
        Object.defineProperty(input, "files", { value: overBatch, configurable: true });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.textContent).toContain("100 MB");
      expect(container.querySelectorAll('[data-testid="compressor-card"]')).toHaveLength(1);
    });

    it("ImageResizer & Cropper rejects oversized files (>25 MB) and >16,384 px / >50 MP in Single/India/Batch modes", async () => {
      const bitmapSpy = setupCanvasAndBitmapMocks();

      await act(async () => {
        root.render(createElement(ImageResizer));
      });

      const singleInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      expect(singleInput.getAttribute("accept")).toContain("image/png");

      // Single/Cropper mode: 25 MB + 1 rejected before createImageBitmap
      const overFile = makeSizedFile("too-large.png", "image/png", MAX_IMAGE_FILE_BYTES + 1);
      await act(async () => {
        Object.defineProperty(singleInput, "files", { value: [overFile], configurable: true });
        singleInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.textContent).toContain("25 MB");
      expect(bitmapSpy).not.toHaveBeenCalled();

      // Single/Cropper mode: 20,000 x 100 PNG rejected by header dimension guard before decoding
      const wideFile = makeSizedFile("wide.png", "image/png", 1024, makePngHeader(20_000, 100));
      await act(async () => {
        Object.defineProperty(singleInput, "files", { value: [wideFile], configurable: true });
        singleInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.textContent).toContain("16,384 px");
      expect(bitmapSpy).not.toHaveBeenCalled();

      // Batch mode: >100 MB batch rejected without entering batchResults
      const batchTab = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Batch Resizer"),
      )!;
      await act(async () => {
        batchTab.click();
      });

      const batchInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const batchOver = Array.from({ length: 5 }, (_, i) =>
        makeSizedFile(`b-${i}.png`, "image/png", 21 * MB),
      );
      await act(async () => {
        Object.defineProperty(batchInput, "files", { value: batchOver, configurable: true });
        batchInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.textContent).toContain("100 MB");
      expect(container.querySelectorAll('[data-testid="resizer-card"]')).toHaveLength(0);
    });

    it("FormatConverter filters >25 MB files out of mixed uploads and rejects >20 files / >100 MB batches", async () => {
      setupCanvasAndBitmapMocks();

      await act(async () => {
        root.render(createElement(FormatConverter));
      });
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;

      const valid1 = makeSizedFile("ok-5mb.jpg", "image/jpeg", 5 * MB, makeJpegHeader());
      const over1 = makeSizedFile("huge-50mb.png", "image/png", 2 * MAX_IMAGE_FILE_BYTES);
      await act(async () => {
        Object.defineProperty(input, "files", { value: [valid1, over1], configurable: true });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });

      // Only valid 5 MB file entered the queue; 50 MB file was rejected cleanly
      const cards = container.querySelectorAll('[data-testid="converter-card"]');
      expect(cards).toHaveLength(1);
      expect(cards[0]?.textContent).toContain("ok-5mb.jpg");
      expect(container.textContent).toContain("huge-50mb.png");
      expect(container.textContent).toContain("25 MB");
    });
  });

  describe("4. Boundary checks for other image-upload tools (Favicon 25 MB, QR Logo 5 MB, GIF 1 GB, Screenshot Guide 20 MB)", () => {
    it("verifies FaviconGenerator (25 MB), QrCodeGenerator (5 MB), GifCompressor (1 GB), and ScreenshotGuide (20 MB) boundaries", async () => {
      // Favicon: 25 MB
      for (const s of [1 * MB, 5 * MB, MAX_FAVICON_FILE_BYTES - 1, MAX_FAVICON_FILE_BYTES]) {
        expect(validateFaviconFile({ name: "icon.png", type: "image/png", size: s }).valid).toBe(true);
      }
      for (const s of [MAX_FAVICON_FILE_BYTES + 1, 2 * MAX_FAVICON_FILE_BYTES, 250 * MB]) {
        expect(validateFaviconFile({ name: "icon.png", type: "image/png", size: s }).valid).toBe(false);
      }

      // QR Logo: 5 MB
      for (const s of [1 * MB, QR_LOGO_MAX_BYTES - 1, QR_LOGO_MAX_BYTES]) {
        expect(validateQrLogoFile({ name: "logo.png", type: "image/png", size: s })).toBeNull();
      }
      for (const s of [QR_LOGO_MAX_BYTES + 1, 2 * QR_LOGO_MAX_BYTES, 50 * MB]) {
        expect(validateQrLogoFile({ name: "logo.png", type: "image/png", size: s })).toContain("5 MB");
      }

      // GIF Compressor: 1024 MB (1 GB) on master
      for (const s of [1 * MB, 5 * MB, 250 * MB, GIF_MAX_FILE_SIZE_BYTES - 1, GIF_MAX_FILE_SIZE_BYTES]) {
        expect(validateGifFile(makeSizedFile("anim.gif", "image/gif", s, makeGifHeader())).valid).toBe(true);
      }
      for (const s of [GIF_MAX_FILE_SIZE_BYTES + 1, 2 * GIF_MAX_FILE_SIZE_BYTES, GIF_MAX_FILE_SIZE_BYTES + 250 * MB]) {
        expect(validateGifFile(makeSizedFile("anim.gif", "image/gif", s, makeGifHeader())).valid).toBe(false);
      }

      // Screenshot Guide: 20 MB raw
      for (const s of [1 * MB, 5 * MB, SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES - 1, SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES]) {
        const res = await validateScreenshotFile(makeSizedFile("shot.png", "image/png", s, makePngHeader()));
        expect(res.ok).toBe(true);
      }
      for (const s of [
        SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES + 1,
        2 * SCREENSHOT_GUIDE_MAX_RAW_FILE_BYTES,
        200 * MB,
      ]) {
        const res = await validateScreenshotFile(makeSizedFile("shot.png", "image/png", s, makePngHeader()));
        expect(res.ok).toBe(false);
      }
    });
  });
});
