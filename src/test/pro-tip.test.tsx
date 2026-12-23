import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ProTip, type ProTipItem } from "@/components/tools/ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_TIPS: readonly ProTipItem[] = [
  { heading: "Tip One", body: "First tip body" },
  { heading: "Tip Two", body: "Second tip body" },
  { heading: "Tip Three", body: "Third tip body" },
];

function renderTip(ui: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(ui);
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Rotating ProTip Component", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("rotates automatically through all tips every 5.5 seconds and loops back to the first", () => {
    const { container, unmount } = renderTip(<ProTip tips={SAMPLE_TIPS} />);

    expect(container.textContent).toContain("First tip body");

    act(() => {
      vi.advanceTimersByTime(5500 + 200);
    });
    expect(container.textContent).toContain("Second tip body");

    act(() => {
      vi.advanceTimersByTime(5500 + 200);
    });
    expect(container.textContent).toContain("Third tip body");

    act(() => {
      vi.advanceTimersByTime(5500 + 200);
    });
    expect(container.textContent).toContain("First tip body");

    unmount();
  });

  it("pauses on mouse hover and resumes when mouse leaves", () => {
    const { container, unmount } = renderTip(<ProTip tips={SAMPLE_TIPS} />);
    const region = container.querySelector('[role="region"][aria-label="Pro tips"]') as HTMLElement;
    expect(region).toBeTruthy();

    act(() => {
      region.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(container.textContent).toContain("First tip body");

    act(() => {
      region.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(5500 + 200);
    });
    expect(container.textContent).toContain("Second tip body");

    unmount();
  });

  it("pauses on keyboard focus and resumes when focus leaves", () => {
    const { container, unmount } = renderTip(<ProTip tips={SAMPLE_TIPS} />);
    const region = container.querySelector('[role="region"][aria-label="Pro tips"]') as HTMLElement;

    act(() => {
      region.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(container.textContent).toContain("First tip body");

    act(() => {
      region.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    });
    act(() => {
      vi.advanceTimersByTime(5500 + 200);
    });
    expect(container.textContent).toContain("Second tip body");

    unmount();
  });

  it("allows selecting a tip directly via indicator dots", () => {
    const { container, unmount } = renderTip(<ProTip tips={SAMPLE_TIPS} />);
    const thirdBtn = container.querySelector('button[aria-label="Show tip 3"]') as HTMLButtonElement;
    expect(thirdBtn).toBeTruthy();
    act(() => {
      thirdBtn.click();
    });
    expect(container.textContent).toContain("Third tip body");
    unmount();
  });

  it("supports manual wheel scrolling and keyboard arrow navigation", () => {
    const { container, unmount } = renderTip(<ProTip tips={SAMPLE_TIPS} />);
    const region = container.querySelector('[role="region"][aria-label="Pro tips"]') as HTMLElement;

    act(() => {
      region.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain("Second tip body");

    act(() => {
      region.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain("First tip body");

    act(() => {
      region.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain("Second tip body");

    unmount();
  });
});
