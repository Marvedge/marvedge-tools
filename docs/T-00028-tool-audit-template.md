# T-00028 — Four-Tool Repository Code Audit & Reference Matrix

**Audit Date**: 2026-11-26
**Audit Scope**: Codebase implementation (`src/components/tools/ImageTools.tsx`, `src/lib/image/`, `src/lib/fit-size.ts`, `src/lib/tools.ts`), verified via automated unit testing and real Chromium browser testing over Chrome DevTools Protocol.
**Reference Specification Status**: Awaiting deployed reference website URL and the Coda Tools Description PDF. All reference comparison items requiring external documents are explicitly flagged as `[Pending Reference Site / Coda PDF Verification]`.

---

## 1. Master Tool Comparison Matrix

| Audit Dimension | Tool 1: Image Compressor | Tool 2: Image Resizer & Cropper | Tool 3: Image Format Converter | Tool 4: PDF Merger & Splitter |
|---|---|---|---|---|
| **Local Route / Slug** | `/image-compressor` | `/image-resizer` | `/image-format-converter` | `/pdf-merger` |
| **Reference Route** | *[Pending Reference Site]* | *[Pending Reference Site]* | *[Pending Reference Site]* | *[Pending Reference Site]* |
| **Accepted Input Formats** | `image/jpeg`, `image/png`, `image/webp` (enforced via file dropzone and `decodeImage` MIME sniffer) | `image/*` (accepts JPEG, PNG, WebP via `decodeImage` sniffer) | `image/*` (accepts JPEG, PNG, WebP via `decodeImage` sniffer) | `application/pdf` |
| **Libraries Used** | Native Canvas 2D, `createImageBitmap`, `jszip` (v3.10.2), `@/lib/image` helpers | Native Canvas 2D, `@/lib/fit-size`, `@/lib/image` helpers | Native Canvas 2D, `jszip` (v3.10.2), `@/lib/image` helpers | `pdf-lib` (v1.17.1) |
| **Shared Helpers Integrated** | `decodeImage`, `correctImageOrientation`, `canvasToBlob`, `downloadBlob`, `compressBatch`, `createZipArchive`, `calculateSavings` | `decodeImage`, `correctImageOrientation`, `canvasToBlob`, `downloadBlob` | `decodeImage`, `correctImageOrientation`, `canvasToBlob`, `downloadBlob` | N/A (Document tool; uses `pdf-lib` and `ui.tsx`) |
| **Processing Architecture** | Client-side (in-browser Canvas, Promise-based ImageBitmap decoding, in-memory JSZip archiving) | Client-side (in-browser Canvas with binary search quality/scale fitting) | Client-side (in-browser Canvas and JSZip in-memory bundling) | Client-side (`pdf-lib` WebAssembly/pure JS document manipulation) |
| **User Controls** | Quality slider (10% to 95%, disabled/lossless for PNG), Output format selector (`WebP`, `JPG`, `PNG`), Batch compress trigger | Width (px), Height (px), Lock aspect ratio toggle, Fit selector (`cover`, `contain`, `stretch`), Target file size (KB presets and custom input) | Format selector pills (`PNG`, `JPG`, `WEBP`), Batch convert trigger | Mode toggle (`Merge PDFs`, `Split / extract pages`), Move up/down buttons, Remove file buttons, Page range text input |
| **Preview Capabilities** | True before-and-after visual comparison (original thumbnail 64x64 vs compressed thumbnail 64x64 with arrow), dimensions, original vs compressed byte sizes, saved bytes, percentage reduction | Live centered canvas preview (max-h-96), output byte size, target match status (`Check` / `AlertTriangle`), scale and quality indicators | Output thumbnail (48x48) per converted file, output byte size | Document list with page counts; no visual page content thumbnail rendering |
| **Output Formats** | `image/webp` (`.webp`), `image/jpeg` (`.jpg`), `image/png` (`.png`, lossless) | `image/jpeg` (`.jpg`) | `image/png` (`.png`), `image/jpeg` (`.jpg`), `image/webp` (`.webp`) | `application/pdf` (`merged.pdf` or `extracted-pages.pdf`) |
| **Batch Capabilities** | Yes (multiple file upload, independent fault-tolerant compression, duplicate filename disambiguation, individual download buttons and "Download all as ZIP") | Single image processing only | Yes (multiple file upload, batch conversion, individual download buttons and "Download all as ZIP") | Merge: Multiple file upload, sequential merging; Split: Single file upload, page range extraction |
| **Transparency Handling** | WebP & PNG: transparency preserved; JPEG: flattened onto `#ffffff` background with explicit UI notice | Flattened onto `#ffffff` canvas background | PNG/WebP: transparency preserved; JPEG: flattened onto `#ffffff` with user UI notice | N/A |
| **Orientation Handling** | Auto-corrected via `correctImageOrientation` from EXIF tags on `ImageBitmap` | Auto-corrected via `correctImageOrientation`; canvas dimensions initialized to oriented size | Auto-corrected via `correctImageOrientation` from EXIF tags | Retains native page rotation dictionary via `pdf-lib` |
| **Error Handling** | Per-file fault isolation (corrupt images display clear error note without aborting batch); memory freed via `bitmap.close()` | Rejects invalid image signatures; rejects invalid backgroundColor values; memory freed in `finally` | Rejects unsupported types; safely cleans up object URLs on download failure | Displays inline alert note if file fails `PDFDocument.load` or invalid page range syntax is provided |
| **Download Behavior** | Safe single download via `downloadBlob` (sanitizes filename, revokes object URL); "Download all as ZIP" via `createZipArchive` | Safe single download via `downloadBlob` (`${name}-${w}x${h}.jpg`) | Single download via `downloadBlob`; multi-file ZIP download via `downloadBlob` (`converted-images.zip`) | Single download via `download()` (`merged.pdf` or `extracted-pages.pdf`) |

---

## 2. Tool 1: Image Compressor Audit

- **Route**: `/image-compressor`
- **Component**: `ImageCompressor` in [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx)
- **Primary Goal**: Compress raster images to reduce file size while allowing quality selection.

### Existing Functionality Verified (Part 2 Implementation Complete)
- Accepts JPEG, PNG, and WebP via drag-and-drop or file picker.
- Bundles quick sample loader (`loadSample("photo")`).
- Global Batch Defaults bar with format selector, default quality slider, and "Apply to all images" synchronization button.
- Per-image independent configuration: each card in a batch has its own output format selector and quality/optimization controls.
- Contextual quality controls: WebP and JPEG use the 10%–95% quality slider; PNG automatically switches to the lossless optimization level selector (`Default`, `Maximum`, `Fast`).
- Lossless PNG optimization (`pngOptimizer.ts`):
  - 100% opaque PNGs losslessly converted to 24-bit RGB (Color Type 2), verified on disk.
  - Transparent PNGs maintain 32-bit RGBA (Color Type 6) with pixel-exact transparency and transparent pixel zeroing for maximum Deflate compression, verified on disk.
  - Standard RFC 1950 zlib Deflate compression via native `CompressionStream("deflate")`.
  - Transparent reporting when conversion yields no size reduction or increases byte size: `(Lossless PNG preserves 100% pixel data)`.
- Before-and-after visual comparison: side-by-side original and compressed thumbnails with dimensions, byte counts, and reduction percentage.
- Independent batch processing with per-file fault isolation (corrupt images display clear error notes without aborting the batch).
- Duplicate filename disambiguation follows OS convention: `photo-compressed.ext`, `photo-compressed (2).ext`, `photo-compressed (3).ext`. Different file extensions are preserved without artificial suffix collisions.
- Individual download buttons plus "Download all as ZIP" (via JSZip).
- Real browser test: All 7 verification scenarios passed live in Chromium via CDP with disk-level inspection of downloaded files and extracted ZIP archives; 0 console errors or uncaught exceptions.

### Shared Helpers Integrated
- `decodeImage(f)`: Validates magic byte signatures, rejects non-image inputs, and decodes via `createImageBitmap`.
- `correctImageOrientation(bitmap)`: Standardizes EXIF orientation to prevent sideways or upside-down mobile photos.
- `canvasToBlob(canvas, { type, quality, backgroundColor })`: Enforces opaque `#ffffff` background for JPEG and preserves alpha channel for WebP/PNG.
- `downloadBlob(blob, name)`: Guarantees object URL revocation and filename sanitization.
- `optimizeCanvasToPng(canvas, level)`: Lossless PNG encoder and optimizer with adaptive scanline filtering and alpha reduction.
- `bitmap.close()`: Wrapped in `try...finally` to immediately release GPU/RAM memory.
- `compressBatch(files, options)`: Batch compression engine with progress reporting and fault tolerance.
- `createZipArchive(items)`: Bundles compressed batch items into DEFLATE-compressed ZIP archives with unique entry names.
- `calculateSavings(orig, comp)`: Computes saved bytes, percentage reduction, and size increase/decrease status.

### Limitations & Missing Functionality
- Does not support AVIF or GIF output.
- Does not currently offload compression to a Web Worker (runs in main browser thread via Promise).
- Lacks a target file size mode (e.g., "compress to under 200 KB"); target sizing is currently implemented in Image Resizer.
- *[Pending Reference Site / Coda PDF Verification]*: Verify whether the reference product specifies a split-pane before/after visual comparison slider or maximum batch size limits.

---

## 3. Tool 2: Image Resizer and Cropper Audit

- **Route**: `/image-resizer`
- **Component**: `ImageResizer` in [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx)
- **Primary Goal**: Resize pixel dimensions, crop interactively or via framing modes, optimize to strict target file sizes (KB), format for Indian government and competitive exams, and process multi-image batches with ZIP export.

### Existing Functionality Verified (Updated for T-00031)
- **Three Mode Workflows**:
  1. `Single Image & Crop`: Interactive pointer-based cropper with 8 handles, aspect ratio presets (`Free`, `1:1`, `4:3`, `16:9`, `3:2`, `35:45`), custom dimensions with bidirectional aspect ratio lock, framing modes (`cover`, `contain`, `stretch`), output format selection (`JPG`, `PNG`, `WebP`), and target file size optimizer.
  2. `India Document Photo & Signature`: Dedicated Indian ID and exam presets (verified specs for Protean PAN Form 49A, Indian Visa, UPSC OTR, IBPS, and GATE; print/live-capture/unverified transparency labels for Aadhaar, SSC, Passport, NTA, Voter ID, Sarathi, and RRB). Real-time validation badge checks actual exported dimensions, exact byte bounds, JPEG format, and verification status.
  3. `Batch Resizer`: Multi-file upload with portrait sample, unified batch settings bar, per-file result cards, fault isolation for corrupted or unreadable files, individual downloads, and duplicate-safe ZIP download (`resized-images.zip`).
- **Interactive Cropper**: Visual bounding box with 8 handles (`nw`, `ne`, `se`, `sw`, `n`, `s`, `e`, `w`), center translation, rule-of-thirds grid, and live dimensions badge.
- **Aspect Ratio Lock**: Bidirectional synchronization preserving original or target aspect ratio.
- **Platform Presets**: Presets via `PresetPicker` from `src/lib/presets.ts`.
- **Target File Size Optimization**: Target size buttons (`≤ 10 KB`, `≤ 20 KB`, `≤ 50 KB`, `≤ 100 KB`, `≤ 200 KB`, `No target`) or custom KB input with binary search in `@/lib/fit-size`.
- **Duplicate Name Disambiguation**: Resolves collisions with natural sequential counters (`photo-400x300.jpg`, `photo-400x300 (2).jpg`).

### Shared Helpers Integrated
- `decodeImage(f)`: Safe decoding and signature validation with resource leak guard.
- `correctImageOrientation(bitmap)`: Returns an `HTMLCanvasElement` oriented according to EXIF metadata without double-rotation.
- `applyCropAndResize()`: High-quality canvas cropping and scaling with `imageSmoothingQuality = "high"`.
- `validateDimensions()`: Clamps dimensions within 1 to 16,384px.
- `validateIndiaDocument()`: Validates official Indian government specifications.
- `canvasToBlob(canvas, options)`: Safe export with opaque white background for JPEG and transparency preservation for PNG/WebP.
- `downloadBlob(blob, filename)`: Safe download trigger with filename sanitization.
- `createResizedZipArchive()`: Compresses multi-image batch into a DEFLATE ZIP archive.

### Limitations & Remaining Reference Items
- Scaling uses Canvas 2D bilinear interpolation; does not use Lanczos-3 filtering (`pica`).
- *[Pending Reference Site / Coda PDF Verification]*: Verify whether external reference requires custom background color picking for non-transparent letterboxed exports or specific UI layouts beyond current implementation.

---

## 4. Tool 3: Image Format Converter Audit

- **Route**: `/image-format-converter`
- **Component**: `FormatConverter` in [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx)
- **Primary Goal**: Convert batches of images between standard raster formats.

### Existing Functionality Verified
- Accepts multiple files or bundled sample pair (photo JPEG + transparent logo PNG).
- Target format pill selector: `PNG`, `JPG`, `WEBP`.
- Contextual warning notice for JPEG: `"JPG has no transparency — transparent areas become white."`
- Batch conversion processes each image and renders individual download cards with thumbnails, filename extensions matching selected format, and byte sizes.
- Provides individual "Save" download buttons and a batch "Download all as ZIP" button using `jszip`.
- Real browser test: Converted sample photo and logo to PNG (1.00 MB / 67.7 KB), JPG (1.00 MB / 67.7 KB with white background), and WebP (99.9 KB / 15.6 KB). Both individual save and ZIP download functioned without console errors.

### Shared Helpers Integrated
- `decodeImage(f)`: Validates each input file in the batch.
- `correctImageOrientation(bitmap)`: Normalizes orientation across heterogeneous inputs.
- `canvasToBlob(orientedCanvas, { type, quality: 0.92, backgroundColor: to === "image/jpeg" ? "#ffffff" : null })`: Preserves transparency for PNG and WebP; guarantees validated white background for JPEG.
- `downloadBlob(blob, name)`: Used for both single file downloads and the compiled ZIP archive.
- `bitmap.close()`: Frees resources per image in the conversion loop.

### Limitations & Missing Functionality
- Limited to PNG, JPEG, and WebP; does not support AVIF, SVG, BMP, or ICO.
- Quality is fixed at 0.92 for lossy conversions; no user-facing quality slider is exposed.
- Transparent flattening color is fixed to `#ffffff`; custom matte colors are not configurable.
- *[Pending Reference Site / Coda PDF Verification]*: Verify if AVIF input/output, ICO generation, or adjustable lossy quality are required by the reference specification.

---

## 5. Tool 4: PDF Merger and Splitter Audit

- **Route**: `/pdf-merger`
- **Component**: `PdfTool` in [src/components/tools/PdfTool.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/PdfTool.tsx) (re-exported via [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx))
- **Engine Modules**: [src/lib/pdf/](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/pdf/index.ts) (`pdfEngine.ts`, `thumbnails.ts`, `parseRanges.ts`, `memoryGuard.ts`)
- **Primary Goal**: Merge multiple PDFs with visual thumbnail page-level reordering, extract or split page ranges into individual PDFs or ZIP archives, and protect browser memory on corrupted, encrypted, or large documents.

### Existing Functionality Verified (Updated for T-00033)
- Mode toggle: `Merge PDFs` vs `Split / extract pages` (`Extract into one PDF` and `Split into separate PDFs`), plus `Clear all`.
- Built-in multi-orientation sample PDF generator (`createSamplePdf`) creating portrait and landscape pages cleanly in-browser.
- **Merge Mode**:
  - Multi-file upload with `%PDF-` signature checking, structural page-tree verification, file removal, document-order arrows, and total merged page count.
  - Real page canvas thumbnails via `pdfjs-dist` using same-origin worker (`/pdf.worker.min.mjs`) and bounded concurrency (`2`).
  - Individual page-level drag-and-drop reordering, accessible `Move earlier`/`Move later` buttons, individual page deletion, and multi-select bulk page deletion (`Select all` / `Remove selected`), preserving source page dimensions and portrait/landscape orientations in `merged.pdf`.
  - Merged output preview strip with page count and orientation breakdown before downloading.
- **Split & Extract Mode**:
  - Strict range parser (`parsePageRangeExpression` / `parseSplitRangeGroups`) rejecting empty, non-numeric, reversed, and out-of-range inputs with explicit `role="alert"` errors while consistently deduplicating repeated selections.
  - Live output preview breakdown displaying exact included page numbers and resulting page counts.
  - Single extracted PDF download (`*-extracted.pdf`) or multi-output split PDFs with individual downloads and collision-safe `split-pdfs.zip` archive via `JSZip` + shared `resolveUniqueFilenames`.
- **Protected & Corrupted PDF Handling**:
  - Rejects empty files, non-PDF files spoofed with `.pdf`, corrupted/truncated structures, and 0-page PDFs with per-file error cards without interrupting valid files in a batch.
  - Detects encrypted/password-protected PDFs, supports authenticated password entry via `pdfjs-dist` (`needs_password` / `incorrect_password` / `encrypted_preview_only`), and honestly reports why `pdf-lib` cannot losslessly decrypt encrypted streams for merging/splitting.
- **Memory Guard**: Enforces desktop/mobile per-file (`100 MB` / `40 MB`), batch (`200 MB` / `80 MB`), and page-count (`400` / `150`) limits, caps automatic thumbnail rasterization at `80` pages, frees canvas/PDF objects immediately, revokes `blob:` URLs cleanly, and serializes jobs with cancellation (`PdfJobController`).

### Libraries & Helpers Used
- `pdf-lib` (`^1.17.1`): Structural parsing, lossless page copying, dimensions/orientation preservation, and output serialization.
- `pdfjs-dist` (`6.5.438`): Same-origin worker rasterization (`public/pdf.worker.min.mjs`) for thumbnails and authenticated encrypted PDF inspection.
- `jszip`: Multi-range split archive generation (`createSplitZipArchive`).
- `@/lib/image/compressImage` (`resolveUniqueFilenames`) & `@/lib/image/downloadBlob` (`downloadBlob`): Shared filename disambiguation and sanitized browser downloads.

### Limitations & Unsupported Functionality
- **Encrypted PDF reassembly**: Password-protected PDFs can be authenticated for preview/inspection when password-supported by `pdfjs-dist`, but cannot be losslessly merged or split by `pdf-lib` without first stripping encryption externally.
- **Thumbnail auto-cap on huge batches**: Eager automatic thumbnail generation stops above `80` pages (`MAX_THUMBNAIL_PAGES_AUTO`) to keep browser memory responsive; merging and splitting remain available for all valid pages up to the batch limit.

---

## 6. Action Items & Verification Protocol

When the deployed website URL and Coda Tools Description PDF are made available:
1. Compare accepted formats, dimension bounds, and maximum file sizes against the Coda specification.
2. Verify if visual before/after comparison sliders or interactive cropping overlays are required.
3. Validate whether document thumbnail rendering or password decryption is expected for PDF tools.
4. Replace all `*[Pending Reference Site / Coda PDF Verification]*` annotations with verified reference observations.
