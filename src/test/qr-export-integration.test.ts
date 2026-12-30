import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exportQr } from "../lib/qr-export";

import type { QrRenderOptions } from "../lib/qr-advanced-render";

import type { QrExportFormat } from "../lib/qr-types";

vi.mock("../lib/qr-advanced-render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/qr-advanced-render")>();

  return {
    ...actual,
    drawQr: vi.fn((canvas: HTMLCanvasElement) => {
      canvas.width = 512;
      canvas.height = 512;
    }),
  };
});

const defaults: QrRenderOptions = {
  fg: "#002147",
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

const payload = "https://marvedge.com/";

const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

function createPngFixture(): Blob {
  const binary = atob(pngBase64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);

  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new Blob([buffer], {
    type: "image/png",
  });
}

beforeEach(() => {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: "#ffffff",
    globalCompositeOperation: "source-over",
  };

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );

  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback, type) => {
    if (type === "image/jpeg") {
      callback(
        new Blob(["mock JPEG bytes"], {
          type: "image/jpeg",
        }),
      );

      return;
    }

    callback(createPngFixture());
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const formats = [
  ["png", "image/png", "png"],
  ["jpeg", "image/jpeg", "jpg"],
  ["svg", "image/svg+xml", "svg"],
  ["pdf", "application/pdf", "pdf"],
] as const;

describe("Unified QR export routing", () => {
  it.each(formats)("exports %s with the correct MIME type", async (format, mime) => {
    const result = await exportQr(payload, defaults, format);

    expect(result.format).toBe(format);
    expect(result.blob.type).toBe(mime);
    expect(result.blob.size).toBeGreaterThan(0);
  });

  it.each(formats)(
    "generates the correct default filename for %s",
    async (format, _mime, extension) => {
      const result = await exportQr(payload, defaults, format);

      expect(result.filename).toBe(`qr-code.${extension}`);
    },
  );

  it.each(formats)("supports custom filenames for %s", async (format, _mime, extension) => {
    const result = await exportQr(payload, defaults, format, {
      filename: "marvedge-custom",
    });

    expect(result.filename).toBe(`marvedge-custom.${extension}`);
  });

  it.each(formats)("returns positive dimensions for %s", async (format) => {
    const result = await exportQr(payload, defaults, format);

    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });
});

describe("Unified QR export options", () => {
  it("forwards JPEG quality settings", async () => {
    await exportQr(payload, defaults, "jpeg", {
      quality: 0.8,
    });

    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(
      expect.any(Function),
      "image/jpeg",
      0.8,
    );
  });

  it("forwards SVG resolution settings", async () => {
    const small = await exportQr(payload, defaults, "svg", {
      resolution: 256,
    });

    const large = await exportQr(payload, defaults, "svg", {
      resolution: 1024,
    });

    expect(large.width).toBeGreaterThan(small.width);
    expect(large.height).toBeGreaterThan(small.height);
  });

  it("preserves the original render options", async () => {
    const options = {
      ...defaults,
      transparent: true,
    };

    const original = { ...options };

    await exportQr(payload, options, "pdf");

    expect(options).toEqual(original);
  });
});

describe("Unified QR export validation", () => {
  it.each(formats)("rejects empty content for %s", async (format) => {
    await expect(exportQr("", defaults, format)).rejects.toThrow(
      "QR content is required for export.",
    );
  });

  it.each(formats)("rejects whitespace-only content for %s", async (format) => {
    await expect(exportQr("   ", defaults, format)).rejects.toThrow();
  });

  it("rejects unsupported export formats", async () => {
    await expect(exportQr(payload, defaults, "gif" as QrExportFormat)).rejects.toThrow(
      "Unsupported QR export format: gif",
    );
  });

  it("propagates raster export failures", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      callback(null);
    });

    await expect(exportQr(payload, defaults, "png")).rejects.toThrow();
  });
});
