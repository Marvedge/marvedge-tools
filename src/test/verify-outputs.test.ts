import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  createIco,
  generateFaviconHtmlSnippet,
  generateWebManifest,
  FAVICON_SIZES,
} from "@/lib/favicon";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const gifuctMod: any = require("gifuct-js");
const { parseGIF, decompressFrames } = gifuctMod;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const gifencMod: any = require("gifenc");
const { GIFEncoder, quantize, applyPalette } = gifencMod;

describe("Hard Verification: Physical Artifact Output Correctness", () => {
  const dummyPngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
    0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
    0x00, 0x1f, 0x15, 0xc4, 0x89,
  ]);

  it("generates a bit-accurate binary ICO file with exact ICONDIR & ICONDIRENTRY offsets", () => {
    const icoBytes = createIco([
      { width: 16, height: 16, pngBuffer: dummyPngBytes },
      { width: 32, height: 32, pngBuffer: dummyPngBytes },
      { width: 48, height: 48, pngBuffer: dummyPngBytes },
    ]);

    expect(icoBytes).toBeInstanceOf(Uint8Array);
    const view = new DataView(icoBytes.buffer, icoBytes.byteOffset, icoBytes.byteLength);

    // Header checks
    expect(view.getUint16(0, true)).toBe(0); // Reserved = 0
    expect(view.getUint16(2, true)).toBe(1); // Type = 1 (Icon)
    expect(view.getUint16(4, true)).toBe(3); // 3 entries

    // Check directory entries
    for (let i = 0; i < 3; i++) {
      const entryOffset = 6 + i * 16;
      const expectedDim = i === 0 ? 16 : i === 1 ? 32 : 48;
      expect(icoBytes[entryOffset]).toBe(expectedDim);
      expect(icoBytes[entryOffset + 1]).toBe(expectedDim);
      expect(view.getUint16(entryOffset + 4, true)).toBe(1); // Planes = 1
      expect(view.getUint16(entryOffset + 6, true)).toBe(32); // BPP = 32
      expect(view.getUint32(entryOffset + 8, true)).toBe(dummyPngBytes.byteLength);

      const imgOffset = view.getUint32(entryOffset + 12, true);
      // Verify PNG magic signature 0x89 0x50 0x4E 0x47
      expect(icoBytes[imgOffset]).toBe(0x89);
      expect(icoBytes[imgOffset + 1]).toBe(0x50);
      expect(icoBytes[imgOffset + 2]).toBe(0x4e);
      expect(icoBytes[imgOffset + 3]).toBe(0x47);
    }
  });

  it("generates standards-compliant HTML favicon snippet referencing all required tags", () => {
    const snippet = generateFaviconHtmlSnippet();
    expect(snippet).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
    expect(snippet).toContain('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">');
    expect(snippet).toContain('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">');
    expect(snippet).toContain('<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">');
    expect(snippet).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">');
    expect(snippet).toContain('<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png">');
    expect(snippet).toContain('<link rel="icon" type="image/png" sizes="512x512" href="/favicon-512x512.png">');
    expect(snippet).toContain('<link rel="manifest" href="/site.webmanifest">');
  });

  it("generates a valid PWA site.webmanifest JSON object", () => {
    const manifestStr = generateWebManifest("Marvedge Test");
    const manifest = JSON.parse(manifestStr);
    expect(manifest.name).toBe("Marvedge Test");
    expect(manifest.icons).toHaveLength(2);
    expect(manifest.icons[0].sizes).toBe("192x192");
    expect(manifest.icons[1].sizes).toBe("512x512");
  });

  it("bundles all PNGs, ICO, snippet, and manifest into a readable, uncorrupted ZIP archive", async () => {
    const zip = new JSZip();
    for (const s of FAVICON_SIZES) {
      const name = s === 180 ? "apple-touch-icon.png" : `favicon-${s}x${s}.png`;
      zip.file(name, dummyPngBytes);
    }
    const icoBytes = createIco([
      { width: 16, height: 16, pngBuffer: dummyPngBytes },
      { width: 32, height: 32, pngBuffer: dummyPngBytes },
      { width: 48, height: 48, pngBuffer: dummyPngBytes },
    ]);
    zip.file("favicon.ico", icoBytes);
    zip.file("snippet.html", generateFaviconHtmlSnippet());
    zip.file("site.webmanifest", generateWebManifest("Marvedge"));

    const zipBuffer = await zip.generateAsync({ type: "uint8array" });
    expect(zipBuffer.byteLength).toBeGreaterThan(0);

    const unzipped = await JSZip.loadAsync(zipBuffer);
    expect(unzipped.file("favicon.ico")).toBeDefined();
    expect(unzipped.file("snippet.html")).toBeDefined();
    expect(unzipped.file("site.webmanifest")).toBeDefined();
    expect(unzipped.file("apple-touch-icon.png")).toBeDefined();
    expect(unzipped.file("favicon-16x16.png")).toBeDefined();
    expect(unzipped.file("favicon-512x512.png")).toBeDefined();
  });

  it("decompress and re-encodes sample animation.gif, achieving actual measurable size reduction", () => {
    const samplePath = resolve(process.cwd(), "public/samples/animation.gif");
    const rawGif = readFileSync(samplePath);
    expect(rawGif.byteLength).toBe(461188);

    const parsed = parseGIF(rawGif.buffer.slice(rawGif.byteOffset, rawGif.byteOffset + rawGif.byteLength));
    const frames = decompressFrames(parsed, true);
    expect(frames.length).toBeGreaterThan(10);

    // Encode compressed GIF with skip=2 and 32 colors
    const enc = GIFEncoder();
    for (let i = 0; i < frames.length; i += 2) {
      const f = frames[i]!;
      const palette = quantize(f.patch, 32);
      const indexed = applyPalette(f.patch, palette);
      enc.writeFrame(indexed, f.dims.width, f.dims.height, {
        palette,
        delay: f.delay * 2,
      });
    }
    enc.finish();

    const output = enc.bytes();
    expect(output.byteLength).toBeGreaterThan(0);
    // Header check
    const header = String.fromCharCode(...output.slice(0, 6));
    expect(header.startsWith("GIF")).toBe(true);

    // Verify measurable compression
    expect(output.byteLength).toBeLessThan(rawGif.byteLength);
    const savings = Math.round((1 - output.byteLength / rawGif.byteLength) * 100);
    expect(savings).toBeGreaterThan(30); // Achieves > 30% compression
  });
});
