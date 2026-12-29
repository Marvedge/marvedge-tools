import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PDFDocument } from "pdf-lib";

import { exportQrPdf } from "../lib/qr-export";

import type { QrRenderOptions } from "../lib/qr-advanced-render";

vi.mock("../lib/qr-advanced-render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/qr-advanced-render")>();

  return {
    ...actual,
    drawQr: vi.fn((canvas: HTMLCanvasElement) => {
      canvas.width = 1;
      canvas.height = 1;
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

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Invalid Blob data."));
      }
    };

    reader.onerror = () => {
      reject(reader.error ?? new Error("Blob read failed."));
    };

    reader.onabort = () => {
      reject(new Error("Blob read aborted."));
    };

    reader.readAsArrayBuffer(blob);
  });
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
    callback(createPngFixture());
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("PDF export generation", () => {
  it("creates a non-empty PDF Blob", async () => {
    const result = await exportQrPdf(payload, defaults);

    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.blob.type).toBe("application/pdf");
  });

  it("returns the PDF export format", async () => {
    const result = await exportQrPdf(payload, defaults);

    expect(result.format).toBe("pdf");
  });

  it("returns the default PDF filename", async () => {
    const result = await exportQrPdf(payload, defaults);

    expect(result.filename).toBe("qr-code.pdf");
  });

  it("supports custom PDF filenames", async () => {
    const result = await exportQrPdf(payload, defaults, {
      filename: "marvedge-website",
    });

    expect(result.filename).toBe("marvedge-website.pdf");
  });

  it("avoids duplicate PDF extensions", async () => {
    const result = await exportQrPdf(payload, defaults, {
      filename: "marvedge.pdf",
    });

    expect(result.filename).toBe("marvedge.pdf");
  });

  it("returns positive raster dimensions", async () => {
    const result = await exportQrPdf(payload, defaults);

    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });

  it("generates a valid PDF document", async () => {
    const result = await exportQrPdf(payload, defaults);
    const bytes = await readBlob(result.blob);

    const pdf = await PDFDocument.load(bytes);

    expect(pdf.getPageCount()).toBe(1);
  });

  it("generates a valid PDF signature", async () => {
    const result = await exportQrPdf(payload, defaults);
    const bytes = await readBlob(result.blob);

    const signature = String.fromCharCode(...new Uint8Array(bytes).slice(0, 5));

    expect(signature).toBe("%PDF-");
  });
});

describe("PDF metadata and page geometry", () => {
  it("sets the document title", async () => {
    const result = await exportQrPdf(payload, defaults);

    const pdf = await PDFDocument.load(await readBlob(result.blob), {
      updateMetadata: false,
    });

    expect(pdf.getTitle()).toBe("QR Code");
  });

  it("sets Marvedge Tools as the creator", async () => {
    const result = await exportQrPdf(payload, defaults);

    const pdf = await PDFDocument.load(await readBlob(result.blob), {
      updateMetadata: false,
    });

    expect(pdf.getCreator()).toBe("Marvedge Tools");
  });

  it("sets Marvedge Tools as the producer", async () => {
    const result = await exportQrPdf(payload, defaults);

    const pdf = await PDFDocument.load(await readBlob(result.blob), {
      updateMetadata: false,
    });

    expect(pdf.getProducer()).toBe("Marvedge Tools");
  });

  it("creates a square page for a square image", async () => {
    const result = await exportQrPdf(payload, defaults);

    const pdf = await PDFDocument.load(await readBlob(result.blob), {
      updateMetadata: false,
    });

    const page = pdf.getPage(0);

    expect(page.getWidth()).toBeCloseTo(588);
    expect(page.getHeight()).toBeCloseTo(588);
  });
});

describe("PDF export error handling", () => {
  it.each(["", " ", "\n"])("rejects empty QR content", async (value) => {
    await expect(exportQrPdf(value, defaults)).rejects.toThrow();
  });

  it("rejects failed Canvas export", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      callback(null);
    });

    await expect(exportQrPdf(payload, defaults)).rejects.toThrow();
  });

  it("rejects an incorrect raster MIME type", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      callback(
        new Blob(["invalid"], {
          type: "text/plain",
        }),
      );
    });

    await expect(exportQrPdf(payload, defaults)).rejects.toThrow();
  });

  it("rejects corrupted PNG data", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      callback(
        new Blob(["invalid PNG data"], {
          type: "image/png",
        }),
      );
    });

    await expect(exportQrPdf(payload, defaults)).rejects.toThrow();
  });
});
