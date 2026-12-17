# Marvedge Tools — Engineering Contributions & Shared Video Core

> **Repository:** `Marvedge/marvedge-tools`
> **Primary Contributor:** Jitendra Kumar Verma (`jvjitendra`)
> **Last Updated:** 16 December 2026 — 12:05 AM IST

---

## 1. Project Overview

Marvedge Tools is a suite of browser-based media and utility tools that run directly on the user's device with no server uploads. This document records the engineering improvements and new features contributed by **Jitendra Kumar Verma** across six core tools, along with the shared video-processing infrastructure.

1. **QR Code Generator & Printer**
2. **Video Aspect Ratio Changer**
3. **Video Compressor**
4. **Favicon Generator**
5. **MP4 to GIF**
6. **GIF Compressor**

Each of these six tools is implemented in its own dedicated component file under `src/components/tools/` (`QrCodeGenerator.tsx`, `VideoAspectRatioChanger.tsx`, `VideoCompressor.tsx`, `FaviconGenerator.tsx`, `Mp4ToGif.tsx`, and `GifCompressor.tsx`), backed by the shared `src/lib/video-core/` engine.

---

## 2. My Contributions — Six Tools

### 2.1 QR Code Generator & Printer

**Initially**
- Users could generate basic QR codes and print a sheet of QR codes.
- Website and Text inputs were combined, and the print sheet had fixed preview sizing.

**Problems Identified**
- Long URLs and text overflowed exported QR cards.
- Phone numbers lacked country selection and international formatting validation.
- The print sheet leaked onto mobile screens, clipped previews/warnings, and offered no guidance when QR codes did not fit on the selected paper.

**My Contributions — Jitendra Kumar Verma**
- Redesigned the QR Code Generator interface with six dedicated templates: **Website**, **Text**, **Wi-Fi**, **Email**, **Phone**, and **vCard 3.0**.
- Added Marvedge branding beneath generated QR codes for PNG and SVG downloads.
- Added a searchable global country selector (defaulting to India `+91`) with international phone number validation and clean `tel:` URI formatting.
- Fixed print-sheet screen overflow and made the print preview resize automatically to fit desktop and mobile screens.
- Added smart print-layout suggestions when QR codes do not fit the selected paper, with one-click **Apply** buttons that update controls and refresh the preview immediately.
- Restored the Marvedge logo in the print-sheet footer.

**Final Improvements**
- Users can create, customize, brand, download (PNG/SVG), and print scannable QR codes for six use cases without layout clipping or manual trial-and-error.

**Technical Details**
- Files: `src/components/tools/ImageTools.tsx` (`QrGenerator`), `src/components/tools/QrPrinter.tsx`, `src/components/tools/PhoneCountryInput.tsx`, `src/lib/qr-payload.ts`, `src/lib/qr-phone.ts`, `src/lib/qr-card.ts`
- Functions: `buildQrPayload()`, `getAllPhoneCountries()`, `computePrintFitMetrics()`, `computePrintSuggestions()`, `exportBrandedQrPng()`, `wrapBrandedQrSvg()`
- Libraries: `qrcode`, `libphonenumber-js/max`
- Tests: `src/test/qr-payload.test.ts`, `src/test/qr-phone-and-vcard.test.ts`, `src/test/qr-render.test.ts`, `src/test/qr-printer-fit.test.ts`

---

### 2.2 Video Aspect Ratio Changer

**Initially**
- Originally introduced by **Abhishek Singh Chauhan** (`T-00024`) as a standalone page for changing video aspect ratios.

**Problems Identified**
- Lacked shared file-size/metadata validation, clear progress stages, and reliable cancellation/cleanup.

**My Contributions — Jitendra Kumar Verma**
- Integrated the tool into the unified Marvedge tool layout (`T-00019`) with shared video validation and metadata checks.
- Verified support for four aspect ratios (**16:9**, **9:16**, **1:1**, **4:5**) and three fill modes (**blur**, **padding**, **crop**).
- Added a live progress bar with six clear stage messages and accurate percentage updates.
- Added clean cancellation and automatic memory cleanup when switching or removing videos.

**Final Improvements**
- Users can reframe videos for social platforms with live preview, clear progress feedback, and reliable cancellation.

**Technical Details**
- Files: `src/components/tools/VideoTools.tsx` (`AspectRatio`), `src/lib/video-core/validation.ts`, `src/lib/video-core/probe.ts`
- Functions: `paintAspectFrame()`, `recordVideo()`, `getAspectRatioMilestoneMessage()`, `validateVideoFile()`, `probeVideo()`
- Tests: `src/test/video-aspect-ratio.test.tsx`

---

### 2.3 Video Compressor

**Initially**
- Originally implemented by **Abhishek Singh Chauhan** (`T-00023`) with a 100 MB input limit, 25/50/100 MB presets, and 128 kbps audio.

**Problems Identified**
- Small clips could be inflated to much larger file sizes because target presets were not capped against the source video's bitrate.
- Decode errors were not surfaced immediately, and users only saw the output size without a clear before/after comparison.

**My Contributions — Jitendra Kumar Verma**
- Improved bitrate calculation so small videos are capped at 75% of their source bitrate instead of being inflated.
- Added immediate decode error reporting when a browser cannot read a video codec.
- Added stale-job protection so cancelled or older compression jobs cannot overwrite newer UI state.
- Added a six-stage live progress bar and a before/after file-size summary showing original size, output size, space saved (or additional size), and percentage change.
- Fixed the Cancel button so pressing Cancel immediately stops the spinner and exits the processing state.

**Final Improvements**
- Users get honest file-size estimates, clear progress updates, working cancellation, and transparent before/after compression results.

**Technical Details**
- File: `src/components/tools/VideoTools.tsx` (`VideoCompressor`)
- Functions: `computeCompressionBitrates()`, `getCompressionMilestoneMessage()`
- Tests: `src/test/video-compressor-regression.test.ts`

---

### 2.4 Favicon Generator

**Initially**
- Basic favicon generator creating individual icon sizes without bundled web integration files or progress feedback.

**Problems Identified**
- Users had to assemble manifest and HTML snippets manually, and temporary preview URLs were not cleaned up.

**My Contributions — Jitendra Kumar Verma**
- Added multi-size PNG and `.ico` generation packaged together with `site.webmanifest` and an HTML `<head>` `snippet.html` inside a single ZIP download.
- Added a five-stage progress bar, empty-output protection, and automatic memory cleanup on logo replacement.

**Final Improvements**
- Users can upload a logo once and download a complete, ready-to-deploy favicon kit.

**Technical Details**
- File: `src/components/tools/ImageTools.tsx` (`FaviconGenerator`)
- Tests: `src/test/favicon-generator.test.ts`, `src/test/favicon-generator-progress.test.ts`

---

### 2.5 MP4 to GIF

**Initially**
- Converted video frames to GIF synchronously on the browser's main thread without pre-flight validation or memory limits.

**Problems Identified**
- Main-thread processing froze the browser UI, invalid videos caused errors, and large files risked mobile browser crashes.

**My Contributions — Jitendra Kumar Verma**
- Built the Shared Video Core (`T-00012`) to move GIF encoding into a background Web Worker so the browser stays responsive.
- Added video format validation, metadata probing, a 20-second trim limit, and live loop preview controls.
- Added desktop (250 MB) and mobile (150 MB) memory safeguards, live progress updates, cancellation, and automatic resource cleanup.

**Final Improvements**
- Users can trim and convert videos into GIFs smoothly in the browser without freezing their device.

**Technical Details**
- Files: `src/components/tools/VideoTools.tsx` (`Mp4ToGif`), `src/lib/video-core/*`, `src/lib/video-preview-loop.ts`
- Functions: `encodeVideoToGif()`, `validateVideoFile()`, `probeVideo()`, `estimateMemoryBudget()`, `normalizeLoopBounds()`
- Tests: `src/test/mp4-to-gif.test.ts`, `src/test/mp4-to-gif-progress.test.ts`, `src/test/video-core.test.ts`, `src/test/probe.test.ts`, `src/test/memory-guard.test.ts`

---

### 2.6 GIF Compressor

**Initially**
- Decoded all GIF frames into memory at full resolution before compressing.

**Problems Identified**
- Caused high memory usage on large animated GIFs and lacked clear stage-by-stage progress feedback.

**My Contributions — Jitendra Kumar Verma**
- Switched to streaming frame-by-frame decoding with immediate output-canvas resizing to cut memory usage.
- Added a dedicated GIF memory guard (100 MB input limit; 250 MB desktop / 150 MB mobile budgets).
- Added a five-stage progress bar, working cancellation, and a before/after size-reduction summary.

**Final Improvements**
- Users can compress large animated GIFs safely with clear progress and space-saved feedback.

**Technical Details**
- Files: `src/components/tools/VideoTools.tsx` (`GifCompressor`), `src/lib/gif-memory.ts`
- Functions: `validateGifFile()`, `estimateGifProcessingMemory()`
- Tests: `src/test/gif-compressor.test.ts`, `src/test/gif-compressor-progress.test.ts`, `src/test/gif-memory.test.ts`

---

## 3. Important Engineering Improvements

- **Client-Side Privacy:** All six tools process files locally in the browser with zero server uploads.
- **Memory & Lifecycle Safety:** Added `AbortController` cancellation, `URL.revokeObjectURL()` cleanup, and desktop/mobile memory budgets (`250 MB` / `150 MB`).
- **Honest Output Reporting:** Video Compressor and GIF Compressor report actual before/after sizes and warn if an output is larger.

---

## 4. Architecture & Separation of Responsibilities

```
src/
├── components/tools/               # Dedicated tool UIs, controls, previews, & registry
│   ├── Mp4ToGif.tsx
│   ├── QrCodeGenerator.tsx
│   ├── VideoCompressor.tsx
│   ├── GifCompressor.tsx
│   ├── FaviconGenerator.tsx
│   ├── VideoAspectRatioChanger.tsx
│   └── registry.tsx                # Lazy-loaded ToolWorkspace routing
└── lib/
    ├── video-core/                 # Shared client-side video processing engine
    │   ├── compress-to-target.ts   # Target-size bitrate & WebCodecs/MediaRecorder compression
    │   ├── controller.ts           # Cancellation & AbortController orchestration
    │   ├── gifenc.ts               # GIFEncoder, quantize, applyPalette re-exports
    │   ├── index.ts                # Public Video Core barrel exports
    │   ├── memory-guard.ts         # Frame/memory budget estimation
    │   ├── probe.ts                # Video metadata probing (duration, dimensions, codec)
    │   ├── types.ts                # Shared TypeScript interfaces
    │   ├── validation.ts           # File size, format & device threshold checks
    │   └── video.worker.ts         # Off-main-thread GIF encoding worker
    ├── qr-render.ts                # QR canvas/SVG rendering (frames, shapes, corners)
    ├── qr-phone.ts                 # Global country calling codes & tel: URI normalization
    ├── gif-memory.ts               # GIF frame memory estimation & validation
    └── video-preview-loop.ts       # Safe preview playback & loop helpers
```

- **`src/components/tools/`**: Owns individual tool interfaces, layouts, templates, progress bars, previews, and user interactions (1 tool = 1 file).
- **`src/lib/video-core/`**: Owns reusable video probing, validation, memory guarding, worker-based GIF encoding, and target-size video compression.
- **Other `src/lib/` modules**: Own non-video shared utilities (`qr-render.ts`, `qr-phone.ts`, `gif-memory.ts`).

### Six Dedicated Tool Components & Their Processing Libraries

1. **`src/components/tools/Mp4ToGif.tsx`** — Uses `src/lib/video-core/` (`probeVideo`, `validateVideoFile`, `encodeVideoToGif`, `video.worker.ts`) for metadata probing, trimming, and worker-based GIF encoding.
2. **`src/components/tools/QrCodeGenerator.tsx`** — Uses `qrcode`, `src/lib/qr-render.ts`, and `src/lib/qr-phone.ts` for synchronous QR generation, 6 templates, and print-sheet layout/smart-fix calculations (does not use `video-core`).
3. **`src/components/tools/VideoCompressor.tsx`** — Uses `src/lib/video-core/compress-to-target.ts` (`canCompressToTarget`, `compressToTargetSize`) and `probeVideo`/`validateVideoFile` for preset-based bitrate capping and compression.
4. **`src/components/tools/GifCompressor.tsx`** — Uses `gifuct-js` (`parseGIF`, `decompressFrame`), `src/lib/gif-memory.ts`, and `gifenc` (`GIFEncoder`, `quantize`, `applyPalette`) for client-side GIF re-encoding (does not use `video.worker.ts`).
5. **`src/components/tools/FaviconGenerator.tsx`** — Uses browser Canvas APIs and `jszip` directly inside the component for multi-size icon generation and ZIP export (does not use `video-core`).
6. **`src/components/tools/VideoAspectRatioChanger.tsx`** — Uses `src/lib/video-core/` (`probeVideo`, `validateVideoFile`) alongside its local `recordVideo()` canvas-stream exporter for aspect-ratio reframing.

```mermaid
flowchart TD
    IN["User File Input"] --> VAL["validateVideoFile()"]
    VAL -->|"250 MB Desktop / 150 MB Mobile"| PROBE["probeVideo()"]
    PROBE -->|"Duration, Width, Height, Codec"| MEM["estimateMemoryBudget()"]
    MEM --> ROUTE{"Pipeline"}
    ROUTE -->|"MP4 to GIF"| GIFW["encodeVideoToGif() -> video.worker.ts"]
    ROUTE -->|"Video Compressor"| COMP["compressToTargetSize()"]
    ROUTE -->|"Aspect Ratio"| AR["paintAspectFrame() + recordVideo()"]
    GIFW --> CLEAN["AbortController + URL.revokeObjectURL()"]
    COMP --> CLEAN
    AR --> CLEAN
```

---

## 5. Progress Tracking

| Tool | Progress Mechanism | Processing Stages | Progress Source |
| --- | --- | --- | --- |
| **MP4 to GIF** | Callback + stage-based | Worker-driven status + `100%` | `encodeVideoToGif()` worker callbacks |
| **GIF Compressor** | Stage + frame-loop | 5-stage status + `100%` | Streaming `decompressFrame()` loop |
| **Video Compressor** | Milestone-based | 6 milestones (`getCompressionMilestoneMessage`) | `vid.currentTime / v.dur` (`MediaRecorder`) |
| **Aspect Ratio** | Milestone-based | 6 milestones (`getAspectRatioMilestoneMessage`) | `recordVideo()` (`currentTime / duration`) |
| **Favicon Generator** | Stage-based | 5-stage status + `100%` | Multi-size canvas & ZIP packaging |
| **QR Generator** | Synchronous render | Instant canvas/SVG update (no progress bar) | `QRCode.create()` + `drawQr()` |

---

## 6. Testing & Verification

- **Automated Suites:** `video-core.test.ts`, `memory-guard.test.ts`, `probe.test.ts`, `mp4-to-gif.test.ts`, `gif-compressor.test.ts`, `video-aspect-ratio.test.tsx`, `video-compressor-regression.test.ts`, `qr-payload.test.ts`, `qr-phone-and-vcard.test.ts`, `qr-render.test.ts`, `qr-printer-fit.test.ts`, `favicon-generator.test.ts`.
- **Browser Compatibility:** Client-side `MediaRecorder` output format (`mp4` vs `webm`) depends on `MediaRecorder.isTypeSupported()`, and HEVC/H.265 decoding depends on OS/browser codec support.

---

## 7. Development Timeline

- **2026-11-22 (`7e067ee`):** Repository bootstrap — Sarthak Kumar Behera.
- **2026-11-25 (`T-00021`, `T-00023`):** Browser-only video decision & Video Compressor presets — Abhishek Singh Chauhan.
- **2026-11-25 (`T-00012`):** Shared Video Core, MP4-to-GIF worker pipeline, and UI migration — Jitendra Kumar Verma.
- **2026-11-26 (`T-00024`):** Initial Video Aspect Ratio feature — Abhishek Singh Chauhan.
- **2026-12-03 (`T-00019`):** Aspect Ratio peer review, `validation.ts`, and Video Core documentation — Jitendra Kumar Verma.
- **2026-12-05 (`082ef74`):** Media & QR Generator regression fixes — Jitendra Kumar Verma.
- **2026-12-07:** Milestone progress UI, QR Printer branding, and release readiness — Jitendra Kumar Verma.
- **2026-12-09:** Production bug fixes (`B0001`–`B0004`) — Jitendra Kumar Verma.
- **2026-12-16:** Six-tool modular refactoring (`Mp4ToGif.tsx`, `QrCodeGenerator.tsx`, `VideoCompressor.tsx`, `GifCompressor.tsx`, `FaviconGenerator.tsx`, `VideoAspectRatioChanger.tsx`), `registry.tsx` & `ImageTools.tsx` cleanup, removal of consolidated `VideoTools.tsx` & `QrPrinter.tsx`, test updates, and `tsc --noEmit` / Vitest (53/53) / `pnpm build` / browser smoke verification — Jitendra Kumar Verma.

---

## 8. Contributors & Attribution

| Contributor | Ownership & Verified Contributions |
| --- | --- |
| **Jitendra Kumar Verma (`jvjitendra`)** | Shared Video Core (`T-00012`, `T-00019`), MP4-to-GIF, GIF Compressor, Video Compressor & Aspect Ratio improvements, QR Code Generator redesign & 6 templates, global phone validation, QR Printer (`B0001`/`B0002` + smart suggestions), Favicon Generator, tests & docs. |
| **Abhishek Singh Chauhan** | `T-00021` architecture decision, `T-00023` original Video Compressor presets, `T-00024` original Aspect Ratio feature. |
| **Sarthak Kumar Behera** | Repository initialization (`7e067ee`) and PR merges. |
