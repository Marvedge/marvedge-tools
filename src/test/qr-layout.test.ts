import { describe, expect, it } from "vitest";
import { createQrLayoutRenderOptions } from "../lib/qr-layout";
import type { QrRenderOptions } from "../lib/qr-advanced-render";

function createDesign(overrides: Partial<QrRenderOptions> = {}): QrRenderOptions {
  return {
    fg: "#000000",
    bg: "#FFFFFF",
    size: 512,
    level: "M",
    shape: "square",
    corner: "square",
    frame: "none",
    logo: null,
    ...overrides,
  };
}

describe("QR layout rendering configuration", () => {
  describe("print mode", () => {
    it("uses the requested print rendering size", () => {
      const result = createQrLayoutRenderOptions(createDesign(), { mode: "print", size: 800 });

      expect(result.size).toBe(800);
    });

    it("uses a pixel ratio of two", () => {
      const result = createQrLayoutRenderOptions(createDesign(), { mode: "print", size: 800 });

      expect(result.pixelRatio).toBe(2);
    });

    it("preserves the original foreground color", () => {
      const result = createQrLayoutRenderOptions(createDesign({ fg: "#002147" }), {
        mode: "print",
        size: 800,
      });

      expect(result.fg).toBe("#002147");
    });

    it("preserves an opaque background color", () => {
      const result = createQrLayoutRenderOptions(
        createDesign({
          bg: "#FAF7F0",
          transparent: false,
        }),
        { mode: "print", size: 800 },
      );

      expect(result.bg).toBe("#FAF7F0");
      expect(result.transparent).toBe(false);
    });

    it("converts transparency to an opaque white background", () => {
      const result = createQrLayoutRenderOptions(
        createDesign({
          bg: "#FAF7F0",
          transparent: true,
        }),
        { mode: "print", size: 800 },
      );

      expect(result.bg).toBe("#FFFFFF");
      expect(result.transparent).toBe(false);
    });

    it("disables decorative design frames", () => {
      const result = createQrLayoutRenderOptions(createDesign({ frame: "banner" }), {
        mode: "print",
        size: 800,
      });

      expect(result.frame).toBe("none");
    });

    it("preserves the selected error correction level", () => {
      const result = createQrLayoutRenderOptions(createDesign({ level: "L" }), {
        mode: "print",
        size: 800,
      });

      expect(result.level).toBe("L");
    });
  });

  describe("collage mode", () => {
    it("uses the requested collage cell size", () => {
      const result = createQrLayoutRenderOptions(createDesign(), { mode: "collage", size: 320 });

      expect(result.size).toBe(320);
    });

    it("uses a pixel ratio of one", () => {
      const result = createQrLayoutRenderOptions(createDesign({ pixelRatio: 2 }), {
        mode: "collage",
        size: 320,
      });

      expect(result.pixelRatio).toBe(1);
    });

    it("supports an individual foreground override", () => {
      const result = createQrLayoutRenderOptions(createDesign({ fg: "#000000" }), {
        mode: "collage",
        size: 320,
        foreground: "#0F766E",
      });

      expect(result.fg).toBe("#0F766E");
    });

    it("preserves the foreground without an override", () => {
      const result = createQrLayoutRenderOptions(createDesign({ fg: "#002147" }), {
        mode: "collage",
        size: 320,
      });

      expect(result.fg).toBe("#002147");
    });

    it("preserves transparency when enabled", () => {
      const result = createQrLayoutRenderOptions(createDesign({ transparent: true }), {
        mode: "collage",
        size: 320,
      });

      expect(result.transparent).toBe(true);
    });

    it("defaults to an opaque background", () => {
      const result = createQrLayoutRenderOptions(createDesign(), { mode: "collage", size: 320 });

      expect(result.transparent).toBe(false);
    });

    it("preserves the configured background color", () => {
      const result = createQrLayoutRenderOptions(createDesign({ bg: "#FAF7F0" }), {
        mode: "collage",
        size: 320,
      });

      expect(result.bg).toBe("#FAF7F0");
    });

    it("disables decorative design frames", () => {
      const result = createQrLayoutRenderOptions(createDesign({ frame: "badge" }), {
        mode: "collage",
        size: 320,
      });

      expect(result.frame).toBe("none");
    });
  });

  describe.each(["print", "collage"] as const)("%s customization inheritance", (mode) => {
    it("preserves the module shape", () => {
      const result = createQrLayoutRenderOptions(createDesign({ shape: "dots" }), {
        mode,
        size: 512,
      });

      expect(result.shape).toBe("dots");
    });

    it("preserves the finder eye shape", () => {
      const result = createQrLayoutRenderOptions(createDesign({ corner: "rounded" }), {
        mode,
        size: 512,
      });

      expect(result.corner).toBe("rounded");
    });

    it("preserves a linear gradient", () => {
      const gradient = {
        type: "linear" as const,
        startColor: "#000000",
        endColor: "#002147",
        rotation: 45,
      };

      const result = createQrLayoutRenderOptions(createDesign({ gradient }), { mode, size: 512 });

      expect(result.gradient).toEqual(gradient);
    });

    it("preserves a radial gradient", () => {
      const gradient = {
        type: "radial" as const,
        startColor: "#000000",
        endColor: "#0F766E",
        rotation: 0,
      };

      const result = createQrLayoutRenderOptions(createDesign({ gradient }), { mode, size: 512 });

      expect(result.gradient).toEqual(gradient);
    });

    it("preserves custom finder eye colors", () => {
      const result = createQrLayoutRenderOptions(
        createDesign({
          outerEyeColor: "#002147",
          innerEyeColor: "#000000",
        }),
        { mode, size: 512 },
      );

      expect(result.outerEyeColor).toBe("#002147");
      expect(result.innerEyeColor).toBe("#000000");
    });

    it("preserves the quiet zone", () => {
      const result = createQrLayoutRenderOptions(createDesign({ margin: 8 }), { mode, size: 512 });

      expect(result.margin).toBe(8);
    });

    it("preserves the logo scale", () => {
      const result = createQrLayoutRenderOptions(createDesign({ logoScale: 0.22 }), {
        mode,
        size: 512,
      });

      expect(result.logoScale).toBe(0.22);
    });

    it("preserves the logo reference", () => {
      const logo = document.createElement("img");

      const result = createQrLayoutRenderOptions(createDesign({ logo }), { mode, size: 512 });

      expect(result.logo).toBe(logo);
    });

    it("forces high error correction when a logo exists", () => {
      const logo = document.createElement("img");

      const result = createQrLayoutRenderOptions(createDesign({ logo, level: "L" }), {
        mode,
        size: 512,
      });

      expect(result.level).toBe("H");
    });

    it("preserves error correction without a logo", () => {
      const result = createQrLayoutRenderOptions(createDesign({ level: "Q", logo: null }), {
        mode,
        size: 512,
      });

      expect(result.level).toBe("Q");
    });

    it("does not mutate the original design", () => {
      const design = Object.freeze(
        createDesign({
          size: 1024,
          frame: "border",
          transparent: true,
          pixelRatio: 2,
          margin: 8,
        }),
      );

      const result = createQrLayoutRenderOptions(design, { mode, size: 320 });

      expect(result).not.toBe(design);
      expect(design.size).toBe(1024);
      expect(design.frame).toBe("border");
      expect(design.transparent).toBe(true);
      expect(design.pixelRatio).toBe(2);
      expect(design.margin).toBe(8);
    });
  });

  it("preserves gradient colors with a collage foreground override", () => {
    const gradient = {
      type: "linear" as const,
      startColor: "#000000",
      endColor: "#002147",
      rotation: 90,
    };

    const result = createQrLayoutRenderOptions(createDesign({ gradient }), {
      mode: "collage",
      size: 320,
      foreground: "#0F766E",
    });

    expect(result.fg).toBe("#0F766E");
    expect(result.gradient).toEqual(gradient);
  });
});
