import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import jsQR from "jsqr";
import {
  drawQr,
  type QrRenderOptions,
  type QrShape,
  type QrCorner,
  type QrFrame,
} from "../lib/qr-advanced-render";

const payload = "https://marvedge.com/qr-test";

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
  pixelRatio: 2,
};

function renderAndDecode(
  overrides: Partial<QrRenderOptions> = {},
  value = payload,
) {
  const canvas = createCanvas(1, 1);

  Object.defineProperty(canvas, "style", {
    value: { aspectRatio: "" },
    configurable: true,
  });

  const options = {
    ...defaults,
    ...overrides,
  };

  drawQr(
    canvas as unknown as HTMLCanvasElement,
    value,
    options,
  );

  const context = canvas.getContext("2d");

  const originalPixels = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );

  const cornerAlpha = originalPixels.data[3];

  if (options.transparent) {
    context.save();
    context.resetTransform();
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();
  }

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
    decoded,
    cornerAlpha,
    width: canvas.width,
    height: canvas.height,
  };
}

describe("Advanced QR error correction scannability", () => {
  it.each(["L", "M", "Q", "H"] as const)(
    "decodes error correction level %s",
    (level) => {
      const result = renderAndDecode({ level });

      expect(result.decoded?.data).toBe(payload);
    },
  );
});

describe("Advanced QR shape scannability", () => {
  const shapes: QrShape[] = [
    "square",
    "rounded",
    "dots",
    "diamond",
    "star",
    "classy",
    "fluid",
    "bars",
  ];

  it.each(shapes)("decodes the %s shape", (shape) => {
    const result = renderAndDecode({
      shape,
      level: "H",
    });

    expect(result.decoded?.data).toBe(payload);
  });
});

describe("Advanced QR corner scannability", () => {
  const corners: QrCorner[] = [
    "square",
    "rounded",
    "circle",
    "leaf",
  ];

  it.each(corners)("decodes the %s corner style", (corner) => {
    const result = renderAndDecode({ corner });

    expect(result.decoded?.data).toBe(payload);
  });
});

describe("Advanced QR gradient scannability", () => {
  it.each([0, 45, 90, 180, 270])(
    "decodes a linear gradient rotated by %s degrees",
    (rotation) => {
      const result = renderAndDecode({
        gradient: {
          type: "linear",
          startColor: "#000000",
          endColor: "#002147",
          rotation,
        },
      });

      expect(result.decoded?.data).toBe(payload);
    },
  );

  it("decodes a radial gradient", () => {
    const result = renderAndDecode({
      gradient: {
        type: "radial",
        startColor: "#000000",
        endColor: "#002147",
        rotation: 0,
      },
    });

    expect(result.decoded?.data).toBe(payload);
  });
});

describe("Advanced QR frame scannability", () => {
  const frames: QrFrame[] = [
    "none",
    "border",
    "banner",
    "badge",
  ];

  it.each(frames)("decodes the %s frame", (frame) => {
    const result = renderAndDecode({ frame });

    expect(result.decoded?.data).toBe(payload);
  });
});

describe("Advanced QR background and eye scannability", () => {
  it("decodes independent eye colors", () => {
    const result = renderAndDecode({
      outerEyeColor: "#002147",
      innerEyeColor: "#550000",
    });

    expect(result.decoded?.data).toBe(payload);
  });

  it("preserves transparency and decodes on white", () => {
    const result = renderAndDecode({
      transparent: true,
    });

    expect(result.cornerAlpha).toBe(0);
    expect(result.decoded?.data).toBe(payload);
  });

  it("preserves an opaque background", () => {
    const result = renderAndDecode({
      transparent: false,
    });

    expect(result.cornerAlpha).toBe(255);
    expect(result.decoded?.data).toBe(payload);
  });
});

describe("Advanced QR quiet-zone scannability", () => {
  it.each([4, 6, 8, 12, 16])(
    "decodes with a %s-module quiet zone",
    (margin) => {
      const result = renderAndDecode({ margin });

      expect(result.decoded?.data).toBe(payload);
    },
  );
});

describe("Advanced QR resolution scannability", () => {
  it.each([128, 256, 512, 1024, 2048, 4096])(
    "decodes at requested matrix size %s",
    (size) => {
      const result = renderAndDecode({
        size,
        pixelRatio: 1,
      });

      expect(result.width).toBeLessThanOrEqual(4096);
      expect(result.height).toBeLessThanOrEqual(4096);
      expect(result.decoded?.data).toBe(payload);
    },
  );
});

describe("Advanced QR combined customization", () => {
  it("decodes multiple customizations together", () => {
    const result = renderAndDecode({
      shape: "rounded",
      corner: "rounded",
      frame: "border",
      margin: 8,
      level: "H",
      outerEyeColor: "#002147",
      innerEyeColor: "#550000",
      gradient: {
        type: "linear",
        startColor: "#000000",
        endColor: "#002147",
        rotation: 45,
      },
    });

    expect(result.decoded?.data).toBe(payload);
  });
});