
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

import { getQrCardDetails, wrapBrandedQrSvg } from "@/lib/qr-card";
import { computePrintFitMetrics } from "@/components/tools/QrCodeGenerator";

describe("QR branded card & print fit calculations", () => {
  it("never exposes Wi-Fi password in card details and includes Scan to connect", () => {
    const wifi = getQrCardDetails({
      type: "wifi",
      text: "",
      ssid: "OfficeGuest",
      mailTo: "",
      mailSub: "",
      phone: "",
      vName: "",
      vOrg: "",
      vTel: "",
      vMail: "",
    });
    expect(wifi.heading).toBe("Scan to connect");
    expect(wifi.label).toBe("Wi-Fi");
    expect(wifi.detail).toBe("Network: OfficeGuest");
  });

  it("wraps raw SVG in a branded card with subtle bottom-right footer", () => {
    const svg = wrapBrandedQrSvg(
      '<svg viewBox="0 0 21 21"><path d="M0 0h1v1H0z"/></svg>',
      { heading: "Scan to connect", label: "Website", detail: "https://marvedge.com" },
      400,
    );
    expect(svg).toContain("Scan to connect");
    expect(svg).toContain("Create your own QR code");
    expect(svg).toContain("marvedge.com ↗");
  });

  it("detects A6 portrait 3x4 overflow and refuses unsafe shrinking below minSafeQrMm, while A6 2x3 shrinks safely", () => {
    const a6_3x4 = computePrintFitMetrics({
      paperW: 105,
      paperH: 148,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 25,
    });
    expect(a6_3x4.fits).toBe(false);
    expect(a6_3x4.minSafeQrMm).toBe(15);
    expect(a6_3x4.canShrinkToFit).toBe(false);

    const a6_2x3 = computePrintFitMetrics({
      paperW: 105,
      paperH: 148,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1,
      caption: "Scan me",
      cols: 2,
      rows: 3,
      gap: 6,
      moduleCount: 25,
    });
    expect(a6_2x3.fits).toBe(false);
    expect(a6_2x3.maxFittingQrMm).toBeGreaterThanOrEqual(15);
    expect(a6_2x3.canShrinkToFit).toBe(true);
  });

  it("detects Letter landscape 3x4 overflow and computes shrink-to-fit size", () => {
    const letter = computePrintFitMetrics({
      paperW: 279.4,
      paperH: 215.9,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 25,
    });
    expect(letter.fits).toBe(false);
    expect(letter.canShrinkToFit).toBe(true);
    expect(letter.maxFittingQrMm).toBeGreaterThanOrEqual(25);
  });

  it("increases minimum safe QR size for denser QR payloads", () => {
    const dense = computePrintFitMetrics({
      paperW: 210,
      paperH: 297,
      margin: 10,
      qrMm: 35,
      borderOn: true,
      borderMm: 1,
      caption: "Scan me",
      cols: 3,
      rows: 4,
      gap: 6,
      moduleCount: 45,
    });
    expect(dense.minSafeQrMm).toBe(21);
  });
});
