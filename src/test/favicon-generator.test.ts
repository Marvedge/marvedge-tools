import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  createIco,
  validateFaviconFile,
  generateFaviconHtmlSnippet,
  generateWebManifest,
  FAVICON_SIZES,
  ICO_CONTAINED_SIZES,
  MAX_FAVICON_FILE_BYTES,
} from "@/lib/favicon";

describe("T-00017: Favicon Generator & ICO Packaging", () => {
  // Minimal valid 1x1 PNG byte signature for testing binary packaging
  const dummyPngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
    0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
    0x00, 0x1f, 0x15, 0xc4, 0x89,
  ]);

  describe("File Validation", () => {
    it("accepts valid image formats within safe size boundaries", () => {
      const pngFile = { size: 1024 * 500, type: "image/png", name: "logo.png" };
      expect(validateFaviconFile(pngFile).valid).toBe(true);

      const jpgFile = { size: 1024 * 1024, type: "image/jpeg", name: "photo.jpg" };
      expect(validateFaviconFile(jpgFile).valid).toBe(true);

      const webpFile = { size: 1024 * 200, type: "image/webp", name: "brand.webp" };
      expect(validateFaviconFile(webpFile).valid).toBe(true);

      const svgFile = { size: 1024 * 50, type: "image/svg+xml", name: "vector.svg" };
      expect(validateFaviconFile(svgFile).valid).toBe(true);
    });

    it("rejects empty 0-byte image files", () => {
      const emptyFile = { size: 0, type: "image/png", name: "empty.png" };
      const res = validateFaviconFile(emptyFile);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("The selected file is empty (0 bytes). Please upload a valid image.");
    });

    it("rejects oversized files exceeding 25MB limit", () => {
      const largeFile = { size: MAX_FAVICON_FILE_BYTES + 1, type: "image/png", name: "giant.png" };
      const res = validateFaviconFile(largeFile);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("This image is larger than 25MB. Please upload a smaller image file.");
    });

    it("rejects non-image MIME types and unsupported formats", () => {
      const pdfFile = { size: 5000, type: "application/pdf", name: "document.pdf" };
      const resPdf = validateFaviconFile(pdfFile);
      expect(resPdf.valid).toBe(false);
      expect(resPdf.error).toBe("Unsupported file format. Please upload a PNG, JPG, WebP, or SVG image.");

      const audioFile = { size: 5000, type: "audio/mpeg", name: "song.mp3" };
      const resAudio = validateFaviconFile(audioFile);
      expect(resAudio.valid).toBe(false);

      const textFile = { size: 500, type: "text/plain", name: "notes.txt" };
      const resText = validateFaviconFile(textFile);
      expect(resText.valid).toBe(false);
    });
  });

  describe("ICO Binary Packaging", () => {
    it("throws if no images are provided to createIco", () => {
      expect(() => createIco([])).toThrow("At least one image entry is required to generate an ICO binary.");
    });

    it("generates a valid binary ICO container with standard ICONDIR header", () => {
      const ico = createIco([
        { width: 16, height: 16, pngBuffer: dummyPngBytes },
        { width: 32, height: 32, pngBuffer: dummyPngBytes },
        { width: 48, height: 48, pngBuffer: dummyPngBytes },
      ]);

      expect(ico).toBeInstanceOf(Uint8Array);
      const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);

      // 1. Check ICONDIR Header (6 bytes)
      expect(view.getUint16(0, true)).toBe(0); // idReserved = 0
      expect(view.getUint16(2, true)).toBe(1); // idType = 1 (.ICO)
      expect(view.getUint16(4, true)).toBe(3); // idCount = 3 images

      // 2. Check Directory Entries (16 bytes each)
      // Entry 0: 16x16
      expect(ico[6]).toBe(16); // width
      expect(ico[7]).toBe(16); // height
      expect(view.getUint16(6 + 4, true)).toBe(1); // planes
      expect(view.getUint16(6 + 6, true)).toBe(32); // bitCount
      expect(view.getUint32(6 + 8, true)).toBe(dummyPngBytes.byteLength); // size
      const offset0 = view.getUint32(6 + 12, true);
      expect(offset0).toBe(6 + 3 * 16); // 54 bytes

      // Entry 1: 32x32
      const entry1Offset = 6 + 16;
      expect(ico[entry1Offset + 0]).toBe(32);
      expect(ico[entry1Offset + 1]).toBe(32);
      const offset1 = view.getUint32(entry1Offset + 12, true);
      expect(offset1).toBe(offset0 + dummyPngBytes.byteLength);

      // Entry 2: 48x48
      const entry2Offset = 6 + 32;
      expect(ico[entry2Offset + 0]).toBe(48);
      expect(ico[entry2Offset + 1]).toBe(48);
      const offset2 = view.getUint32(entry2Offset + 12, true);
      expect(offset2).toBe(offset1 + dummyPngBytes.byteLength);

      // 3. Verify embedded PNG magic bytes at image offsets
      // PNG Signature: 0x89 0x50 0x4E 0x47 (‰PNG)
      expect(ico[offset0]).toBe(0x89);
      expect(ico[offset0 + 1]).toBe(0x50);
      expect(ico[offset0 + 2]).toBe(0x4e);
      expect(ico[offset0 + 3]).toBe(0x47);

      expect(ico[offset1]).toBe(0x89);
      expect(ico[offset1 + 1]).toBe(0x50);
      expect(ico[offset1 + 2]).toBe(0x4e);
      expect(ico[offset1 + 3]).toBe(0x47);
    });

    it("encodes 256px dimensions as 0 in ICO directory according to Windows ICO spec", () => {
      const ico = createIco([
        { width: 256, height: 256, pngBuffer: dummyPngBytes },
      ]);
      expect(ico[6]).toBe(0); // 256 is encoded as 0
      expect(ico[7]).toBe(0); // 256 is encoded as 0
    });
  });

  describe("HTML Snippet & Web Manifest Generation", () => {
    it("generates complete HTML snippet referencing all standard favicon sizes and manifest", () => {
      const snippet = generateFaviconHtmlSnippet();
      expect(snippet).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
      expect(snippet).toContain('sizes="16x16" href="/favicon-16x16.png"');
      expect(snippet).toContain('sizes="32x32" href="/favicon-32x32.png"');
      expect(snippet).toContain('sizes="48x48" href="/favicon-48x48.png"');
      expect(snippet).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">');
      expect(snippet).toContain('sizes="192x192" href="/favicon-192x192.png"');
      expect(snippet).toContain('sizes="512x512" href="/favicon-512x512.png"');
      expect(snippet).toContain('<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#000000">');
      expect(snippet).toContain('<link rel="manifest" href="/site.webmanifest">');
    });

    it("generates a valid monochrome Safari pinned-tab SVG mask", async () => {
      const { generateSafariPinnedTabSvg } = await import("../lib/favicon");
      const fallbackSvg = generateSafariPinnedTabSvg(null);
      expect(fallbackSvg).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">');
      expect(fallbackSvg).toContain('fill="#000000"');

      const data = new Uint8ClampedArray(4 * 4 * 4);
      // Set pixel (1,1) to opaque black
      const idx = (1 * 4 + 1) * 4;
      data[idx + 3] = 255;
      const svg = generateSafariPinnedTabSvg({ data, width: 4, height: 4 });
      expect(svg).toContain('viewBox="0 0 4 4"');
      expect(svg).toContain('<rect x="1" y="1" width="1" height="1"/>');

      // Also handle a white opaque logo on transparent background
      const whiteData = new Uint8ClampedArray(4 * 4 * 4);
      const wIdx = (2 * 4 + 2) * 4;
      whiteData[wIdx] = 255;
      whiteData[wIdx + 1] = 255;
      whiteData[wIdx + 2] = 255;
      whiteData[wIdx + 3] = 255;
      const whiteSvg = generateSafariPinnedTabSvg({ data: whiteData, width: 4, height: 4 });
      expect(whiteSvg).toContain('<rect x="2" y="2" width="1" height="1"/>');
    });

    it("generates valid PWA site.webmanifest JSON string", () => {
      const manifestStr = generateWebManifest("Test Site");
      const parsed = JSON.parse(manifestStr);

      expect(parsed.name).toBe("Test Site");
      expect(parsed.short_name).toBe("Test Site");
      expect(Array.isArray(parsed.icons)).toBe(true);
      expect(parsed.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === "192x192" && i.purpose === "any")).toBe(true);
      expect(parsed.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === "512x512" && i.purpose === "any")).toBe(true);
    });
  });

  describe("Standard Favicon Size Definitions", () => {
    it("includes all required sizes: 16, 32, 48, 180, 192, 512", () => {
      expect(FAVICON_SIZES).toEqual([16, 32, 48, 180, 192, 512]);
      expect(ICO_CONTAINED_SIZES).toEqual([16, 32, 48]);
    });
  });

  describe("ZIP Archive Packaging Verification", () => {
    it("bundles all PNGs, favicon.ico, snippet, and manifest into a readable ZIP", async () => {
      const z = new JSZip();

      // Add PNGs
      for (const size of FAVICON_SIZES) {
        const name = size === 180 ? "apple-touch-icon.png" : `favicon-${size}x${size}.png`;
        z.file(name, dummyPngBytes);
      }

      // Add ICO
      const icoBytes = createIco([
        { width: 16, height: 16, pngBuffer: dummyPngBytes },
        { width: 32, height: 32, pngBuffer: dummyPngBytes },
        { width: 48, height: 48, pngBuffer: dummyPngBytes },
      ]);
      z.file("favicon.ico", icoBytes);

      // Add Manifest & Snippet
      z.file("site.webmanifest", generateWebManifest("Marvedge"));
      z.file("snippet.html", generateFaviconHtmlSnippet());

      const zipBlob = await z.generateAsync({ type: "uint8array" });
      expect(zipBlob.byteLength).toBeGreaterThan(0);

      // Read back ZIP and verify contents
      const unzipped = await JSZip.loadAsync(zipBlob);
      expect(unzipped.file("favicon.ico")).toBeDefined();
      expect(unzipped.file("apple-touch-icon.png")).toBeDefined();
      expect(unzipped.file("favicon-16x16.png")).toBeDefined();
      expect(unzipped.file("favicon-32x32.png")).toBeDefined();
      expect(unzipped.file("favicon-48x48.png")).toBeDefined();
      expect(unzipped.file("favicon-192x192.png")).toBeDefined();
      expect(unzipped.file("favicon-512x512.png")).toBeDefined();
      expect(unzipped.file("site.webmanifest")).toBeDefined();
      expect(unzipped.file("snippet.html")).toBeDefined();

      const icoExtracted = await unzipped.file("favicon.ico")?.async("uint8array");
      expect(icoExtracted?.byteLength).toBe(icoBytes.byteLength);
    });
  });
});
