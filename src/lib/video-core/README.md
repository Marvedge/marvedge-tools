# VidCore & Marvedge Client-Side Media Suite — Engineering Documentation

**Repository:** Marvedge/marvedge-tools

**Last Updated:** 29 December 2026 — 11:07 PM IST

**Updated By:** Jitendra Kumar Verma

---

## 1. Overview

**VidCore** (`src/lib/video-core/`) is the shared browser-side video processing engine behind Marvedge Tools. Designed for client-side privacy, it processes media directly on the user's device with zero server uploads.

This document brings together the complete technical architecture, user-experience design, tool-specific capabilities, and chronological development history across the six client-side utilities maintained alongside VidCore:

1. **MP4 to GIF** (`Mp4ToGif.tsx` — powered by VidCore)
2. **Video Compressor** (`VideoCompressor.tsx` — powered by VidCore)
3. **Video Aspect Ratio Changer** (`VideoAspectRatioChanger.tsx` — powered by VidCore)
4. **GIF Compressor** (`GifCompressor.tsx` — uses `gifuct-js`, `gifenc`, and `src/lib/gif-memory.ts`)
5. **QR Code Generator & Printer** (`QrCodeGenerator.tsx` — independent QR/print utility)
6. **Favicon Generator** (`FaviconGenerator.tsx` — independent Canvas/ICO/ZIP utility)

---

## 2. Highlights & User Experience

- **Live Rotating Pro Tips:** Contextual, tool-specific guidance rotates every `5.5 seconds` across the four video and GIF utilities, pausing on hover, keyboard focus, or touch, with mouse-wheel, swipe, and arrow-key navigation.
- **Workload-Aware Progress Messaging:** Designed to keep users informed throughout longer processing operations using 48 unique stage messages tailored to each tool, workload tier (`light`, `balanced`, `high`), and progress milestone.
- **Positive Cancellation & Safe Recovery:** Cancelling an operation terminates active workers, deletes temporary OPFS files, preserves the original input file, and displays a reassuring status note rather than a red error alert.
- **Estimated Download Size → Actual Download Size:** Pre-conversion estimates react live to trim, dimension, FPS, color, scale, and aspect settings in whole-number `MB`, and are replaced by the exact generated `Blob` size (`Actual Download Size`) upon completion.
- **Resource-Aware Bounded Processing:** A centralized `500 MB` hard safety ceiling, per-tool upload limits (`200 MB` MP4 to GIF, `50 MB` GIF Compressor, `1 GB` Video Compressor / Video Aspect Ratio Changer, `50 MB` Favicon Generator), adaptive working budgets, and OPFS disk-backed chunk streaming protect browser tabs from out-of-memory crashes.
- **Decoupled Preview Playback:** MP4-to-GIF conversion runs on an off-screen video element so Play, Pause, and Loop controls on the user's preview remain responsive during encoding.
- **Print-Ready QR & Apple/macOS Favicon Packaging:** Portal-based QR print sheets with smart overflow suggestions and global E.164 phone validation, plus multi-resolution `.ico`, `180×180` `apple-touch-icon.png`, monochrome `safari-pinned-tab.svg`, and `site.webmanifest` ZIP bundles.

---

## 3. Development Journey & Milestones

### 22 November 2026 — Repository Bootstrap (`7e067ee`)
- **What changed:** Initial Next.js TypeScript repository scaffold created.
- **Why it matters:** Established the App Router foundation for Marvedge Tools.
- **Status:** Verified baseline.

### 25 November 2026 — Browser-Only Decision, Video Compressor & Shared Video Core (`T-00021`, `T-00023`, `T-00012`)
- **What changed:** Established browser-only video processing (`T-00021`), added initial Video Compressor presets (`T-00023`: 100 MB cap, 25/50/100 MB presets, 128 kbps audio), and introduced Shared Video Core (`T-00012`) moving MP4-to-GIF encoding into a background Web Worker (`gifenc`) with metadata probing (`probe.ts`) and memory pre-flight checks (`250 MB` desktop / `150 MB` mobile).
- **Why it matters:** Eliminated main-thread UI freezes during GIF encoding and avoided server media-processing costs.
- **Status:** Verified initial pipeline; later upgraded for bitrate capping and streaming output.

### 26 November – 3 December 2026 — Aspect Ratio Changer, GIF Compressor & Favicon Bundle (`T-00024`, `T-00019`)
- **What changed:** Added Video Aspect Ratio Changer (`16:9`, `9:16`, `1:1`, `4:5` with blur, pad, crop), integrated shared Video Core validation/probing (`T-00019`), added streaming frame-by-frame GIF decompression (`gif-memory.ts`, 100 MB input cap), and bundled multi-size PNGs + `.ico` + `site.webmanifest` + HTML snippet into Favicon Generator ZIPs.
- **Why it matters:** Unified validation, memory protection, and multi-format export across client-side tools.
- **Status:** Verified.

### 5–9 December 2026 — Regression & Production Bug Fixes (`082ef74`, `B0001`–`B0004`, PR #40)
- **What changed:** Resolved MP4 sample decode/seek failures (`B0003`), capped Video Compressor target bitrate at 75% of source bitrate so tiny clips (`89.2 KB` / `2.72 MB`) are not inflated (`B0004`), moved QR print sheets to a portal (`B0001`), added container-measured responsive sheet previews (`B0002`), and added milestone progress bars.
- **Why it matters:** Prevented mobile horizontal overflow, preview clipping, and unexpected file-size inflation on small videos.
- **Status:** Verified (`27/27` targeted Vitest tests, `pnpm build` 37 routes).

### 16 December 2026 — Six-Tool Modular Refactoring & UX Enhancements (`93ae1f3`, PR #77, `3eeddcd`)
- **What changed:**
  - Added global phone QR validation (`libphonenumber-js/max`, `qr-phone.ts`), 6 QR templates, and Print Sheet smart-fix suggestions (`93ae1f3`).
  - Replaced `SiteHeader.tsx` with `Navbar.tsx` mega-menu (`4c3e07e`).
  - Fixed Cancel spinner cleanup and GIF Compressor post-upload dropzone state.
  - Extracted the six tools from monolithic `VideoTools.tsx`, `ImageTools.tsx`, and `QrPrinter.tsx` into dedicated component files under `src/components/tools/` and updated `registry.tsx` (`3eeddcd`).
- **Why it matters:** Isolated tool state and dependencies, making each utility independently maintainable.
- **Status:** Verified (`0` TS errors, `53/53` Vitest tests, `pnpm build` 38 pages, all 6 routes HTTP `200`).

### 22 December 2026 — VidCore 2.0 Streaming, Apple Favicon Compatibility & UI Polish (Local `dev`)
- **What changed:**
  - **VidCore 2.0 (`src/lib/video-core/`):** Centralized `HARD_MEMORY_CEILING_MB = 500`, aligned upload limits (`250 MB` desktop / `150 MB` mobile), added `getAdaptiveMemoryBudget()` (`150–400 MB`), `computeAdaptiveBatchSize()` with backpressure, per-frame `encoder.stream.reset()` chunk draining in `video.worker.ts`, and OPFS/FSA/bounded-memory `output-storage.ts`.
  - **MP4 to GIF (`Mp4ToGif.tsx`):** Removed the arbitrary 20s UI cap, defaulted `End` to video duration, added live `End` seek preview, decoupled playback with off-screen `workerVid`, and added `jobIdRef` stale-result protection.
  - **Favicon Generator (`FaviconGenerator.tsx`, `src/lib/favicon.ts`):** Added monochrome `safari-pinned-tab.svg` generation (`<link rel="mask-icon">`) supporting both dark and transparent/white logos, plus `"purpose": "any"` in `site.webmanifest`.
  - **UI & Terminology Polish (`ui.tsx`, `output-estimate.ts`, `progress-messages.ts`):** Added compact 5.5s rotating `ProTip` with wheel/swipe/key navigation, workload-aware progress & positive cancel notes, calibrated `Estimated Download Size` (fixing a ~3× overestimate on large GIFs via LZW area scaling) → `Actual Download Size` replacement on completion, and concise `VideoCompressor` copy.
- **Status:** Verified via TypeScript (`0` errors), Vitest (`63/63` UI/estimator/tool tests + `15/15` memory-guard + `14/14` video-core + `12/12` favicon), `pnpm build` (`39` pages), and Chromium browser QA; physical Apple hardware & live 30s 960×1707 MP4 browser encode remain **UNVERIFIED**.

### 23 December 2026 — Five-Tool Limitations Audit, Single-Line Subtitles & Friendly Dynamic Error Messages
- **What changed:**
  - **Codebase-Wide Limitations Audit:** Audited all constants, validators, VidCore guards, and browser APIs across MP4 to GIF (`250 MB` desktop / `150 MB` mobile, `60s` engine cap, `500 MB` hard RAM ceiling), GIF Compressor (`100 MB` input, `250 MB`/`150 MB` RAM), Video Aspect Ratio Changer (`250 MB`/`150 MB`, `4 Mbps` export), Video Compressor (`100 MB` input, `128 kbps` audio), and Favicon Generator (`25 MB` image, `16–512 px` + `180×180` Apple Touch Icon + `safari-pinned-tab.svg`).
  - **Single-Line Tool Subtitles (`src/lib/tools.ts`):** Updated each tool's `tagline` below its heading to a crisp, single-line summary surfacing exact upload/duration limits:
    - **MP4 to GIF:** `🎞️ Turn videos up to 250 MB (150 MB mobile) into crisp 60s GIFs.`
    - **GIF Compressor:** `🚀 Shrink GIFs up to 100 MB in seconds—lightweight and crisp.`
    - **Video Aspect Ratio Changer:** `✨ Frame videos up to 250 MB (150 MB mobile) for every screen.`
    - **Video Compressor:** `⚡ Slim down videos up to 100 MB into fast, share-ready clips.`
    - **Favicon Generator:** `💎 Craft pixel-perfect website icons from images up to 25 MB.`
  - **Friendly, Metadata-Aware Error Messages (`src/lib/gif-memory.ts`, `src/lib/favicon.ts`, `src/components/tools/VideoCompressor.tsx`, `src/lib/video-core/memory-guard.ts`):** Replaced robotic limit/format errors with short, dynamic messages that read the selected file's actual size and metadata (e.g., `😅 Oops! That GIF is ${sizeMb} MB—max limit is 100 MB.`, `😅 Oops! That image is ${sizeMb} MB—max limit is 25 MB.`, `😅 Oops! That video is ${fmtBytes(f.size)}—max limit is 100 MB.`, `🧠 Needs ~${roundedEst} MB RAM (safe limit: ${roundedLimit} MB) for ${width}×${height} at ${fps} fps (${duration}s). Lower width, FPS, or duration.`).
- **Status:** Verified via TypeScript (`0` errors), Vitest (`76/76` across 6 suites), and `pnpm build` (`39/39` static pages).

### 24 December 2026 — VidCore Fixed Memory & Performance Restoration

| Time (IST) | Area | Issue | Change | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| 10:31 PM | `memory-guard.ts` | `navigator.deviceMemory` scaling (`250–400 MB` desktop / `150 MB` mobile) caused inconsistent, conservative budgets. | Replaced `getAdaptiveMemoryBudget()` with fixed `getFixedMemoryBudget()` (superseded `500 MB` / `300 MB` later upgraded to `2048 MB` / `1024 MB`). | **Superseded** |
| 10:31 PM | `memory-guard.ts`, `controller.ts` | `computeAdaptiveBatchSize()` capped batches at `32` frames (`0.35` budget share), increasing worker round-trips and backpressure waits. | Replaced with predictable `computeBatchSize()` (`0.5` budget share, up to `64` frames/batch) + OPFS chunked streaming. | **Implemented & Verified** (`video-core.test.ts` 14/14) |
| 10:42 PM | `memory-guard.ts`, tests | 40s `960×1707 @ 25 FPS` MP4-to-GIF job (~1275 MB estimate) was rejected by the `500 MB` ceiling. | Upgraded fixed budgets to **2048 MB (2 GB)** desktop and **1024 MB (1 GB)** mobile (`HARD_MEMORY_CEILING_MB = 2048`). | **Implemented & Verified** (`78/78` across 6 suites) |
| 10:59 PM | `Mp4ToGif.tsx` | Users needed quick recommended settings for speed vs. quality. | Added optional **Fast** (`480px/10fps/64`), **Balanced** (`640px/15fps/128`), and **High Quality** (`960px/25fps/256`) presets while keeping all manual controls. | **Implemented & Verified** (`46/46` across 3 suites, `pnpm build` `39/39`) |
| 11:10 PM | `video.worker.ts`, `Mp4ToGif.tsx` | Per-frame `quantize()` overhead; `End (s)` defaulted to full `duration`. | Added `hasSceneChanged()` + 6-frame palette reuse in `video.worker.ts`; set `End (s)` default/max to `Math.max(0, Math.floor(duration) - 1)` via `computeDefaultEndSeconds()`. | **Implemented & Verified** (`18/18` in `mp4-to-gif.test.ts`, `pnpm build` `39/39`) |

### 25 December 2026 — Smart Presets, Custom Selection UI & 110 Unique Progress Messages
- **MP4 to GIF (`Mp4ToGif.tsx`, `progress-messages.ts`):**
  - Integrated `classifyMp4ToGifQuality({ width, fps, colors })` (all 27 `3×3×3` combinations) with automatic preset highlighting (`Fast`, `Balanced`, `High Quality`), `CUSTOM` badge + `Custom settings applied` secondary line, and `30` unique decile progress messages (`getDecileProgressMessage`).
- **GIF Compressor (`GifCompressor.tsx`, `progress-messages.ts`):**
  - Integrated `classifyGifCompressorQuality({ scale, skip, colors })` (`Fast`, `Balanced`, `High Quality`), `CUSTOM` badge + `Custom settings applied` secondary line, and `30` unique GIF-specific decile progress messages (`getDecileProgressMessage`).
- **Video Compressor (`VideoCompressor.tsx`, `progress-messages.ts`):**
  - Preserved all 5 presets (`Light` 75%, `Balanced` 50%, `Strong` 25%, `Chat / Web` 25 MB, `Standard` 50 MB), WebM (VP9) / MP4 (H.264) options, and left/right two-column layout; updated heading to `PRESETS`, removed `<ProTip />`, and wired `50` unique preset decile messages (`getVideoCompressorPresetMessage` with canonical `"chat-web"` key).
- **Verification:** `tsc --noEmit` (`0` errors), Vitest (`progress-messages.test.ts` 6/6, `gif-compressor.test.ts` 9/9, `video-compressor-regression.test.ts` 10/10, `mp4-to-gif.test.ts` 18/18), and `pnpm build` (`39/39` static pages). Real-browser hardware benchmarks remain pending.

#### Why Adaptive Processing Slowed Down & How Fixed Budgets Resolve It
- **What was slow:** Dynamic `navigator.deviceMemory` scaling and the `32`-frame batch ceiling (`0.35` budget multiplier) forced smaller batches and more frequent worker synchronization/backpressure waits during frame extraction and GIF encoding.
- **What changed:** Restored predictable fixed budgets (**2048 MB** desktop, **1024 MB** mobile) and increased the batch ceiling to `64` frames (`0.5` budget multiplier) while preserving OPFS streaming, `HARD_MEMORY_CEILING_MB = 500`, buffer cleanup, and cancellation.
- **Verification note:** All `78/78` Vitest tests, `tsc --noEmit` (`0` errors), and `pnpm build` (`39/39` static pages) passed in jsdom/mocked environments; live real-hardware browser benchmarks remain unexecuted.

---

## 4. Technical Architecture

```
src/
├── components/tools/
│   ├── Mp4ToGif.tsx                # Dedicated MP4-to-GIF UI
│   ├── VideoCompressor.tsx         # Dedicated Video Compressor UI
│   ├── VideoAspectRatioChanger.tsx # Dedicated Aspect Ratio UI
│   ├── GifCompressor.tsx           # Dedicated GIF Compressor UI
│   ├── QrCodeGenerator.tsx         # Dedicated QR Generator & Print Sheet UI
│   ├── FaviconGenerator.tsx        # Dedicated Favicon & ZIP UI
│   ├── ui.tsx                      # Shared Panel, Field, Dropzone, ProTip, EstimatedOutputSize, Notes
│   └── registry.tsx                # Lazy-loaded ToolWorkspace router
└── lib/
    ├── video-core/                 # Shared VidCore engine
    │   ├── compress-to-target.ts   # Target-size bitrate & WebCodecs/MediaRecorder compression
    │   ├── controller.ts           # Adaptive batching, backpressure, Worker + storage orchestration
    │   ├── gifenc.ts               # GIFEncoder, quantize, applyPalette exports
    │   ├── index.ts                # Barrel exports
    │   ├── memory-guard.ts         # 500 MB hard ceiling, 250/150 MB upload limits, adaptive budgets
    │   ├── output-storage.ts       # OPFS primary, FSA secondary, bounded memory fallback
    │   ├── probe.ts                # Video metadata & codec probing
    │   ├── types.ts                # Worker & controller TypeScript contracts
    │   ├── validation.ts           # File format & MIME checks
    │   └── video.worker.ts         # Off-main-thread GIF encoder with per-frame stream reset
    ├── output-estimate.ts          # Pre-conversion Estimated Download Size calculators
    ├── progress-messages.ts        # Workload-aware progress, positive cancel, & success messages
    ├── gif-memory.ts               # GIF Compressor memory guard (50 MB input; 250/150 MB budgets)
    ├── video-preview-loop.ts       # Safe preview playback & sub-clip loop logic
    └── favicon.ts                  # ICO writer, Safari pinned-tab SVG, webmanifest, HTML snippet
```

### 28 December 2026 — Upload Experience, Direct URL Import, Aspect Ratio Social Resizer & Five-Tool Refinements
- **What changed:**
  - **Shared Dropzone & Upload Sources (`src/components/tools/ui.tsx`, `app/api/import-url/route.ts`):** Added SSRF-protected `/api/import-url` backend with streaming size enforcement. Restricted `Choose upload source` (`enableUploadSources`) exclusively to `Mp4ToGif.tsx`, added `showUploadButton` inside `<Dropzone>` for `GifCompressor.tsx` and `VideoAspectRatioChanger.tsx`, and removed all sample/demo buttons and copy across non-AI free utility tools (`ImageTools.tsx`, `GifCompressor.tsx`, `VideoCompressor.tsx`, `VideoAspectRatioChanger.tsx`, `FaviconGenerator.tsx`, `PdfTool.tsx`, `src/lib/tool-seo-free.ts`).
  - **Cloud OAuth Providers (Google Drive, Dropbox, OneDrive):** Added branded menu entries in `Mp4ToGif.tsx` (`Dropzone`); live OAuth 2.0 authentication and cloud file pickers remain **PENDING** provider credentials.
  - **MP4 to GIF (`Mp4ToGif.tsx`):** Replaced legacy preset/quality controls with resolution-driven output (`360p`–`2160p` + `Original`) and `1 GB` upload limit.
  - **GIF Compressor (`GifCompressor.tsx`):** Added Undo/Redo history for `scale`, `skip`, and `colors`, `Choose Another File` replacement picker, `Next Session` reset, `1 GB` limit display, and prominent `Compress GIF` button hierarchy.
  - **Video Aspect Ratio Changer (`VideoAspectRatioChanger.tsx`):** Upgraded to a platform-aware Social Media Video Resizer (YouTube, Instagram, Facebook, TikTok, Snapchat, LinkedIn, Pinterest, Twitter/X, Custom) with editable custom dimensions + aspect-ratio lock, Fill/Fit crop options, **Gradient background** presets (platform-aware recommendations + custom color pickers), **Custom background image** upload, **Export format** selector (`MP4`, `MOV`, `M4V` with `MediaRecorder.isTypeSupported` container validation and explicit unsupported-container messaging rather than renaming extensions), universal dynamic `<canvas>` sizing (`style={{ aspectRatio }}` + full `useEffect` dependency sync), and `Source: W × H px · ratio:1` metadata below the left preview.
  - **Shared UX (`ui.tsx` & Tool Components):** Inlined centered output auto-scrolling (`block: "center"`, `prefers-reduced-motion`) directly into `Mp4ToGif.tsx`, `GifCompressor.tsx`, `VideoCompressor.tsx`, `VideoAspectRatioChanger.tsx`, and `FaviconGenerator.tsx` (removing `src/lib/scroll-to-result.ts`), alongside fixed-height `ProTip` layout and ProTip-matched `SuccessMessage`.
- **Status:** Verified via TypeScript (`0` errors), ESLint (`0` errors, `196` pre-existing warnings), Vitest (`48/48` across 5 targeted suites), and `pnpm build` (`40/40` static pages). Cloud OAuth file selection remains **PENDING**.

### 29 December 2026 (11:03 PM IST) — GIF Compressor 50 MB Limit, Adaptive Multi-Pass Compression & MP4-to-GIF 200 MB / 1–15s Limits
- **What changed:**
  - **GIF Compressor (`GifCompressor.tsx`, `src/lib/gif-memory.ts`, `src/lib/output-estimate.ts`, `src/lib/tools.ts`):** Reduced maximum input size from `1 GB` to `50 MB` (`GIF_MAX_FILE_SIZE_MB = 50`) across UI and `validateGifFile()`. Implemented adaptive 4-pass compression (`encodePass`) that automatically retries with stronger scale/frame-skip/color reduction whenever an attempt produces `blob.size >= file.size`, and calibrated `estimateGifCompressorSize()` (`0.85` LZW/palette factor, `<= 92%` of `originalBytes`) so estimates never exceed the original file size.
  - **MP4 to GIF (`Mp4ToGif.tsx`, `src/lib/tools.ts`):** Reduced maximum input size from `1 GB` to `200 MB` in `handleFilePick()` and `Dropzone`, and added a strict `1–15 second` clip duration limit with the `Duration: 1–15 seconds` UI banner (`"Choose a clip between 1 and 15 seconds."`) and `run()` validation.
- **Status:** Verified via TypeScript (`0` errors), Vitest (`gif-memory.test.ts` `6/6`, `output-estimate.test.ts` `7/7`, `mp4-to-gif-fixes.test.ts` `18/18`), and `pnpm build` (`40/40` static pages).

### Key Subsystems
- **Memory Management (`memory-guard.ts`):** `HARD_MEMORY_CEILING_MB = 500` caps all VidCore-controlled budgets. `getAdaptiveMemoryBudget()` allocates `150 MB` on mobile, `250 MB` baseline on desktop, and `400 MB` on desktops reporting `navigator.deviceMemory >= 8`. Upload limits (`250 MB` desktop / `150 MB` mobile) are validated separately via `validateInputFileSize()`.
- **Incremental Output & Storage (`video.worker.ts`, `output-storage.ts`):** After `encoder.writeFrame()`, `video.worker.ts` drains `encoder.bytes()`, transfers a `CHUNK` `ArrayBuffer` zero-copy, and calls `encoder.stream?.reset()` (`O(1)` worker RAM). `output-storage.ts` streams chunks to OPFS (`navigator.storage.getDirectory()`), optional File System Access API handles, or a bounded in-memory fallback (`<= budgetMb`).
- **Batching & Backpressure (`controller.ts`):** `computeAdaptiveBatchSize()` selects `1–16` in-flight frames; the extraction loop pauses whenever `i - ackedFrames >= batchSize` until the worker acknowledges frame completion and storage writes finish.
- **Download Size Estimation (`output-estimate.ts`):** Displays **Estimated Download Size** in whole-number `MB` pre-conversion and switches to **Actual Download Size** (`fmtBytes(res.blob.size)`) upon completion. `estimateMp4ToGifSize()` applies LZW scanline area scaling `(480×270 / (outW×outH))^0.42` (clamped `[0.32, 1.0]`), bringing `960×1707 @ 25fps × 30s` from `~624 MB` to `~212 MB` (closely aligned with `205.41 MB` actual output).

---

## 5. Tool-Specific Contributions

### 5.1 MP4 to GIF (`Mp4ToGif.tsx`)
- **Purpose:** Trim and convert MP4/MOV/WebM clips (up to `200 MB`, `1–15 seconds` duration) to animated GIFs in-browser.
- **Capabilities & UX:** Resolution-driven encoding (`360p`, `480p`, `720p`, `1080p`, `2160p`, `Original`) without upscaling, `Duration: 1–15 seconds` UI banner with strict `1–15s` validation in `run()`, live Start/End preview seeking (`End` defaults to `Math.max(0, Math.floor(duration) - 1)`), loop playback, decoupled off-screen `workerVid`, `Choose upload source` dropdown (`enableUploadSources`) with SSRF-protected `/api/import-url` Direct URL import + live preview, fixed-height rotating `ProTip`, `Estimated Download Size` → `Actual Download Size`, workload-aware progress, `AbortController` + `jobIdRef` cancellation, ProTip-matched `SuccessMessage`, and inlined centered output auto-scroll.
- **Verification:** `mp4-to-gif-fixes.test.ts` (`18/18`), `video-core.test.ts`, `memory-guard.test.ts` (`15/15`), `import-url.test.ts` (`2/2`).

### 5.2 Video Compressor (`VideoCompressor.tsx`)
- **Purpose:** Compress MP4/WebM videos (up to `1 GB`) toward relative (`75%`, `50%`, `25%`) or fixed (`25 MB`, `50 MB`) presets.
- **Capabilities & UX:** 75% source-bitrate cap for tiny clips, resolution & container selection, preset-mapped progress messaging, fixed-height rotating `ProTip`, before/after size summary, working Cancel, ProTip-matched `SuccessMessage`, and inlined centered output auto-scroll.
- **Verification:** `video-compressor-regression.test.ts`, `pnpm build`.

### 5.3 Video Aspect Ratio Changer (`VideoAspectRatioChanger.tsx`)
- **Purpose:** Platform-aware Social Media Video Resizer (up to `1 GB`) with live canvas preview and container-validated export.
- **Capabilities & UX:** Platform presets and icons for **YouTube**, **Instagram**, **Facebook**, **TikTok**, **Snapchat**, **LinkedIn**, **Pinterest**, **Twitter/X**, and **Custom**; editable custom width/height with aspect-ratio lock; Fill/Fit crop options; **Blurred**, **Solid color**, **Gradient** (platform-aware recommendations + custom color pickers), and **Custom background image** fill styles; universal dynamic `<canvas>` sizing (`style={{ aspectRatio }}` + full `useEffect` dependency sync); **Export format** selector (`MP4`, `MOV`, `M4V`) with `MediaRecorder.isTypeSupported` validation; `File Upload` inside `<Dropzone>`, `Choose Another File`, `Next Session`, `Source: W × H px · ratio:1` metadata below left preview, fixed-height `ProTip`, `Estimated Download Size` → `Actual Download Size`, ProTip-matched `SuccessMessage`, and inlined centered output auto-scroll.
- **Verification:** `video-aspect-ratio.test.tsx` (`13/13`), `pnpm build`.

### 5.4 GIF Compressor (`GifCompressor.tsx`)
- **Purpose:** Reduce animated GIF size (up to `50 MB`) via dimension scaling, frame skipping, and palette reduction.
- **Capabilities & UX:** Streaming `decompressFrame()` resize loop, `gif-memory.ts` memory guard (`50 MB` input cap), **Fast / Balanced / High Quality** presets, **Undo / Redo** history for `scale`, `skip`, and `colors`, `File Upload` inside `<Dropzone>`, `Choose Another File`, `Next Session`, fixed-height rotating `ProTip`, calibrated `Estimated Download Size` (`0.85` LZW/palette factor, `<= 92%` of `originalBytes`) → `Actual Download Size`, larger-than-original output guard, before/after summary, ProTip-matched `SuccessMessage`, and inlined centered output auto-scroll.
- **Verification:** `gif-memory.test.ts` (`6/6`), `output-estimate.test.ts` (`7/7`), `pnpm build`.

### 5.5 QR Code Generator & Printer (`QrCodeGenerator.tsx`)
- **Purpose:** Generate, brand, download (PNG/SVG), and print scannable QR codes.
- **Capabilities & UX:** Six templates (Website, Text, Wi-Fi, Email, Phone with global `libphonenumber-js/max`, vCard 3.0), portal print sheet (`B0001`), responsive preview scaling (`B0002`), smart overflow suggestions, Marvedge footer branding.
- **Verification:** `qr-payload.test.ts`, `qr-phone-and-vcard.test.ts`, `qr-render.test.ts`, `qr-printer-fit.test.ts`.

### 5.6 Favicon Generator (`FaviconGenerator.tsx`)
- **Purpose:** Generate complete browser, PWA, and Apple/macOS favicon ZIP bundles (images up to `50 MB`).
- **Capabilities & UX:** Multi-size PNGs (`16`–`512`), multi-resolution `favicon.ico`, `180×180` `apple-touch-icon.png`, monochrome `safari-pinned-tab.svg` (`<link rel="mask-icon">`), `site.webmanifest` (`"purpose": "any"`), `snippet.html`, 5-stage progress, ProTip-matched `SuccessMessage`, and inlined centered output auto-scroll.
- **Verification:** `favicon-generator.test.ts` (`12/12`). Physical Apple hardware **NOT VERIFIED**.

---

## 6. Browser Compatibility & Known Limitations

- **OPFS Storage:** Supported in modern Chromium, Firefox, and Safari; browsers without OPFS fall back to bounded in-memory chunks (`<= budgetMb`) and reject multi-hundred-MB GIFs upfront.
- **Video Codecs & Containers (`MP4` / `MOV` / `M4V`):** `MediaRecorder` natively supports `video/mp4` (Safari and Chrome 130+) and `video/webm`. `video/quicktime` (`MOV`) is typically supported only in Safari, and `video/x-m4v` (`M4V`) is rarely supported natively by `MediaRecorder`. Unsupported containers are blocked with an explicit error message rather than renaming extensions.
- **Cloud OAuth (Google Drive, Dropbox, OneDrive):** Branded menu entries are present in `Mp4ToGif.tsx` (`Dropzone`), while live OAuth 2.0 PKCE flows and cloud file pickers remain **PENDING** provider credentials in environment configuration.
- **Unverified Scenarios:** Physical macOS/iOS Safari hardware testing and live 30s `960×1707` MP4 browser encoding (verified via mocked OPFS + `gifenc` streaming unit tests).

---

## 7. Contributors

| Contributor | Verified Contributions |
| :--- | :--- |
| **Jitendra Kumar Verma (`jvjitendra`)** | VidCore & VidCore 2.0 (`T-00012`, `T-00019`, OPFS streaming, adaptive budgets), MP4-to-GIF, GIF Compressor, Video Compressor & Aspect Ratio improvements, QR Generator 6 templates & global phone validation, QR Printer (`B0001`/`B0002` + smart suggestions), Favicon Generator (Apple/Safari compatibility), six-tool modular architecture (`3eeddcd`), UI polish, tests & docs. |
| **Abhishek Singh Chauhan** | `T-00021` browser-only decision, `T-00023` initial Video Compressor presets, `T-00024` initial Aspect Ratio feature, `T-00010` QR/mobile header fixes. |
| **Sarthak Kumar Behera** | Repository initialization (`7e067ee`) and PR merges. |
