import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  validateDimensions,
  calculateAspectRatioDimensions,
  resolveDimensionChange,
  createDefaultCropRect,
  clampCropRect,
  computeNextCropRect,
  applyCropAndResize,
  resolveUniqueFilenames,
  validateIndiaDocument,
  isResizedItem,
  resizeSingleImage,
  resizeBatch,
  createResizedZipArchive,
  INDIA_DOCUMENT_PRESETS,
  INTEGER_DIMENSION_ERROR,
  PREDEFINED_CROP_ASPECTS,
  MAX_IMAGE_DIMENSION,
  MIN_IMAGE_DIMENSION,
  type CropRect,
  type ResizedItem,
} from "../resizeImage";

function createMockCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

describe("resizeImage unit test suite", () => {
  beforeEach(() => {
    HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation((contextId) => {
      if (contextId === "2d") {
        return {
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: vi.fn().mockReturnValue({ data: new Uint8Array(4) }),
          putImageData: vi.fn(),
          imageSmoothingEnabled: true,
          imageSmoothingQuality: "high",
        };
      }
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb, type) => {
      cb(new Blob(["mock-image-data"], { type: type || "image/jpeg" }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;
  });

  describe("validateDimensions", () => {
    it("accepts valid positive whole integers (1024, 576, 1)", () => {
      for (const [w, h] of [
        [1024, 576],
        [1, 1],
        ["1024", "576"],
        ["1", "1"],
      ]) {
        const res = validateDimensions(w, h);
        expect(res.valid).toBe(true);
        expect(res.error).toBeUndefined();
      }
      const res = validateDimensions(800, 600);
      expect(res.valid).toBe(true);
      expect(res.width).toBe(800);
      expect(res.height).toBe(600);
    });

    it("rejects decimal dimensions without rounding or truncating", () => {
      for (const [w, h] of [
        [0.34, 600],
        [1.5, 600],
        ["0.34", "600"],
        ["1.5", "600"],
        [800, 1.5],
        ["800", "0.34"],
        ["1024.0", "576"],
        [1024.4, 768.8],
      ]) {
        const res = validateDimensions(w, h);
        expect(res.valid).toBe(false);
        expect(res.error).toBe(INTEGER_DIMENSION_ERROR);
      }
    });

    it("rejects empty, null, undefined, non-numeric, NaN, or non-finite inputs", () => {
      for (const bad of ["", "   ", null, undefined, "invalid", NaN, Infinity]) {
        const res = validateDimensions(bad, 500);
        expect(res.valid).toBe(false);
        expect(res.error).toBe(INTEGER_DIMENSION_ERROR);
      }

      const resInf = validateDimensions(500, Infinity);
      expect(resInf.valid).toBe(false);
      expect(resInf.height).toBeLessThanOrEqual(MAX_IMAGE_DIMENSION);
    });

    it("rejects zero and negative dimensions", () => {
      for (const bad of [0, -10, "0", "-10", -1]) {
        const res1 = validateDimensions(bad, 500);
        expect(res1.valid).toBe(false);
        expect(res1.error).toBe(INTEGER_DIMENSION_ERROR);

        const res2 = validateDimensions(500, bad);
        expect(res2.valid).toBe(false);
        expect(res2.error).toBe(INTEGER_DIMENSION_ERROR);
      }
    });

    it("rejects dimensions exceeding maximum limit", () => {
      const res = validateDimensions(20000, 500);
      expect(res.valid).toBe(false);
      expect(res.error).toContain(`cannot exceed ${MAX_IMAGE_DIMENSION}px`);
      expect(res.width).toBe(MAX_IMAGE_DIMENSION);
    });
  });

  describe("calculateAspectRatioDimensions & resolveDimensionChange", () => {
    const origW = 1920;
    const origH = 1080; // 16:9 ratio = 1.777...

    it("updates height when width changes with lock enabled", () => {
      const res = calculateAspectRatioDimensions(1280, 720, origW, origH, true, "w");
      expect(res.width).toBe(1280);
      expect(res.height).toBe(720);
    });

    it("updates width when height changes with lock enabled", () => {
      const res = calculateAspectRatioDimensions(1280, 720, origW, origH, true, "h");
      expect(res.width).toBe(1280);
      expect(res.height).toBe(720);
    });

    it("allows independent dimension changes when lock is disabled", () => {
      const res1 = calculateAspectRatioDimensions(500, 720, origW, origH, false, "w");
      expect(res1.width).toBe(500);
      expect(res1.height).toBe(720);

      const res2 = calculateAspectRatioDimensions(500, 300, origW, origH, false, "h");
      expect(res2.width).toBe(500);
      expect(res2.height).toBe(300);
    });

    it("revalidates complementary dimension and rejects when aspect ratio pushes other axis over 16384px", () => {
      // Portrait 1:2 aspect ratio; setting width = 12000 produces height = 24000 (> 16384)
      const res = resolveDimensionChange("12000", 2000, 1000, 2000, true, "w");
      expect(res.valid).toBe(false);
      expect(res.error).toContain(`cannot exceed ${MAX_IMAGE_DIMENSION}px`);
      expect(res.height).toBeLessThanOrEqual(MAX_IMAGE_DIMENSION);
    });

    it("rejects empty, negative, decimal, and other-axis invalid inputs cleanly", () => {
      expect(resolveDimensionChange("", 600, 800, 600, true, "w").valid).toBe(false);
      expect(resolveDimensionChange("-50", 600, 800, 600, true, "w").valid).toBe(false);
      expect(resolveDimensionChange("1.5", 600, 800, 600, true, "w").valid).toBe(false);
      expect(resolveDimensionChange("0.34", "600", 800, 600, false, "w").valid).toBe(false);
      expect(resolveDimensionChange("600", "1.5", 800, 600, false, "h").valid).toBe(false);
      expect(resolveDimensionChange("999999999999", 600, 800, 600, false, "w").valid).toBe(false);
    });
  });

  describe("createDefaultCropRect", () => {
    it("returns full image when no target aspect is specified", () => {
      const crop = createDefaultCropRect(1000, 800);
      expect(crop).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    });

    it("centers crop rectangle for wider image (e.g. 16:9 to 1:1)", () => {
      const crop = createDefaultCropRect(1600, 900, 1); // 1:1 square
      expect(crop.width).toBe(900);
      expect(crop.height).toBe(900);
      expect(crop.y).toBe(0);
      expect(crop.x).toBe(350); // (1600 - 900) / 2
    });

    it("centers crop rectangle for taller image (e.g. 3:4 portrait to 16:9)", () => {
      const crop = createDefaultCropRect(600, 800, 16 / 9);
      expect(crop.width).toBe(600);
      expect(crop.height).toBe(Math.round(600 / (16 / 9)));
      expect(crop.x).toBe(0);
      expect(crop.y).toBe(Math.round((800 - crop.height) / 2));
    });

    it("creates centered bounded crops for every predefined aspect ratio across landscape, square, and portrait images", () => {
      const sizes = [
        [1920, 1080],
        [800, 800],
        [600, 800],
      ] as const;

      for (const [imgW, imgH] of sizes) {
        for (const preset of PREDEFINED_CROP_ASPECTS) {
          const rect = createDefaultCropRect(imgW, imgH, preset.aspect);
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.y).toBeGreaterThanOrEqual(0);
          expect(rect.width).toBeGreaterThanOrEqual(1);
          expect(rect.height).toBeGreaterThanOrEqual(1);
          expect(rect.x + rect.width).toBeLessThanOrEqual(imgW);
          expect(rect.y + rect.height).toBeLessThanOrEqual(imgH);
          expect(Math.abs(rect.x - (imgW - rect.x - rect.width))).toBeLessThanOrEqual(1);
          expect(Math.abs(rect.y - (imgH - rect.y - rect.height))).toBeLessThanOrEqual(1);
          if (preset.aspect) {
            expect(Math.abs(rect.width / rect.height - preset.aspect)).toBeLessThan(0.01);
          } else {
            expect(rect).toEqual({ x: 0, y: 0, width: imgW, height: imgH });
          }
        }
      }
    });
  });

  describe("clampCropRect", () => {
    it("keeps coordinates within image bounds", () => {
      const outOfBounds: CropRect = { x: -50, y: -20, width: 600, height: 500 };
      const clamped = clampCropRect(outOfBounds, 500, 400);
      expect(clamped.x).toBe(0);
      expect(clamped.y).toBe(0);
      expect(clamped.width).toBe(500);
      expect(clamped.height).toBe(400);
    });

    it("shifts crop to stay inside image when right/bottom exceed boundaries", () => {
      const crop: CropRect = { x: 400, y: 350, width: 200, height: 100 };
      const clamped = clampCropRect(crop, 500, 400);
      expect(clamped.x).toBe(300); // 500 - 200
      expect(clamped.y).toBe(300); // 400 - 100
      expect(clamped.width).toBe(200);
      expect(clamped.height).toBe(100);
    });

    it("preserves aspect ratio if targetAspect is passed", () => {
      const crop: CropRect = { x: 10, y: 10, width: 400, height: 200 };
      const clamped = clampCropRect(crop, 500, 500, 1); // 1:1
      expect(clamped.width).toBe(clamped.height);
    });
  });

  describe("computeNextCropRect (all 8 handles + move)", () => {
    const imgW = 1000;
    const imgH = 800;
    const init: CropRect = { x: 200, y: 200, width: 400, height: 300 };

    it("resizes independently from top edge (handle-n) and keeps bottom anchor fixed", () => {
      const next = computeNextCropRect(init, "handle-n", 0, -50, imgW, imgH);
      expect(next).toEqual({ x: 200, y: 150, width: 400, height: 350 });
      expect(next.y + next.height).toBe(init.y + init.height);
    });

    it("resizes independently from left edge (handle-w) and keeps right anchor fixed", () => {
      const next = computeNextCropRect(init, "handle-w", -40, 0, imgW, imgH);
      expect(next).toEqual({ x: 160, y: 200, width: 440, height: 300 });
      expect(next.x + next.width).toBe(init.x + init.width);
    });

    it("resizes from handle-s, handle-e, and all four corner handles within bounds", () => {
      expect(computeNextCropRect(init, "handle-s", 0, 50, imgW, imgH)).toEqual({
        x: 200,
        y: 200,
        width: 400,
        height: 350,
      });
      expect(computeNextCropRect(init, "handle-e", 50, 0, imgW, imgH)).toEqual({
        x: 200,
        y: 200,
        width: 450,
        height: 300,
      });
      expect(computeNextCropRect(init, "handle-nw", -20, -30, imgW, imgH)).toEqual({
        x: 180,
        y: 170,
        width: 420,
        height: 330,
      });
      expect(computeNextCropRect(init, "handle-ne", 25, -30, imgW, imgH)).toEqual({
        x: 200,
        y: 170,
        width: 425,
        height: 330,
      });
      expect(computeNextCropRect(init, "handle-sw", -20, 40, imgW, imgH)).toEqual({
        x: 180,
        y: 200,
        width: 420,
        height: 340,
      });
      expect(computeNextCropRect(init, "handle-se", 30, 40, imgW, imgH)).toEqual({
        x: 200,
        y: 200,
        width: 430,
        height: 340,
      });
    });

    it("clamps all handles within image bounds and preserves aspectRatio across handles", () => {
      const squareInit: CropRect = { x: 200, y: 200, width: 300, height: 300 };
      const modes = [
        "handle-n",
        "handle-s",
        "handle-e",
        "handle-w",
        "handle-nw",
        "handle-ne",
        "handle-sw",
        "handle-se",
      ] as const;

      for (const mode of modes) {
        const res = computeNextCropRect(squareInit, mode, -500, -500, imgW, imgH, 1);
        expect(res.x).toBeGreaterThanOrEqual(0);
        expect(res.y).toBeGreaterThanOrEqual(0);
        expect(res.x + res.width).toBeLessThanOrEqual(imgW);
        expect(res.y + res.height).toBeLessThanOrEqual(imgH);
        expect(res.width).toBe(res.height);
      }

      const moved = computeNextCropRect(squareInit, "move", 900, 900, imgW, imgH);
      expect(moved.x).toBe(imgW - squareInit.width);
      expect(moved.y).toBe(imgH - squareInit.height);
    });
  });

  describe("applyCropAndResize", () => {
    it("renders cropped area onto destination canvas", () => {
      const source = createMockCanvas(800, 600);
      const crop: CropRect = { x: 100, y: 100, width: 400, height: 300 };
      const dest = applyCropAndResize(source, crop, 200, 150);

      expect(dest.width).toBe(200);
      expect(dest.height).toBe(150);
    });

    it("prevents invalid or oversized dimensions from reaching canvas allocation", () => {
      const source = createMockCanvas(800, 600);
      const crop: CropRect = { x: 0, y: 0, width: 800, height: 600 };

      expect(() => applyCropAndResize(source, crop, 20000, 500)).toThrow(
        `Dimensions cannot exceed ${MAX_IMAGE_DIMENSION}px`
      );
      expect(() => applyCropAndResize(source, crop, 0, 500)).toThrow(
        INTEGER_DIMENSION_ERROR
      );
      expect(() => applyCropAndResize(source, crop, 1.5, 500)).toThrow(
        INTEGER_DIMENSION_ERROR
      );
      expect(() => applyCropAndResize(source, crop, NaN, 500)).toThrow(
        INTEGER_DIMENSION_ERROR
      );
    });

    it("supports fit: contain with padding", () => {
      const source = createMockCanvas(800, 600);
      const crop: CropRect = { x: 0, y: 0, width: 800, height: 600 };
      const dest = applyCropAndResize(source, crop, 400, 400, {
        fit: "contain",
        backgroundColor: "#ffffff",
      });

      expect(dest.width).toBe(400);
      expect(dest.height).toBe(400);
    });

    it("supports fit: stretch", () => {
      const source = createMockCanvas(400, 400);
      const crop: CropRect = { x: 0, y: 0, width: 400, height: 400 };
      const dest = applyCropAndResize(source, crop, 600, 300, { fit: "stretch" });

      expect(dest.width).toBe(600);
      expect(dest.height).toBe(300);
    });
  });

  describe("resolveUniqueFilenames", () => {
    it("disambiguates identical filenames with (2), (3)", () => {
      const input = ["photo.jpg", "photo.jpg", "photo.jpg"];
      const output = resolveUniqueFilenames(input);
      expect(output).toEqual(["photo.jpg", "photo (2).jpg", "photo (3).jpg"]);
    });

    it("preserves distinct extensions without false collisions", () => {
      const input = ["photo.jpg", "photo.png", "photo.webp"];
      const output = resolveUniqueFilenames(input);
      expect(output).toEqual(["photo.jpg", "photo.png", "photo.webp"]);
    });

    it("handles mixed duplicates and distinct names", () => {
      const input = ["avatar.png", "doc.pdf", "avatar.png", "photo.jpg", "avatar.png"];
      const output = resolveUniqueFilenames(input);
      expect(output).toEqual([
        "avatar.png",
        "doc.pdf",
        "avatar (2).png",
        "photo.jpg",
        "avatar (3).png",
      ]);
    });
  });

  describe("validateIndiaDocument", () => {
    const ibpsPhoto = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-ibps-photo")!;
    const ibpsSig = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-ibps-sig")!;
    const aadhaar = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-aadhaar")!;
    const sarathi = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-sarathi-photo")!;
    const gatePhoto = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-gate-photo")!;

    it("passes verified compliance when dimensions, exact bytes, and JPEG format match", () => {
      const res = validateIndiaDocument(ibpsPhoto, 200, 230, 35 * 1024, "image/jpeg");
      expect(res.valid).toBe(true);
      expect(res.officialComplianceVerified).toBe(true);
      expect(res.errors).toHaveLength(0);
    });

    it("rejects PNG format so PNG cannot receive JPEG-compliance verified status", () => {
      const res = validateIndiaDocument(ibpsPhoto, 200, 230, 35 * 1024, "image/png");
      expect(res.valid).toBe(false);
      expect(res.officialComplianceVerified).toBe(false);
      expect(res.errors).toContain("Portal requires JPEG format (current: PNG).");
    });

    it("compares exact byte boundaries rather than rounded KB values", () => {
      // Exact 20 KB = 20480 bytes
      expect(validateIndiaDocument(ibpsSig, 140, 60, 20 * 1024, "image/jpeg").valid).toBe(true);
      // 20481 bytes exceeds 20 KB even though it would round to 20.0 KB
      const overByOneByte = validateIndiaDocument(ibpsSig, 140, 60, 20 * 1024 + 1, "image/jpeg");
      expect(overByOneByte.valid).toBe(false);
      expect(overByOneByte.errors[0]).toContain("exceeds the maximum limit of 20 KB");

      // Exact 20 KB min for IBPS photo = 20480 bytes
      expect(validateIndiaDocument(ibpsPhoto, 200, 230, 20 * 1024, "image/jpeg").valid).toBe(true);
      // 20479 bytes is below 20 KB even though it would round to 20.0 KB
      const underByOneByte = validateIndiaDocument(ibpsPhoto, 200, 230, 20 * 1024 - 1, "image/jpeg");
      expect(underByOneByte.valid).toBe(false);
      expect(underByOneByte.errors[0]).toContain("below the minimum requirement of 20 KB");
    });

    it("flags exported dimensions shrunk by target-size optimization", () => {
      const res = validateIndiaDocument(ibpsPhoto, 140, 161, 25 * 1024, "image/jpeg");
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("exported: 140×161 px");
    });

    it("validates official pixel ranges on GATE photo and rejects outside range", () => {
      expect(validateIndiaDocument(gatePhoto, 413, 531, 50 * 1024, "image/jpeg").valid).toBe(true);
      const tooSmall = validateIndiaDocument(gatePhoto, 180, 240, 50 * 1024, "image/jpeg");
      expect(tooSmall.valid).toBe(false);
      expect(tooSmall.errors[0]).toContain("Dimensions must be between 200×260 px and 530×690 px");
    });

    it("never marks live-capture or unverified presets as officially verified", () => {
      const aadhaarRes = validateIndiaDocument(aadhaar, 413, 531, 40 * 1024, "image/jpeg");
      expect(aadhaarRes.valid).toBe(true);
      expect(aadhaarRes.officialComplianceVerified).toBe(false);
      expect(aadhaarRes.verificationStatus).toBe("live-capture");

      const sarathiRes = validateIndiaDocument(sarathi, 420, 525, 15 * 1024, "image/jpeg");
      expect(sarathiRes.valid).toBe(true);
      expect(sarathiRes.officialComplianceVerified).toBe(false);
      expect(sarathiRes.verificationStatus).toBe("unverified");

      for (const spec of INDIA_DOCUMENT_PRESETS) {
        expect(spec.verifiedDate).toBe("2026-12-01");
        expect(spec.sourceUrl).toBeTruthy();
      }
    });
  });

  describe("Batch Resizing, Target Scaling & Fault Isolation", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockImplementation(async () => ({
          width: 800,
          height: 600,
          close: vi.fn(),
        }))
      );
    });

    it("reports actual scaled output dimensions after target-size optimization", async () => {
      HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation(function (
        this: HTMLCanvasElement,
        cb: BlobCallback,
        type?: string
      ) {
        // Larger dimensions produce more bytes so fitToTarget scales down dimensions
        const bytes = Math.round((this.width * this.height) / 10);
        cb(new Blob([new Uint8Array(bytes)], { type: type || "image/jpeg" }));
      }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "target.jpg", {
        type: "image/jpeg",
      });
      // Target 5 KB (= 5120 bytes). At full 300x200 -> 6000 bytes (> 5120), so scale drops!
      const result = await resizeSingleImage(file, {
        width: 300,
        height: 200,
        kb: 5,
        format: "image/jpeg",
      });

      expect(result.resizedWidth).toBeLessThan(300);
      expect(result.resizedHeight).toBeLessThan(200);
      expect(result.name).toBe(`target-${result.resizedWidth}x${result.resizedHeight}.jpg`);
      expect(result.resizedSize).toBeLessThanOrEqual(5 * 1024);
    });

    it("resizes multiple files and disambiguates output names", async () => {
      const file1 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "sample.jpg", {
        type: "image/jpeg",
      });
      const file2 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "sample.jpg", {
        type: "image/jpeg",
      });

      const results = await resizeBatch([file1, file2], {
        width: 400,
        height: 300,
        format: "image/jpeg",
      });

      expect(results).toHaveLength(2);
      expect(isResizedItem(results[0])).toBe(true);
      expect(isResizedItem(results[1])).toBe(true);

      const item1 = results[0] as ResizedItem;
      const item2 = results[1] as ResizedItem;
      expect(item1.name).toBe("sample-400x300.jpg");
      expect(item2.name).toBe("sample-400x300 (2).jpg");
    });

    it("isolates corrupt files without failing the remaining batch", async () => {
      const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "good.jpg", {
        type: "image/jpeg",
      });
      const corruptFile = new File([new Uint8Array([0x00, 0x11, 0x22])], "broken.jpg", {
        type: "image/jpeg",
      });

      const results = await resizeBatch([validFile, corruptFile], {
        width: 300,
        height: 300,
        format: "image/jpeg",
      });

      expect(results).toHaveLength(2);
      expect(isResizedItem(results[0])).toBe(true);
      expect(isResizedItem(results[1])).toBe(false);
      if (!isResizedItem(results[1])) {
        expect(results[1].error).toContain("Unsupported or invalid image content");
      }
    });

    it("resizes a single image using resizeSingleImage", async () => {
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "single.jpg", {
        type: "image/jpeg",
      });
      const result = await resizeSingleImage(file, {
        width: 300,
        height: 200,
        format: "image/jpeg",
      });
      expect(isResizedItem(result)).toBe(true);
      if (isResizedItem(result)) {
        expect(result.resizedWidth).toBe(300);
        expect(result.resizedHeight).toBe(200);
        expect(result.name).toBe("single-300x200.jpg");
      }
    });

    it("creates ZIP archive with unique filenames", async () => {
      const blob = new Blob(["dummy-image-data"], { type: "image/jpeg" });
      const items: ResizedItem[] = [
        {
          id: "1",
          name: "photo-400x300.jpg",
          originalName: "photo.jpg",
          originalSize: 5000,
          resizedSize: 3000,
          originalWidth: 800,
          originalHeight: 600,
          resizedWidth: 400,
          resizedHeight: 300,
          format: "image/jpeg",
          blob,
        },
        {
          id: "2",
          name: "photo-400x300.jpg",
          originalName: "photo.jpg",
          originalSize: 5000,
          resizedSize: 3000,
          originalWidth: 800,
          originalHeight: 600,
          resizedWidth: 400,
          resizedHeight: 300,
          format: "image/jpeg",
          blob,
        },
      ];

      const zipBlob = await createResizedZipArchive(items);
      expect(zipBlob).toBeDefined();
      expect(zipBlob.size).toBeGreaterThan(0);
      expect(zipBlob.type).toBe("application/zip");
    });
  });
});
