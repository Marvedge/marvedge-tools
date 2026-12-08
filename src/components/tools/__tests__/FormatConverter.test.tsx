import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { FormatConverter } from "../ImageTools";
import { SUPPORTED_IMAGE_MIME_TYPES } from "@/lib/image";

const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let urlCounter = 0;
const createdUrls: string[] = [];
const revokedUrls: string[] = [];

describe("FormatConverter UI component regression tests", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    urlCounter = 0;
    createdUrls.length = 0;
    revokedUrls.length = 0;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation((contextId) => {
      if (contextId === "2d") {
        return {
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        };
      }
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb, type) => {
      cb(new Blob(["converted-bytes"], { type: type || "image/png" }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockImplementation(async () => ({
        width: 320,
        height: 240,
        close: vi.fn(),
      }))
    );

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn().mockImplementation(() => {
        const u = `blob:conv-${++urlCounter}`;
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
    vi.restoreAllMocks();
  });

  it("restricts upload accept attribute to decoder-supported image MIME types", async () => {
    await act(async () => {
      root.render(<FormatConverter />);
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput.getAttribute("accept")).toBe(SUPPORTED_IMAGE_MIME_TYPES.join(","));
  });

  it("clears stale results on format change, does not claim transparency recovery, and revokes URLs on replace/clear/unmount", async () => {
    await act(async () => {
      root.render(<FormatConverter />);
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const f1 = new File([JPEG_HEADER], "photo.jpg", { type: "image/jpeg" });
    const f2 = new File([PNG_HEADER], "logo.png", { type: "image/png" });

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [f1, f2], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(createdUrls).toHaveLength(2);
    expect(container.textContent).toContain("Preserves existing transparency");
    expect(container.textContent).not.toContain("recover");

    const convertBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Convert 2 files")
    )!;
    await act(async () => {
      convertBtn.click();
    });

    const names = Array.from(container.querySelectorAll('[data-testid="converted-name"]')).map(
      (n) => n.textContent
    );
    expect(names).toEqual(["photo.png", "logo.png"]);

    // Switching format to JPG clears stale PNG results and revokes converted URLs
    const jpgBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "JPG"
    )!;
    const revokedBeforeFormatChange = revokedUrls.length;
    await act(async () => {
      jpgBtn.click();
    });

    expect(revokedUrls.length).toBe(revokedBeforeFormatChange + 2);
    expect(container.textContent).toContain("transparent areas become white");
    expect(
      Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Save")
    ).toBe(false);

    // Clear removes all files and revokes original URLs
    const clearBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Clear"
    )!;
    await act(async () => {
      clearBtn.click();
    });
    expect(container.querySelectorAll('[data-testid="converter-card"]')).toHaveLength(0);
    expect(new Set(revokedUrls)).toEqual(new Set(createdUrls));
  });

  it("reports ZIP creation errors gracefully and allows retrying ZIP download", async () => {
    await act(async () => {
      root.render(<FormatConverter />);
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const f1 = new File([JPEG_HEADER], "a.jpg", { type: "image/jpeg" });
    const f2 = new File([PNG_HEADER], "b.png", { type: "image/png" });

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [f1, f2], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const convertBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Convert 2 files")
    )!;
    await act(async () => {
      convertBtn.click();
    });

    const zipBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download all as ZIP")
    )!;

    const genSpy = vi
      .spyOn(JSZip.prototype, "generateAsync")
      .mockRejectedValueOnce(new Error("ZIP generation failed"));

    await act(async () => {
      zipBtn.click();
    });

    expect(container.textContent).toContain("ZIP generation failed");
    expect(zipBtn.disabled).toBe(false);

    await act(async () => {
      zipBtn.click();
    });

    expect(container.textContent).not.toContain("ZIP generation failed");
    expect(genSpy).toHaveBeenCalledTimes(2);
  });

  it("handles mixed valid/invalid batch and recovers after conversion failure", async () => {
    await act(async () => {
      root.render(<FormatConverter />);
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const good = new File([JPEG_HEADER], "good.jpg", { type: "image/jpeg" });
    const bad = new File([new Uint8Array([0x12, 0x34])], "bad.jpg", { type: "image/jpeg" });

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [good, bad], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Simulate temporary encoder failure on first attempt
    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb) => cb(null)) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    const convertBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Convert 2 files")
    )!;
    await act(async () => {
      convertBtn.click();
    });

    expect(container.textContent).toContain("2 files failed to convert");
    expect(convertBtn.disabled).toBe(false);

    // Restore encoder and retry conversion -> good succeeds while bad still fails gracefully
    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb, type) => {
      cb(new Blob(["ok"], { type: type || "image/png" }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    await act(async () => {
      convertBtn.click();
    });

    expect(container.textContent).toContain("1 file failed to convert");
    expect(container.textContent).toContain("good.png");
    expect(container.textContent).toContain("Unsupported or invalid image content");

    // Unmount revokes remaining URLs
    const revokedBeforeUnmount = revokedUrls.length;
    await act(async () => {
      root.unmount();
    });
    expect(revokedUrls.length).toBeGreaterThan(revokedBeforeUnmount);
  });
});
