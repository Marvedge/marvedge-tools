# T-00033 — PDF Merger and Splitter: Technical Decisions

- **Branch**: `feature/t-00033-pdf-merger-splitter` (branched from `origin/master` commit `90cc707`)
- **Route**: `/pdf-merger`
- **Primary Files**:
  - [src/lib/pdf/memoryGuard.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/memoryGuard.ts)
  - [src/lib/pdf/parseRanges.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/parseRanges.ts)
  - [src/lib/pdf/thumbnails.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/thumbnails.ts)
  - [src/lib/pdf/pdfEngine.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/pdfEngine.ts)
  - [src/lib/pdf/index.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/index.ts)
  - [src/components/tools/PdfTool.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/PdfTool.tsx) (re-exported via [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx))
  - [public/pdf.worker.min.mjs](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/public/pdf.worker.min.mjs)

## 1. Library Architecture (`pdf-lib` + `pdfjs-dist`)
- **`pdf-lib` (`^1.17.1`) retained** for lossless structural PDF parsing, page copying (`copyPages`), portrait/landscape dimension preservation, and multi-document serialization.
- **`pdfjs-dist` (`6.5.438`) added** with clear justification: `pdf-lib` provides no page rasterizer for visual thumbnails and cannot authenticate user passwords on encrypted PDFs.
- **CSP & SSR Compatibility**:
  - Loaded lazily via dynamic `import("pdfjs-dist")` in [thumbnails.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/thumbnails.ts) so Next.js SSR / static prerendering never evaluates `DOMMatrix`/`Path2D` browser globals on the server.
  - Worker copied to same-origin [public/pdf.worker.min.mjs](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/public/pdf.worker.min.mjs) (`workerSrc = "/pdf.worker.min.mjs"` in browser HTTP/HTTPS runtimes) so the app's strict `default-src 'self'` CSP runs cleanly offline without `blob:` worker URLs or external CDNs.
  - Input buffers are copied (`bytes.slice()`) before calling `pdfjs.getDocument` so Web Worker buffer transfers never detach the caller's `Uint8Array` used by `pdf-lib`.

## 2. Supported PDF Operations & Page-Level Reordering
- **Merge Mode**:
  - Multi-file upload plus multi-orientation in-browser sample generator (`quarterly-report.pdf` + `invoice-1042.pdf`).
  - Individual page cards (`PdfMergePageItem`) track source document ID, source filename, 1-based source page number, 0-based `pageIndex`, dimensions (`widthPt × heightPt`), and orientation (`portrait` / `landscape` / `square`).
  - Supports HTML5 drag-and-drop page reordering, accessible arrow-button reordering (`Move earlier` / `Move later`), file-level up/down reordering, per-page deletion, and multi-select bulk page deletion (`Select all` / `Remove selected`).
  - `mergePdfPages` copies selected pages in exact UI order, preserving page content and dimensions, then renders merged result preview thumbnails and enables downloading `merged.pdf`.
- **Extract & Split Mode**:
  - **Extract into one PDF**: produces a single PDF matching `parsePageRangeExpression`.
  - **Split into separate PDFs**: `parseSplitRangeGroups` supports comma-separated groups (`1-2, 3-4, 5`) or semicolon/newline groups (`1, 3; 2, 4`) plus a one-click `Split every page` helper, exporting individual PDFs and a collision-safe ZIP archive (`split-pdfs.zip`) using `JSZip` + shared `resolveUniqueFilenames`.

## 3. Page-Range Syntax & Validation Policy
- Rejects empty inputs, negative numbers, `0`, non-numeric tokens (`abc`, `1-`), reversed bounds (`5-2`), empty commas, and out-of-range page numbers (`> doc.pageCount`) with explicit user errors (`role="alert"`) instead of silently dropping invalid tokens.
- **Duplicate selection policy**: `parsePageRangeExpression` and `parseSplitRangeGroups` consistently deduplicate repeated pages while preserving first-occurrence order (`1-3, 2, 5` -> `1, 2, 3, 5`) and surface the deduplication notice alongside the resolved output page list before running.

## 4. Protected & Corrupted PDF Handling
- **Corrupted / Spoofed Files**: Rejects 0-byte files, files without a `%PDF-` binary signature within the first 1024 bytes (catching renamed `.png`/`.txt`/`.html` files), truncated files, 0-page PDFs, and malformed page trees during `inspectPdfFile` / `inspectPdfBatch` with per-document fault isolation so valid PDFs in the same batch still process.
- **Encrypted / Password-Protected PDFs**:
  - Detected deterministically via `PDFDocument.load(bytes, { ignoreEncryption: true })` (`doc.isEncrypted`).
  - Shows a password input on the document card and authenticates via `probePdfWithPdfJs` (`pdfjs-dist`), distinguishing missing password (`needs_password`), wrong password (`incorrect_password`), and valid unlock (`encrypted_preview_only`).
  - **Honest limitation**: `pdf-lib` v1.17.1 does not decrypt encrypted PDF object streams for lossless `copyPages`; therefore unlocked encrypted PDFs allow thumbnail/page-count preview only (`canModify = false`) and explain why password protection must be removed before lossless merging or splitting. We never silently strip protection or emit broken pages via `ignoreEncryption: true`.

## 5. Memory Protection Strategy & Thresholds
Thresholds in [memoryGuard.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/memoryGuard.ts) align with [src/lib/video-core/memory-guard.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/video-core/memory-guard.ts) and browser heap constraints:
- **Per-file limit**: `100 MB` desktop / `40 MB` mobile (`ArrayBuffer` + `pdf-lib` AST + `pdfjs` worker copy multiplies raw bytes ~3–4× in JS heap).
- **Combined batch limit**: `200 MB` desktop / `80 MB` mobile; cumulative pages capped at `400` pages desktop / `150` pages mobile.
- **Advisory warnings & Thumbnail Cap**: Files `>= 25 MB` or batches `>= 60` pages display advisory warnings; eager auto-thumbnail generation caps at `80` pages (`MAX_THUMBNAIL_PAGES_AUTO`) so large multi-page PDFs remain interactive for merging/splitting without allocating hundreds of simultaneous canvases.
- **Resource & Concurrency Hygiene**: Thumbnails render at bounded width (`220px`), bounded concurrency (`2`), immediately encode to JPEG `blob:` URLs, zero out canvas dimensions (`width = 0; height = 0`), call `page.cleanup()` + `pdfDoc.destroy()`, abort in-flight work via `AbortController`, revoke URLs on removal/clear/unmount, and serialize heavy operations via `PdfJobController`.

## 6. Known Limitations
- **Encrypted PDF reassembly**: Encrypted/password-protected PDFs can be authenticated and previewed via `pdfjs-dist`, but cannot be losslessly merged or split in-browser by `pdf-lib` (`^1.17.1`) without first removing password encryption.
- **Large PDF eager thumbnails**: Above 80 loaded pages in a batch, thumbnail previews are intentionally skipped to preserve browser memory and responsiveness; page order cards and merge/split operations remain fully available.
- **Next.js `NODE_ENV=production` local HTTP note**: Existing `origin/master` `proxy.ts` sets `upgrade-insecure-requests` in `NODE_ENV=production`, so plain HTTP `localhost` browser verification runs under `pnpm dev`.
