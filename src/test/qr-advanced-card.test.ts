import { describe, expect, it } from "vitest";
import {
  composeBrandedQrSvg,
  DEFAULT_QR_EXPORT_PRESENTATION,
  getAdvancedQrCardDetails,
  getQrCardGeometry,
  QR_CARD_COLORS,
  QR_CARD_LABELS,
  supportsQrExportTransparency,
} from "../lib/qr-advanced-card";
import {
  createQrContent,
  QR_CATEGORIES,
} from "../lib/qr-config";

const rawSvg =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<svg xmlns="http://www.w3.org/2000/svg" ' +
  'width="512" height="512" viewBox="0 0 512 512">' +
  '<rect width="512" height="512" fill="#ffffff"/>' +
  '<rect x="40" y="40" width="100" height="100" fill="#000000"/>' +
  '</svg>';

const details = {
  heading: "Scan to connect",
  label: "Website",
  detail: "Open website",
};

describe("Advanced QR branding metadata", () => {
  it("uses branded presentation by default", () => {
    expect(DEFAULT_QR_EXPORT_PRESENTATION).toBe("branded");
  });

  it("supports exactly 24 QR categories", () => {
    expect(QR_CATEGORIES).toHaveLength(24);
    expect(Object.keys(QR_CARD_LABELS)).toHaveLength(24);
  });

  it.each(QR_CATEGORIES.map((category) => category.id))(
    "provides branding metadata for %s",
    (type) => {
      const content = createQrContent(type);
      const result = getAdvancedQrCardDetails(content);

      expect(result.heading).toBe("Scan to connect");
      expect(result.label).toBe(QR_CARD_LABELS[type]);
      expect(result.detail.trim().length).toBeGreaterThan(0);
    },
  );
});

describe("Branded metadata privacy", () => {
  it.each(QR_CATEGORIES.map((category) => category.id))(
    "does not expose content fields for %s",
    (type) => {
      const secret = "PRIVATE_TEST_VALUE_93842";

      const content = createQrContent(type);

      const original = getAdvancedQrCardDetails(content);

      const modified = createQrContent(type);

      Object.assign(modified.fields, {
        password: secret,
        message: secret,
        text: secret,
        url: `https://example.com/?token=${secret}`,
        email: `${secret}@example.com`,
        phone: secret,
        title: secret,
        description: secret,
      });

      const result = getAdvancedQrCardDetails(modified);

      expect(result).toEqual(original);
      expect(JSON.stringify(result)).not.toContain(secret);
    },
  );
});

describe("Export presentation transparency rules", () => {
  it.each(["png", "jpeg", "svg", "pdf"] as const)(
    "disables transparency for branded %s",
    (format) => {
      expect(
        supportsQrExportTransparency(format, "branded"),
      ).toBe(false);
    },
  );

  it.each(["png", "svg"] as const)(
    "supports transparent standalone %s",
    (format) => {
      expect(
        supportsQrExportTransparency(format, "standalone"),
      ).toBe(true);
    },
  );

  it.each(["jpeg", "pdf"] as const)(
    "disables transparency for standalone %s",
    (format) => {
      expect(
        supportsQrExportTransparency(format, "standalone"),
      ).toBe(false);
    },
  );
});

describe("Shared branded card geometry", () => {
  it.each([128, 256, 512, 1024, 2048, 4096])(
    "produces bounded card dimensions for %s px QR images",
    (size) => {
      const g = getQrCardGeometry(size, size);

      expect(g.width).toBeGreaterThan(0);
      expect(g.height).toBeGreaterThan(0);
      expect(g.width).toBeLessThanOrEqual(4096);
      expect(g.height).toBeLessThanOrEqual(4096);
      expect(Number.isInteger(g.width)).toBe(true);
      expect(Number.isInteger(g.height)).toBe(true);
      expect(g.qrWidth).toBeCloseTo(g.qrHeight);
      expect(g.qrX).toBeGreaterThan(0);
      expect(g.qrY).toBeGreaterThan(0);
      expect(g.qrX + g.qrWidth).toBeLessThan(g.width);
      expect(g.qrY + g.qrHeight).toBeLessThan(g.height);
    },
  );

  it.each([
    [512, 700],
    [700, 512],
    [1024, 1400],
    [2048, 2600],
    [4096, 4096],
  ])(
    "preserves aspect ratio for %s x %s",
    (width, height) => {
      const g = getQrCardGeometry(width, height);

      expect(g.qrWidth / g.qrHeight).toBeCloseTo(
        width / height,
        8,
      );
    },
  );

  it.each([
    [0, 512],
    [512, 0],
    [-1, 512],
    [512, -1],
    [NaN, 512],
    [512, NaN],
    [Infinity, 512],
    [512, Infinity],
  ])(
    "rejects invalid dimensions %s x %s",
    (width, height) => {
      expect(() =>
        getQrCardGeometry(width, height),
      ).toThrow("Invalid QR card dimensions");
    },
  );

  it("preserves the original QR size when the card fits", () => {
    const g = getQrCardGeometry(512, 512);

    expect(g.scale).toBe(1);
    expect(g.qrWidth).toBe(512);
    expect(g.qrHeight).toBe(512);
  });

  it("proportionally reduces oversized branded cards", () => {
    const g = getQrCardGeometry(4096, 4096);

    expect(g.scale).toBeLessThan(1);
    expect(g.qrWidth).toBeLessThan(4096);
    expect(g.height).toBeLessThanOrEqual(4096);
  });

  it("keeps the QR container inside the card", () => {
    const g = getQrCardGeometry(1024, 1400);

    expect(g.qrX - g.boxPadding).toBeGreaterThan(0);
    expect(g.qrY - g.boxPadding).toBeGreaterThan(0);

    expect(
      g.qrX + g.qrWidth + g.boxPadding,
    ).toBeLessThan(g.width);

    expect(
      g.qrY + g.qrHeight + g.boxPadding,
    ).toBeLessThan(g.height);
  });
});

describe("Branded SVG document composition", () => {
  function parseSvg(svg: string) {
    const document = new DOMParser().parseFromString(
      svg,
      "image/svg+xml",
    );

    expect(
      document.querySelector("parsererror"),
    ).toBeNull();

    return document;
  }

  it("produces valid XML with one outer SVG root", () => {
    const svg = composeBrandedQrSvg(
      rawSvg,
      512,
      512,
      details,
    );

    const document = parseSvg(svg);

    expect(document.documentElement.localName).toBe("svg");
    expect(document.querySelectorAll("svg")).toHaveLength(2);
  });

  it("preserves the Marvedge branding", () => {
    const svg = composeBrandedQrSvg(
      rawSvg,
      512,
      512,
      details,
    );

    expect(svg).toContain("Scan to connect");
    expect(svg).toContain("marvedge.com");
    expect(svg).toContain("Create your own QR code");
    expect(svg).toContain(QR_CARD_COLORS.background);
  });

  it("uses shared geometry for the outer dimensions", () => {
    const g = getQrCardGeometry(512, 512);

    const document = parseSvg(
      composeBrandedQrSvg(rawSvg, 512, 512, details),
    );

    expect(
      document.documentElement.getAttribute("width"),
    ).toBe(String(g.width));

    expect(
      document.documentElement.getAttribute("height"),
    ).toBe(String(g.height));
  });

  it("preserves the original QR viewBox", () => {
    const document = parseSvg(
      composeBrandedQrSvg(rawSvg, 512, 512, details),
    );

    const nested = document.querySelectorAll("svg")[1];

    expect(nested.getAttribute("viewBox")).toBe(
      "0 0 512 512",
    );
  });

  it("preserves non-square SVG geometry", () => {
    const banner = rawSvg
      .replace('height="512"', 'height="700"')
      .replace(
        'viewBox="0 0 512 512"',
        'viewBox="0 0 512 700"',
      );

    const document = parseSvg(
      composeBrandedQrSvg(banner, 512, 700, details),
    );

    const nested = document.querySelectorAll("svg")[1];

    expect(
      Number(nested.getAttribute("height")) /
        Number(nested.getAttribute("width")),
    ).toBeCloseTo(700 / 512, 5);
  });

  it("escapes metadata without creating injected elements", () => {
    const unsafeDetails = {
      heading: "<script>alert(1)</script>",
      label: "A & B",
      detail: '"Quoted" <value>',
    };

    const document = parseSvg(
      composeBrandedQrSvg(
        rawSvg,
        512,
        512,
        unsafeDetails,
      ),
    );

    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("value")).toBeNull();

    expect(document.documentElement.textContent).toContain(
      unsafeDetails.heading,
    );
  });

  it("preserves internal vector elements", () => {
    const document = parseSvg(
      composeBrandedQrSvg(rawSvg, 512, 512, details),
    );

    const nested = document.querySelectorAll("svg")[1];

    expect(nested.querySelectorAll("rect")).toHaveLength(2);
  });

  it("rejects invalid SVG documents", () => {
    expect(() =>
      composeBrandedQrSvg("invalid", 512, 512, details),
    ).toThrow("Invalid generated QR SVG document");
  });

  it("rejects missing viewBox attributes", () => {
    expect(() =>
      composeBrandedQrSvg(
        '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        512,
        512,
        details,
      ),
    ).toThrow("missing its viewBox");
  });

  it.each([
    "0 0 0 512",
    "0 0 512 -1",
    "0 0 NaN 512",
    "0 0 512",
  ])(
    "rejects invalid viewBox %s",
    (viewBox) => {
      const invalid = rawSvg.replace(
        "0 0 512 512",
        viewBox,
      );

      expect(() =>
        composeBrandedQrSvg(
          invalid,
          512,
          512,
          details,
        ),
      ).toThrow("Invalid generated QR SVG viewBox");
    },
  );
});