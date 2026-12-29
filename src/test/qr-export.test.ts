import { describe, expect, it } from "vitest";

import {
  QR_EXPORT_RESOLUTIONS,
  QR_EXPORT_MIME_TYPES,
  QR_EXPORT_EXTENSIONS,
  normalizeQrExportResolution,
  normalizeQrExportQuality,
  getQrExportFilename,
} from "../lib/qr-export";

import type { QrExportFormat } from "../lib/qr-types";

describe("QR export resolution", () => {
  it("provides the expected resolution presets", () => {
    expect(QR_EXPORT_RESOLUTIONS).toEqual([256, 512, 1024, 2048, 4096]);
  });

  it("defaults to 1024 pixels", () => {
    expect(normalizeQrExportResolution()).toBe(1024);
  });

  it.each([256, 512, 1024, 2048, 4096])("preserves supported resolution %i", (resolution) => {
    expect(normalizeQrExportResolution(resolution)).toBe(resolution);
  });

  it("enforces the minimum resolution", () => {
    expect(normalizeQrExportResolution(32)).toBe(128);
  });

  it("enforces the maximum resolution", () => {
    expect(normalizeQrExportResolution(8192)).toBe(4096);
  });

  it("rounds fractional resolutions", () => {
    expect(normalizeQrExportResolution(512.7)).toBe(513);
  });

  it.each([NaN, Infinity, -Infinity])("handles non-finite resolution %s", (resolution) => {
    expect(normalizeQrExportResolution(resolution)).toBe(1024);
  });
});

describe("QR JPEG export quality", () => {
  it("defaults to 95 percent quality", () => {
    expect(normalizeQrExportQuality()).toBe(0.95);
  });

  it.each([0.1, 0.5, 0.75, 0.95, 1])("preserves valid quality %s", (quality) => {
    expect(normalizeQrExportQuality(quality)).toBe(quality);
  });

  it("enforces the minimum quality", () => {
    expect(normalizeQrExportQuality(0)).toBe(0.1);
  });

  it("enforces the maximum quality", () => {
    expect(normalizeQrExportQuality(2)).toBe(1);
  });

  it.each([NaN, Infinity, -Infinity])("handles non-finite quality %s", (quality) => {
    expect(normalizeQrExportQuality(quality)).toBe(0.95);
  });
});

describe("QR export filenames", () => {
  const formats: Array<[QrExportFormat, string]> = [
    ["png", "png"],
    ["svg", "svg"],
    ["jpeg", "jpg"],
    ["pdf", "pdf"],
  ];

  it.each(formats)("generates the default filename for %s", (format, extension) => {
    expect(getQrExportFilename(undefined, format)).toBe(`qr-code.${extension}`);
  });

  it("preserves a valid custom filename", () => {
    expect(getQrExportFilename("my-qr_code", "png")).toBe("my-qr_code.png");
  });

  it("replaces an existing extension", () => {
    expect(getQrExportFilename("business.PNG", "pdf")).toBe("business.pdf");
  });

  it("replaces a JPEG extension", () => {
    expect(getQrExportFilename("contact.jpeg", "svg")).toBe("contact.svg");
  });

  it("normalizes spaces and punctuation", () => {
    expect(getQrExportFilename("My Business QR!", "png")).toBe("My-Business-QR.png");
  });

  it("removes unsafe path separators", () => {
    expect(getQrExportFilename("../private/qr", "png")).toBe("private-qr.png");
  });

  it("handles empty filenames", () => {
    expect(getQrExportFilename("", "png")).toBe("qr-code.png");
  });

  it("handles whitespace-only filenames", () => {
    expect(getQrExportFilename("   ", "svg")).toBe("qr-code.svg");
  });

  it("handles punctuation-only filenames", () => {
    expect(getQrExportFilename("!!!", "pdf")).toBe("qr-code.pdf");
  });

  it("limits the filename base to 100 characters", () => {
    expect(getQrExportFilename("a".repeat(150), "png")).toBe(`${"a".repeat(100)}.png`);
  });

  it.each(["CON", "PRN", "AUX", "NUL", "COM1", "LPT9"])(
    "protects Windows reserved filename %s",
    (filename) => {
      expect(getQrExportFilename(filename, "png")).toBe(`qr-${filename}.png`);
    },
  );

  it("protects lowercase reserved filenames", () => {
    expect(getQrExportFilename("con", "pdf")).toBe("qr-con.pdf");
  });
});

describe("QR export format configuration", () => {
  it("provides the correct MIME types", () => {
    expect(QR_EXPORT_MIME_TYPES).toEqual({
      png: "image/png",
      svg: "image/svg+xml",
      jpeg: "image/jpeg",
      pdf: "application/pdf",
    });
  });

  it("provides the correct file extensions", () => {
    expect(QR_EXPORT_EXTENSIONS).toEqual({
      png: "png",
      svg: "svg",
      jpeg: "jpg",
      pdf: "pdf",
    });
  });
});
