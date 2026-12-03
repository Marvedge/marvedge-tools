# Marvedge Shared Video Core (`src/lib/video-core`)

**Module:** Marvedge Shared Video Core
**Updated by:** Jitendra Kumar Verma
**Last Updated:** 03 December 2026

---

## 1. Overview and Ownership

The **Marvedge Shared Video Core** is a shared, browser-native media infrastructure module in `marvedge-tools` (`src/lib/video-core`). It provides platform-aware file validation, video metadata probing, pre-flight working-memory budgeting, seek synchronization, and off-thread Web Worker GIF encoding for client-side video utilities.

- **Ownership:** Marvedge Platform (shared engineering module).
- **Primary Consumers:** `Mp4ToGif` and `AspectRatio` in `src/components/tools/VideoTools.tsx` (imported exclusively via `@/lib/video-core`).
- **Execution Model:** 100% client-side in the browser using standard Web APIs (`HTMLVideoElement`, `HTMLCanvasElement`, `Web Workers`, transferable `ArrayBuffer`s, and `AbortSignal`); no server-side upload or transcoding is performed.

---

## 2. Engineering Background

In the initial prototype (`Mp4ToGif` in `VideoTools.tsx`, prior to Shared Video Core extraction), video conversion ran directly inside the React component:

- Frame extraction and `gifenc` NeuQuant color quantization executed synchronously on the main UI thread, freezing the browser window.
- Files were assigned directly to `<video>` without pre-flight format validation, size-limit enforcement, or metadata probing, causing `NaN` dimension errors on invalid tracks.
- No working-memory budget checks existed, risking out-of-memory (OOM) tab crashes on mobile browsers.
- No `AbortSignal` cancellation or guaranteed Object URL / canvas teardown existed.

The Shared Video Core was introduced to isolate these concerns into a tested, reusable module with strict TypeScript contracts and explicit resource cleanup.

---

## 3. Architecture and Processing Workflow

```text
                        Input File / Blob
                                │
                                ▼
                     [ validateVideoFile() ]
        Platform-aware type, 0-byte & size-limit check
              (250 MB desktop / 150 MB mobile)
                                │
                                ▼
                        [ probeVideo() ]
       HTMLVideoElement metadata probe & format validation
        (Duration, Width, Height, Aspect Ratio, Codec)
                                │
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
  [ GIF Pipeline (Mp4ToGif) ]            [ Video Reframe (AspectRatio) ]
          │                                           │
          ▼                                           ▼
[ estimateMemoryBudget() ]             [ paintAspectFrame() + recordVideo() ]
  250 MB desktop / 150 MB mobile        Canvas 30 FPS captureStream + MediaRecorder
          │                               (Audio tracks preserved where supported)
          ▼                                           │
 [ encodeVideoToGif() ]                               │
  Canvas RGBA -> Transferable ArrayBuffer             │
          │                                           │
          ▼                                           │
  [ video.worker.ts ]                                 │
  Off-thread NeuQuant + LZW                           │
          │                                           │
          └─────────────────────┬─────────────────────┘
                                ▼
             Progress, AbortSignal Cancellation & Cleanup
```

### Zero-Copy Frame Streaming (GIF Pipeline)

Instead of buffering all raw RGBA frames in the main-thread heap, `encodeVideoToGif()` captures one frame at a time on an offscreen `HTMLCanvasElement` and transfers ownership of the underlying `ArrayBuffer` to `video.worker.ts` via `postMessage(..., [buffer])`.

---

## 4. Complete Development History — Chronological

| Date | Commit | Task ID | Official / Recorded Task Name | Contributor | Summary of Changes |
| --- | --- | --- | --- | --- | --- |
| 2026-11-22 | `7e067ee` | — | Initial commit from Create Next App | Sarthak | Repository bootstrap (`marvedge-tools`). |
| 2026-11-25 | `08ebd57` (PR #1 `8eb5c1b`) | **T-00021** | Video Processing Architecture Decision | Abhishek Singh Chauhan | Documented browser-only video processing decision in `docs/T-00021-video-processing-decision.md`. |
| 2026-11-25 | `4ee7cae` (PR #2 `b763ac0`) | **T-00023** | Video Compressor Presets | Abhishek Singh Chauhan | Added standalone `/video-compressor` presets (`25/50/100 MB`, `100 MB` limit, `128 kbps` audio). |
| 2026-11-25 | `3b96221` (PR #3 `63a4b6e`) | **T-00012** | Shared Video Core & MP4 to GIF | Jitendra Kumar Verma | Created `src/lib/video-core/` (`types.ts`, `probe.ts`, `memory-guard.ts`, `video.worker.ts`, `controller.ts`, `index.ts`, `README.md`) and integrated `Mp4ToGif`. |
| 2026-11-25 | `cf2a07a` (PR #3 `63a4b6e`) | **T-00012** / UI Migration | Migration of Original UI, 19 Tools & Test Suites | Jitendra Kumar Verma | Migrated original UI, `VideoTools.tsx` (`Mp4ToGif`, `VideoCompressor`, `AspectRatio`, `GifCompressor`), and core tests. |
| 2026-11-26 | `0953ad0` | **T-00024** | Video Aspect Ratio | Abhishek Singh Chauhan | Added initial standalone `app/video-aspect-ratio/page.tsx`. |
| 2026-12-03 | `f249ae2` | **T-00019** | Video Aspect Ratio Peer Review | Jitendra Kumar Verma | Added `src/lib/video-core/validation.ts` (`VIDEO_CONFIG`, `validateVideoFile()`, `isMobileDevice()`), exported from `index.ts`, integrated `AspectRatio` with `validateVideoFile()`, `probeVideo()`, and `AbortController` cleanup, restored `T-00023` logic in `VideoCompressor`, and added `src/test/video-aspect-ratio.test.tsx`. |
| 2026-12-03 | *(current)* | **T-00019** | Documentation Redesign & Audit Finalization | Jitendra Kumar Verma | Redesigned `src/lib/video-core/README.md` into a unified technical & historical reference. |

---

## 5. Task-wise Implementation Record

### T-00012 — Shared Video Core & MP4 to GIF (Jitendra Kumar Verma, `2026-11-25`)
- **Files:** `src/lib/video-core/{types.ts,probe.ts,memory-guard.ts,video.worker.ts,controller.ts,index.ts,README.md}`, `Mp4ToGif` in `src/components/tools/VideoTools.tsx`.
- **Delivered:** Off-thread GIF encoding via Web Worker + transferable `ArrayBuffer`s, `probeVideo()` metadata inspection, `estimateMemoryBudget()` (`250 MB` desktop / `150 MB` mobile), `seekVideo()` timeout guard, and `AbortSignal` cancellation.

### T-00021 — Video Processing Architecture Decision (Abhishek Singh Chauhan, `2026-11-25`)
- **Files:** `docs/T-00021-video-processing-decision.md`.
- **Delivered:** Architectural decision keeping initial video tools browser-only without server-side FFmpeg fallback; deferred server fallback until justified by usage/testing.

### T-00023 — Video Compressor Presets (Abhishek Singh Chauhan, `2026-11-25`; UI Integration by Jitendra Kumar Verma, `2026-12-03`)
- **Files:** `app/video-compressor/page.tsx`, `src/components/tools/VideoTools.tsx` (`VideoCompressor`).
- **Delivered:** `100 MB` input limit, `25/50/100 MB` presets, target bitrate calculation, `128 kbps` audio bitrate, and cancellation. *(T-00023 uses its own `100 MB` limit inside `VideoCompressor` and leaves `src/lib/video-core/` boundaries unchanged.)*

### T-00024 & T-00019 — Video Aspect Ratio & Peer Review (Abhishek Singh Chauhan `2026-11-26`; Remediation by Jitendra Kumar Verma `2026-12-03`)
- **Files:** `src/lib/video-core/validation.ts`, `src/lib/video-core/index.ts`, `app/video-aspect-ratio/page.tsx`, `src/components/tools/VideoTools.tsx` (`AspectRatio`, `paintAspectFrame`, `recordVideo`), `src/test/video-aspect-ratio.test.tsx`.
- **Delivered:**
  - Replaced standalone `/video-aspect-ratio` UI with the original Marvedge `ToolPage` + `AspectRatio` interface.
  - Added authoritative `VIDEO_CONFIG` (`250 MB` desktop / `150 MB` mobile input limits) and `validateVideoFile()`.
  - Confirmed zero obsolete 200 MB warning logic (`LARGE_FILE_WARNING_MB` / `LARGE_INPUT_FILE_WARNING_BYTES` absent).
  - Connected `AspectRatio` to `validateVideoFile()`, `probeVideo()`, shared `paintAspectFrame()` (for `16:9`, `9:16`, `1:1`, `4:5` and `blur`, `pad`, `crop`), audio track capture where supported, and `AbortController` + `URL.revokeObjectURL()` cleanup.

---

## 6. Module Structure and Responsibilities

```text
src/lib/video-core/
├── types.ts          # TypeScript contracts (VideoMetadata, EncodingOptions, MemoryBudgetEstimate, Worker messages)
├── validation.ts     # Authoritative VIDEO_CONFIG, isMobileDevice(), and validateVideoFile()
├── probe.ts          # Browser-native HTMLVideoElement metadata prober & early format rejection
├── gifenc.ts         # Universal ESM/CJS resolver for GIFEncoder, quantize, and applyPalette
├── memory-guard.ts   # Pure working-memory budget estimator (250 MB desktop / 150 MB mobile)
├── video.worker.ts   # Dedicated Web Worker executing NeuQuant palette quantization & LZW GIF encoding
├── controller.ts     # Streaming frame extractor, worker lifecycle, seekVideo(), and AbortSignal handling
├── index.ts          # Public barrel export (@/lib/video-core)
└── README.md         # Engineering architecture, history, and API reference
```

---

## 7. Public API and Integration Guide

All consumers must import through `@/lib/video-core` rather than internal sub-modules:

```typescript
import {
  VIDEO_CONFIG,
  isMobileDevice,
  getMaxVideoFileSizeMb,
  getMaxVideoFileSizeBytes,
  validateVideoFile,
  probeVideo,
  estimateMemoryBudget,
  encodeVideoToGif,
  seekVideo,
  DEFAULT_THRESHOLD_MB,
  MOBILE_SAFE_THRESHOLD_MB,
  type VideoMetadata,
  type EncodingOptions,
  type VideoProcessResult,
} from "@/lib/video-core";
```

### A. Pre-Flight File Validation (`validateVideoFile`)

```typescript
const check = validateVideoFile(file);
if (!check.valid) {
  throw new Error(check.error);
}
```

### B. Metadata Probing (`probeVideo`)

```typescript
const meta: VideoMetadata = await probeVideo(file, { timeoutMs: 6000 });
// Exposes: meta.duration, meta.width, meta.height, meta.aspectRatio, meta.mimeType, meta.isPlayable, meta.codecWarning
```

### C. Working-Memory Budgeting (`estimateMemoryBudget`)

```typescript
const budget = estimateMemoryBudget({
  width: 640,
  height: 360,
  fps: 15,
  duration: 5.0,
  thresholdMegabytes: DEFAULT_THRESHOLD_MB, // 250 MB desktop, or MOBILE_SAFE_THRESHOLD_MB (150 MB)
});
if (!budget.isSafe) {
  throw new Error(budget.reason);
}
```

### D. Off-Thread GIF Encoding (`encodeVideoToGif`)

```typescript
const abortCtrl = new AbortController();
const result: VideoProcessResult = await encodeVideoToGif({
  video: videoElement,
  filename: "clip.mp4",
  options: { startTime: 0, endTime: 3.5, width: 480, height: 270, fps: 15, colors: 128 },
  signal: abortCtrl.signal,
  onProgress: ({ percent }) => setProgress(percent),
});
```

---

## 8. Memory Management and Resource Limits

Input file-size limits (`validation.ts`) and working-memory budgets (`memory-guard.ts`) are maintained as separate safeguards:

| Safeguard Type | Desktop | Mobile | Source Constant |
| --- | ---: | ---: | --- |
| **Maximum Input File Size** | `250 MB` | `150 MB` | `VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_MB` / `MOBILE_MAX_FILE_SIZE_MB` |
| **Working-Memory Budget** | `250 MB` | `150 MB` | `DEFAULT_THRESHOLD_MB` / `MOBILE_SAFE_THRESHOLD_MB` |

Additional encoding bounds in `memory-guard.ts`:
- `MIN_DIMENSION = 16` px, `MAX_DIMENSION = 3840` px
- `MAX_FPS = 60` FPS, `MAX_DURATION_SECONDS = 60` s
- `ORIGINAL_SPEC_THRESHOLD_MB = 250` MB
- **Obsolete 200 MB Warning:** Removed/absent; files between `200 MB` and `250 MB` on desktop are accepted without large-input warnings.

---

## 9. Validation, Error Handling and Cancellation

- **Early Format & Size Rejection:** `validateVideoFile()` rejects `null`/non-Blob inputs, 0-byte files, non-video MIME types/extensions (`image/*`, `audio/*`, `text/*`, `.pdf`, `.zip`, etc.), and oversized files before any `URL.createObjectURL()` call.
- **Probe Timeout & Cleanup:** `probeVideo()` enforces `DEFAULT_PROBE_TIMEOUT_MS = 6000` ms, detaches handlers, resets `<video>`, and revokes temporary Object URLs on resolve, error, or timeout.
- **Export Cancellation & Teardown:**
  - `encodeVideoToGif()` listens to `AbortSignal`, posts `ABORT`, terminates the Web Worker, resets canvas dimensions to `0`, and rejects with `DOMException(..., "AbortError")`.
  - `AspectRatio` and `recordVideo()` in `VideoTools.tsx` cancel active exports via `AbortController` on user cancel, video replacement, or unmount; stop `MediaRecorder` and all `MediaStream` tracks; cancel `requestAnimationFrame`; restore `vid.muted`; and revoke `res.url` Object URLs.

---

## 10. Testing and Practical Verification History

### Completed Practical Testing
- Interactive local browser testing on Desktop Chromium (upload/dropzone, format validation, metadata probing, trim preview, off-thread GIF encoding & download, Video Aspect Ratio `16:9` / `9:16` / `1:1` / `4:5` and `blur` / `pad` / `crop` preview/export, cancellation, and cleanup).
- Browser UI parity verification on `http://localhost:3005` vs `http://localhost:3001` at `1280×800` desktop and `390×844` mobile viewports (confirming `Instrument Serif` + `Inter` fonts, sample clip loading, aspect ratio toggles, fill modes, and zero console/runtime errors).

### Completed Automated Tests (`03 December 2026`, JSDOM / Mocked Media APIs)
- **Full Vitest Suite (`pnpm exec vitest run`):** **11 / 11 test files passed, 64 / 64 tests passed**:
  - `src/test/video-core.test.ts`: **7 passed** (`seekVideo`, `encodeVideoToGif`, `AbortSignal` cancellation)
  - `src/test/memory-guard.test.ts`: **8 passed** (`250 MB` / `150 MB` budgets, bounds validation)
  - `src/test/probe.test.ts`: **13 passed** (metadata extraction, early format rejection, timeout & URL cleanup)
  - `src/test/mp4-to-gif.test.ts`: **6 passed**
  - `src/test/video-aspect-ratio.test.tsx`: **13 passed** (`VIDEO_CONFIG`, `250 MB` / `150 MB` boundaries, no 200 MB warning, `paintAspectFrame`, `AspectRatio` ratios/fill styles/export/audio/cancel/cleanup)
  - `src/test/tools-smoke.test.tsx`: **1 passed** (mounts all 19 tools and runs a core UI action)
  - Remaining suites (`fit-size`, `presets`, `samples`, `tool-seo`, `tools`): **16 passed**
- **Typecheck (`pnpm exec tsc --noEmit`):** **0 errors**.
- **Production Build (`pnpm build`):** **Exit code 0** (Next.js 16.4.6 Turbopack, 24 routes).

```bash
pnpm exec tsc --noEmit
pnpm exec vitest run src/test/video-core.test.ts src/test/memory-guard.test.ts src/test/probe.test.ts src/test/video-aspect-ratio.test.tsx
pnpm exec vitest run
pnpm build
```

---

## 11. Current Technical Status

- `src/lib/video-core` is stable, typed, tested, and integrated with `Mp4ToGif` and `AspectRatio`.
- `AspectRatio` (`/video-aspect-ratio`) supports `16:9` (`1280×720`), `9:16` (`720×1280`), `1:1` (`1080×1080`), and `4:5` (`1080×1350`) with `blur`, `pad` (custom bar color), and `crop` fill modes rendered identically in live preview and `MediaRecorder` export.
- `VideoCompressor` (`/video-compressor`) preserves its `T-00023` `100 MB` limit and `25/50/100 MB` preset bitrate logic independently.

---

## 12. Technical Considerations and Browser Compatibility

1. **HEVC / H.265 Decoding:** QuickTime/iOS HEVC clips may fail to decode on browsers lacking OS-level HEVC support; `probeVideo()` surfaces `codecWarning` when detected.
2. **Browser-Dependent `MediaRecorder` & Audio Capture:** Output container (`mp4` vs `webm`) depends on `MediaRecorder.isTypeSupported()`, and audio track capture via `HTMLVideoElement.captureStream()` / `mozCaptureStream()` is browser-dependent.
3. **Client-Side Memory Heuristics:** `estimateMemoryBudget()` uses deterministic pixel/frame math (`singleFrameBytes * 4 + rawBytes * 0.20`) rather than querying OS hardware RAM directly.

---

## 13. Contributors and Maintenance Information

- **Module Ownership:** Marvedge Shared Video Core (`marvedge-tools`).
- **Contributors:**
  - **Jitendra Kumar Verma (`jvjitendra`):** Original Shared Video Core (`T-00012`: `probe.ts`, `memory-guard.ts`, `video.worker.ts`, `controller.ts`, `types.ts`, `index.ts`, initial `README.md`), `Mp4ToGif` integration, `T-00019` `validation.ts` (`VIDEO_CONFIG` 250/150 MB limits), `AspectRatio` integration & lifecycle hardening, `video-aspect-ratio.test.tsx`, and documentation redesign (`03 December 2026`).
  - **Abhishek Singh Chauhan:** `T-00021` browser-only architecture decision (`docs/T-00021-video-processing-decision.md`), `T-00023` Video Compressor presets, and initial `T-00024` Video Aspect Ratio feature (`0953ad0`).
  - **Sarthak Kumar Behera:** Repository initialization (`7e067ee`) and PR merges (#1, #2, #3).
- **Maintenance Note:** Keep all consumer imports pointed at `@/lib/video-core` and update `src/test/video-core.test.ts` / `src/test/video-aspect-ratio.test.tsx` whenever `VIDEO_CONFIG`, `estimateMemoryBudget()`, or `probeVideo()` contracts change.
