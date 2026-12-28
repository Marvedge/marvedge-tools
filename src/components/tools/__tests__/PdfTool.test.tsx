import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfTool } from "../PdfTool";

async function makeUiPdfFile(name: string, pages: number, landscape = false): Promise<File> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage(landscape ? [842, 595] : [595, 842]);
    p.drawText(`${name} p.${i}`, { x: 40, y: 400, size: 16, font, color: rgb(0, 0, 0) });
  }
  const bytes = await doc.save();
  return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: "application/pdf" });
}

async function flushUi() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

describe("T-00033 PdfTool UI integration tests", () => {
  let container: HTMLDivElement;
  let root: Root;
  let urlCounter = 0;
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    urlCounter = 0;
    createdUrls.length = 0;
    revokedUrls.length = 0;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn().mockImplementation(() => {
        const u = `blob:pdf-${++urlCounter}`;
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

  it("uploads multiple PDFs, reorders & removes individual pages, and merges cleanly", { timeout: 15000 }, async () => {
    await act(async () => {
      root.render(<PdfTool />);
    });

    const file1 = await makeUiPdfFile("docA.pdf", 2, false);
    const file2 = await makeUiPdfFile("docB.pdf", 1, true);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [file1, file2], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    let pageCards = Array.from(container.querySelectorAll('[data-testid="pdf-page-card"]'));
    expect(pageCards).toHaveLength(3);
    expect(container.textContent).toContain("Total pages in merge order: 3");

    // Move page #3 (docB.pdf) earlier twice -> should become #1
    const movePage3Earlier = container.querySelector(
      'button[aria-label="Move page 3 earlier"]'
    ) as HTMLButtonElement;
    await act(async () => {
      movePage3Earlier.click();
    });
    const movePage2Earlier = container.querySelector(
      'button[aria-label="Move page 2 earlier"]'
    ) as HTMLButtonElement;
    await act(async () => {
      movePage2Earlier.click();
    });

    pageCards = Array.from(container.querySelectorAll('[data-testid="pdf-page-card"]'));
    expect(pageCards[0]?.textContent).toContain("docB.pdf");
    expect(pageCards[0]?.textContent).toContain("landscape");

    // Select page #2 and remove via bulk selection button
    const checkbox2 = container.querySelector(
      'input[aria-label^="Select page 2"]'
    ) as HTMLInputElement;
    await act(async () => {
      checkbox2.click();
    });
    const removeSelBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Remove selected (1)")
    )!;
    await act(async () => {
      removeSelBtn.click();
    });

    pageCards = Array.from(container.querySelectorAll('[data-testid="pdf-page-card"]'));
    expect(pageCards).toHaveLength(2);

    // Trigger Merge 2 pages
    const mergeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Merge 2 pages")
    )!;
    await act(async () => {
      mergeBtn.click();
    });
    await flushUi();

    const mergedPanel = container.querySelector('[data-testid="merged-result-panel"]');
    expect(mergedPanel?.textContent).toContain("Merged PDF ready (2 pages");
    expect(mergedPanel?.textContent).toContain("1 portrait · 1 landscape");
  });

  it("isolates corrupted PDFs from valid PDFs in the same upload batch", async () => {
    await act(async () => {
      root.render(<PdfTool />);
    });

    const goodPdf = await makeUiPdfFile("good.pdf", 2);
    const badPdf = new File([Buffer.from("not-a-pdf-at-all")], "bad.pdf", {
      type: "application/pdf",
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [badPdf, goodPdf], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    const docCards = Array.from(container.querySelectorAll('[data-testid="pdf-doc-card"]'));
    expect(docCards).toHaveLength(2);
    expect(docCards[0]?.textContent).toContain("missing %PDF- signature");
    expect(docCards[1]?.textContent).toContain("2 pages");
    expect(container.querySelectorAll('[data-testid="pdf-page-card"]')).toHaveLength(2);
  });

  it("validates page ranges in Split mode and generates multiple split PDFs + ZIP option", async () => {
    await act(async () => {
      root.render(<PdfTool />);
    });

    const splitModeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Split / extract pages")
    )!;
    await act(async () => {
      splitModeBtn.click();
    });

    const samplePdf = await makeUiPdfFile("manual.pdf", 4);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [samplePdf], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    const multiSplitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Split into separate PDFs")
    )!;
    await act(async () => {
      multiSplitBtn.click();
    });

    const rangeInput = container.querySelector('input[aria-label="Page ranges"]') as HTMLInputElement;
    const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    // Out of range shows explicit error and disables Split PDF
    await act(async () => {
      setVal.call(rangeInput, "1-10");
      rangeInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("exceeds the document page count");

    // Valid multi-split range creates 2 outputs + ZIP button
    await act(async () => {
      setVal.call(rangeInput, "1-2, 3-4");
      rangeInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const splitRunBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Split PDF"
    )!;
    await act(async () => {
      splitRunBtn.click();
    });
    await flushUi();

    const splitCards = Array.from(container.querySelectorAll('[data-testid="split-output-card"]'));
    expect(splitCards).toHaveLength(2);
    expect(splitCards[0]?.textContent).toContain("manual-pages-1-2.pdf");
    expect(splitCards[1]?.textContent).toContain("manual-pages-3-4.pdf");
    expect(container.textContent).toContain("Download all as ZIP (2 PDFs)");
  });

  it("supports drag-and-drop page reordering and Clear all reset cleanly", async () => {
    await act(async () => {
      root.render(<PdfTool />);
    });

    const f1 = await makeUiPdfFile("first.pdf", 1, false);
    const f2 = await makeUiPdfFile("second.pdf", 1, true);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [f1, f2], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    const cardsBefore = Array.from(container.querySelectorAll('[data-testid="pdf-page-card"]'));
    expect(cardsBefore[0]?.textContent).toContain("first.pdf");
    expect(cardsBefore[1]?.textContent).toContain("second.pdf");

    // Drag card 2 onto card 1
    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      data: {} as Record<string, string>,
      setData(k: string, v: string) {
        this.data[k] = v;
      },
      getData(k: string) {
        return this.data[k] || "";
      },
    };
    await act(async () => {
      const dragStartEvt = new Event("dragstart", { bubbles: true });
      Object.defineProperty(dragStartEvt, "dataTransfer", { value: dataTransfer });
      cardsBefore[1]!.dispatchEvent(dragStartEvt);
    });
    await act(async () => {
      const dragOverEvt = new Event("dragover", { bubbles: true, cancelable: true });
      Object.defineProperty(dragOverEvt, "dataTransfer", { value: dataTransfer });
      cardsBefore[0]!.dispatchEvent(dragOverEvt);

      const dropEvt = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvt, "dataTransfer", { value: dataTransfer });
      cardsBefore[0]!.dispatchEvent(dropEvt);
    });

    const cardsAfter = Array.from(container.querySelectorAll('[data-testid="pdf-page-card"]'));
    expect(cardsAfter[0]?.textContent).toContain("second.pdf");
    expect(cardsAfter[1]?.textContent).toContain("first.pdf");

    // Clear all resets document & page cards
    const clearBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Clear all")
    )!;
    await act(async () => {
      clearBtn.click();
    });
    expect(container.querySelectorAll('[data-testid="pdf-doc-card"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid="pdf-page-card"]')).toHaveLength(0);
  });

  it("completes PDF merge and keeps download available even when post-merge thumbnail rendering fails", { timeout: 15000 }, async () => {
    const pdfMod = await import("@/lib/pdf");
    const thumbSpy = vi.spyOn(pdfMod, "renderPdfThumbnails").mockRejectedValue(
      new Error("Unsupported canvas preview on older browser")
    );

    await act(async () => {
      root.render(<PdfTool />);
    });

    const f1 = await makeUiPdfFile("safari-a.pdf", 1);
    const f2 = await makeUiPdfFile("safari-b.pdf", 1);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    await act(async () => {
      Object.defineProperty(fileInput, "files", { value: [f1, f2], configurable: true });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushUi();

    const mergeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Merge 2 pages")
    )!;
    await act(async () => {
      mergeBtn.click();
    });
    await flushUi();

    const mergedPanel = container.querySelector('[data-testid="merged-result-panel"]');
    expect(mergedPanel?.textContent).toContain("Merged PDF ready (2 pages");
    expect(mergedPanel?.textContent).toContain("Download");
    expect(thumbSpy).toHaveBeenCalled();
  });
});
