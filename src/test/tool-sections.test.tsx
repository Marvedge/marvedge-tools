import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToolEditorialSections } from "@/components/ToolSections";
import { getToolSeo } from "@/lib/tool-seo";
import { tools } from "@/lib/tools";

describe("ToolEditorialSections — Compatibility Table Mobile & Desktop Layout", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders Subtitle Generator Target, Status badges, and Details with mobile-stacked layout and no overflow-hidden clipping", async () => {
    const tool = tools.find((item) => item.slug === "subtitle-generator");
    expect(tool).toBeDefined();
    const seo = getToolSeo("subtitle-generator");

    await act(async () => {
      root.render(<ToolEditorialSections seo={seo} tool={tool!} />);
    });

    const table = container.querySelector('[data-testid="compatibility-table"]') as HTMLDivElement;
    expect(table).not.toBeNull();
    // Outer container must not apply overflow-hidden that clips details text on mobile
    expect(table.className).not.toContain("overflow-hidden");

    // Column headers exist for desktop/tablet viewports
    for (const colLabel of seo.compatibility.columns) {
      expect(container.textContent).toContain(colLabel);
    }

    const rows = Array.from(container.querySelectorAll('[data-testid="compatibility-row"]')) as HTMLDivElement[];
    expect(rows).toHaveLength(seo.compatibility.rows.length);

    for (let i = 0; i < rows.length; i++) {
      const rowEl = rows[i]!;
      const expected = seo.compatibility.rows[i]!;

      // Stacks vertically on mobile with spacing; preserves 12-column grid + gaps on sm+
      expect(rowEl.className).toContain("flex-col");
      expect(rowEl.className).toContain("gap-2.5");
      expect(rowEl.className).toContain("sm:grid");
      expect(rowEl.className).toContain("sm:grid-cols-12");
      expect(rowEl.className).toContain("sm:gap-4");
      expect(rowEl.className).not.toMatch(/(^|\s)grid-cols-12(\s|$)/);

      const children = Array.from(rowEl.children) as HTMLDivElement[];
      expect(children).toHaveLength(3);
      const [targetEl, statusEl, detailEl] = children as [HTMLDivElement, HTMLDivElement, HTMLDivElement];

      expect(targetEl.textContent).toBe(expected.target);
      expect(targetEl.className).toContain("min-w-0");
      expect(targetEl.className).toContain("break-words");
      expect(targetEl.className).toContain("sm:col-span-4");

      expect(statusEl.className).toContain("sm:col-span-3");
      const badge = statusEl.querySelector("span");
      expect(badge).not.toBeNull();
      expect(badge?.className).toContain("whitespace-nowrap");

      expect(detailEl.textContent).toBe(expected.detail);
      expect(detailEl.className).toContain("min-w-0");
      expect(detailEl.className).toContain("break-words");
      expect(detailEl.className).toContain("whitespace-normal");
      expect(detailEl.className).toContain("sm:col-span-5");
    }

    // Subtitle Generator includes both Supported (Yes) and Unsupported (No) statuses
    expect(container.textContent).toContain("Supported");
    expect(container.textContent).toContain("Unsupported");
  });

  it("renders Conditional status and long unbroken descriptions cleanly without col-span-4 mobile lock", async () => {
    const tool = tools.find((item) => item.slug === "subtitle-generator")!;
    const baseSeo = getToolSeo("subtitle-generator");
    const customSeo = {
      ...baseSeo,
      compatibility: {
        ...baseSeo.compatibility,
        rows: [
          {
            target: "UnbrokenVeryLongContainerNameWithoutSpaces.example.mp4",
            status: "Partial" as const,
            detail:
              "Long description without clipping including https://example.com/very_long_unbroken_path_segment_for_mobile_wrapping_check",
          },
          {
            target: "Desktop NLE Sidecar",
            status: "Yes" as const,
            detail: "Full support.",
          },
          {
            target: "Hardcoded Burn-in",
            status: "No" as const,
            detail: "Outputs sidecar .srt and .vtt caption files only.",
          },
        ],
      },
    };

    await act(async () => {
      root.render(<ToolEditorialSections seo={customSeo} tool={tool} />);
    });

    expect(container.textContent).toContain("Conditional");
    expect(container.textContent).toContain("Supported");
    expect(container.textContent).toContain("Unsupported");
    expect(container.textContent).toContain(
      "https://example.com/very_long_unbroken_path_segment_for_mobile_wrapping_check",
    );

    const rows = Array.from(container.querySelectorAll('[data-testid="compatibility-row"]')) as HTMLDivElement[];
    expect(rows).toHaveLength(3);
    for (const rowEl of rows) {
      expect(rowEl.className).toContain("flex-col");
      expect(rowEl.className).toContain("sm:grid-cols-12");
    }
  });
});
