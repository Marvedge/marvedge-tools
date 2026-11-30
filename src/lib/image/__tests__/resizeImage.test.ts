import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  validateDimensions,
  calculateAspectRatioDimensions,
  createDefaultCropRect,
  clampCropRect,
  applyCropAndResize,
  resolveUniqueFilenames,
  validateIndiaDocument,
  isResizedItem,
  resizeSingleImage,
  resizeBatch,
  createResizedZipArchive,
  INDIA_DOCUMENT_PRESETS,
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
    it("accepts valid positive integers", () => {
      const res = validateDimensions(800, 600);
      expect(res.valid).toBe(true);
      expect(res.width).toBe(800);
      expect(res.height).toBe(600);
      expect(res.error).toBeUndefined();
    });

    it("rounds floating point dimensions to nearest integer", () => {
      const res = validateDimensions(1024.4, 768.8);
      expect(res.valid).toBe(true);
      expect(res.width).toBe(1024);
      expect(res.height).toBe(769);
    });

    it("rejects non-numeric, NaN, or non-finite inputs", () => {
      const res1 = validateDimensions("invalid", 500);
      expect(res1.valid).toBe(false);
      expect(res1.error).toContain("valid numbers");

      const res2 = validateDimensions(NaN, 500);
      expect(res2.valid).toBe(false);

      const res3 = validateDimensions(500, Infinity);
      expect(res3.valid).toBe(false);
    });

    it("rejects zero and negative dimensions", () => {
      const res1 = validateDimensions(0, 500);
      expect(res1.valid).toBe(false);
      expect(res1.error).toContain(`at least ${MIN_IMAGE_DIMENSION}px`);

      const res2 = validateDimensions(500, -20);
      expect(res2.valid).toBe(false);
    });

    it("rejects dimensions exceeding maximum limit", () => {
      const res = validateDimensions(20000, 500);
      expect(res.valid).toBe(false);
      expect(res.error).toContain(`cannot exceed ${MAX_IMAGE_DIMENSION}px`);
    });
  });

  describe("calculateAspectRatioDimensions", () => {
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

  describe("applyCropAndResize", () => {
    it("renders cropped area onto destination canvas", () => {
      const source = createMockCanvas(800, 600);
      const crop: CropRect = { x: 100, y: 100, width: 400, height: 300 };
      const dest = applyCropAndResize(source, crop, 200, 150);

      expect(dest.width).toBe(200);
      expect(dest.height).toBe(150);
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
    const sscPhoto = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-ssc-photo")!;
    const ibpsSig = INDIA_DOCUMENT_PRESETS.find((p) => p.id === "in-ibps-sig")!;

    it("passes validation when dimensions and size match official specs", () => {
      // SSC Photo: 200x230, 20-50 KB
      const res = validateIndiaDocument(sscPhoto, 200, 230, 35 * 1024, "image/jpeg");
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
      expect(res.warnings).toHaveLength(0);
    });

    it("rejects mismatched dimensions with descriptive error", () => {
      const res = validateIndiaDocument(sscPhoto, 250, 300, 35 * 1024, "image/jpeg");
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("Dimensions must be exactly 200×230 px");
    });

    it("flags file size below portal minimum", () => {
      const res = validateIndiaDocument(sscPhoto, 200, 230, 15 * 1024, "image/jpeg"); // 15 KB < 20 KB
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("below the minimum portal requirement of 20 KB");
    });

    it("flags file size exceeding portal maximum", () => {
      const res = validateIndiaDocument(ibpsSig, 140, 60, 25 * 1024, "image/jpeg"); // 25 KB > 20 KB
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("exceeds the portal maximum limit of 20 KB");
    });

    it("warns when format is not JPEG", () => {
      const res = validateIndiaDocument(sscPhoto, 200, 230, 35 * 1024, "image/png");
      expect(res.warnings).toContain("Indian government and exam portals require JPEG format.");
    });
  });

  describe("Batch Resizing & Fault Isolation", () => {
    beforeEach(() => {
      // Mock createImageBitmap and URL methods in jsdom
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockImplementation(async () => ({
          width: 800,
          height: 600,
          close: vi.fn(),
        }))
      );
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
