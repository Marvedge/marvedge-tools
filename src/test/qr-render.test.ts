
import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { createCanvas } from "@napi-rs/canvas";
import {
  drawQr,
  getQrContrastRatio,
  isQrForegroundLighter,
} from "@/lib/qr-render";

describe("QR rendering and scannability", () => {
  it.each(["L", "M", "Q", "H"] as const)(
    "generates a scannable QR code with error correction level %s",
    (level) => {
      const original = "https://marvedge.com/qr-test?level=" + level;
      const size = 400;
      const canvas = createCanvas(1, 1);

      Object.defineProperty(canvas, "style", {
        value: { aspectRatio: "" },
        configurable: true,
      });

      drawQr(canvas as unknown as HTMLCanvasElement, original, {
        fg: "#000000",
        bg: "#FFFFFF",
        size,
        level,
        shape: "square",
        corner: "square",
        frame: "none",
        logo: null,
      });

      const imageData = canvas
        .getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height);

      const decoded = jsQR(
        imageData.data,
        canvas.width,
        canvas.height,
      );

      expect(decoded).not.toBeNull();
      expect(decoded?.data).toBe(original);

      const qr = QRCode.create(original, {
        errorCorrectionLevel: level,
      });

      const expectedPadding = Math.ceil(
        (size / qr.modules.size) * 4,
      );
      const expectedDimension =
        (size + expectedPadding * 2) * 2;

      expect(canvas.width).toBe(expectedDimension);
      expect(canvas.height).toBe(expectedDimension);
    },
  );

  it("calculates black and white contrast correctly", () => {
    expect(
      getQrContrastRatio("#000000", "#FFFFFF"),
    ).toBeCloseTo(21, 2);
  });

  it("detects insufficient contrast", () => {
    expect(
      getQrContrastRatio("#777777", "#FFFFFF"),
    ).toBeLessThan(4.5);
  });

  it("supports three-digit hex colors", () => {
    expect(
      getQrContrastRatio("#000", "#FFF"),
    ).toBeCloseTo(21, 2);
  });

  it("accepts dark foreground on a light background", () => {
    expect(
      isQrForegroundLighter("#000000", "#FFFFFF"),
    ).toBe(false);
  });

  it("detects inverted QR colors", () => {
    expect(
      isQrForegroundLighter("#FFFFFF", "#000000"),
    ).toBe(true);
  });

  it("detects equal foreground and background brightness", () => {
    expect(
      isQrForegroundLighter("#777777", "#777777"),
    ).toBe(true);
  });
});
