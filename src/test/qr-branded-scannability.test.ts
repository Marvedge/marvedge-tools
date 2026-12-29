import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";
import { exportQrWithPresentation } from "../lib/qr-export";
import { createQrContent } from "../lib/qr-config";
import { PDFDocument } from "pdf-lib";
import type { QrExportPresentation } from "../lib/qr-advanced-card";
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

async function exportBrandedAndDecode(
  format: "png" | "jpeg" | "svg",
  overrides: Partial<QrRenderOptions> = {},
  resolution = 512,
  presentation?: QrExportPresentation,
  value = payload,
) {
  const result = await exportQrWithPresentation(
    value,
    createQrContent("url"),
    {
      ...defaults,
      ...overrides,
    },
    format,
    {
      resolution,
      quality: 0.95,
      filename: "marvedge-branded-test",
      presentation,
    },
  );

  const bytes = Buffer.from(await readBlob(result.blob));
  const image = await loadImage(bytes);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");

  context.drawImage(image, 0, 0);

  const cornerAlpha = context.getImageData(0, 0, 1, 1).data[3];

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

describe("Actual branded QR image decoding", () => {
  it.each(["png", "jpeg", "svg"] as const)(
    "decodes default branded %s exports",
    async (format) => {
      const output = await exportBrandedAndDecode(format);

      expect(output.result.blob.size).toBeGreaterThan(0);
      expect(output.decoded?.data).toBe(payload);
      expect(output.cornerAlpha).toBe(255);
      expect(output.width).toBe(output.result.width);
      expect(output.height).toBe(output.result.height);
    },
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "keeps branded %s opaque when transparency is requested",
    async (format) => {
      const output = await exportBrandedAndDecode(
        format,
        { transparent: true },
      );

      expect(output.cornerAlpha).toBe(255);
      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["png", "svg"] as const)(
    "preserves standalone %s transparency",
    async (format) => {
      const output = await exportBrandedAndDecode(
        format,
        { transparent: true },
        512,
        "standalone",
      );

      expect(output.cornerAlpha).toBe(0);
      expect(output.decoded?.data).toBe(payload);
    },
  );

  it("keeps standalone JPEG opaque", async () => {
    const output = await exportBrandedAndDecode(
      "jpeg",
      { transparent: true },
      512,
      "standalone",
    );

    expect(output.cornerAlpha).toBe(255);
    expect(output.decoded?.data).toBe(payload);
  });

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes customized branded %s exports",
    async (format) => {
      const output = await exportBrandedAndDecode(format, {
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
    "decodes branded PNG at requested resolution %s",
    async (resolution) => {
      const output = await exportBrandedAndDecode(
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
    "decodes branded banner exports in %s",
    async (format) => {
      const output = await exportBrandedAndDecode(format, {
        frame: "banner",
      });

      expect(output.height).toBeGreaterThan(output.width);
      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes longer branded payloads in %s",
    async (format) => {
      const value = "Marvedge branded export validation. ".repeat(20);

      const output = await exportBrandedAndDecode(
        format,
        { level: "H" },
        1024,
        "branded",
        value,
      );

      expect(output.decoded?.data).toBe(value);
    },
  );

  it("produces a larger card than the standalone image", async () => {
    const branded = await exportBrandedAndDecode("png");

    const standalone = await exportBrandedAndDecode(
      "png",
      {},
      512,
      "standalone",
    );

    expect(branded.width).toBeGreaterThan(standalone.width);
    expect(branded.height).toBeGreaterThan(standalone.height);
    expect(branded.decoded?.data).toBe(payload);
    expect(standalone.decoded?.data).toBe(payload);
  });
});

describe("Actual branded PDF generation", () => {
  it.each(["branded", "standalone"] as const)(
    "creates a valid %s PDF from a real QR image",
    async (presentation) => {
      const result = await exportQrWithPresentation(
        payload,
        createQrContent("url"),
        defaults,
        "pdf",
        {
          resolution: 512,
          presentation,
          filename: "marvedge-pdf-test",
        },
      );

      expect(result.blob.type).toBe("application/pdf");
      expect(result.blob.size).toBeGreaterThan(0);
      expect(result.filename).toBe("marvedge-pdf-test.pdf");

      const bytes = await readBlob(result.blob);

      const pdf = await PDFDocument.load(bytes, {
        updateMetadata: false,
      });

      expect(pdf.getPageCount()).toBe(1);
      expect(pdf.getCreator()).toBe("Marvedge Tools");

      const page = pdf.getPage(0);

      expect(page.getWidth()).toBeGreaterThan(0);
      expect(page.getHeight()).toBeGreaterThan(0);
      expect(result.width).toBeGreaterThan(0);
      expect(result.height).toBeGreaterThan(0);
    },
  );
});


describe("Embedded logo export scannability", () => {
  async function createTestLogo(): Promise<HTMLImageElement> {
    const canvas = createCanvas(160, 160);
    const context = canvas.getContext("2d");

    context.fillStyle = "#002147";
    context.fillRect(0, 0, 160, 160);

    context.fillStyle = "#ffffff";
    context.fillRect(40, 40, 80, 80);

    context.fillStyle = "#002147";
    context.fillRect(60, 60, 40, 40);

    const image = await loadImage(
      canvas.toBuffer("image/png"),
    );

    return image as unknown as HTMLImageElement;
  }

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes branded %s with an embedded logo",
    async (format) => {
      const logo = await createTestLogo();

      const output = await exportBrandedAndDecode(
        format,
        {
          logo,
          logoScale: 0.18,
          level: "H",
        },
        1024,
        "branded",
      );

      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes standalone %s with an embedded logo",
    async (format) => {
      const logo = await createTestLogo();

      const output = await exportBrandedAndDecode(
        format,
        {
          logo,
          logoScale: 0.18,
          level: "H",
        },
        1024,
        "standalone",
      );

      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each([0.08, 0.18, 0.22])(
    "decodes branded PNG with logo scale %s",
    async (logoScale) => {
      const logo = await createTestLogo();

      const output = await exportBrandedAndDecode(
        "png",
        {
          logo,
          logoScale,
          level: "H",
        },
        1024,
      );

      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["L", "M", "Q"] as const)(
    "decodes logo exports when requested correction is %s",
    async (level) => {
      const logo = await createTestLogo();

      const output = await exportBrandedAndDecode(
        "png",
        {
          logo,
          logoScale: 0.18,
          level,
        },
        1024,
      );

      expect(output.decoded?.data).toBe(payload);
    },
  );

  it.each(["png", "jpeg", "svg"] as const)(
    "decodes combined logo and advanced customization in %s",
    async (format) => {
      const logo = await createTestLogo();

      const output = await exportBrandedAndDecode(
        format,
        {
          logo,
          logoScale: 0.18,
          level: "H",
          shape: "rounded",
          corner: "rounded",
          margin: 6,
          outerEyeColor: "#002147",
          innerEyeColor: "#550000",
          gradient: {
            type: "linear",
            startColor: "#000000",
            endColor: "#002147",
            rotation: 45,
          },
        },
        1024,
        "branded",
      );

      expect(output.decoded?.data).toBe(payload);
    },
  );
});
