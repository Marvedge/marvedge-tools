import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageCompressor } from "../ImageTools";
import * as imageLib from "@/lib/image";

async function flushUi(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("ImageCompressor UI integration", () => {
  let container: HTMLDivElement;
  let root: Root;
  let urlCounter = 0;
  const createdUrls: string[] = [];
  const createdBlobs: Blob[] = [];
  const revokedUrls: string[] = [];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    urlCounter = 0;
    createdUrls.length = 0;
    createdBlobs.length = 0;
    revokedUrls.length = 0;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn().mockImplementation((obj: Blob) => {
        createdBlobs.push(obj);
        const u = `blob:img-${++urlCounter}`;
        createdUrls.push(u);
        return u;
      }),
      revokeObjectURL: vi.fn().mockImplementation((u: string) => {
        revokedUrls.push(u);
      }),
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("defaults to preserving original input formats, accurately reports retained originals vs savings, and matches ZIP contents", async () => {
    vi.spyOn(imageLib, "supportsWebpEncoding").mockResolvedValue(true);

    const jpgOrig = new File([new Uint8Array(2000)], "vacation.jpg", { type: "image/jpeg" });
    const pngOrig = new File([new Uint8Array(1000)], "logo.png", { type: "image/png" });
    const corrupt = new File([new Uint8Array([0, 1])], "broken.jpg", { type: "image/jpeg" });

    const compressBatchSpy = vi.spyOn(imageLib, "compressBatch").mockImplementation(async (inputs) => {
      expect(inputs).toHaveLength(3);
      // Verify default per-file format matched each input format!
      const i0 = inputs[0] as imageLib.BatchItemInput;
      const i1 = inputs[1] as imageLib.BatchItemInput;
      expect(i0.options?.format).toBe("image/jpeg");
      expect(i1.options?.format).toBe("image/png");

      return [
        {
          id: i0.id!,
          name: "vacation-compressed.jpg",
          originalName: "vacation.jpg",
          originalSize: 2000,
          compressedSize: 800,
          format: "image/jpeg",
          blob: new Blob([new Uint8Array(800)], { type: "image/jpeg" }),
          width: 800,
          height: 600,
          retainedOriginal: false,
        },
        {
          id: i1.id!,
          name: "logo.png",
          originalName: "logo.png",
          originalSize: 1000,
          compressedSize: 1000,
          format: "image/png",
          blob: pngOrig,
          width: 400,
          height: 400,
          retainedOriginal: true,
          note: "Original file retained (PNG output would not reduce size).",
        },
        {
          id: (inputs[2] as imageLib.BatchItemInput).id!,
          originalName: "broken.jpg",
          originalSize: 2,
          error: "Corrupt image header",
        },
      ];
    });

    const anchorClicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      anchorClicks.push(this.download);
    });

    await act(async () => {
      root.render(<ImageCompressor />);
    });
    await flushUi();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [jpgOrig, pngOrig, corrupt],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    // Default global format select is "auto"
    const selects = Array.from(container.querySelectorAll("select")) as HTMLSelectElement[];
    expect(selects[0]?.value).toBe("auto");

    const compressBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Compress all (3)")
    )!;
    await act(async () => {
      compressBtn.click();
    });
    await flushUi(100);

    expect(compressBatchSpy).toHaveBeenCalledTimes(1);

    // Net savings: 3000 -> 1800 = 1200 saved (40% smaller across 2 images, 1 kept original)
    expect(container.textContent).toContain("Saved 1.2 KB (40% smaller) across 2 images");
    expect(container.textContent).toContain("1 kept original to avoid bloat");
    expect(container.textContent).toContain("Kept original");
    expect(container.textContent).toContain("Original file retained");
    expect(container.textContent).toContain("Corrupt image header");

    // Download ZIP and verify entries match displayed items & sizes
    const blobCountBeforeZip = createdBlobs.length;
    const zipBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download all as ZIP (2 images)")
    )!;
    await act(async () => {
      zipBtn.click();
    });
    await vi.waitFor(() => {
      expect(anchorClicks).toContain("compressed-images.zip");
    });

    const zipBlob = createdBlobs[blobCountBeforeZip];
    expect(zipBlob).toBeInstanceOf(Blob);
    const loadedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
    const zipNames = Object.keys(loadedZip.files);
    expect(zipNames).toEqual(["vacation-compressed.jpg", "logo.png"]);

    const entry0 = await loadedZip.file("vacation-compressed.jpg")!.async("uint8array");
    const entry1 = await loadedZip.file("logo.png")!.async("uint8array");
    expect(entry0.byteLength).toBe(800);
    expect(entry1.byteLength).toBe(1000);
  });

  it("shows WebP browser fallback warning when browser WebP encoding is unsupported", async () => {
    vi.spyOn(imageLib, "supportsWebpEncoding").mockResolvedValue(false);

    await act(async () => {
      root.render(<ImageCompressor />);
    });
    await flushUi();

    const f = new File([new Uint8Array(100)], "photo.jpg", { type: "image/jpeg" });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [f], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    expect(container.textContent).toContain("WebP encoding is unavailable in this browser");
    expect(container.textContent).toContain("WebP (auto JPG/PNG fallback)");
  });
});
