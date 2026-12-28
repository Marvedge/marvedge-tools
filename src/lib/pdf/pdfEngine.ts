/**
 * PDF Inspection, Merging, Page-Level Reordering, Extraction & Multi-Range Splitting Engine
 *
 * Uses pdf-lib for structural parsing and lossless page assembly, combined with
 * pdfjs-dist authentication probing for encrypted PDFs and shared filename/memory guards.
 */

import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { resolveUniqueFilenames } from "@/lib/image/compressImage";
import {
  evaluatePdfProcessingBudget,
  validatePdfBatchLimits,
  validatePdfFileSize,
} from "./memoryGuard";
import type { SplitRangeGroup } from "./parseRanges";
import { probePdfWithPdfJs, type PdfJsLoader } from "./thumbnails";

export type PdfOrientation = "portrait" | "landscape" | "square";

export interface PdfPageMeta {
  pageIndex: number;
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  rotationDeg: number;
  orientation: PdfOrientation;
}

export type PdfDocumentStatus =
  | "ready"
  | "needs_password"
  | "incorrect_password"
  | "encrypted_preview_only"
  | "error";

export interface InspectedPdfDocument {
  id: string;
  file: File;
  name: string;
  size: number;
  status: PdfDocumentStatus;
  isEncrypted: boolean;
  /** True only when pdf-lib can losslessly copy pages from this PDF */
  canModify: boolean;
  pageCount: number;
  pagesMeta: PdfPageMeta[];
  bytes?: Uint8Array;
  warning?: string;
  error?: string;
}

export interface MergePageReference {
  docId: string;
  pageIndex: number;
}

export interface MergedPdfOutput {
  name: string;
  blob: Blob;
  bytes: Uint8Array;
  pageCount: number;
  dimensionsSummary: Array<{ widthPt: number; heightPt: number; orientation: PdfOrientation }>;
}

export interface SplitPdfOutput {
  name: string;
  blob: Blob;
  bytes: Uint8Array;
  pageNumbers: number[];
  pageCount: number;
  size: number;
}

export function getOrientation(widthPt: number, heightPt: number): PdfOrientation {
  if (Math.abs(widthPt - heightPt) < 1) return "square";
  return widthPt > heightPt ? "landscape" : "portrait";
}

function getBasePdfName(filename: string): string {
  const cleaned = (filename || "document").trim();
  return cleaned.replace(/\.pdf$/i, "") || "document";
}

/**
 * Checks raw binary magic bytes within the first 1024 bytes for "%PDF-".
 */
export function hasPdfMagicSignature(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  const searchLen = Math.min(bytes.length, 1024);
  const headerSlice = bytes.subarray(0, searchLen);
  const ascii = String.fromCharCode(...headerSlice);
  return ascii.includes("%PDF-");
}

async function readFileAsUint8Array(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }

  // Fallback for older Safari (< 14.1) / WebKit builds lacking File.prototype.arrayBuffer
  if (typeof FileReader !== "undefined") {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error("Could not read PDF bytes."));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("Could not read PDF file."));
      reader.readAsArrayBuffer(file);
    });
  }

  throw new Error("This browser does not support reading local PDF files.");
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Inspects a single uploaded PDF file by verifying actual binary content,
 * corruption, encryption/password state, page count, and per-page dimensions.
 */
export async function inspectPdfFile(
  file: File,
  options: {
    id?: string;
    password?: string;
    isMobile?: boolean;
    pdfjsLoader?: PdfJsLoader;
  } = {}
): Promise<InspectedPdfDocument> {
  const id = options.id ?? createId("pdf");
  const base: Omit<InspectedPdfDocument, "status" | "isEncrypted" | "canModify" | "pageCount" | "pagesMeta"> = {
    id,
    file,
    name: file?.name || "document.pdf",
    size: file?.size ?? 0,
  };

  if (!file || file.size === 0) {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error: `"${base.name}" is empty (0 bytes) and cannot be opened.`,
    };
  }

  const sizeCheck = validatePdfFileSize(file, options.isMobile);
  if (!sizeCheck.valid) {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error: sizeCheck.error,
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = await readFileAsUint8Array(file);
  } catch (err) {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error:
        err instanceof Error
          ? `Could not read "${base.name}": ${err.message}`
          : `Could not read "${base.name}".`,
    };
  }

  if (!hasPdfMagicSignature(bytes)) {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error: `"${base.name}" is not a valid PDF file (missing %PDF- signature).`,
    };
  }

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: true,
    });
  } catch {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error: `"${base.name}" appears corrupted or truncated and could not be parsed.`,
    };
  }

  if (doc.isEncrypted) {
    const auth = await probePdfWithPdfJs(bytes, options.password, options.pdfjsLoader);
    if (auth.status === "unlocked" && auth.pageCount && auth.pageCount >= 1) {
      return {
        ...base,
        status: "encrypted_preview_only",
        isEncrypted: true,
        canModify: false,
        pageCount: auth.pageCount,
        pagesMeta: Array.from({ length: auth.pageCount }, (_, idx) => ({
          pageIndex: idx,
          pageNumber: idx + 1,
          widthPt: 595,
          heightPt: 842,
          rotationDeg: 0,
          orientation: "portrait" as const,
        })),
        bytes,
        error:
          "Password verified for thumbnail preview, but encrypted PDFs cannot be losslessly merged or split in the browser because pdf-lib does not decrypt protected streams. Remove password protection before merging or splitting.",
      };
    }

    if (auth.status === "incorrect_password") {
      return {
        ...base,
        status: "incorrect_password",
        isEncrypted: true,
        canModify: false,
        pageCount: 0,
        pagesMeta: [],
        bytes,
        error: auth.error || "Incorrect password for protected PDF.",
      };
    }

    return {
      ...base,
      status: "needs_password",
      isEncrypted: true,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      bytes,
      error:
        "This PDF is password-protected/encrypted. Enter its password to unlock preview inspection, or remove PDF encryption before merging or splitting.",
    };
  }

  // Strictly validate non-encrypted PDF page tree and page geometry
  let pagesMeta: PdfPageMeta[];
  try {
    const pageCount = doc.getPageCount();
    if (pageCount < 1) {
      return {
        ...base,
        status: "error",
        isEncrypted: false,
        canModify: false,
        pageCount: 0,
        pagesMeta: [],
        error: `"${base.name}" contains 0 pages.`,
      };
    }

    const pages = doc.getPages();
    pagesMeta = pages.map((p, idx) => {
      const { width, height } = p.getSize();
      const rot = p.getRotation()?.angle ?? 0;
      const isRotated90 = Math.abs(rot) % 180 === 90;
      const effectiveW = isRotated90 ? height : width;
      const effectiveH = isRotated90 ? width : height;
      return {
        pageIndex: idx,
        pageNumber: idx + 1,
        widthPt: Math.round(effectiveW * 100) / 100,
        heightPt: Math.round(effectiveH * 100) / 100,
        rotationDeg: rot,
        orientation: getOrientation(effectiveW, effectiveH),
      };
    });
  } catch {
    return {
      ...base,
      status: "error",
      isEncrypted: false,
      canModify: false,
      pageCount: 0,
      pagesMeta: [],
      error: `"${base.name}" has a malformed page tree and cannot be processed safely.`,
    };
  }

  return {
    ...base,
    status: "ready",
    isEncrypted: false,
    canModify: true,
    pageCount: pagesMeta.length,
    pagesMeta,
    bytes,
    warning: sizeCheck.warning,
  };
}

/**
 * Inspects a batch of uploaded PDF files sequentially with fault isolation
 * and cumulative batch size / page-count memory guard checks.
 */
export async function inspectPdfBatch(
  incomingFiles: File[],
  existingDocs: Pick<InspectedPdfDocument, "size" | "pageCount">[] = [],
  options: { isMobile?: boolean; pdfjsLoader?: PdfJsLoader } = {}
): Promise<InspectedPdfDocument[]> {
  const results: InspectedPdfDocument[] = [];
  let runningBytes = existingDocs.reduce((sum, d) => sum + (d.size || 0), 0);
  let runningPages = existingDocs.reduce((sum, d) => sum + (d.pageCount || 0), 0);

  for (const file of incomingFiles) {
    const preBatch = validatePdfBatchLimits(
      runningBytes,
      runningPages,
      file?.size ?? 0,
      0,
      options.isMobile
    );
    if (!preBatch.valid) {
      results.push({
        id: createId("pdf"),
        file,
        name: file?.name || "document.pdf",
        size: file?.size ?? 0,
        status: "error",
        isEncrypted: false,
        canModify: false,
        pageCount: 0,
        pagesMeta: [],
        error: preBatch.error,
      });
      continue;
    }

    const inspected = await inspectPdfFile(file, {
      isMobile: options.isMobile,
      pdfjsLoader: options.pdfjsLoader,
    });

    if (inspected.status === "ready") {
      const postBatch = validatePdfBatchLimits(
        runningBytes,
        runningPages,
        inspected.size,
        inspected.pageCount,
        options.isMobile
      );
      if (!postBatch.valid) {
        results.push({
          ...inspected,
          status: "error",
          canModify: false,
          bytes: undefined,
          error: postBatch.error,
        });
        continue;
      }

      runningBytes += inspected.size;
      runningPages += inspected.pageCount;

      const budget = evaluatePdfProcessingBudget({
        totalBytes: runningBytes,
        totalPages: runningPages,
        isMobile: options.isMobile,
      });
      if (budget.warning && !inspected.warning) {
        inspected.warning = budget.warning;
      }
    }

    results.push(inspected);
  }

  return results;
}

/**
 * Merges pages from inspected PDF documents in the exact user-ordered sequence,
 * preserving each source page's content, dimensions, and portrait/landscape orientation.
 */
export async function mergePdfPages(
  docs: InspectedPdfDocument[],
  orderedPages: MergePageReference[],
  options: {
    outputName?: string;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number) => void;
  } = {}
): Promise<MergedPdfOutput> {
  if (orderedPages.length === 0) {
    throw new Error("Select at least one page to merge.");
  }

  const docById = new Map<string, InspectedPdfDocument>();
  for (const doc of docs) {
    docById.set(doc.id, doc);
  }

  const outDoc = await PDFDocument.create();
  const loadedSourceDocs = new Map<string, PDFDocument>();
  const dimensionsSummary: MergedPdfOutput["dimensionsSummary"] = [];

  for (let i = 0; i < orderedPages.length; i++) {
    if (options.signal?.aborted) {
      throw new Error("PDF merge was cancelled.");
    }

    const ref = orderedPages[i]!;
    const sourceMeta = docById.get(ref.docId);
    if (!sourceMeta) {
      throw new Error(`Source PDF for page selection #${i + 1} is no longer loaded.`);
    }
    if (!sourceMeta.canModify || !sourceMeta.bytes || sourceMeta.isEncrypted) {
      throw new Error(
        `"${sourceMeta.name}" cannot be merged (${sourceMeta.error || "invalid or encrypted PDF"}).`
      );
    }

    let srcDoc = loadedSourceDocs.get(ref.docId);
    if (!srcDoc) {
      srcDoc = await PDFDocument.load(sourceMeta.bytes, { ignoreEncryption: false });
      loadedSourceDocs.set(ref.docId, srcDoc);
    }

    const maxCount = srcDoc.getPageCount();
    if (ref.pageIndex < 0 || ref.pageIndex >= maxCount) {
      throw new Error(
        `Page ${ref.pageIndex + 1} does not exist in "${sourceMeta.name}" (${maxCount} pages).`
      );
    }

    const [copiedPage] = await outDoc.copyPages(srcDoc, [ref.pageIndex]);
    if (!copiedPage) {
      throw new Error(`Failed to copy page ${ref.pageIndex + 1} from "${sourceMeta.name}".`);
    }
    outDoc.addPage(copiedPage);

    const { width, height } = copiedPage.getSize();
    const rot = copiedPage.getRotation()?.angle ?? 0;
    const isRotated90 = Math.abs(rot) % 180 === 90;
    const effectiveW = isRotated90 ? height : width;
    const effectiveH = isRotated90 ? width : height;
    dimensionsSummary.push({
      widthPt: Math.round(effectiveW * 100) / 100,
      heightPt: Math.round(effectiveH * 100) / 100,
      orientation: getOrientation(effectiveW, effectiveH),
    });

    options.onProgress?.(i + 1, orderedPages.length);
  }

  if (options.signal?.aborted) {
    throw new Error("PDF merge was cancelled.");
  }

  const saved = await outDoc.save();
  const bytes = new Uint8Array(saved);
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

  return {
    name: options.outputName || "merged.pdf",
    blob,
    bytes,
    pageCount: orderedPages.length,
    dimensionsSummary,
  };
}

/**
 * Extracts selected 0-based page indices from a single non-encrypted PDF in exact order.
 */
export async function extractPdfPages(
  doc: InspectedPdfDocument,
  zeroBasedIndices: number[],
  options: { outputName?: string; signal?: AbortSignal } = {}
): Promise<SplitPdfOutput> {
  if (!doc.canModify || !doc.bytes || doc.isEncrypted) {
    throw new Error(
      doc.error || `"${doc.name}" cannot be split or extracted because it is encrypted or invalid.`
    );
  }
  if (zeroBasedIndices.length === 0) {
    throw new Error("Select at least one page to extract.");
  }

  const srcDoc = await PDFDocument.load(doc.bytes, { ignoreEncryption: false });
  const maxCount = srcDoc.getPageCount();
  for (const idx of zeroBasedIndices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= maxCount) {
      throw new Error(`Page ${idx + 1} is out of range for "${doc.name}" (${maxCount} pages).`);
    }
  }

  if (options.signal?.aborted) {
    throw new Error("PDF extraction was cancelled.");
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, zeroBasedIndices);
  for (const p of copied) {
    outDoc.addPage(p);
  }

  const saved = await outDoc.save();
  const bytes = new Uint8Array(saved);
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
  const name = options.outputName || `${getBasePdfName(doc.name)}-extracted.pdf`;

  return {
    name,
    blob,
    bytes,
    pageNumbers: zeroBasedIndices.map((idx) => idx + 1),
    pageCount: zeroBasedIndices.length,
    size: blob.size,
  };
}

/**
 * Splits a single PDF into multiple separate output PDFs corresponding to parsed range groups,
 * guaranteeing collision-safe output filenames via the shared resolveUniqueFilenames helper.
 */
export async function splitPdfByRanges(
  doc: InspectedPdfDocument,
  groups: SplitRangeGroup[],
  options: {
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number) => void;
  } = {}
): Promise<SplitPdfOutput[]> {
  if (!doc.canModify || !doc.bytes || doc.isEncrypted) {
    throw new Error(
      doc.error || `"${doc.name}" cannot be split because it is encrypted or invalid.`
    );
  }
  if (groups.length === 0) {
    throw new Error("Provide at least one page range group to split.");
  }

  const srcDoc = await PDFDocument.load(doc.bytes, { ignoreEncryption: false });
  const maxCount = srcDoc.getPageCount();
  const stem = getBasePdfName(doc.name);

  const rawNames = groups.map((g) => {
    const cleanExpr = g.expression.replace(/[^0-9,-]+/g, "").replace(/,/g, "_");
    const label =
      g.pageNumbers.length === 1
        ? `page-${g.pageNumbers[0]}`
        : `pages-${cleanExpr || `part-${g.groupIndex}`}`;
    return `${stem}-${label}.pdf`;
  });
  const uniqueNames = resolveUniqueFilenames(rawNames);

  const outputs: SplitPdfOutput[] = [];
  for (let i = 0; i < groups.length; i++) {
    if (options.signal?.aborted) {
      throw new Error("PDF split was cancelled.");
    }

    const group = groups[i]!;
    for (const idx of group.zeroBasedIndices) {
      if (idx < 0 || idx >= maxCount) {
        throw new Error(`Page ${idx + 1} is out of range for "${doc.name}" (${maxCount} pages).`);
      }
    }

    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, group.zeroBasedIndices);
    for (const p of copied) {
      outDoc.addPage(p);
    }

    const saved = await outDoc.save();
    const bytes = new Uint8Array(saved);
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

    outputs.push({
      name: uniqueNames[i]!,
      blob,
      bytes,
      pageNumbers: [...group.pageNumbers],
      pageCount: group.pageNumbers.length,
      size: blob.size,
    });

    options.onProgress?.(i + 1, groups.length);
  }

  return outputs;
}

/**
 * Bundles multiple split PDFs into a DEFLATE-compressed ZIP archive with unique names.
 */
export async function createSplitZipArchive(
  outputs: Pick<SplitPdfOutput, "name" | "blob">[],
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (outputs.length === 0) {
    throw new Error("No split PDF outputs are available to archive.");
  }

  const zip = new JSZip();
  const uniqueNames = resolveUniqueFilenames(outputs.map((o) => o.name));
  outputs.forEach((output, idx) => {
    zip.file(uniqueNames[idx]!, output.blob);
  });

  return zip.generateAsync(
    {
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    },
    (meta) => {
      onProgress?.(Math.round(meta.percent));
    }
  );
}
