/**
 * Client-side PDF thumbnail rendering & encrypted PDF authentication via pdfjs-dist.
 *
 * Uses lazy dynamic import so Next.js SSR and non-browser tests never evaluate
 * pdfjs-dist globals at module load time, copies ArrayBuffers before worker
 * transfer to avoid detaching caller buffers, renders bounded-concurrency
 * small thumbnails onto offscreen canvases, and frees canvas/document memory cleanly.
 */

import { PDF_MEMORY_CONFIG } from "./memoryGuard";

export interface PdfThumbnailItem {
  pageIndex: number;
  pageNumber: number;
  url: string | null;
  widthPx: number;
  heightPx: number;
  error?: string;
}

export interface PdfAuthProbeResult {
  status: "unlocked" | "needs_password" | "incorrect_password" | "error";
  pageCount?: number;
  error?: string;
}

export interface PdfJsPageLike {
  getViewport: (params: { scale: number }) => { width: number; height: number };
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void>; cancel?: () => void };
  cleanup?: () => void;
}

export interface PdfJsDocumentLike {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPageLike>;
  destroy: () => Promise<void> | void;
}

export interface PdfJsModuleLike {
  GlobalWorkerOptions?: { workerSrc: string };
  PasswordResponses?: {
    NEED_PASSWORD?: number;
    INCORRECT_PASSWORD?: number;
  };
  getDocument: (params: {
    data: Uint8Array;
    password?: string;
    verbosity?: number;
    disableFontFace?: boolean;
  }) => {
    promise: Promise<PdfJsDocumentLike>;
    destroy?: () => Promise<void> | void;
  };
}

export type PdfJsLoader = () => Promise<PdfJsModuleLike>;

export interface RenderThumbnailsOptions {
  /** Target max width in CSS pixels (default 220px for low memory footprint) */
  maxWidth?: number;
  /** Limit number of pages rendered automatically (default from PDF_MEMORY_CONFIG) */
  maxPagesToRender?: number;
  /** Concurrency limit for page canvas rasterization (default 2) */
  concurrency?: number;
  /** Optional password when unlocking encrypted PDFs for preview */
  password?: string;
  /** Optional abort signal to cancel stale jobs */
  signal?: AbortSignal;
  /** Progress callback (completed, totalTarget) */
  onProgress?: (completed: number, total: number) => void;
  /** Per-page completion callback for incremental UI updates */
  onPageReady?: (item: PdfThumbnailItem) => void;
  /** Dependency injection hook for deterministic unit tests */
  pdfjsLoader?: PdfJsLoader;
}

const DEFAULT_WORKER_SRC = "/pdf.worker.min.mjs";

async function loadPdfJs(loader?: PdfJsLoader): Promise<PdfJsModuleLike> {
  let mod: PdfJsModuleLike;
  try {
    mod = loader
      ? await loader()
      : ((await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModuleLike);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `PDF preview engine could not initialize in this browser (${detail}). Merging and splitting PDFs remain available.`
    );
  }

  const isVitest = typeof process !== "undefined" && Boolean(process.env?.["VITEST"]);
  if (
    typeof window !== "undefined" &&
    !isVitest &&
    /^https?:$/i.test(window.location?.protocol ?? "") &&
    mod.GlobalWorkerOptions
  ) {
    mod.GlobalWorkerOptions.workerSrc = DEFAULT_WORKER_SRC;
  }
  return mod;
}

function classifyPasswordError(
  err: unknown,
  pdfjs?: PdfJsModuleLike
): "needs_password" | "incorrect_password" | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { name?: string; code?: number; message?: string };
  const needCode = pdfjs?.PasswordResponses?.NEED_PASSWORD ?? 1;
  const wrongCode = pdfjs?.PasswordResponses?.INCORRECT_PASSWORD ?? 2;

  if (e.name === "PasswordException") {
    if (e.code === wrongCode) return "incorrect_password";
    if (e.code === needCode) return "needs_password";
    if (typeof e.message === "string" && /incorrect/i.test(e.message)) {
      return "incorrect_password";
    }
    return "needs_password";
  }
  if (typeof e.message === "string" && /no password given/i.test(e.message)) {
    return "needs_password";
  }
  if (typeof e.message === "string" && /incorrect password/i.test(e.message)) {
    return "incorrect_password";
  }
  return null;
}

function canvasToThumbnailBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
            return;
          }
          // Fallback to PNG if JPEG export fails in a custom/mocked canvas
          canvas.toBlob((pngBlob) => resolve(pngBlob), "image/png");
        },
        "image/jpeg",
        0.78
      );
    } catch {
      resolve(null);
    }
  });
}

/**
 * Revokes all object URLs owned by rendered PDF thumbnails.
 */
export function revokeThumbnailUrls(
  thumbnails: Iterable<{ url?: string | null }>
): void {
  for (const thumb of thumbnails) {
    if (thumb.url) {
      URL.revokeObjectURL(thumb.url);
    }
  }
}

/**
 * Uses pdfjs-dist to check password protection and authenticate encrypted PDFs.
 * Copies input bytes before transfer so the caller's Uint8Array stays intact.
 */
export async function probePdfWithPdfJs(
  bytes: Uint8Array,
  password?: string,
  pdfjsLoader?: PdfJsLoader
): Promise<PdfAuthProbeResult> {
  let pdfjs: PdfJsModuleLike | undefined;
  let doc: PdfJsDocumentLike | null = null;
  try {
    pdfjs = await loadPdfJs(pdfjsLoader);
    const loadingTask = pdfjs.getDocument({
      data: bytes.slice(),
      password: password || undefined,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
    return {
      status: "unlocked",
      pageCount: doc.numPages,
    };
  } catch (err) {
    const pwdKind = classifyPasswordError(err, pdfjs);
    if (pwdKind === "incorrect_password") {
      return {
        status: "incorrect_password",
        error: "Incorrect password. Check the password and try again.",
      };
    }
    if (pwdKind === "needs_password") {
      return {
        status: "needs_password",
        error: "This PDF is password-protected. Enter the password to inspect it.",
      };
    }
    return {
      status: "error",
      error: err instanceof Error ? err.message : "Could not inspect PDF document.",
    };
  } finally {
    if (doc) {
      try {
        await doc.destroy();
      } catch {
        // Ignore cleanup failures on already-closed documents
      }
    }
  }
}

/**
 * Renders low-memory canvas thumbnails for a PDF document cleanly.
 * Guarantees per-page error isolation, bounded concurrency, and resource disposal.
 */
export async function renderPdfThumbnails(
  bytes: Uint8Array,
  options: RenderThumbnailsOptions = {}
): Promise<PdfThumbnailItem[]> {
  const maxWidth = options.maxWidth ?? PDF_MEMORY_CONFIG.THUMBNAIL_MAX_WIDTH;
  const maxPagesToRender =
    options.maxPagesToRender ?? PDF_MEMORY_CONFIG.MAX_THUMBNAIL_PAGES_AUTO;
  const concurrency = Math.max(
    1,
    options.concurrency ?? PDF_MEMORY_CONFIG.THUMBNAIL_CONCURRENCY
  );
  const signal = options.signal;

  if (signal?.aborted) {
    return [];
  }

  let pdfjs: PdfJsModuleLike | undefined;
  let pdfDoc: PdfJsDocumentLike | null = null;
  const results: PdfThumbnailItem[] = [];

  try {
    pdfjs = await loadPdfJs(options.pdfjsLoader);
    const loadingTask = pdfjs.getDocument({
      data: bytes.slice(),
      password: options.password || undefined,
      verbosity: 0,
    });

    if (signal) {
      const onAbort = () => {
        try {
          void loadingTask.destroy?.();
        } catch {
          // ignore
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }

    pdfDoc = await loadingTask.promise;
    const totalToRender = Math.min(pdfDoc.numPages, Math.max(0, maxPagesToRender));
    const itemsByIndex = new Array<PdfThumbnailItem>(totalToRender);
    let nextPageIdx = 0;
    let completed = 0;

    const worker = async () => {
      while (nextPageIdx < totalToRender) {
        if (signal?.aborted) return;
        const pageIdx = nextPageIdx++;
        const pageNumber = pageIdx + 1;
        let page: PdfJsPageLike | null = null;
        let canvas: HTMLCanvasElement | null = null;

        try {
          page = await pdfDoc!.getPage(pageNumber);
          if (signal?.aborted) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const scale =
            baseViewport.width > 0 ? Math.min(1.5, maxWidth / baseViewport.width) : 0.35;
          const viewport = page.getViewport({ scale });

          if (typeof document === "undefined") {
            throw new Error("Canvas rendering requires a browser environment.");
          }

          canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Could not initialize 2D canvas context for PDF thumbnail.");
          }

          // PDF pages default to transparent paper; fill opaque white before drawing
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          const renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
          if (signal?.aborted) return;

          const blob = await canvasToThumbnailBlob(canvas);
          if (!blob) {
            throw new Error("Failed to encode thumbnail preview image.");
          }

          const url = signal?.aborted ? null : URL.createObjectURL(blob);
          const item: PdfThumbnailItem = {
            pageIndex: pageIdx,
            pageNumber,
            url,
            widthPx: canvas.width,
            heightPx: canvas.height,
          };
          itemsByIndex[pageIdx] = item;
          options.onPageReady?.(item);
        } catch (pageErr) {
          const item: PdfThumbnailItem = {
            pageIndex: pageIdx,
            pageNumber,
            url: null,
            widthPx: 0,
            heightPx: 0,
            error:
              pageErr instanceof Error
                ? pageErr.message
                : `Failed to render page ${pageNumber} preview.`,
          };
          itemsByIndex[pageIdx] = item;
          options.onPageReady?.(item);
        } finally {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
          try {
            page?.cleanup?.();
          } catch {
            // ignore cleanup error
          }
          completed += 1;
          options.onProgress?.(completed, totalToRender);
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrency, Math.max(1, totalToRender)) },
      () => worker()
    );
    await Promise.all(workers);

    if (signal?.aborted) {
      revokeThumbnailUrls(itemsByIndex.filter(Boolean));
      return [];
    }

    for (const item of itemsByIndex) {
      if (item) results.push(item);
    }
    return results;
  } catch (err) {
    const pwdKind = classifyPasswordError(err, pdfjs);
    if (pwdKind === "incorrect_password") {
      throw new Error("Incorrect password for protected PDF.");
    }
    if (pwdKind === "needs_password") {
      throw new Error("Password required to render protected PDF thumbnails.");
    }
    throw err instanceof Error ? err : new Error("Could not render PDF thumbnails.");
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore document destruction errors
      }
    }
  }
}
