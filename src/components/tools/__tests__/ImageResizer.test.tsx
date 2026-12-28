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

  it("handles all 10 Reset Crop and aspect-ratio switching scenarios without stale crop state", async () => {
    vi.useFakeTimers();

    await act(async () => {
      root.render(<ImageResizer />);
    });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "landscape.jpg", {
      type: "image/jpeg",
    });

    await act(async () => {
      Object.defineProperty(input, "files", { value: [validFile], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    const cropContainer = container.querySelector('[data-testid="interactive-crop-container"]') as HTMLElement;
    cropContainer.getBoundingClientRect = () =>
      ({ width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => {} }) as DOMRect;

    // Trigger resize measurement inside InteractiveCropper
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    const getAspectBtn = (label: string) =>
      Array.from(container.querySelectorAll('[role="group"][aria-label="Crop aspect ratio"] button')).find(
        (b) => b.textContent?.trim() === label
      ) as HTMLButtonElement;

    const getResetBtn = () =>
      Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Reset crop")
      ) as HTMLButtonElement;

    const getCropText = () =>
      Array.from(container.querySelectorAll("span")).find((s) =>
        s.textContent?.includes("Interactive Crop (")
      )?.textContent || "";

    const dragSeInward = async (dx = -150, dy = -150) => {
      const seHandle = container.querySelector('[data-testid="crop-handle-se"]') as HTMLElement;
      await act(async () => {
        seHandle.dispatchEvent(createPointerEvent("pointerdown", 600, 500));
      });
      await act(async () => {
        cropContainer.dispatchEvent(createPointerEvent("pointermove", 600 + dx, 500 + dy));
      });
      await act(async () => {
        cropContainer.dispatchEvent(createPointerEvent("pointerup", 600 + dx, 500 + dy));
      });
    };

    const ratios: Array<{ label: string; expectedDims: string; w: string; h: string }> = [
      { label: "Free", expectedDims: "800 × 600 px", w: "800", h: "600" },
      { label: "1:1", expectedDims: "600 × 600 px", w: "600", h: "600" },
      { label: "4:3", expectedDims: "800 × 600 px", w: "800", h: "600" },
      { label: "16:9", expectedDims: "800 × 450 px", w: "800", h: "450" },
      { label: "3:2", expectedDims: "800 × 533 px", w: "800", h: "533" },
      { label: "35:45", expectedDims: "467 × 600 px", w: "467", h: "600" },
    ];

    // Scenarios 1-6: Select each ratio -> adjust crop via handle -> Reset Crop
    for (const r of ratios) {
      await act(async () => {
        getAspectBtn(r.label).click();
      });
      expect(getAspectBtn(r.label).getAttribute("aria-pressed")).toBe("true");
      expect(getCropText()).toContain(r.expectedDims);

      await dragSeInward(-160, -120);
      expect(getCropText()).not.toContain(r.expectedDims);

      await act(async () => {
        getResetBtn().click();
      });
      expect(getAspectBtn(r.label).getAttribute("aria-pressed")).toBe("true");
      expect(getCropText()).toContain(r.expectedDims);

      const numInputs = container.querySelectorAll('input[type="number"]');
      expect((numInputs[0] as HTMLInputElement).value).toBe(r.w);
      expect((numInputs[1] as HTMLInputElement).value).toBe(r.h);
    }

    // Scenario 7: Switch between several ratios -> adjust crop -> Reset
    await act(async () => {
      getAspectBtn("1:1").click();
      getAspectBtn("16:9").click();
      getAspectBtn("3:2").click();
    });
    await dragSeInward(-120, -100);
    await act(async () => {
      getResetBtn().click();
    });
    expect(getAspectBtn("3:2").getAttribute("aria-pressed")).toBe("true");
    expect(getCropText()).toContain("800 × 533 px");

    // Scenario 8: Change ratios repeatedly without manual adjustment
    await act(async () => {
      getAspectBtn("35:45").click();
      getAspectBtn("1:1").click();
      getAspectBtn("Free").click();
      getAspectBtn("16:9").click();
    });
    expect(getCropText()).toContain("800 × 450 px");

    // Scenario 9: Reset twice consecutively produces identical state
    await dragSeInward(-100, -80);
    await act(async () => {
      getResetBtn().click();
    });
    const firstResetCrop = getCropText();
    await act(async () => {
      getResetBtn().click();
    });
    expect(getCropText()).toBe(firstResetCrop);
    expect(getAspectBtn("16:9").getAttribute("aria-pressed")).toBe("true");

    // Scenario 10: Change ratio after resetting
    await act(async () => {
      getAspectBtn("1:1").click();
    });
    expect(getAspectBtn("1:1").getAttribute("aria-pressed")).toBe("true");
    expect(getCropText()).toContain("600 × 600 px");

    vi.useRealTimers();
  });

  it("enforces integer dimension validation (>= 1) in UI and blocks export of invalid values", async () => {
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

    const numInputs = container.querySelectorAll('input[type="number"]');
    const wInput = numInputs[0] as HTMLInputElement;
    const hInput = numInputs[1] as HTMLInputElement;
    expect(wInput.getAttribute("min")).toBe("1");
    expect(wInput.getAttribute("step")).toBe("1");
    expect(hInput.getAttribute("min")).toBe("1");
    expect(hInput.getAttribute("step")).toBe("1");

    // Unlock aspect ratio so independent width/height invalid combinations can be tested
    const lockCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      lockCheckbox.click();
    });

    const getDownloadBtn = () =>
      Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Download")
      ) as HTMLButtonElement;

    for (const invalidVal of ["0", "-10", "0.34", "1.5", ""]) {
      await act(async () => {
        setInputValue(wInput, invalidVal);
      });
      await act(async () => {
        vi.advanceTimersByTime(250);
      });
      const alertEl = container.querySelector('[role="alert"]');
      expect(alertEl?.textContent).toBe("Please enter a whole number greater than or equal to 1.");
      expect(getDownloadBtn().disabled).toBe(true);
    }

    // Editing height to valid integer while width is still decimal ("1.5") must preserve error
    await act(async () => {
      setInputValue(wInput, "1.5");
    });
    await act(async () => {
      setInputValue(hInput, "576");
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Please enter a whole number greater than or equal to 1."
    );
    expect(getDownloadBtn().disabled).toBe(true);

    // Extremely large dimensions (> 16384)
    await act(async () => {
      setInputValue(wInput, "20000");
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("16384px");
    expect(getDownloadBtn().disabled).toBe(true);

    // Valid integer inputs ("1024", "576", and "1") clear errors and enable export
    await act(async () => {
      setInputValue(wInput, "1024");
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(getDownloadBtn().disabled).toBe(false);

    await act(async () => {
      setInputValue(wInput, "1");
    });
    await act(async () => {
      setInputValue(hInput, "1");
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(getDownloadBtn().disabled).toBe(false);

    vi.useRealTimers();
  });

  it("displays accurate output info popover on hover, focus, and touch without stale data or redundant exports", async () => {
    vi.useFakeTimers();

    const mockToBlob = vi.fn().mockImplementation((cb: BlobCallback, type?: string) => {
      const bytes = type === "image/png" ? 4096 : 2048;
      cb(new Blob([new Uint8Array(bytes)], { type: type || "image/jpeg" }));
    });
    HTMLCanvasElement.prototype.toBlob = mockToBlob as unknown as typeof HTMLCanvasElement.prototype.toBlob;

    await act(async () => {
      root.render(<ImageResizer />);
    });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "portrait.jpg", {
      type: "image/jpeg",
    });

    await act(async () => {
      Object.defineProperty(input, "files", { value: [validFile], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    // Hidden by default
    expect(container.querySelector('[data-testid="download-info-popover"]')).toBeNull();

    const wrapper = container.querySelector('[data-testid="download-preview-wrapper"]') as HTMLElement;
    const downloadBtn = Array.from(wrapper.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download")
    ) as HTMLButtonElement;
    const infoBtn = wrapper.querySelector('button[aria-label="Toggle output details"]') as HTMLButtonElement;
    expect(wrapper).not.toBeNull();

    const toBlobCountBeforeHover = mockToBlob.mock.calls.length;

    // Hover opens popover with accurate data
    await act(async () => {
      downloadBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const popover = container.querySelector('[data-testid="download-info-popover"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain("800 × 600 px");
    expect(popover.textContent).toContain("JPG");
    expect(popover.textContent).toContain("2.0 KB");
    expect(popover.textContent).toContain("No target set");
    expect(popover.textContent).toContain("92%");

    // Hover did NOT trigger unnecessary re-export
    expect(mockToBlob.mock.calls.length).toBe(toBlobCountBeforeHover);

    // Moving pointer into popover keeps it visible
    await act(async () => {
      downloadBtn.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: popover }));
      popover.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: downloadBtn }));
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).not.toBeNull();

    // Moving pointer outside wrapper hides it
    await act(async () => {
      wrapper.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).toBeNull();

    // Keyboard focus reveals popover and Escape hides it
    await act(async () => {
      downloadBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).not.toBeNull();
    await act(async () => {
      wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).toBeNull();

    // Touch tap toggles open and closed
    await act(async () => {
      infoBtn.click();
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).not.toBeNull();
    await act(async () => {
      infoBtn.click();
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).toBeNull();

    // Tapping outside closes touch-opened popover
    await act(async () => {
      infoBtn.click();
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="download-info-popover"]')).toBeNull();

    // Changing format invalidates stale file size immediately, then updates once regenerated
    const formatSelect = container.querySelectorAll("select")[1] as HTMLSelectElement;
    await act(async () => {
      formatSelect.value = "image/png";
      formatSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      downloadBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const pendingPopover = container.querySelector('[data-testid="download-info-popover"]')!;
    expect(pendingPopover.textContent).toContain("PNG");
    expect(pendingPopover.textContent).not.toContain("2.0 KB");

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    const updatedPopover = container.querySelector('[data-testid="download-info-popover"]')!;
    expect(updatedPopover.textContent).toContain("PNG");
    expect(updatedPopover.textContent).toContain("4.0 KB");
    expect(updatedPopover.textContent).toContain("Lossless (PNG)");

    vi.useRealTimers();
  });
});
