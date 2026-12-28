"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Download,
  FileText,
  GripVertical,
  Loader2,
  Lock,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import { downloadBlob } from "@/lib/image/downloadBlob";
import {
  PDF_MEMORY_CONFIG,
  PdfJobController,
  createSplitZipArchive,
  evaluatePdfProcessingBudget,
  extractPdfPages,
  inspectPdfBatch,
  inspectPdfFile,
  mergePdfPages,
  parsePageRangeExpression,
  parseSplitRangeGroups,
  renderPdfThumbnails,
  revokeThumbnailUrls,
  splitPdfByRanges,
  type InspectedPdfDocument,
  type MergedPdfOutput,
  type PdfOrientation,
  type PdfThumbnailItem,
  type SplitPdfOutput,
} from "@/lib/pdf";
import { Btn, DownloadBtn, Dropzone, ErrorNote, Field, Panel, fmtBytes, inputCls } from "./ui";

type PdfToolMode = "merge" | "split";
type SplitStrategy = "extract" | "split_multi";

export interface PdfMergePageItem {
  id: string;
  docId: string;
  docName: string;
  pageIndex: number;
  sourcePageNumber: number;
  widthPt: number;
  heightPt: number;
  orientation: PdfOrientation;
  thumbnailUrl: string | null;
  thumbnailLoading: boolean;
  thumbnailError?: string;
}

/**
 * Generates sample multi-orientation PDFs purely in-browser so users can try
 * merging, page-level reordering, portrait/landscape handling, and splitting immediately.
 */
async function createSamplePdf(
  title: string,
  pages: number,
  filename: string,
  includeLandscapePage = false
): Promise<File> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  for (let i = 1; i <= pages; i++) {
    const isLandscape = includeLandscapePage && i === 2;
    const width = isLandscape ? 842 : 595;
    const height = isLandscape ? 595 : 842;
    const page = doc.addPage([width, height]);
    page.drawText(title, {
      x: 48,
      y: height - 72,
      size: 22,
      font: bold,
      color: rgb(0, 0, 0),
    });
    page.drawText(`Page ${i} of ${pages} (${isLandscape ? "Landscape" : "Portrait"})`, {
      x: 48,
      y: height - 104,
      size: 12,
      font,
      color: rgb(0.32, 0.32, 0.32),
    });
    page.drawText("Created locally in your browser by Marvedge PDF Merger & Splitter.", {
      x: 48,
      y: height - 138,
      size: 11,
      font,
    });
    page.drawText("Marvedge Tools · marvedge.com", {
      x: 48,
      y: 48,
      size: 10,
      font,
      color: rgb(0.45, 0.45, 0.45),
    });
  }

  const bytes = await doc.save();
  return new File([bytes as Uint8Array<ArrayBuffer>], filename, { type: "application/pdf" });
}

export function PdfTool() {
  const [mode, setMode] = useState<PdfToolMode>("merge");
  const [splitStrategy, setSplitStrategy] = useState<SplitStrategy>("extract");

  const [docs, setDocs] = useState<InspectedPdfDocument[]>([]);
  const [mergePages, setMergePages] = useState<PdfMergePageItem[]>([]);
  const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);

  const [splitThumbnails, setSplitThumbnails] = useState<PdfThumbnailItem[]>([]);
  const [splitThumbsLoading, setSplitThumbsLoading] = useState(false);

  const [rangeInput, setRangeInput] = useState("1-2");
  const [passwordInputs, setPasswordInputs] = useState<Record<string, string>>({});
  const [unlockingDocId, setUnlockingDocId] = useState<string | null>(null);

  const [inspecting, setInspecting] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);

  const [mergedOutput, setMergedOutput] = useState<MergedPdfOutput | null>(null);
  const [mergedPreviewThumbs, setMergedPreviewThumbs] = useState<PdfThumbnailItem[]>([]);
  const [splitOutputs, setSplitOutputs] = useState<SplitPdfOutput[]>([]);

  const [err, setErr] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  const jobControllerRef = useRef<PdfJobController>(new PdfJobController());
  const thumbAbortRef = useRef<Map<string, AbortController>>(new Map());
  const mergePagesRef = useRef<PdfMergePageItem[]>([]);
  const splitThumbsRef = useRef<PdfThumbnailItem[]>([]);
  const mergedPreviewRef = useRef<PdfThumbnailItem[]>([]);
  const unmountedRef = useRef(false);

  useEffect(() => {
    mergePagesRef.current = mergePages;
  }, [mergePages]);

  useEffect(() => {
    splitThumbsRef.current = splitThumbnails;
  }, [splitThumbnails]);

  useEffect(() => {
    mergedPreviewRef.current = mergedPreviewThumbs;
  }, [mergedPreviewThumbs]);

  const abortAllThumbnailJobs = () => {
    for (const controller of thumbAbortRef.current.values()) {
      controller.abort();
    }
    thumbAbortRef.current.clear();
  };

  const clearMergedOutput = () => {
    setMergedOutput(null);
    setMergedPreviewThumbs((prev) => {
      revokeThumbnailUrls(prev);
      return [];
    });
  };

  const clearSplitOutputs = () => {
    setSplitOutputs([]);
  };

  const cleanupAllCaches = () => {
    abortAllThumbnailJobs();
    revokeThumbnailUrls(mergePagesRef.current.map((p) => ({ url: p.thumbnailUrl })));
    revokeThumbnailUrls(splitThumbsRef.current);
    revokeThumbnailUrls(mergedPreviewRef.current);
  };

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      jobControllerRef.current.cancel();
      cleanupAllCaches();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const readyDocs = useMemo(
    () => docs.filter((d) => d.status === "ready" && d.canModify),
    [docs]
  );

  const activeSplitDoc = mode === "split" ? docs[0] : undefined;
  const activeReadySplitDoc =
    activeSplitDoc && activeSplitDoc.status === "ready" ? activeSplitDoc : undefined;

  const startThumbnailsForDoc = async (doc: InspectedPdfDocument, targetMode: PdfToolMode) => {
    if (!doc.bytes || doc.pageCount < 1) return;

    const prevController = thumbAbortRef.current.get(doc.id);
    if (prevController) prevController.abort();

    const controller = new AbortController();
    thumbAbortRef.current.set(doc.id, controller);

    const maxPagesToRender = Math.min(doc.pageCount, PDF_MEMORY_CONFIG.MAX_THUMBNAIL_PAGES_AUTO);

    if (targetMode === "split") {
      setSplitThumbsLoading(true);
    }

    try {
      await renderPdfThumbnails(doc.bytes, {
        maxPagesToRender,
        password: passwordInputs[doc.id],
        signal: controller.signal,
        onPageReady: (item) => {
          if (controller.signal.aborted || unmountedRef.current) {
            if (item.url) URL.revokeObjectURL(item.url);
            return;
          }
          if (targetMode === "merge") {
            setMergePages((prev) =>
              prev.map((p) =>
                p.docId === doc.id && p.pageIndex === item.pageIndex
                  ? {
                      ...p,
                      thumbnailUrl: item.url,
                      thumbnailLoading: false,
                      thumbnailError: item.error,
                    }
                  : p
              )
            );
          } else {
            setSplitThumbnails((prev) => {
              const next = [...prev];
              const idx = next.findIndex((t) => t.pageIndex === item.pageIndex);
              if (idx >= 0) next[idx] = item;
              else next.push(item);
              next.sort((a, b) => a.pageIndex - b.pageIndex);
              return next;
            });
          }
        },
      });
    } catch (thumbErr) {
      if (controller.signal.aborted || unmountedRef.current) return;
      const errMsg =
        thumbErr instanceof Error ? thumbErr.message : "Thumbnail preview unavailable.";
      if (targetMode === "merge") {
        setMergePages((prev) =>
          prev.map((p) =>
            p.docId === doc.id ? { ...p, thumbnailLoading: false, thumbnailError: errMsg } : p
          )
        );
      }
    } finally {
      if (thumbAbortRef.current.get(doc.id) === controller) {
        thumbAbortRef.current.delete(doc.id);
      }
      if (targetMode === "merge") {
        setMergePages((prev) =>
          prev.map((p) => (p.docId === doc.id ? { ...p, thumbnailLoading: false } : p))
        );
      } else if (!unmountedRef.current) {
        setSplitThumbsLoading(false);
      }
    }
  };

  const handleFiles = async (incoming: File[]) => {
    if (incoming.length === 0) return;
    setErr(null);
    setInspecting(true);
    clearMergedOutput();
    clearSplitOutputs();

    try {
      const targetFiles = mode === "split" ? incoming.slice(0, 1) : incoming;
      const existingForLimits = mode === "split" ? [] : readyDocs;

      if (mode === "split") {
        abortAllThumbnailJobs();
        setSplitThumbnails((prev) => {
          revokeThumbnailUrls(prev);
          return [];
        });
      }

      const inspected = await inspectPdfBatch(targetFiles, existingForLimits);
      if (unmountedRef.current) return;

      const updatedDocs = mode === "split" ? inspected : [...docs, ...inspected];
      setDocs(updatedDocs);

      // Aggregate any batch warnings cleanly
      const allReady = updatedDocs.filter((d) => d.status === "ready");
      const budget = evaluatePdfProcessingBudget({
        totalBytes: allReady.reduce((s, d) => s + d.size, 0),
        totalPages: allReady.reduce((s, d) => s + d.pageCount, 0),
      });
      const firstWarning =
        budget.warning || inspected.find((d) => d.warning)?.warning || null;
      setWarning(firstWarning);

      const newReadyDocs = inspected.filter((d) => d.status === "ready" && d.canModify);

      if (mode === "merge") {
        const createdPages: PdfMergePageItem[] = [];
        for (const d of newReadyDocs) {
          for (const meta of d.pagesMeta) {
            createdPages.push({
              id: `${d.id}-p${meta.pageIndex}-${Math.random().toString(36).slice(2, 6)}`,
              docId: d.id,
              docName: d.name,
              pageIndex: meta.pageIndex,
              sourcePageNumber: meta.pageNumber,
              widthPt: meta.widthPt,
              heightPt: meta.heightPt,
              orientation: meta.orientation,
              thumbnailUrl: null,
              thumbnailLoading: !budget.skipEagerThumbnails,
            });
          }
        }
        setMergePages((prev) => [...prev, ...createdPages]);

        if (!budget.skipEagerThumbnails) {
          for (const d of newReadyDocs) {
            void startThumbnailsForDoc(d, "merge");
          }
        }
      } else if (newReadyDocs[0]) {
        const splitDoc = newReadyDocs[0];
        setRangeInput(splitDoc.pageCount >= 2 ? "1-2" : "1");
        if (!budget.skipEagerThumbnails) {
          void startThumbnailsForDoc(splitDoc, "split");
        }
      }

      const failedCount = inspected.filter((d) => !d.canModify).length;
      if (failedCount > 0 && newReadyDocs.length === 0 && mode === "split") {
        setErr(inspected[0]?.error || "Could not load that PDF file.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to inspect uploaded PDF files.");
    } finally {
      if (!unmountedRef.current) {
        setInspecting(false);
      }
    }
  };

  const handleUnlockDoc = async (docId: string) => {
    const targetDoc = docs.find((d) => d.id === docId);
    if (!targetDoc) return;

    const password = passwordInputs[docId] ?? "";
    if (!password) {
      setDocs((prev) =>
        prev.map((d) =>
          d.id === docId
            ? { ...d, status: "needs_password", error: "Enter the PDF password first." }
            : d
        )
      );
      return;
    }

    setUnlockingDocId(docId);
    setErr(null);
    try {
      const updated = await inspectPdfFile(targetDoc.file, { id: targetDoc.id, password });
      if (unmountedRef.current) return;

      setDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));

      if (updated.status === "encrypted_preview_only" && mode === "split" && updated.bytes) {
        setSplitThumbnails((prev) => {
          revokeThumbnailUrls(prev);
          return [];
        });
        void startThumbnailsForDoc(updated, "split");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to verify PDF password.");
    } finally {
      if (!unmountedRef.current) {
        setUnlockingDocId(null);
      }
    }
  };

  const handleRemoveDoc = (docId: string) => {
    const controller = thumbAbortRef.current.get(docId);
    if (controller) {
      controller.abort();
      thumbAbortRef.current.delete(docId);
    }

    setDocs((prev) => prev.filter((d) => d.id !== docId));

    const removedPages = mergePagesRef.current.filter((p) => p.docId === docId);
    revokeThumbnailUrls(removedPages.map((p) => ({ url: p.thumbnailUrl })));
    setMergePages((prev) => prev.filter((p) => p.docId !== docId));
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      for (const p of removedPages) next.delete(p.id);
      return next;
    });

    if (mode === "split") {
      setSplitThumbnails((prev) => {
        revokeThumbnailUrls(prev);
        return [];
      });
    }

    clearMergedOutput();
    clearSplitOutputs();
    setErr(null);
  };

  const handleClearAll = () => {
    if (jobControllerRef.current.isBusy()) {
      jobControllerRef.current.cancel();
    }
    cleanupAllCaches();
    setDocs([]);
    setMergePages([]);
    setSelectedPageIds(new Set());
    setSplitThumbnails([]);
    setPasswordInputs({});
    setMergedOutput(null);
    setMergedPreviewThumbs([]);
    setSplitOutputs([]);
    setErr(null);
    setWarning(null);
    setProgressText(null);
  };

  const handleModeChange = (nextMode: PdfToolMode) => {
    if (nextMode === mode) return;
    handleClearAll();
    setMode(nextMode);
  };

  const handleMoveDoc = (docIndex: number, delta: -1 | 1) => {
    const nextIndex = docIndex + delta;
    if (nextIndex < 0 || nextIndex >= docs.length) return;

    const reorderedDocs = [...docs];
    const [moved] = reorderedDocs.splice(docIndex, 1);
    if (!moved) return;
    reorderedDocs.splice(nextIndex, 0, moved);
    setDocs(reorderedDocs);

    // Group and reorder page items according to updated document order cleanly
    setMergePages((prev) => {
      const pagesByDoc = new Map<string, PdfMergePageItem[]>();
      for (const page of prev) {
        const arr = pagesByDoc.get(page.docId) ?? [];
        arr.push(page);
        pagesByDoc.set(page.docId, arr);
      }
      const nextPages: PdfMergePageItem[] = [];
      for (const d of reorderedDocs) {
        const list = pagesByDoc.get(d.id);
        if (list) nextPages.push(...list);
      }
      return nextPages;
    });

    clearMergedOutput();
  };

  const moveMergePageByIndex = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setMergePages((prev) => {
      if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(fromIdx, 1);
      if (!item) return prev;
      next.splice(toIdx, 0, item);
      return next;
    });
    clearMergedOutput();
  };

  const handleRemoveSinglePage = (pageId: string) => {
    const target = mergePagesRef.current.find((p) => p.id === pageId);
    if (target?.thumbnailUrl) {
      URL.revokeObjectURL(target.thumbnailUrl);
    }
    setMergePages((prev) => prev.filter((p) => p.id !== pageId));
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      next.delete(pageId);
      return next;
    });
    clearMergedOutput();
  };

  const handleRemoveSelectedPages = () => {
    if (selectedPageIds.size === 0) return;
    const toRemove = mergePagesRef.current.filter((p) => selectedPageIds.has(p.id));
    revokeThumbnailUrls(toRemove.map((p) => ({ url: p.thumbnailUrl })));
    setMergePages((prev) => prev.filter((p) => !selectedPageIds.has(p.id)));
    setSelectedPageIds(new Set());
    clearMergedOutput();
  };

  const toggleSelectPage = (pageId: string) => {
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  };

  // Live validation for Split / Extract ranges
  const splitValidation = useMemo(() => {
    if (!activeReadySplitDoc) return null;
    if (splitStrategy === "extract") {
      return parsePageRangeExpression(rangeInput, activeReadySplitDoc.pageCount);
    }
    return parseSplitRangeGroups(rangeInput, activeReadySplitDoc.pageCount);
  }, [activeReadySplitDoc, rangeInput, splitStrategy]);

  const handleMergeRun = async () => {
    if (jobControllerRef.current.isBusy()) return;
    if (mergePages.length === 0) {
      setErr("Add at least one PDF page to merge.");
      return;
    }

    setBusy(true);
    setErr(null);
    clearMergedOutput();
    setProgressText(`Merging ${mergePages.length} pages…`);

    const signal = jobControllerRef.current.start("merge");
    try {
      const merged = await mergePdfPages(
        docs,
        mergePages.map((p) => ({ docId: p.docId, pageIndex: p.pageIndex })),
        {
          outputName: "merged.pdf",
          signal,
          onProgress: (done, total) => {
            if (!unmountedRef.current) {
              setProgressText(`Merging page ${done} of ${total}…`);
            }
          },
        }
      );

      if (unmountedRef.current || signal.aborted) return;
      setMergedOutput(merged);
      setProgressText(null);

      // Generate up to 12 optional preview thumbnails of the merged PDF.
      // Preview rendering failures (e.g. older Safari / disabled Web Worker) must not invalidate the merged PDF.
      const previewBudget = Math.min(merged.pageCount, 12);
      if (previewBudget > 0) {
        try {
          const thumbs = await renderPdfThumbnails(merged.bytes, {
            maxWidth: 140,
            maxPagesToRender: previewBudget,
            concurrency: 2,
            signal,
          });
          if (!unmountedRef.current && !signal.aborted) {
            setMergedPreviewThumbs(thumbs);
          } else {
            revokeThumbnailUrls(thumbs);
          }
        } catch {
          if (!unmountedRef.current && !signal.aborted) {
            setWarning((prev) =>
              prev ||
              "Merged PDF is ready to download, though preview thumbnails could not be rendered in this browser."
            );
          }
        }
      }
    } catch (e) {
      if (!unmountedRef.current) {
        setErr(e instanceof Error ? e.message : "Failed to merge PDFs.");
      }
    } finally {
      jobControllerRef.current.finish();
      if (!unmountedRef.current) {
        setBusy(false);
        setProgressText(null);
      }
    }
  };

  const handleSplitRun = async () => {
    if (jobControllerRef.current.isBusy()) return;
    if (!activeReadySplitDoc) {
      setErr(
        activeSplitDoc?.error || "Upload an unencrypted, valid PDF document to extract or split pages."
      );
      return;
    }
    if (!splitValidation || !splitValidation.valid) {
      setErr(splitValidation?.error || "Enter valid page ranges before splitting.");
      return;
    }

    setBusy(true);
    setErr(null);
    clearSplitOutputs();
    setProgressText("Splitting PDF pages…");

    const signal = jobControllerRef.current.start("split");
    try {
      if (splitStrategy === "extract" && "zeroBasedIndices" in splitValidation) {
        const singleOut = await extractPdfPages(activeReadySplitDoc, splitValidation.zeroBasedIndices, {
          signal,
        });
        if (!unmountedRef.current && !signal.aborted) {
          setSplitOutputs([singleOut]);
        }
      } else if (splitStrategy === "split_multi" && "groups" in splitValidation) {
        const multiOut = await splitPdfByRanges(activeReadySplitDoc, splitValidation.groups, {
          signal,
          onProgress: (done, total) => {
            if (!unmountedRef.current) {
              setProgressText(`Building output PDF ${done} of ${total}…`);
            }
          },
        });
        if (!unmountedRef.current && !signal.aborted) {
          setSplitOutputs(multiOut);
        }
      }
    } catch (e) {
      if (!unmountedRef.current) {
        setErr(e instanceof Error ? e.message : "Failed to split PDF.");
      }
    } finally {
      jobControllerRef.current.finish();
      if (!unmountedRef.current) {
        setBusy(false);
        setProgressText(null);
      }
    }
  };

  const handleDownloadSplitZip = async () => {
    if (splitOutputs.length < 2) return;
    setZipping(true);
    setErr(null);
    try {
      const zipBlob = await createSplitZipArchive(splitOutputs);
      downloadBlob(zipBlob, "split-pdfs.zip");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create ZIP archive.");
    } finally {
      setZipping(false);
    }
  };

  const thumbnailLoadingCount = mergePages.filter((p) => p.thumbnailLoading).length;

  return (
    <Panel>
      {/* Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(["merge", "split"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => handleModeChange(m)}
              className={`cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
                mode === m
                  ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                  : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
              }`}
            >
              {m === "merge" ? "Merge PDFs" : "Split / extract pages"}
            </button>
          ))}
        </div>

        {docs.length > 0 && (
          <Btn variant="ghost" disabled={inspecting} onClick={handleClearAll}>
            Clear all
          </Btn>
        )}
      </div>

      {/* Upload Dropzone */}
      <Dropzone
        accept="application/pdf,.pdf"
        multiple={mode === "merge"}
        label={mode === "merge" ? "Drop PDFs to merge & reorder pages" : "Drop a PDF to split or extract pages"}
        onFiles={handleFiles}
        sample={{
          label: mode === "merge" ? "Try two sample PDFs" : "Try a sample PDF",
          busy: sampling || inspecting,
          onPick: async () => {
            setSampling(true);
            try {
              const sampleFiles =
                mode === "merge"
                  ? [
                      await createSamplePdf("Quarterly Report", 3, "quarterly-report.pdf", true),
                      await createSamplePdf("Invoice #1042", 2, "invoice-1042.pdf", false),
                    ]
                  : [await createSamplePdf("Project Handbook", 4, "handbook.pdf", true)];
              await handleFiles(sampleFiles);
            } finally {
              if (!unmountedRef.current) setSampling(false);
            }
          },
        }}
      />

      {inspecting && (
        <p className="flex items-center gap-2 text-xs font-medium text-[#4A4740]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Validating PDF files and inspecting pages…
        </p>
      )}

      {warning && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-3 text-xs font-medium text-[#4A4740]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      )}

      {/* Uploaded Document List */}
      {docs.length > 0 && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold tracking-wider text-[#4A4740] uppercase">
              Uploaded Documents ({docs.length})
            </h3>
            {mode === "merge" && mergePages.length > 0 && (
              <span className="text-xs font-semibold tabular-nums text-[#000000]">
                Total pages in merge order: {mergePages.length}
              </span>
            )}
          </div>

          {docs.map((doc, i) => {
            const isLockedOrFailed = !doc.canModify;
            const showPasswordPrompt =
              doc.isEncrypted &&
              (doc.status === "needs_password" || doc.status === "incorrect_password");

            return (
              <div
                key={doc.id}
                data-testid="pdf-doc-card"
                className={`grid gap-2.5 rounded-2xl border p-3.5 text-sm ${
                  isLockedOrFailed
                    ? "border-[#D95338]/30 bg-[#D95338]/10 text-[#9F2D18]"
                    : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]"
                }`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                      isLockedOrFailed
                        ? "bg-[#9F2D18] text-[#FFFFFF]"
                        : "bg-[#000000] text-[#FFFFFF]"
                    }`}
                  >
                    {doc.isEncrypted ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-[#000000]">{doc.name}</p>
                    <p className="text-xs tabular-nums text-[#4A4740]">
                      {fmtBytes(doc.size)}
                      {doc.pageCount > 0 ? ` · ${doc.pageCount} page${doc.pageCount > 1 ? "s" : ""}` : ""}
                      {doc.status === "encrypted_preview_only" && " · Preview unlocked (read-only)"}
                    </p>
                  </div>

                  {mode === "merge" && doc.canModify && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${doc.name} up`}
                        disabled={i === 0 || busy}
                        onClick={() => handleMoveDoc(i, -1)}
                        className="cursor-pointer rounded-lg p-1.5 text-[#000000] transition-colors hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-30"
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${doc.name} down`}
                        disabled={i === docs.length - 1 || busy}
                        onClick={() => handleMoveDoc(i, 1)}
                        className="cursor-pointer rounded-lg p-1.5 text-[#000000] transition-colors hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-30"
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    aria-label={`Remove ${doc.name}`}
                    disabled={busy}
                    onClick={() => handleRemoveDoc(doc.id)}
                    className="cursor-pointer rounded-lg p-1.5 text-[#000000] transition-colors hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {doc.error && (
                  <p className="flex items-start gap-2 text-xs font-medium text-[#9F2D18]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{doc.error}</span>
                  </p>
                )}

                {showPasswordPrompt && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="password"
                      aria-label={`Password for ${doc.name}`}
                      placeholder="Enter PDF password to unlock preview"
                      value={passwordInputs[doc.id] ?? ""}
                      onChange={(e) =>
                        setPasswordInputs((prev) => ({ ...prev, [doc.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleUnlockDoc(doc.id);
                        }
                      }}
                      className={`${inputCls} max-w-xs bg-[#FFFFFF]`}
                    />
                    <Btn
                      variant="ghost"
                      busy={unlockingDocId === doc.id}
                      onClick={() => void handleUnlockDoc(doc.id)}
                    >
                      Unlock preview
                    </Btn>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MERGE MODE: Page-Level Thumbnail Grid & Reordering */}
      {mode === "merge" && mergePages.length > 0 && (
        <div className="grid gap-4 border-t border-[#D6CCB5]/70 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#000000]">
                Page Order & Previews ({mergePages.length} total page{mergePages.length > 1 ? "s" : ""})
              </h3>
              <p className="text-xs text-[#4A4740]">
                Drag and drop page thumbnails or use arrow buttons to reorder individual pages before merging.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {thumbnailLoadingCount > 0 && (
                <span className="flex items-center gap-1.5 text-xs font-medium text-[#4A4740]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Rendering thumbnails ({mergePages.length - thumbnailLoadingCount}/{mergePages.length})…
                </span>
              )}

              <button
                type="button"
                onClick={() =>
                  setSelectedPageIds(
                    selectedPageIds.size === mergePages.length
                      ? new Set()
                      : new Set(mergePages.map((p) => p.id))
                  )
                }
                className="cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-1.5 text-xs font-medium text-[#000000] hover:border-[#7895B2]"
              >
                {selectedPageIds.size === mergePages.length ? "Deselect all" : "Select all"}
              </button>

              {selectedPageIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleRemoveSelectedPages}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#D95338]/40 bg-[#D95338]/10 px-2.5 py-1.5 text-xs font-semibold text-[#9F2D18] hover:bg-[#D95338]/20"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove selected ({selectedPageIds.size})
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {mergePages.map((page, idx) => {
              const isSelected = selectedPageIds.has(page.id);
              const isDragTarget = dragOverPageId === page.id && draggedPageId !== page.id;

              return (
                <div
                  key={page.id}
                  data-testid="pdf-page-card"
                  draggable={!busy}
                  onDragStart={(e) => {
                    setDraggedPageId(page.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", page.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverPageId !== page.id) setDragOverPageId(page.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverPageId === page.id) setDragOverPageId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = draggedPageId || e.dataTransfer.getData("text/plain");
                    const fromIdx = mergePages.findIndex((p) => p.id === sourceId);
                    if (fromIdx !== -1 && fromIdx !== idx) {
                      moveMergePageByIndex(fromIdx, idx);
                    }
                    setDraggedPageId(null);
                    setDragOverPageId(null);
                  }}
                  onDragEnd={() => {
                    setDraggedPageId(null);
                    setDragOverPageId(null);
                  }}
                  className={`flex flex-col justify-between gap-2 rounded-2xl border p-2.5 transition-all ${
                    isDragTarget
                      ? "border-[#000000] bg-[#E8DFCA]/60 ring-2 ring-[#7895B2]"
                      : isSelected
                        ? "border-[#000000] bg-[#FAF7F0] ring-1 ring-[#000000]"
                        : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2]"
                  }`}
                >
                  {/* Card Top Bar */}
                  <div className="flex items-center justify-between gap-1">
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs font-bold tabular-nums text-[#000000]">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectPage(page.id)}
                        aria-label={`Select page ${idx + 1} (${page.docName} p.${page.sourcePageNumber})`}
                        className="accent-[#000000]"
                      />
                      <span>#{idx + 1}</span>
                    </label>

                    <div className="flex items-center gap-0.5 text-[#4A4740]">
                      <GripVertical className="h-3.5 w-3.5 cursor-grab" aria-hidden="true" />
                      <button
                        type="button"
                        aria-label={`Remove page ${idx + 1} from ${page.docName}`}
                        disabled={busy}
                        onClick={() => handleRemoveSinglePage(page.id)}
                        className="cursor-pointer rounded p-1 text-[#4A4740] hover:bg-[#FFFFFF] hover:text-[#9F2D18] disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Thumbnail Preview */}
                  <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-1.5">
                    {page.thumbnailUrl ? (
                      <img
                        src={page.thumbnailUrl}
                        alt={`Thumbnail for ${page.docName} page ${page.sourcePageNumber}`}
                        className="max-h-full max-w-full object-contain shadow-xs"
                      />
                    ) : page.thumbnailLoading ? (
                      <div className="flex flex-col items-center gap-1 text-[11px] text-[#4A4740]">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Rendering…</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-[#4A4740]">
                        <FileText className="h-5 w-5 text-[#7895B2]" aria-hidden="true" />
                        <span>p.{page.sourcePageNumber}</span>
                        {page.thumbnailError && (
                          <span className="line-clamp-2 text-[10px] text-[#9F2D18]">
                            Preview unavailable
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Metadata & Reorder Controls */}
                  <div className="grid gap-1.5">
                    <p
                      className="truncate text-xs font-semibold text-[#000000]"
                      title={page.docName}
                    >
                      {page.docName}
                    </p>
                    <p className="text-[11px] tabular-nums text-[#4A4740]">
                      Source p.{page.sourcePageNumber} · {page.orientation}
                    </p>
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <button
                        type="button"
                        aria-label={`Move page ${idx + 1} earlier`}
                        disabled={idx === 0 || busy}
                        onClick={() => moveMergePageByIndex(idx, idx - 1)}
                        className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] py-1 text-xs text-[#000000] hover:border-[#7895B2] disabled:pointer-events-none disabled:opacity-35"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move page ${idx + 1} later`}
                        disabled={idx === mergePages.length - 1 || busy}
                        onClick={() => moveMergePageByIndex(idx, idx + 1)}
                        className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] py-1 text-xs text-[#000000] hover:border-[#7895B2] disabled:pointer-events-none disabled:opacity-35"
                      >
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Btn busy={busy} disabled={mergePages.length === 0} onClick={handleMergeRun}>
              Merge {mergePages.length} page{mergePages.length > 1 ? "s" : ""}
            </Btn>

            {busy && (
              <Btn variant="ghost" onClick={() => jobControllerRef.current.cancel()}>
                Cancel
              </Btn>
            )}

            {progressText && (
              <span className="text-xs font-medium text-[#4A4740]">{progressText}</span>
            )}
          </div>

          {/* Merged PDF Preview & Download */}
          {mergedOutput && (
            <div
              data-testid="merged-result-panel"
              className="grid gap-3 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 text-sm font-semibold text-[#000000]">
                    <Check className="h-4 w-4 text-[#000000]" aria-hidden="true" />
                    Merged PDF ready ({mergedOutput.pageCount} page
                    {mergedOutput.pageCount > 1 ? "s" : ""} · {fmtBytes(mergedOutput.blob.size)})
                  </p>
                  <p className="mt-0.5 text-xs text-[#4A4740]">
                    {mergedOutput.dimensionsSummary.filter((d) => d.orientation === "portrait").length}{" "}
                    portrait ·{" "}
                    {mergedOutput.dimensionsSummary.filter((d) => d.orientation === "landscape").length}{" "}
                    landscape
                  </p>
                </div>

                <DownloadBtn
                  onClick={() => downloadBlob(mergedOutput.blob, mergedOutput.name)}
                >
                  Download {mergedOutput.name}
                </DownloadBtn>
              </div>

              {mergedPreviewThumbs.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {mergedPreviewThumbs.map((thumb) => (
                    <div
                      key={thumb.pageIndex}
                      className="flex shrink-0 flex-col items-center gap-1 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-1.5"
                    >
                      {thumb.url ? (
                        <img
                          src={thumb.url}
                          alt={`Merged preview page ${thumb.pageNumber}`}
                          className="h-20 w-auto object-contain"
                        />
                      ) : (
                        <span className="px-3 py-6 text-xs text-[#4A4740]">p.{thumb.pageNumber}</span>
                      )}
                      <span className="text-[10px] font-medium tabular-nums text-[#4A4740]">
                        p.{thumb.pageNumber}
                      </span>
                    </div>
                  ))}
                  {mergedOutput.pageCount > mergedPreviewThumbs.length && (
                    <div className="flex shrink-0 items-center px-3 text-xs text-[#4A4740]">
                      +{mergedOutput.pageCount - mergedPreviewThumbs.length} more pages
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SPLIT / EXTRACT MODE */}
      {mode === "split" && activeSplitDoc && (activeReadySplitDoc || activeSplitDoc.status === "encrypted_preview_only") && (
        <div className="grid gap-4 border-t border-[#D6CCB5]/70 pt-4">
          {splitThumbnails.length > 0 && (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold tracking-wider text-[#4A4740] uppercase">
                  Document Page Previews ({activeSplitDoc.pageCount} pages)
                </h3>
                {splitThumbsLoading && (
                  <span className="flex items-center gap-1.5 text-xs text-[#4A4740]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Rendering…
                  </span>
                )}
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {splitThumbnails.map((thumb) => (
                  <div
                    key={thumb.pageIndex}
                    className="flex shrink-0 flex-col items-center gap-1 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-2"
                  >
                    {thumb.url ? (
                      <img
                        src={thumb.url}
                        alt={`Page ${thumb.pageNumber} preview`}
                        className="h-24 w-auto rounded border border-[#D6CCB5] bg-[#FFFFFF] object-contain"
                      />
                    ) : (
                      <div className="flex h-24 w-16 items-center justify-center rounded border border-[#D6CCB5] bg-[#FFFFFF] text-xs text-[#4A4740]">
                        p.{thumb.pageNumber}
                      </div>
                    )}
                    <span className="text-[11px] font-semibold tabular-nums text-[#000000]">
                      Page {thumb.pageNumber}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeReadySplitDoc && (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={splitStrategy === "extract"}
                  onClick={() => {
                    setSplitStrategy("extract");
                    clearSplitOutputs();
                  }}
                  className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    splitStrategy === "extract"
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2]"
                  }`}
                >
                  Extract into one PDF
                </button>
                <button
                  type="button"
                  aria-pressed={splitStrategy === "split_multi"}
                  onClick={() => {
                    setSplitStrategy("split_multi");
                    clearSplitOutputs();
                  }}
                  className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    splitStrategy === "split_multi"
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2]"
                  }`}
                >
                  Split into separate PDFs
                </button>
              </div>

              <div className="grid gap-2">
                <Field
                  label={
                    splitStrategy === "extract"
                      ? "Pages to extract (single PDF)"
                      : "Page ranges for separate output PDFs"
                  }
                  hint={
                    splitStrategy === "extract"
                      ? `Examples: 1-3, 5, 7-${activeReadySplitDoc.pageCount} (document has ${activeReadySplitDoc.pageCount} pages)`
                      : `Each range produces a separate PDF (e.g. 1-2, 3-${activeReadySplitDoc.pageCount} or 1,3; 2,4)`
                  }
                >
                  <input
                    className={inputCls}
                    aria-label="Page ranges"
                    value={rangeInput}
                    onChange={(e) => {
                      setRangeInput(e.target.value);
                      clearSplitOutputs();
                    }}
                    placeholder={splitStrategy === "extract" ? "1-3, 5, 8-10" : "1-2, 3-4"}
                  />
                </Field>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitStrategy("split_multi");
                      setRangeInput(
                        Array.from({ length: activeReadySplitDoc.pageCount }, (_, idx) => idx + 1).join(
                          ", "
                        )
                      );
                      clearSplitOutputs();
                    }}
                    className="cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-1 text-xs font-medium text-[#000000] hover:border-[#7895B2]"
                  >
                    Split every page ({activeReadySplitDoc.pageCount})
                  </button>
                </div>

                {/* Live Selection Breakdown */}
                {splitValidation &&
                  (splitValidation.valid ? (
                    <div
                      data-testid="split-selection-summary"
                      className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-xs text-[#4A4740]"
                    >
                      {"pageNumbers" in splitValidation ? (
                        <p>
                          Output PDF will include <b className="text-[#000000]">{splitValidation.pageNumbers.length}</b>{" "}
                          page{splitValidation.pageNumbers.length > 1 ? "s" : ""}:{" "}
                          <span className="font-semibold text-[#000000]">{splitValidation.summary}</span>
                          {splitValidation.duplicatesRemoved.length > 0 && (
                            <span className="ml-1.5 text-[#4A4740]">
                              (duplicates removed: {splitValidation.duplicatesRemoved.join(", ")})
                            </span>
                          )}
                        </p>
                      ) : (
                        <div className="grid gap-1">
                          <p className="font-semibold text-[#000000]">
                            Will generate {splitValidation.groups.length} separate PDFs ({splitValidation.totalOutputPages} total pages):
                          </p>
                          <ul className="list-disc pl-5">
                            {splitValidation.groups.map((g) => (
                              <li key={g.groupIndex}>
                                PDF {g.groupIndex}: pages <b className="text-[#000000]">{g.pageNumbers.join(", ")}</b> ({g.pageNumbers.length} page
                                {g.pageNumbers.length > 1 ? "s" : ""})
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p
                      role="alert"
                      className="rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-3.5 py-2 text-xs font-medium text-[#9F2D18]"
                    >
                      {splitValidation.error}
                    </p>
                  ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Btn
                  busy={busy}
                  disabled={!splitValidation?.valid}
                  onClick={handleSplitRun}
                >
                  <Scissors className="h-4 w-4" aria-hidden="true" />
                  {splitStrategy === "extract" ? "Extract pages" : "Split PDF"}
                </Btn>
                {progressText && (
                  <span className="text-xs font-medium text-[#4A4740]">{progressText}</span>
                )}
              </div>

              {/* Split / Extracted Output Cards */}
              {splitOutputs.length > 0 && (
                <div className="grid gap-3 pt-1">
                  {splitOutputs.map((out) => (
                    <div
                      key={out.name}
                      data-testid="split-output-card"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3.5 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-[#000000]">{out.name}</p>
                        <p className="text-xs tabular-nums text-[#4A4740]">
                          {out.pageCount} page{out.pageCount > 1 ? "s" : ""} (pages{" "}
                          {out.pageNumbers.join(", ")}) · {fmtBytes(out.size)}
                        </p>
                      </div>
                      <DownloadBtn onClick={() => downloadBlob(out.blob, out.name)}>
                        Download
                      </DownloadBtn>
                    </div>
                  ))}

                  {splitOutputs.length > 1 && (
                    <div>
                      <Btn busy={zipping} onClick={handleDownloadSplitZip}>
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Download all as ZIP ({splitOutputs.length} PDFs)
                      </Btn>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <ErrorNote msg={err} />
    </Panel>
  );
}
