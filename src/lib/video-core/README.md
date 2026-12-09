# Marvedge Shared Video Core (`src/lib/video-core`)

> **Enterprise Engineering Documentation · Seven-Tool Media & QR Suite**  
> **Primary Contributor:** Jitendra Kumar Verma (`jvjitendra`)  
> **Last Updated:** 09 December 2026 — 04:17 PM IST

---

## Table of Contents

1. [Project Header and Engineering Overview](#1-project-header-and-engineering-overview)
2. [Executive Technical Summary](#2-executive-technical-summary)
3. [Seven-Tool Overview Dashboard](#3-seven-tool-overview-dashboard)
4. [System Architecture & Pipelines](#4-system-architecture--pipelines)
5. [Shared Video Core — Engineering Background](#5-shared-video-core--engineering-background)
6. [Complete Development Timeline](#6-complete-development-timeline)
7. [Module Structure and Responsibilities](#7-module-structure-and-responsibilities)
8. [Public API and Integration Guide](#8-public-api-and-integration-guide)
9. [Memory Management and Resource Limits](#9-memory-management-and-resource-limits)
10. [Seven-Tool Technical Documentation](#10-seven-tool-technical-documentation)
11. [Engineering Contribution Showcase — Jitendra Kumar Verma](#11-engineering-contribution-showcase--jitendra-kumar-verma)
12. [Progress UI — Engineering Architecture](#12-progress-ui--engineering-architecture)
13. [Data Visualization Dashboard](#13-data-visualization-dashboard)
14. [Testing and Verification Dashboard](#14-testing-and-verification-dashboard)
15. [Browser Compatibility and Technical Considerations](#15-browser-compatibility-and-technical-considerations)
16. [Contributors, Ownership and Maintenance](#16-contributors-ownership-and-maintenance)
17. [Release Readiness and Final Technical Status](#17-release-readiness-and-final-technical-status)

---

## 1. Project Header and Engineering Overview

The **Marvedge Shared Video Core** (`src/lib/video-core`) is the browser-native media infrastructure powering client-side video, GIF, QR, and favicon utilities in `marvedge-tools`. All processing executes 100% client-side using standard Web APIs (`HTMLVideoElement`, `HTMLCanvasElement`, `Web Workers`, transferable `ArrayBuffer`s, `MediaRecorder`, and `AbortSignal`) with zero server-side uploads.

| Layer | Scope | Primary Modules |
| --- | --- | --- |
| **Shared Video Infrastructure** | Validation, probing, memory budgeting, worker GIF encoding | `src/lib/video-core/*`, `src/lib/video-preview-loop.ts` |
| **Video & GIF Processing Tools** | MP4 to GIF, GIF Compressor, Video Compressor, Aspect Ratio | `src/components/tools/VideoTools.tsx`, `src/lib/gif-memory.ts` |
| **QR & Image Utilities** | QR Code Generator (6 templates), Favicon Generator | `src/components/tools/ImageTools.tsx`, `src/lib/qr-*.ts` |
| **Printing & Export** | QR Print Sheet layout, page-fit validation, Marvedge branding | `src/components/tools/QrPrinter.tsx`, `src/lib/qr-card.ts` |

---

## 2. Executive Technical Summary

- **Zero-Server Media Processing:** All seven tools run locally in the browser with deterministic memory guards (`250 MB` desktop / `150 MB` mobile) and explicit `URL.revokeObjectURL()` + `AbortController` cleanup.
- **Unified Progress Language:** MP4 to GIF, GIF Compressor, Video Compressor, Video Aspect Ratio Converter, and Favicon Generator share the Marvedge cream/border progress-card design (`#FAF7F0` / `#D6CCB5`, `role="progressbar"`).
- **Complete QR Redesign:** Jitendra Kumar Verma redesigned the QR Code Generator UI, all six individual QR templates (Website, Text, Wi-Fi, Email, Phone, vCard 3.0), and Marvedge branding beneath generated QR codes and print sheets.

---

## 3. Seven-Tool Overview Dashboard

| Tool | Main Functionality | Major Engineering Areas | Primary Source |
| --- | --- | --- | --- |
| **MP4 to GIF** | Video-to-GIF conversion | Worker encoding, 20s trim, preview loop, progress | `VideoTools.tsx` (`Mp4ToGif`) |
| **GIF Compressor** | GIF optimization | Streaming `decompressFrame()`, memory guard, size summary | `VideoTools.tsx` (`GifCompressor`) |
| **Video Compressor** | Video compression | `computeCompressionBitrates()`, presets, before/after summary | `VideoTools.tsx` (`VideoCompressor`) |
| **Video Aspect Ratio Converter** | Video reframing | 16:9 / 9:16 / 1:1 / 4:5, blur/pad/crop, `MediaRecorder` | `VideoTools.tsx` (`AspectRatio`) |
| **QR Code Generator** | QR generation | 6 redesigned templates, `libphonenumber-js/max`, branding | `ImageTools.tsx` (`QrGenerator`) |
| **QR Printer** | QR sheet printing | `computePrintFitMetrics()`, A4/A5/A6/Letter, `/marvedge-logo.png` | `QrPrinter.tsx` (`QrPrinter`) |
| **Favicon Generator** | Favicon packaging | Multi-size `.ico`, `site.webmanifest`, `snippet.html`, ZIP | `ImageTools.tsx` (`FaviconGenerator`) |

---

## 4. System Architecture & Pipelines

### A. Complete System Architecture

```mermaid
flowchart TD
    IN["User File Input"] --> VAL["validateVideoFile() / validateGifFile()"]
    VAL -->|"250 MB Desktop / 150 MB Mobile"| PROBE["probeVideo()"]
    PROBE -->|"Metadata: Duration, Width, Height"| MEM["estimateMemoryBudget()"]
    MEM --> ROUTE{"Tool Pipeline"}
    ROUTE -->|"MP4 to GIF"| GIFW["encodeVideoToGif() -> video.worker.ts"]
    ROUTE -->|"Aspect Ratio"| AR["paintAspectFrame() + recordVideo()"]
    ROUTE -->|"Video Compressor"| VC["computeCompressionBitrates() + MediaRecorder"]
    GIFW --> PROG["Progress Card + Preview + Download"]
    AR --> PROG
    VC --> PROG
    PROG --> CLEAN["AbortController + URL.revokeObjectURL()"]
```

*Shared validation, probing, and memory-budgeting feed tool-specific pipelines, all converging on unified progress feedback and deterministic resource cleanup.*

### B. GIF Processing Pipeline

```mermaid
flowchart LR
    A["Input Video"] --> B["validateVideoFile()"]
    B --> C["probeVideo()"]
    C --> D["Canvas Frame Extraction"]
    D -->|"Transferable ArrayBuffer"| E["video.worker.ts"]
    E --> F["NeuQuant + LZW"]
    F --> G["GIF Blob + Download"]
    D -.->|"AbortSignal"| H["Cancel & Revoke URL"]
```

### C. Video Compressor Lifecycle

```mermaid
flowchart LR
    A["Upload (<=100 MB)"] --> B["Metadata + Duration"]
    B --> C["Preset (25/50/100 MB)"]
    C --> D["computeCompressionBitrates() (75% Source Cap)"]
    D --> E["MediaRecorder + Milestone Progress"]
    E --> F["Before/After Size Summary + Download"]
    B -.->|"onError"| G["Decode Error Alert"]
```

### D. Aspect Ratio Processing Diagram

```mermaid
flowchart LR
    A["Input Video"] --> B["Ratio (16:9, 9:16, 1:1, 4:5)"]
    B --> C["Fill Mode (Blur / Pad / Crop)"]
    C --> D["paintAspectFrame() Preview"]
    D --> E["recordVideo() + Audio Capture"]
    E --> F["Milestone Progress + Download"]
```

### E. QR Generation & Printing Architecture

```mermaid
flowchart TD
    T["6 QR Types: Website, Text, Wi-Fi, Email, Phone, vCard 3.0"] --> P["qr-payload.ts + qr-phone.ts (+91 Default)"]
    P --> R["QrGenerator Redesigned Templates"]
    R --> B["Marvedge Branding: exportBrandedQrPng / wrapBrandedQrSvg"]
    R --> PR["QrPrinter: computePrintFitMetrics()"]
    PR -->|"A4 / A5 / A6 / Letter"| OUT["Print Sheet + /marvedge-logo.png Footer"]
```

### F. Favicon Export Pipeline

```mermaid
flowchart LR
    A["Input Image"] --> B["Validation + Crop"]
    B --> C["Multi-Size Canvas Icons"]
    C --> D[".ico + site.webmanifest + snippet.html"]
    D --> E["ZIP Download + URL Cleanup"]
```

---

## 5. Shared Video Core — Engineering Background

Prior to Shared Video Core extraction, `Mp4ToGif` ran frame extraction and `gifenc` quantization synchronously on the main UI thread, lacked pre-flight format/size validation, had no working-memory budget checks (risking mobile OOM crashes), and lacked `AbortSignal` or `URL.revokeObjectURL()` cleanup. Extracting `src/lib/video-core` isolated these concerns behind strict TypeScript contracts.

---

## 6. Complete Development Timeline

```mermaid
timeline
    title Marvedge Tools & Shared Video Core Timeline
    2026-11-22 : 7e067ee Repository bootstrap (Sarthak Kumar Behera)
    2026-11-25 : T-00021 Architecture Decision & T-00023 Compressor Presets (Abhishek Singh Chauhan)
    2026-11-25 : T-00012 Shared Video Core & MP4-to-GIF + UI Migration (Jitendra Kumar Verma)
    2026-11-26 : T-00024 Initial Video Aspect Ratio (Abhishek Singh Chauhan)
    2026-12-03 : T-00019 Aspect Ratio Peer Review, validation.ts & README Redesign (Jitendra Kumar Verma)
    2026-12-05 : 082ef74 Media & QR Generator Regressions Fixed (Jitendra Kumar Verma)
    2026-12-07 : Release Readiness, Milestone Progress UI, QR Printer & Video Core Docs (Jitendra Kumar Verma)
    2026-12-09 : B0001–B0004 Production Bug Fixes — QR Printer Portal/Preview & MP4-to-GIF/Video Compressor Verification (Jitendra Kumar Verma)
```

---

## 7. Module Structure and Responsibilities

```text
src/lib/video-core/
├── types.ts          # VideoMetadata, EncodingOptions, MemoryBudgetEstimate, Worker messages
├── validation.ts     # Authoritative VIDEO_CONFIG, isMobileDevice(), validateVideoFile()
├── probe.ts          # HTMLVideoElement metadata prober & early format rejection
├── gifenc.ts         # Universal ESM/CJS resolver for GIFEncoder, quantize, applyPalette
├── memory-guard.ts   # Working-memory estimator & 250 MB / 150 MB budget guard
├── video.worker.ts   # Dedicated Web Worker for off-thread NeuQuant + LZW encoding
├── controller.ts     # encodeVideoToGif() orchestrator, seekVideo(), AbortSignal & cleanup
├── index.ts          # Public barrel exports (@/lib/video-core)
└── README.md         # Engineering documentation
```

---

## 8. Public API and Integration Guide

```ts
import {
  VIDEO_CONFIG,
  validateVideoFile,
  isMobileDevice,
  probeVideo,
  estimateMemoryBudget,
  encodeVideoToGif,
  type VideoMetadata,
} from "@/lib/video-core";
```

---

## 9. Memory Management and Resource Limits

| Platform / Tool | Input File Limit | Working-Memory Budget | Enforcement |
| --- | --- | --- | --- |
| **Desktop** (`Mp4ToGif`, `AspectRatio`) | `250 MB` | `250 MB` | `validateVideoFile()` + `estimateMemoryBudget()` |
| **Mobile** (Android / iPhone / iPad) | `150 MB` | `150 MB` | `isMobileDevice()` + `validateVideoFile()` |
| **Video Compressor** (`T-00023`) | `100 MB` | Browser `MediaRecorder` | `COMPRESS_MAX_FILE_SIZE_MB = 100` |
| **GIF Compressor** (`gif-memory.ts`) | `100 MB` | `250 MB` / `150 MB` | `validateGifFile()` + `estimateGifProcessingMemory()` |

---

## 10. Seven-Tool Technical Documentation

### 10.1 MP4 to GIF
- **Component & Route:** `Mp4ToGif` (`/mp4-to-gif`)
- **Contributor:** Jitendra Kumar Verma (`T-00012`)
- **Processing:** Off-thread `encodeVideoToGif()` via `video.worker.ts` with transferable `ArrayBuffer`s and a 20-second trim cap.
- **Preview & Cleanup:** `video-preview-loop.ts` (`normalizeLoopBounds`, `computeLoopAction`, `playVideoSafely`), `AbortController` cancellation, and `URL.revokeObjectURL()` teardown.
- **Relevant Files:** `src/components/tools/VideoTools.tsx`, `src/lib/video-core/*`, `src/lib/video-preview-loop.ts`, `src/test/mp4-to-gif.test.ts`.

### 10.2 GIF Compressor
- **Component & Route:** `GifCompressor` (`/gif-compressor`)
- **Contributor:** Jitendra Kumar Verma
- **Processing & Memory:** Streaming per-frame `decompressFrame()` with immediate output-canvas resizing and `estimateGifProcessingMemory()` (`100 MB` limit, `250 MB` desktop / `150 MB` mobile).
- **Progress & Output:** 5-stage `progressStatus` with `role="progressbar"` card, cancellation, and before/after file-size summary (`origSize → outSize (% smaller)`).
- **Relevant Files:** `src/components/tools/VideoTools.tsx`, `src/lib/gif-memory.ts`, `src/test/gif-compressor.test.ts`, `src/test/gif-memory.test.ts`.

### 10.3 Video Compressor
- **Component & Route:** `VideoCompressor` (`/video-compressor`)
- **Original Implementation:** Abhishek Singh Chauhan (`T-00023`: `100 MB` input limit, `25/50/100 MB` presets, `128 kbps` audio bitrate).
- **Improvements by:** Jitendra Kumar Verma
- **Bitrate & Decode Safety:** Added `computeCompressionBitrates()` (treats target preset as a maximum cap, capping total bitrate at `75%` of source bitrate), `<video onError>` decode reporting, and `jobIdRef` stale-callback guard.
- **Progress & Output:** Single `role="progressbar"` card with `getCompressionMilestoneMessage(p)` (6 milestones) and GIF-Compressor-style before/after summary (Original size, Compressed/Output size, Space saved / Additional size generated, percentage change).
- **Relevant Files:** `src/components/tools/VideoTools.tsx`, `src/test/video-compressor-regression.test.ts`.

### 10.4 Video Aspect Ratio Converter
- **Component & Route:** `AspectRatio` (`/video-aspect-ratio`)
- **Original Implementation:** Abhishek Singh Chauhan (`T-00024` initial route).
- **Improvements by:** Jitendra Kumar Verma (`T-00019` & Release Integration)
- **Processing:** `validateVideoFile()`, `probeVideo()`, `16:9` / `9:16` / `1:1` / `4:5` ratios with `blur` / `pad` / `crop` modes, `paintAspectFrame()`, `recordVideo()`, and `AbortController` cleanup.
- **Progress & Output:** Single `role="progressbar"` card with `getAspectRatioMilestoneMessage(p)` (6 milestones). Compression statistics are intentionally excluded.
- **Relevant Files:** `src/components/tools/VideoTools.tsx`, `src/test/video-aspect-ratio.test.tsx`.

### 10.5 QR Code Generator — Core UI & Template Design
- **Component & Route:** `QrGenerator` (`/qr-code-generator`)
- **Core QR Interface & Template Design:** Jitendra Kumar Verma
- **UI/UX Redesign:** Complete UI redesign with individually redesigned templates for all 6 QR types: **Website**, **Text**, **Wi-Fi**, **Email**, **Phone**, and **vCard 3.0**.
- **Branding & Export:** Marvedge branding beneath generated QR codes (`exportBrandedQrPng`, `wrapBrandedQrSvg`), `margin: 4` SVG quiet-zone, and multi-line text wrapping.
- **Validation:** `qr-payload.ts`, `qr-phone.ts` (`libphonenumber-js/max`, India `+91` default), `PhoneCountryInput.tsx`, and RFC 2426 vCard `URL:` normalization.
- **Relevant Files:** `src/components/tools/ImageTools.tsx`, `src/lib/qr-payload.ts`, `src/lib/qr-phone.ts`, `src/lib/qr-card.ts`, `src/components/tools/PhoneCountryInput.tsx`, `src/test/qr-payload.test.ts`, `src/test/qr-phone-and-vcard.test.ts`, `src/test/qr-render.test.ts`.

### 10.6 QR Printer
- **Component & Route:** `QrPrinter` (`/qr-code-generator` → Print a sheet)
- **Contributor:** Jitendra Kumar Verma
- **Layout & Branding:** `computePrintFitMetrics()` validates A4, A5, A6, and Letter (Portrait/Landscape) with border, gap, margin, and caption dimensions; disables `"Print this sheet"` on overflow; offers `Fit to page`; and restores `/marvedge-logo.png` in the print sheet footer.
- **Relevant Files:** `src/components/tools/QrPrinter.tsx`, `src/test/qr-printer-fit.test.ts`.

### 10.7 Favicon Generator
- **Component & Route:** `FaviconGenerator` (`/favicon-generator`)
- **Contributor:** Jitendra Kumar Verma
- **Output & Workflow:** Multi-size `.ico`, `site.webmanifest`, and `snippet.html` ZIP packaging, object URL cleanup, empty output guard, and 5-stage `role="progressbar"` card.
- **Relevant Files:** `src/components/tools/ImageTools.tsx`, `src/test/favicon-generator.test.ts`, `src/test/favicon-generator-progress.test.ts`.

---

## 11. Engineering Contribution Showcase — Jitendra Kumar Verma

```mermaid
flowchart LR
    JKV["Jitendra Kumar Verma"] --> A["Shared Video Core (T-00012 / T-00019)"]
    JKV --> B["Video & GIF Pipelines (MP4-to-GIF, GIF/Video Compressor, Aspect Ratio)"]
    JKV --> C["QR Redesign & 6 Templates + Marvedge Branding"]
    JKV --> D["QR Printer Fit Validation & Favicon ZIP"]
```

- **Shared Infrastructure:** `src/lib/video-core/*`, `src/lib/gif-memory.ts`, `src/lib/video-preview-loop.ts`.
- **Progress & Processing:** Unified cream/border progress cards, 6-milestone live messaging, `computeCompressionBitrates()`, streaming GIF decoding.
- **QR & Print:** Complete `QrGenerator` redesign, 6 custom templates, `exportBrandedQrPng` / `wrapBrandedQrSvg`, `computePrintFitMetrics()`, and `/marvedge-logo.png` footer.

---

## 12. Progress UI — Engineering Architecture

All progress cards use `bg-[#FAF7F0]`, `border-[#D6CCB5]`, `rounded-2xl`, `shadow-xs`, a pulsing indicator, tabular percentage, and `role="progressbar"`:

| Tool | Progress Source | Status Messaging |
| --- | --- | --- |
| **MP4 to GIF** | `encodeVideoToGif()` worker callbacks | Stage-specific `progressStatus` |
| **GIF Compressor** | Streaming `decompressFrame()` loop | 5-stage `progressStatus` |
| **Video Compressor** | `vid.currentTime / v.dur` (`MediaRecorder`) | `getCompressionMilestoneMessage(p)` (0–19%, 20–39%, 40–59%, 60–79%, 80–99%, 100%) |
| **Aspect Ratio** | `recordVideo()` (`currentTime / duration`) | `getAspectRatioMilestoneMessage(p)` (0–19%, 20–39%, 40–59%, 60–79%, 80–99%, 100%) |
| **Favicon Generator** | Multi-size canvas & ZIP packaging | 5-stage `progressStatus` |

---

## 13. Data Visualization Dashboard

- **Compression Formula (`VideoCompressor`):**
  - `diffBytes = origSize - outSize`
  - `pct = Math.round((Math.abs(diffBytes) / origSize) * 100)`
  - If `diffBytes > 0`: `File size reduced: {pct}%` and `Space saved: {fmtBytes(diffBytes)}`
  - If `diffBytes <= 0`: `Output is {pct}% larger than the original` and `Additional size generated: {fmtBytes(Math.abs(diffBytes))}`
- **Aspect Ratios (`AspectRatio`):** `16:9` (`1280×720`), `9:16` (`720×1280`), `1:1` (`1080×1080`), `4:5` (`1080×1350`).

---

## 14. Testing and Verification Dashboard

### Latest Verification (`07 December 2026 — 11:31 PM IST`)

| Check | Scope | Result |
| --- | --- | --- |
| `pnpm run typecheck` | Full TypeScript project (`tsc --noEmit`) | **0 errors** |
| `pnpm exec vitest run` (9 suites) | `memory-guard`, `probe`, `favicon-generator`, `gif-compressor`, `mp4-to-gif`, `video-core`, `video-compressor-regression`, `qr-printer-fit`, `video-aspect-ratio` | **9/9 files, 101/101 tests passed** |
| `pnpm build` | Next.js 16.4.6 Turbopack production build | **Exit code 0 (35 routes)** |
| Browser Verification (`http://localhost:3000`) | `/mp4-to-gif` & `/qr-code-generator` | **Passed (0 console errors)** |

### Historical Baseline (`03 December 2026`)

- `pnpm exec tsc --noEmit`: **0 errors** · `pnpm exec vitest run`: **11/11 test files passed** · `pnpm build`: **Exit code 0 (24 routes)**.

---

## 15. Browser Compatibility and Technical Considerations

1. **HEVC / H.265 Decoding:** QuickTime/iOS HEVC clips may fail on browsers lacking OS-level HEVC support; `probeVideo()` and `VideoCompressor` `<video onError>` surface decode errors immediately.
2. **Browser-Dependent `MediaRecorder`:** Output container (`mp4` vs `webm`) depends on `MediaRecorder.isTypeSupported()`.
3. **Client-Side Memory Heuristics:** `estimateMemoryBudget()` uses deterministic pixel/frame math rather than querying OS hardware RAM.

---

## 16. Contributors, Ownership and Maintenance

| Contributor | Ownership & Verified Contributions |
| --- | --- |
| **Jitendra Kumar Verma (`jvjitendra`)** | Shared Video Core (`T-00012`, `T-00019`), MP4-to-GIF, GIF Compressor, Video Compressor & Aspect Ratio improvements, QR Code Generator redesign & 6 templates, Marvedge QR branding, QR Printer, Favicon Generator, tests & docs. |
| **Abhishek Singh Chauhan** | `T-00021` architecture decision, `T-00023` original Video Compressor presets, `T-00024` original Aspect Ratio feature. |
| **Sarthak Kumar Behera** | Repository initialization (`7e067ee`) and original PR merges (#1, #2, #3). |

---

## 17. Release Readiness and Final Technical Status

- All seven tools are integrated on `fix/tool-regressions-and-qr-validation` with both `stash@{0}` and `stash@{1}` preserved.
- TypeScript typecheck, targeted Vitest suites (101/101), and Next.js production build (35 routes) all passed.


---

## 18. B0001–B0004 Production Bug Fixes (`09 December 2026 — 04:10 PM IST`)

- **B0001 (QR Printer Hidden Print Sheet Overflow):** Added `hidden print:block` to `.qr-print-portal` in `src/components/tools/QrPrinter.tsx` so the full-size print sheet is isolated from screen layout and visible only in `@media print`.
- **B0002 (QR Printer Responsive Preview & Alert Clipping):** Replaced the fixed `340px` preview width with a `ResizeObserver`-measured `previewHostRef` (`previewBoxW`) in `src/components/tools/QrPrinter.tsx`, plus `min-w-0 overflow-hidden` on the card and `min-w-0 break-words` on `role="alert"`. Verified on `375×812`, `390×844`, and `1280×900` across A4, A5, A6, and Letter with `0 px` clipping.
- **B0003 (MP4 to GIF Sample Clip):** Verified `/mp4-to-gif` sample clip (`Try a sample clip` → `0:00 / 0:05` → `Create GIF` → `100%` `2.40 MB` GIF) in headless Chromium and `src/test/mp4-to-gif.test.ts` (17/17 passed).
- **B0004 (Video Compressor Small-File Bitrate & Reporting):** Verified `computeCompressionBitrates()` 75% source-bitrate cap in `src/components/tools/VideoTools.tsx` and before/after size summary (`src/test/video-compressor-regression.test.ts`: 5/5 passed).
