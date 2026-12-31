import { describe, expect, it } from "vitest";
import {
  svgNumber,
  escapeSvgText,
  svgRect,
  svgCircle,
  svgModule,
  svgCornerPath,
  safeSvgColor,
  createSvgForeground,
  getSvgEyeColors,
  renderSvgMatrix,
  renderSvgFrame,
  renderSvgLogo,
  renderQrSvg,
} from "../lib/qr-svg";

import { exportQrSvg } from "../lib/qr-export";

import type { QrRenderOptions, QrShape, QrCorner, QrFrame } from "../lib/qr-advanced-render";

const payload = "https://marvedge.com/";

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

function options(overrides: Partial<QrRenderOptions> = {}): QrRenderOptions {
  return {
    ...defaults,
    ...overrides,
  };
}

describe("SVG geometry utilities", () => {
  it.each([
    [0, "0"],
    [1, "1"],
    [12.3456789, "12.345679"],
    [-5.12345678, "-5.123457"],
  ])("normalizes coordinate %s", (value, expected) => {
    expect(svgNumber(value)).toBe(expected);
  });

  it.each([NaN, Infinity, -Infinity])("rejects invalid coordinate %s", (value) => {
    expect(() => svgNumber(value)).toThrow();
  });

  it("escapes XML-sensitive characters", () => {
    expect(escapeSvgText(`A&B<>"'`)).toBe("A&amp;B&lt;&gt;&quot;&apos;");
  });

  it("creates a rectangle", () => {
    expect(svgRect(0, 0, 10, 20)).toContain('width="10"');
  });

  it("clamps rectangle corner radius", () => {
    expect(svgRect(0, 0, 10, 20, 100)).toContain('rx="5"');
  });

  it("creates a circle", () => {
    expect(svgCircle(5, 5, 3)).toContain('r="3"');
  });

  it("clamps negative circle radius", () => {
    expect(svgCircle(5, 5, -3)).toContain('r="0"');
  });
});

describe("SVG colour validation", () => {
  it.each(["#000000", "#ffffff", "#002147", "#ABCDEF"])("preserves valid colour %s", (colour) => {
    expect(safeSvgColor(colour)).toBe(colour);
  });

  it.each(["red", "#123", "invalid", "", '"><script>'])(
    "rejects unsupported colour %s",
    (colour) => {
      expect(safeSvgColor(colour)).toBe("#000000");
    },
  );

  it("uses a valid fallback", () => {
    expect(safeSvgColor("invalid", "#ffffff")).toBe("#ffffff");
  });

  it("rejects an invalid fallback", () => {
    expect(safeSvgColor("invalid", "invalid")).toBe("#000000");
  });
});

describe("SVG gradients and eye colours", () => {
  it("creates a solid foreground", () => {
    const result = createSvgForeground(defaults, 0, 0, 100);

    expect(result.fill).toBe(defaults.fg);
    expect(result.definitions).toBe("");
  });

  it("creates a linear gradient", () => {
    const result = createSvgForeground(
      options({
        gradient: {
          type: "linear",
          startColor: "#000000",
          endColor: "#002147",
          rotation: 45,
        },
      }),
      0,
      0,
      100,
    );

    expect(result.fill).toBe("url(#qr-foreground-gradient)");

    expect(result.definitions).toContain("<linearGradient");

    expect(result.definitions).toContain('stop-color="#002147"');
  });

  it("creates a radial gradient", () => {
    const result = createSvgForeground(
      options({
        gradient: {
          type: "radial",
          startColor: "#000000",
          endColor: "#002147",
          rotation: 0,
        },
      }),
      0,
      0,
      100,
    );

    expect(result.definitions).toContain("<radialGradient");
  });

  it.each([0, -1, NaN, Infinity])("rejects invalid gradient size %s", (size) => {
    expect(() => createSvgForeground(defaults, 0, 0, size)).toThrow();
  });

  it("inherits foreground for both eyes", () => {
    expect(getSvgEyeColors(defaults, "#002147")).toEqual({
      outerEye: "#002147",
      innerEye: "#002147",
    });
  });

  it("supports independent eye colours", () => {
    const result = getSvgEyeColors(
      options({
        outerEyeColor: "#111111",
        innerEyeColor: "#222222",
      }),
      defaults.fg,
    );

    expect(result.outerEye).toBe("#111111");
    expect(result.innerEye).toBe("#222222");
  });
});

describe("SVG module shapes", () => {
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

  it.each(shapes)("renders %s module shape", (shape) => {
    const markup = svgModule(shape, 0, 0, 10, () => false);

    expect(markup.length).toBeGreaterThan(0);
    expect(markup).not.toContain("NaN");
    expect(markup).not.toContain("Infinity");
  });

  it.each(shapes)("renders a complete matrix with %s modules", (shape) => {
    const result = renderSvgMatrix(payload, options({ shape }));

    expect(result.modules.length).toBeGreaterThan(0);
    expect(result.reservedPath.length).toBeGreaterThan(0);
  });

  it("clips star modules to their cells", () => {
    const result = renderSvgMatrix(payload, options({ shape: "star" }));

    expect(result.definitions).toContain("<clipPath");

    expect(result.modules).toContain('clip-path="url(#qr-cell-');
  });
});

describe("SVG finder eyes", () => {
  const corners: QrCorner[] = ["square", "rounded", "circle", "leaf"];

  it.each(corners)("creates %s finder path", (corner) => {
    const path = svgCornerPath(corner, 0, 0, 70);

    expect(path.startsWith("M ")).toBe(true);
    expect(path.endsWith("Z")).toBe(true);
  });

  it.each(corners)("renders three %s finder eyes", (corner) => {
    const result = renderSvgMatrix(payload, options({ corner }));

    expect(result.finders.match(/class="qr-finder"/g)).toHaveLength(3);

    expect(result.finders).toContain('fill-rule="evenodd"');
  });
});

describe("SVG backgrounds and frames", () => {
  const frames: QrFrame[] = ["none", "border", "banner", "badge"];

  it.each(frames)("renders %s frame", (frame) => {
    const config = options({ frame });

    const matrix = renderSvgMatrix(payload, config);

    const result = renderSvgFrame(matrix.geometry, config);

    expect(result.background).toContain('fill="#ffffff"');

    if (frame === "none") {
      expect(result.decorations).toBe("");
    } else {
      expect(result.decorations.length).toBeGreaterThan(0);
    }
  });

  it.each(frames)("supports transparency with %s frame", (frame) => {
    const config = options({
      frame,
      transparent: true,
    });

    const matrix = renderSvgMatrix(payload, config);

    const result = renderSvgFrame(matrix.geometry, config);

    expect(result.background).toBe("");
  });

  it("includes banner text", () => {
    const result = renderQrSvg(payload, options({ frame: "banner" }));

    expect(result.svg).toContain("SCAN ME");
    expect(result.height).toBeGreaterThan(result.width);
  });
});

describe("Standalone SVG generation", () => {
  it("generates a complete SVG document", () => {
    const result = renderQrSvg(payload, defaults);

    expect(result.svg).toContain('<?xml version="1.0"');

    expect(result.svg).toContain('xmlns="http://www.w3.org/2000/svg"');

    expect(result.svg.endsWith("</svg>")).toBe(true);
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });

  it("includes all required rendering layers", () => {
    const result = renderQrSvg(payload, defaults);

    expect(result.svg).toContain('class="qr-background"');

    expect(result.svg).toContain('class="qr-frame"');

    expect(result.svg).toContain('class="qr-matrix"');

    expect(result.svg).toContain('class="qr-finders"');
  });

  it("does not include the raw payload as metadata", () => {
    const result = renderQrSvg(payload, defaults);

    expect(result.svg).not.toContain(payload);
  });

  it("does not require a logo", () => {
    const matrix = renderSvgMatrix(payload, defaults);

    expect(renderSvgLogo(matrix, defaults)).toEqual({
      definitions: "",
      markup: "",
      matrixMask: "",
    });
  });

  it.each(["", " ", "\n"])("rejects empty content", (value) => {
    expect(() => renderQrSvg(value, defaults)).toThrow();
  });

  it("rejects content exceeding QR capacity", () => {
    expect(() => renderQrSvg("x".repeat(10000), defaults)).toThrow();
  });

  it("preserves the four-module quiet zone", () => {
    const result = renderSvgMatrix(payload, defaults);

    expect(result.geometry.margin).toBe(4);

    expect(result.geometry.quietZone).toBeGreaterThanOrEqual(result.geometry.cell * 4);
  });

  it("keeps output dimensions within 4096 pixels", () => {
    const result = renderQrSvg(
      payload,
      options({
        size: 4096,
        frame: "badge",
        pixelRatio: 2,
      }),
    );

    expect(result.width).toBeLessThanOrEqual(4096);
    expect(result.height).toBeLessThanOrEqual(4096);
  });
});

describe("SVG export integration", () => {
  it("creates a downloadable SVG Blob", async () => {
    const result = exportQrSvg(payload, defaults);

    expect(result.blob.type).toBe("image/svg+xml");
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.format).toBe("svg");
    expect(result.filename).toBe("qr-code.svg");

    const markup = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("Unable to read SVG Blob as text."));
        }
      };

      reader.onerror = () => {
        reject(reader.error ?? new Error("SVG Blob reading failed."));
      };

      reader.onabort = () => {
        reject(new Error("SVG Blob reading was aborted."));
      };

      reader.readAsText(result.blob);
    });

    expect(markup).toContain("<svg");
    expect(markup.endsWith("</svg>")).toBe(true);
  });

  it("supports a custom filename", () => {
    const result = exportQrSvg(payload, defaults, {
      filename: "marvedge-website",
    });

    expect(result.filename).toBe("marvedge-website.svg");
  });

  it("supports higher export resolution", () => {
    const small = exportQrSvg(payload, defaults, { resolution: 256 });

    const large = exportQrSvg(payload, defaults, { resolution: 2048 });

    expect(large.width).toBeGreaterThan(small.width);
    expect(large.height).toBeGreaterThan(small.height);
  });

  it("rejects empty export content", () => {
    expect(() => exportQrSvg("", defaults)).toThrow();
  });
});
