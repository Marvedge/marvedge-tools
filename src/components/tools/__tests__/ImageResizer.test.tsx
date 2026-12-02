import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InteractiveCropper } from "../InteractiveCropper";
import { ImageResizer } from "../ImageTools";
import type { CropRect } from "@/lib/image";

let objectUrlCounter = 0;
const createdUrls: string[] = [];
const revokedUrls: string[] = [];

function createPointerEvent(type: string, clientX: number, clientY: number, pointerId = 1) {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as unknown as PointerEvent;
  Object.defineProperty(evt, "clientX", { value: clientX });
  Object.defineProperty(evt, "clientY", { value: clientY });
  Object.defineProperty(evt, "pointerId", { value: pointerId });
  return evt;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("InteractiveCropper & ImageResizer UI regression tests", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    objectUrlCounter = 0;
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
          getImageData: vi.fn().mockReturnValue({ data: new Uint8Array(4) }),
          putImageData: vi.fn(),
          imageSmoothingEnabled: true,
          imageSmoothingQuality: "high",
        };
      }
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toDataURL = vi.fn().mockReturnValue("data:image/png;base64,");
    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb, type) => {
      cb(new Blob(["mock-blob-bytes"], { type: type || "image/jpeg" }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockImplementation(async () => ({
        width: 800,
        height: 600,
        close: vi.fn(),
      }))
    );

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn().mockImplementation(() => {
        const url = `blob:mock-${++objectUrlCounter}`;
        createdUrls.push(url);
        return url;
      }),
      revokeObjectURL: vi.fn().mockImplementation((url: string) => {
        revokedUrls.push(url);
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

  it("supports all 8 crop handles, touch-action none, and pointercancel / lostpointercapture", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 800;
    const onChange = vi.fn<(c: CropRect) => void>();

    await act(async () => {
      root.render(
        <InteractiveCropper
          canvas={canvas}
          crop={{ x: 200, y: 200, width: 400, height: 300 }}
          onChange={onChange}
        />
      );
    });

    const cropContainer = container.querySelector('[data-testid="interactive-crop-container"]') as HTMLElement;
    expect(cropContainer).not.toBeNull();
    expect(cropContainer.style.touchAction).toBe("none");

    cropContainer.getBoundingClientRect = () =>
      ({ width: 1000, height: 800, top: 0, left: 0, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => {} }) as DOMRect;

    const handles = [
      "crop-handle-n",
      "crop-handle-s",
      "crop-handle-e",
      "crop-handle-w",
      "crop-handle-nw",
      "crop-handle-ne",
      "crop-handle-sw",
      "crop-handle-se",
    ] as const;

    for (const testId of handles) {
      onChange.mockClear();
      const handle = container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
      expect(handle).not.toBeNull();
      expect(handle.style.touchAction).toBe("none");

      await act(async () => {
        handle.dispatchEvent(createPointerEvent("pointerdown", 100, 100));
      });
      await act(async () => {
        cropContainer.dispatchEvent(createPointerEvent("pointermove", 120, 120));
      });
      expect(onChange).toHaveBeenCalledTimes(1);

      // Cancel drag cleanly via pointercancel
      await act(async () => {
        cropContainer.dispatchEvent(createPointerEvent("pointercancel", 120, 120));
      });
      onChange.mockClear();
      await act(async () => {
        cropContainer.dispatchEvent(createPointerEvent("pointermove", 150, 150));
      });
      expect(onChange).not.toHaveBeenCalled();
    }

    // Also verify lostpointercapture terminates drag
    const nHandle = container.querySelector('[data-testid="crop-handle-n"]') as HTMLElement;
    await act(async () => {
      nHandle.dispatchEvent(createPointerEvent("pointerdown", 100, 100));
    });
    await act(async () => {
      cropContainer.dispatchEvent(createPointerEvent("lostpointercapture", 100, 100));
    });
    onChange.mockClear();
    await act(async () => {
      cropContainer.dispatchEvent(createPointerEvent("pointermove", 200, 200));
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("handles async processing errors without infinite loading and cleans up object URLs", async () => {
    vi.useFakeTimers();

    await act(async () => {
      root.render(<ImageResizer />);
    });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "photo.jpg", {
      type: "image/jpeg",
    });

    await act(async () => {
      Object.defineProperty(input, "files", { value: [validFile], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(createdUrls.length).toBeGreaterThanOrEqual(1);

    // Cause canvas.toBlob to fail asynchronously on next change
    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb) => {
      cb(null);
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    const wInput = container.querySelectorAll('input[type="number"]')[0] as HTMLInputElement;
    await act(async () => {
      setInputValue(wInput, "400");
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    const alertEl = container.querySelector('[role="alert"]');
    expect(alertEl?.textContent).toBeTruthy();
    expect(container.textContent).not.toContain("Matching your target size…");

    // Click New image and check object URL revocation
    const newImageBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("New image")
    );
    expect(newImageBtn).toBeTruthy();
    await act(async () => {
      newImageBtn!.click();
    });

    expect(revokedUrls.length).toBeGreaterThanOrEqual(1);
    vi.useRealTimers();
  });

  it("supports batch aspect ratio lock, clears stale results on config changes, isolates failures, and revokes batch URLs", async () => {
    await act(async () => {
      root.render(<ImageResizer />);
    });

    // Switch to Batch Resizer
    const batchTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Batch Resizer")
    )!;
    await act(async () => {
      batchTab.click();
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const goodFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "good.jpg", {
      type: "image/jpeg",
    });
    const badFile = new File([new Uint8Array([0x00, 0x11, 0x22])], "bad.jpg", {
      type: "image/jpeg",
    });

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [goodFile, badFile], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Test Batch Lock Aspect Ratio checkbox
    const lockCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(lockCheckbox.checked).toBe(false);
    await act(async () => {
      lockCheckbox.click();
    });
    expect(lockCheckbox.checked).toBe(true);

    const numInputs = container.querySelectorAll('input[type="number"]');
    const batchWInput = numInputs[0] as HTMLInputElement;
    const batchHInput = numInputs[1] as HTMLInputElement;
    expect(batchWInput.value).toBe("800");
    expect(batchHInput.value).toBe("600");

    // Changing width to 400 updates height to 300 (4:3 ratio)
    await act(async () => {
      setInputValue(batchWInput, "400");
    });
    expect(batchHInput.value).toBe("300");

    // Changing height back to 600 updates width to 800
    await act(async () => {
      setInputValue(batchHInput, "600");
    });
    expect(batchWInput.value).toBe("800");

    // Run Resize all
    const resizeAllBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Resize all")
    )!;
    await act(async () => {
      resizeAllBtn.click();
    });

    // Good file succeeds and bad file fails independently
    const cards = container.querySelectorAll('[data-testid="resizer-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain("good-800x600.jpg");
    expect(cards[1].textContent).toContain("Unsupported or invalid image content");

    const revokedBeforeConfigChange = revokedUrls.length;

    // Changing configuration clears stale results and revokes resized object URLs
    await act(async () => {
      setInputValue(batchWInput, "400");
    });

    expect(container.querySelectorAll('[data-testid="resized-name"]')).toHaveLength(0);
    expect(revokedUrls.length).toBeGreaterThan(revokedBeforeConfigChange);

    // Replacing batch files revokes old original URLs
    const revokedBeforeReplace = revokedUrls.length;
    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [goodFile], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(revokedUrls.length).toBeGreaterThan(revokedBeforeReplace);

    // Unmount revokes remaining original URL
    const revokedBeforeUnmount = revokedUrls.length;
    await act(async () => {
      root.unmount();
    });
    expect(revokedUrls.length).toBeGreaterThan(revokedBeforeUnmount);
  });

  it("rejects PNG format on JPEG-only India presets in the compliance badge", async () => {
    vi.useFakeTimers();

    await act(async () => {
      root.render(<ImageResizer />);
    });

    const indiaTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("India Document")
    )!;
    await act(async () => {
      indiaTab.click();
    });

    // Select verified IBPS photo preset (200x230, 20-50 KB, JPEG)
    const ibpsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("IBPS / banking photo")
    )!;
    await act(async () => {
      ibpsBtn.click();
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "portrait.jpg", {
      type: "image/jpeg",
    });

    // Provide a 30 KB mock output blob
    HTMLCanvasElement.prototype.toBlob = vi.fn().mockImplementation((cb, type) => {
      cb(new Blob([new Uint8Array(30 * 1024)], { type: type || "image/jpeg" }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [validFile], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Re-apply IBPS preset after image load so w=200, h=230
    const ibpsBtnAfter = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("IBPS / banking photo")
    )!;
    await act(async () => {
      ibpsBtnAfter.click();
    });

    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(container.textContent).toContain("Official Portal Compliance: Verified");

    // Switch format select to PNG
    const formatSelect = container.querySelector("select") as HTMLSelectElement;
    await act(async () => {
      formatSelect.value = "image/png";
      formatSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(container.textContent).not.toContain("Official Portal Compliance: Verified");
    expect(container.textContent).toContain("Compliance Action Required");
    expect(container.textContent).toContain("Portal requires JPEG format (current: PNG).");

    vi.useRealTimers();
  });
});
