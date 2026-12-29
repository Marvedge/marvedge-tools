import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";
import {
  drawQr,
  type QrRenderOptions,
} from "../lib/qr-advanced-render";
import {
  createQrLayoutRenderOptions,
  getQrCollageGeometry,
} from "../lib/qr-layout";

const items = [
  { value: "https://marvedge.com/", fg: "#000000" },
  { value: "https://marvedge.com/tools", fg: "#002147" },
  { value: "mailto:hello@example.com", fg: "#550000" },
  { value: "tel:+919876543210", fg: "#004422" },
];

const defaults: QrRenderOptions = {
  fg: "#000000",
  bg: "#FFFFFF",
  size: 512,
  level: "H",
  shape: "square",
  corner: "square",
  frame: "none",
  logo: null,
  margin: 4,
  pixelRatio: 1,
};

async function renderCollage(
  overrides: Partial<QrRenderOptions> = {},
  columns = 2,
  cellSize = 320,
  gap = 32,
  borderOn = true,
) {
  const design = { ...defaults, ...overrides };

  const result = getQrCollageGeometry({
    itemCount: items.length,
    columns,
    cellSize,
    gap,
    borderOn,
    borderWidth: 6,
    hasTitle: true,
  });

  if (!result.ok) throw new Error(result.error);

  const g = result.geometry;
  const canvas = createCanvas(g.width, g.height);
  const ctx = canvas.getContext("2d");

  if (!design.transparent) {
    ctx.fillStyle = "#FAF7F0";
    ctx.fillRect(0, 0, g.width, g.height);
  }

  ctx.fillStyle = "#000000";
  ctx.font = "bold 24px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Scan to connect", g.width / 2, 42);

  const regions: { x: number; y: number }[] = [];

  const temporary = createCanvas(1, 1);

  Object.defineProperty(temporary, "style", {
    value: { aspectRatio: "" },
    configurable: true,
  });

  items.forEach((item, index) => {
    const column = index % g.columns;
    const row = Math.floor(index / g.columns);

    const x =
      g.outerPadding + column * (g.boxWidth + gap);

    const y =
      g.top + row * (g.boxHeight + gap);

    if (!design.transparent) {
      ctx.fillStyle = design.bg;
      ctx.fillRect(x, y, g.boxWidth, g.boxWidth);
    }

    if (borderOn) {
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 6;
      ctx.strokeRect(x + 3, y + 3, g.boxWidth - 6, g.boxWidth - 6);
    }

    const options = createQrLayoutRenderOptions(design, {
      mode: "collage",
      size: cellSize,
      foreground: item.fg,
    });

    drawQr(
      temporary as unknown as HTMLCanvasElement,
      item.value,
      options,
    );

    const qrX = x + g.padding;
    const qrY = y + g.padding;

    ctx.imageSmoothingEnabled = false;

    ctx.drawImage(
      temporary,
      qrX,
      qrY,
      cellSize,
      cellSize,
    );

    ctx.imageSmoothingEnabled = true;

    regions.push({ x: qrX, y: qrY });

    ctx.fillStyle = item.fg;
    ctx.font = "16px sans-serif";
    ctx.fillText(
      `QR ${index + 1}`,
      x + g.boxWidth / 2,
      y + g.boxWidth + 24,
    );
  });

  ctx.fillStyle = "#4A4740";
  ctx.font = "14px sans-serif";
  ctx.fillText(
    "marvedge.com",
    g.width / 2,
    g.height - 20,
  );

  const png = canvas.toBuffer("image/png");
  const image = await loadImage(png);

  const reloaded = createCanvas(image.width, image.height);
  const reloadedCtx = reloaded.getContext("2d");

  reloadedCtx.drawImage(image, 0, 0);

  const cornerAlpha = reloadedCtx.getImageData(
    0, 0, 1, 1,
  ).data[3];

  reloadedCtx.globalCompositeOperation = "destination-over";
  reloadedCtx.fillStyle = "#FFFFFF";
  reloadedCtx.fillRect(0, 0, image.width, image.height);

  const decoded = regions.map(({ x, y }) => {
    const pixels = reloadedCtx.getImageData(
      x,
      y,
      cellSize,
      cellSize,
    );

    return jsQR(
      pixels.data,
      cellSize,
      cellSize,
    )?.data;
  });

  return {
    decoded,
    cornerAlpha,
    width: image.width,
    height: image.height,
    geometry: g,
    pngSize: png.byteLength,
  };
}

const expectedPayloads = items.map((item) => item.value);

describe("Collage PNG scannability", () => {
  it("decodes every individual QR payload from the exported PNG", async () => {
    const result = await renderCollage();

    expect(result.decoded).toEqual(expectedPayloads);
    expect(result.pngSize).toBeGreaterThan(0);
    expect(result.width).toBe(816);
    expect(result.height).toBe(1014);
  });

  it.each([1, 2, 3, 4, 6])(
    "decodes every QR with %s selected columns",
    async (columns) => {
      const result = await renderCollage({}, columns);

      expect(result.decoded).toEqual(expectedPayloads);
      expect(result.geometry.columns).toBe(
        Math.min(columns, items.length),
      );
    },
  );

  it.each([160, 320, 480, 600])(
    "decodes every QR at cell size %s",
    async (size) => {
      const result = await renderCollage({}, 2, size);

      expect(result.decoded).toEqual(expectedPayloads);
    },
  );

  it.each([0, 16, 32, 80])(
    "decodes every QR with gap %s",
    async (gap) => {
      const result = await renderCollage({}, 2, 320, gap);

      expect(result.decoded).toEqual(expectedPayloads);
    },
  );

  it("decodes borderless collage layouts", async () => {
    const result = await renderCollage({}, 2, 320, 32, false);

    expect(result.decoded).toEqual(expectedPayloads);
    expect(result.geometry.padding).toBe(10);
  });

  it("preserves an opaque collage background", async () => {
    const result = await renderCollage();

    expect(result.cornerAlpha).toBe(255);
    expect(result.decoded).toEqual(expectedPayloads);
  });

  it("preserves transparency and decodes on white", async () => {
    const result = await renderCollage({
      transparent: true,
    });

    expect(result.cornerAlpha).toBe(0);
    expect(result.decoded).toEqual(expectedPayloads);
  });

  it.each(["linear", "radial"] as const)(
    "decodes inherited %s gradients",
    async (type) => {
      const result = await renderCollage({
        gradient: {
          type,
          startColor: "#000000",
          endColor: "#002147",
          rotation: 45,
        },
      });

      expect(result.decoded).toEqual(expectedPayloads);
    },
  );

  it("decodes custom finder colors", async () => {
    const result = await renderCollage({
      outerEyeColor: "#002147",
      innerEyeColor: "#550000",
    });

    expect(result.decoded).toEqual(expectedPayloads);
  });

  it.each([4, 6, 8, 12, 16])(
    "decodes inherited quiet zone %s",
    async (margin) => {
      const result = await renderCollage({ margin });

      expect(result.decoded).toEqual(expectedPayloads);
    },
  );

  it.each(["square", "rounded", "dots", "diamond"] as const)(
    "decodes inherited %s modules",
    async (shape) => {
      const result = await renderCollage({ shape });

      expect(result.decoded).toEqual(expectedPayloads);
    },
  );

  it("decodes combined advanced customization", async () => {
    const result = await renderCollage(
      {
        shape: "rounded",
        corner: "rounded",
        margin: 8,
        transparent: true,
        outerEyeColor: "#002147",
        innerEyeColor: "#550000",
        gradient: {
          type: "linear",
          startColor: "#000000",
          endColor: "#002147",
          rotation: 45,
        },
      },
      2,
      480,
    );

    expect(result.cornerAlpha).toBe(0);
    expect(result.decoded).toEqual(expectedPayloads);
  });

  it("rejects oversized layouts before canvas allocation", () => {
    const result = getQrCollageGeometry({
      itemCount: 24,
      columns: 6,
      cellSize: 600,
      gap: 80,
      borderOn: true,
      borderWidth: 20,
      hasTitle: true,
    });

    expect(result.ok).toBe(false);
  });
});
