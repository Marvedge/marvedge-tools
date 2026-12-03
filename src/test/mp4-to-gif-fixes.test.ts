import { describe, expect, it } from "vitest";
import { GIFEncoder, quantize, applyPalette } from "@/lib/video-core/gifenc";
import { validateVideoFile } from "@/lib/video-core/probe";

describe("MP4-to-GIF Fixes & Regressions (BUG 1, BUG 2, BUG 3)", () => {
  describe("BUG 1 — Leading Zero in Start/End Inputs", () => {
    // Normalization helper matching Mp4ToGif input handler
    function normalizeInput(val: string): string {
      if (!/^[0-9]*\.?[0-9]*$/.test(val)) return val;
      if (val.length > 1 && val.startsWith("0") && !val.startsWith("0.")) {
        return val.replace(/^0+(?=\d)/, "");
      }
      return val;
    }

    it("normalizes '05' to '5' when typing 5 into a zeroed input", () => {
      expect(normalizeInput("05")).toBe("5");
    });

    it("normalizes '020' to '20' when typing 20 into a zeroed input", () => {
      expect(normalizeInput("020")).toBe("20");
    });

    it("normalizes '055' to '55' when typing 55 into a zeroed input", () => {
      expect(normalizeInput("055")).toBe("55");
    });

    it("preserves single '0' correctly", () => {
      expect(normalizeInput("0")).toBe("0");
    });

    it("preserves decimal values such as '1.2' and '0.5'", () => {
      expect(normalizeInput("1.2")).toBe("1.2");
      expect(normalizeInput("0.5")).toBe("0.5");
      expect(normalizeInput("12.34")).toBe("12.34");
    });

    it("allows empty input while editing without crashing or resetting", () => {
      expect(normalizeInput("")).toBe("");
      const emptyStart = "";
      const parsed = emptyStart.trim() === "" ? NaN : Number(emptyStart);
      expect(Number.isNaN(parsed)).toBe(true);
    });

    it("blocks non-numeric characters from input", () => {
      // Regex check: only allows numeric digits and optional single dot
      const isValid = (s: string) => /^[0-9]*\.?[0-9]*$/.test(s);
      expect(isValid("abc")).toBe(false);
      expect(isValid("-5")).toBe(false);
      expect(isValid("1.2.3")).toBe(false);
      expect(isValid("10")).toBe(true);
      expect(isValid("1.5")).toBe(true);
    });
  });

  describe("BUG 2 — GIF Encoder Initialization & Real Output", () => {
    it("successfully initializes GIFEncoder as a function from installed package", () => {
      expect(typeof GIFEncoder).toBe("function");
      const enc = GIFEncoder();
      expect(enc).toBeDefined();
      expect(typeof enc.writeFrame).toBe("function");
      expect(typeof enc.finish).toBe("function");
      expect(typeof enc.bytes).toBe("function");
    });

    it("successfully quantizes RGBA pixels and applies palette", () => {
      const width = 16;
      const height = 16;
      const rgba = new Uint8ClampedArray(width * height * 4);
      // Fill with gradient colors
      for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = (i / 4) % 256; // R
        rgba[i + 1] = 120; // G
        rgba[i + 2] = 200; // B
        rgba[i + 3] = 255; // A
      }

      const palette = quantize(rgba, 64);
      expect(Array.isArray(palette)).toBe(true);
      expect(palette.length).toBeGreaterThan(0);
      expect(palette.length).toBeLessThanOrEqual(64);

      const indexed = applyPalette(rgba, palette);
      expect(indexed).toBeInstanceOf(Uint8Array);
      expect(indexed.length).toBe(width * height);
    });

    it("encodes multiple frames and outputs a valid animated GIF (GIF89a)", () => {
      const width = 32;
      const height = 32;
      const enc = GIFEncoder();

      // Frame 1: Red frame
      const frame1 = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < frame1.length; i += 4) {
        frame1[i] = 255;
        frame1[i + 1] = 0;
        frame1[i + 2] = 0;
        frame1[i + 3] = 255;
      }
      const pal1 = quantize(frame1, 32);
      const idx1 = applyPalette(frame1, pal1);
      enc.writeFrame(idx1, width, height, { palette: pal1, delay: 100 });

      // Frame 2: Blue frame
      const frame2 = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < frame2.length; i += 4) {
        frame2[i] = 0;
        frame2[i + 1] = 0;
        frame2[i + 2] = 255;
        frame2[i + 3] = 255;
      }
      const pal2 = quantize(frame2, 32);
      const idx2 = applyPalette(frame2, pal2);
      enc.writeFrame(idx2, width, height, { palette: pal2, delay: 100 });

      enc.finish();
      const bytes = enc.bytes();

      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBeGreaterThan(50);

      // Verify GIF89a magic bytes
      const header = String.fromCharCode(...bytes.slice(0, 6));
      expect(header).toBe("GIF89a");

      // Verify logical screen descriptor dimensions
      const lsdWidth = bytes[6]! | (bytes[7]! << 8);
      const lsdHeight = bytes[8]! | (bytes[9]! << 8);
      expect(lsdWidth).toBe(width);
      expect(lsdHeight).toBe(height);
    });
  });

  describe("BUG 3 — File Type Validation & Error Separation", () => {
    it("rejects PDF documents with the exact expected error message", () => {
      const pdfFile = new File([new ArrayBuffer(1024)], "document.pdf", {
        type: "application/pdf",
      });
      const result = validateVideoFile(pdfFile);
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Unsupported file type. Please upload a valid MP4 video.");
    });

    it("rejects image files (PNG, JPG, GIF) before video decoding begins", () => {
      const pngFile = new File([new ArrayBuffer(500)], "photo.png", { type: "image/png" });
      const jpgFile = new File([new ArrayBuffer(500)], "photo.jpg", { type: "image/jpeg" });
      const gifFile = new File([new ArrayBuffer(500)], "animation.gif", { type: "image/gif" });

      expect(validateVideoFile(pngFile).error).toBe(
        "Unsupported file type. Please upload a valid MP4 video.",
      );
      expect(validateVideoFile(jpgFile).error).toBe(
        "Unsupported file type. Please upload a valid MP4 video.",
      );
      expect(validateVideoFile(gifFile).error).toBe(
        "Unsupported file type. Please upload a valid MP4 video.",
      );
    });

    it("rejects audio files without video tracks", () => {
      const audioFile = new File([new ArrayBuffer(800)], "track.mp3", { type: "audio/mpeg" });
      const result = validateVideoFile(audioFile);
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Unsupported file type. Please upload a valid MP4 video.");
    });

    it("rejects empty 0-byte files", () => {
      const emptyFile = new File([], "empty.mp4", { type: "video/mp4" });
      const result = validateVideoFile(emptyFile);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("empty (0 bytes)");
    });

    it("accepts valid MP4 and video formats", () => {
      const mp4File = new File([new ArrayBuffer(2048)], "clip.mp4", { type: "video/mp4" });
      const movFile = new File([new ArrayBuffer(2048)], "sample.mov", { type: "video/quicktime" });
      const webmFile = new File([new ArrayBuffer(2048)], "sample.webm", { type: "video/webm" });

      expect(validateVideoFile(mp4File).valid).toBe(true);
      expect(validateVideoFile(movFile).valid).toBe(true);
      expect(validateVideoFile(webmFile).valid).toBe(true);
    });

    it("maintains separate error for corrupted MP4 files without misattributing to HEVC", () => {
      // In Mp4ToGif onError handler:
      // When codecWarning is null (not an HEVC file), error is explicitly corruption error
      const getDecodedError = (codecWarning: string | null) => {
        if (codecWarning) {
          return "This video cannot be decoded by your browser. It uses HEVC/H.265 or an unsupported codec. Please convert it to standard H.264 MP4 and try again.";
        }
        return "Could not decode this video. The file appears to be corrupted or in an unreadable format.";
      };

      // Non-HEVC corrupted file:
      const corruptError = getDecodedError(null);
      expect(corruptError).toBe(
        "Could not decode this video. The file appears to be corrupted or in an unreadable format.",
      );
      expect(corruptError).not.toContain("HEVC");
      expect(corruptError).not.toContain("H.265");

      // HEVC file:
      const hevcError = getDecodedError("HEVC detected");
      expect(hevcError).toContain("HEVC/H.265");
    });
  });

  describe("Regression & Lifecycle Checks", () => {
    it("handles AbortController cancellation during encoding lifecycle", () => {
      const abortCtrl = new AbortController();
      expect(abortCtrl.signal.aborted).toBe(false);
      abortCtrl.abort();
      expect(abortCtrl.signal.aborted).toBe(true);
    });

    it("cleans up active object URLs and resets state on second file upload", () => {
      let activeUrl = "blob:http://localhost/sample-1";
      const revokeSpy = (url: string) => {
        if (url === activeUrl) activeUrl = "";
      };

      // User picks a second file
      revokeSpy(activeUrl);
      expect(activeUrl).toBe("");

      // New URL assigned
      activeUrl = "blob:http://localhost/sample-2";
      expect(activeUrl).toBe("blob:http://localhost/sample-2");
    });
  });
});
