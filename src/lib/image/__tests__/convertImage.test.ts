import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  convertSingleImage,
  convertBatch,
  createConvertedZipArchive,
  getExtensionForFormat,
  isConvertedItem,
  isConversionFailure,
  type ConvertedItem,
} from "../convertImage";

const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_HEADER = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

describe("convertImage unit test suite", () => {
  let fillRectSpy: ReturnType<typeof vi.fn>;
  let drawImageSpy: ReturnType<typeof vi.fn>;
  let lastFillStyle: string;
  let lastToBlobType: string | undefined;
  let lastToBlobQuality: number | undefined;
  let canvasAlphaByCanvas: WeakMap<HTMLCanvasElement, number[]>;

  beforeEach(() => {
    lastFillStyle = "";
    lastToBlobType = undefined;
    lastToBlobQuality = undefined;
    canvasAlphaByCanvas = new WeakMap();

    fillRectSpy = vi.fn(function (this: { _canvas: HTMLCanvasElement; fillStyle: string }) {
      lastFillStyle = this.fillStyle;
      // Compositing white background turns canvas pixels opaque (alpha 255)
      if (this.fillStyle === "#ffffff" || this.fillStyle === "white") {
        canvasAlphaByCanvas.set(this._canvas, [255, 255, 255, 255]);
      }
    });

    drawImageSpy = vi.fn(function (this: { _canvas: HTMLCanvasElement }, source: ImageBitmap | HTMLCanvasElement) {
      if (source && typeof (source as ImageBitmap).width === "number" && !(source instanceof HTMLCanvasElement)) {
        // Copying from ImageBitmap with alpha pixels (0 = transparent, 255 = opaque)
        const existing = canvasAlphaByCanvas.get(this._canvas);
        if (!existing) {
          canvasAlphaByCanvas.set(this._canvas, [0, 0, 0, 0]);
        }
      }
    });

    HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation(function (
      this: HTMLCanvasElement,
      contextId: string
    ) {
      if (contextId === "2d") {
        const ctx = {
          _canvas: this,
          fillStyle: "",
          fillRect: fillRectSpy,
          drawImage: drawImageSpy,
        };
        return ctx;
      }
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      type?: string,
      quality?: number
    ) {
      lastToBlobType = type;
      lastToBlobQuality = quality;
      const mime = type || "image/png";
      const alphaSnapshot = canvasAlphaByCanvas.get(this) ?? [0, 0, 0, 0];
      // Encode canvas dimensions and pixel opacity snapshot in blob payload for assertion
      cb(
        new Blob(
          [
            JSON.stringify({
              mime,
              width: this.width,
              height: this.height,
              opaque: alphaSnapshot.every((a) => a === 255),
            }),
          ],
          { type: mime }
        )
      );
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockImplementation(async () => ({
        width: 640,
        height: 480,
        close: vi.fn(),
      }))
    );
  });

  it("maps formats to exact file extensions", () => {
    expect(getExtensionForFormat("image/jpeg")).toBe("jpg");
    expect(getExtensionForFormat("image/png")).toBe("png");
    expect(getExtensionForFormat("image/webp")).toBe("webp");
  });

  describe("Format conversions, dimensions & transparency", () => {
    it("converts JPG to PNG preserving original dimensions and PNG MIME type", async () => {
      const jpg = new File([JPEG_HEADER], "camera-photo.jpg", { type: "image/jpeg" });
      const res = await convertSingleImage(jpg, { format: "image/png" });

      expect(res.name).toBe("camera-photo.png");
      expect(res.format).toBe("image/png");
      expect(res.blob.type).toBe("image/png");
      expect(res.width).toBe(640);
      expect(res.height).toBe(480);
      expect(lastToBlobType).toBe("image/png");
    });

    it("converts JPG to WebP with WebP MIME type and preserves dimensions", async () => {
      const jpg = new File([JPEG_HEADER], "landscape.jpeg", { type: "image/jpeg" });
      const res = await convertSingleImage(jpg, { format: "image/webp", quality: 0.92 });

      expect(res.name).toBe("landscape.webp");
      expect(res.format).toBe("image/webp");
      expect(res.blob.type).toBe("image/webp");
      expect(res.width).toBe(640);
      expect(res.height).toBe(480);
      expect(lastToBlobQuality).toBe(0.92);
    });

    it("flattens transparent PNG onto white background (#ffffff) when converting to JPG", async () => {
      const png = new File([PNG_HEADER], "transparent-logo.png", { type: "image/png" });
      const res = await convertSingleImage(png, { format: "image/jpeg" });

      expect(res.name).toBe("transparent-logo.jpg");
      expect(res.format).toBe("image/jpeg");
      expect(res.blob.type).toBe("image/jpeg");
      expect(fillRectSpy).toHaveBeenCalledTimes(1);
      expect(lastFillStyle).toBe("#ffffff");

      const payload = JSON.parse(await res.blob.text());
      expect(payload.opaque).toBe(true);
    });

    it("preserves alpha channel on PNG to PNG and PNG to WebP without flattening", async () => {
      const png = new File([PNG_HEADER], "alpha.png", { type: "image/png" });

      const pngOut = await convertSingleImage(png, { format: "image/png" });
      expect(pngOut.blob.type).toBe("image/png");
      expect(fillRectSpy).not.toHaveBeenCalled();
      expect(JSON.parse(await pngOut.blob.text()).opaque).toBe(false);

      const webpOut = await convertSingleImage(png, { format: "image/webp" });
      expect(webpOut.blob.type).toBe("image/webp");
      expect(fillRectSpy).not.toHaveBeenCalled();
      expect(JSON.parse(await webpOut.blob.text()).opaque).toBe(false);
    });

    it("preserves alpha channel when converting transparent WebP to PNG", async () => {
      const webp = new File([WEBP_HEADER], "sticker.webp", { type: "image/webp" });
      const pngOut = await convertSingleImage(webp, { format: "image/png" });

      expect(pngOut.name).toBe("sticker.png");
      expect(pngOut.blob.type).toBe("image/png");
      expect(fillRectSpy).not.toHaveBeenCalled();
      expect(JSON.parse(await pngOut.blob.text()).opaque).toBe(false);
    });
  });

  describe("Validation, unsupported formats & encoder detection", () => {
    it("rejects empty files, corrupted bytes, and unsupported formats like SVG/GIF", async () => {
      const emptyFile = new File([], "empty.png", { type: "image/png" });
      await expect(convertSingleImage(emptyFile, { format: "image/png" })).rejects.toThrow("empty");

      const corruptFile = new File([new Uint8Array([0x00, 0x11, 0x22])], "bad.jpg", {
        type: "image/jpeg",
      });
      await expect(convertSingleImage(corruptFile, { format: "image/png" })).rejects.toThrow(
        "Unsupported or invalid image content"
      );

      const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "icon.svg", {
        type: "image/svg+xml",
      });
      await expect(convertSingleImage(svgFile, { format: "image/png" })).rejects.toThrow(
        "Unsupported or invalid image content"
      );
    });

    it("detects silent browser fallback to PNG when WebP or JPEG encoder is unsupported", async () => {
      HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb) => {
        // Browser ignores image/webp and falls back to PNG
        cb(new Blob(["png-fallback"], { type: "image/png" }));
      }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

      const jpg = new File([JPEG_HEADER], "photo.jpg", { type: "image/jpeg" });
      await expect(convertSingleImage(jpg, { format: "image/webp" })).rejects.toThrow(
        "This browser does not support exporting image/webp."
      );
      await expect(convertSingleImage(jpg, { format: "image/jpeg" })).rejects.toThrow(
        "This browser does not support exporting image/jpeg."
      );
    });

    it("closes decoded ImageBitmap even if encoding fails", async () => {
      const closeSpy = vi.fn();
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn().mockImplementation(async () => ({
          width: 100,
          height: 100,
          close: closeSpy,
        }))
      );
      HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb) => cb(null)) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

      const jpg = new File([JPEG_HEADER], "photo.jpg", { type: "image/jpeg" });
      await expect(convertSingleImage(jpg, { format: "image/png" })).rejects.toThrow();
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Batch processing, filename collisions & ZIP archive", () => {
    it("handles empty batch safely", async () => {
      const results = await convertBatch([], { format: "image/png" });
      expect(results).toEqual([]);
      await expect(createConvertedZipArchive([])).rejects.toThrow("No converted images to archive.");
    });

    it("isolates corrupted files in mixed batches so valid images before and after still convert", async () => {
      const validBefore = new File([JPEG_HEADER], "first.jpg", { type: "image/jpeg" });
      const corruptMiddle = new File([new Uint8Array([0x01, 0x02, 0x03])], "corrupt.png", {
        type: "image/png",
      });
      const validAfter = new File([PNG_HEADER], "third.png", { type: "image/png" });

      const results = await convertBatch([validBefore, corruptMiddle, validAfter], {
        format: "image/webp",
      });

      expect(results).toHaveLength(3);
      expect(isConvertedItem(results[0])).toBe(true);
      expect(isConversionFailure(results[1])).toBe(true);
      expect(isConvertedItem(results[2])).toBe(true);

      if (isConvertedItem(results[0]) && isConvertedItem(results[2])) {
        expect(results[0].name).toBe("first.webp");
        expect(results[2].name).toBe("third.webp");
      }
      if (isConversionFailure(results[1])) {
        expect(results[1].error).toContain("Unsupported or invalid image content");
      }
    });

    it("resolves duplicate names, generated-suffix collisions, and case-insensitive collisions", async () => {
      const files = [
        new File([JPEG_HEADER], "photo.jpg", { type: "image/jpeg" }),
        new File([JPEG_HEADER], "photo.jpg", { type: "image/jpeg" }),
        new File([PNG_HEADER], "photo (2).png", { type: "image/png" }),
        new File([WEBP_HEADER], "Photo.webp", { type: "image/webp" }),
        new File([PNG_HEADER], "logo.png", { type: "image/png" }),
      ];

      const results = await convertBatch(files, { format: "image/png" });
      const successNames = results.filter(isConvertedItem).map((r) => r.name);

      expect(successNames).toEqual([
        "photo.png",
        "photo (2).png",
        "photo (2) (2).png",
        "Photo (3).png",
        "logo.png",
      ]);

      // Verify ZIP archive contains every distinct entry with zero overwrites
      const zipBlob = await createConvertedZipArchive(results.filter(isConvertedItem));
      expect(zipBlob.type).toBe("application/zip");
      const loadedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
      const entryNames = Object.keys(loadedZip.files);
      expect(entryNames).toHaveLength(5);
      for (const expectedName of successNames) {
        expect(entryNames).toContain(expectedName);
      }
    });

    it("prevents collisions when ZIP archive receives items with duplicate names", async () => {
      const items: ConvertedItem[] = [
        {
          id: "1",
          name: "image.webp",
          originalName: "image.png",
          originalSize: 100,
          convertedSize: 50,
          format: "image/webp",
          blob: new Blob(["one"], { type: "image/webp" }),
          width: 10,
          height: 10,
        },
        {
          id: "2",
          name: "IMAGE.WEBP",
          originalName: "IMAGE.JPG",
          originalSize: 100,
          convertedSize: 50,
          format: "image/webp",
          blob: new Blob(["two"], { type: "image/webp" }),
          width: 10,
          height: 10,
        },
      ];

      const zipBlob = await createConvertedZipArchive(items);
      const loadedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
      expect(Object.keys(loadedZip.files)).toEqual(["image.webp", "IMAGE (2).WEBP"]);
      expect(await loadedZip.file("image.webp")!.async("string")).toBe("one");
      expect(await loadedZip.file("IMAGE (2).WEBP")!.async("string")).toBe("two");
    });
  });
});
