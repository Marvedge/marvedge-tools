import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";
import { exportQr } from "../lib/qr-export";
import type { QrRenderOptions } from "../lib/qr-advanced-render";

const payload = "https://marvedge.com/qr-export-test";

const defaults: QrRenderOptions = {
  fg: "#000000",
  bg: "#ffffff",
  size: 512,
  level: "M",
  shape: "square",
  corner: "square",
  frame: "none",
  logo: null,
  margin: 4,
  pixelRatio: 1,
};

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Unable to read exported bytes."));
      }
    };

    reader.onerror = () => {
      reject(reader.error ?? new Error("Export reading failed."));
    };

    reader.readAsArrayBuffer(blob);
  });
}

beforeEach(() => {
  const originalCreateElement = document.createElement.bind(document);

  vi.spyOn(document, "createElement").mockImplementation(
    (tagName: string, options?: ElementCreationOptions) => {
      if (tagName.toLowerCase() !== "canvas") {
        return originalCreateElement(tagName, options);
      }

      const canvas = createCanvas(1, 1);

      Object.defineProperty(canvas, "style", {
        value: { aspectRatio: "" },
        configurable: true,
      });

      Object.defineProperty(canvas, "toBlob", {
        configurable: true,
        value: (
          callback: BlobCallback,
          type = "image/png",
          quality = 0.95,
        ) => {
          const bytes =
            type === "image/jpeg"
              ? canvas.toBuffer(
                  "image/jpeg",
                  Math.round(quality * 100),
                )
              : canvas.toBuffer("image/png");

          const buffer = new ArrayBuffer(bytes.byteLength);

          new Uint8Array(buffer).set(bytes);

          callback(new Blob([buffer], { type }));
        },
      });

      return canvas as unknown as HTMLCanvasElement;
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function exportAndDecode(
  format: "png" | "jpeg" | "svg",
  overrides: Partial<QrRenderOptions> = {},
  resolution = 512,
  value = payload,
) {
  const result = await exportQr(
    value,
    {
      ...defaults,
      ...overrides,
    },
    format,
    {
      resolution,
      quality: 0.95,
      filename: "marvedge-qr-test",
    },
  );

  const bytes = Buffer.from(await readBlob(result.blob));

  const image = await loadImage(bytes);

  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");

  context.drawImage(image, 0, 0);

  const originalPixels = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );

  const cornerAlpha = originalPixels.data[3];

  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  const pixels = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );

  const decoded = jsQR(
    pixels.data,
    canvas.width,
    canvas.height,
  );

  return {
    result,
    decoded,
    cornerAlpha,
    width: canvas.width,
    height: canvas.height,
  };
}

describe("Actual exported QR image decoding", () => {
  it.each(["png", "jpeg", "svg"] as const)(
    "decodes the actual %s export",
    async (format) => {
      const output = await exportAndDecode(format);

      expect(output.result.blob.size).toBeGreaterThan(0);
      expect(output.decoded?.data).toBe(payload);
      expect(output.width).toBe(output.result.width);
      expect(output.height).toBe(output.result.height);
    },
  );

  it.each(["png", "svg"] as const)(
    "preserves transparency in %s exports",
    async (format) => {
      const output = await exportAndDecode(format, {
        transparent: true,
      });

      expect(output.cornerAlpha).toBe(0);
      expect(output.decoded?.data).toBe(payload);
    },
  );

  it("uses an opaque background for JPEG exports", async () => {
    const output = await exportAndDecode("jpeg", {
      transparent: true,
    });

    expect(output.cornerAlpha).toBe(255);
    expect(output.decoded?.data).toBe(payload);
  });

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes customized %s exports",
    async (format) => {
      const output = await exportAndDecode(format, {
        shape: "rounded",
        corner: "rounded",
        level: "H",
        margin: 6,
        outerEyeColor: "#002147",
        innerEyeColor: "#550000",
        gradient: {
          type: "linear",
          startColor: "#000000",
          endColor: "#002147",
          rotation: 45,
        },
      });

      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each([256, 512, 1024, 2048, 4096])(
    "decodes PNG at requested resolution %s",
    async (resolution) => {
      const output = await exportAndDecode(
        "png",
        {},
        resolution,
      );

      expect(output.width).toBeLessThanOrEqual(4096);
      expect(output.height).toBeLessThanOrEqual(4096);
      expect(output.decoded?.data).toBe(payload);
    },
    15000,
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes non-square banner exports in %s",
    async (format) => {
      const output = await exportAndDecode(format, {
        frame: "banner",
      });

      expect(output.height).toBeGreaterThan(output.width);
      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes longer payloads in %s",
    async (format) => {
      const value = "Marvedge QR export validation. ".repeat(20);

      const output = await exportAndDecode(
        format,
        { level: "H" },
        1024,
        value,
      );

      expect(output.decoded?.data).toBe(value);
    },
  );
});