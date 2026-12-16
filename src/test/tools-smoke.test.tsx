import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { tools } from "@/lib/tools";
import { ToolPage } from "@/components/ToolPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderIntoDom(ui: React.ReactElement) {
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

async function flushUi() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 25));
  });
}

describe("T-00009 Smoke Test — All 19 Tools Mount & Core Action", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        fillRect: vi.fn(),
        clearRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        roundRect: vi.fn(),
        clip: vi.fn(),
        getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(16) }),
        putImageData: vi.fn(),
      } as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:http://localhost/smoke");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders every one of the 19 tools with its heading, related links, and an interactive control", async () => {
    expect(tools).toHaveLength(19);

    for (const tool of tools) {
      const { container, unmount } = renderIntoDom(<ToolPage tool={tool} />);
      await flushUi();

      const h1 = container.querySelector("h1");
      expect(h1?.textContent).toContain(tool.name);

      // Verify accurate privacy badge per execution model (B0021)
      if (tool.category === "AI tool") {
        expect(container.textContent).toContain("Processed via server AI gateway");
        expect(container.textContent).not.toContain("In-browser · No server upload");
      } else if (tool.slug === "link-shortener") {
        expect(container.textContent).toContain("Server-stored short links");
        expect(container.textContent).not.toContain("In-browser · No server upload");
      } else {
        expect(container.textContent).toContain("In-browser · No server upload");
      }

      // Verify related tool links exist
      const relatedLinks = Array.from(container.querySelectorAll("a")).filter((a) =>
        tool.related.some((rel) => a.getAttribute("href") === `/${rel}`),
      );
      expect(relatedLinks.length).toBeGreaterThanOrEqual(1);

      // Run one core UI action (click a button or change an input/textarea)
      const actionBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => !b.disabled && (b.textContent?.trim().length ?? 0) > 0,
      );
      const inputEl = container.querySelector("input, textarea, select") as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | null;

      if (actionBtn) {
        act(() => {
          actionBtn.click();
        });
      } else if (inputEl) {
        act(() => {
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }

      expect(actionBtn || inputEl).toBeTruthy();
      unmount();
    }
  }, 30000);
});
