This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.


## Changes Made

**Updated by:** Jitendra Kumar Verma
**Date:** 03 December 2026

- **19-Tool UI Integration & Shared Design System:** Wired `Inter` and `Instrument_Serif` (`next/font/google`), `<SiteHeader />` (with mobile CTA layout fix), and the 5-column `<SiteFooter />` into `app/layout.tsx`, `app/globals.css`, and `src/components/MarvedgeCTA.tsx`; removed the duplicate outer card wrapper in `src/components/ToolPage.tsx`.
- **T-00008 (Landing Page, Navigation & Claims):** Integrated `/` navigation and related-tools links across all 19 tools (`src/lib/tools.ts`, `src/test/tools.test.ts`), and corrected landing page claims in `app/page.tsx` (`11 client-side tools · 8 AI utilities`, HTML5 Canvas / Web Workers / MediaRecorder instead of WebAssembly).
- **T-00023 (Video Compressor Restoration):** Replaced standalone `app/video-compressor/page.tsx` with `<ToolPage tool={tool} />` while restoring Abhishek's original `T-00023` processing logic inside `VideoCompressor` in `src/components/tools/VideoTools.tsx` (100 MB limit, 25/50/100 MB presets, target bitrate & output-size estimation, 128 kbps audio bitrate, and cancellation/cleanup).
- **T-00019 / T-00024 (Video Aspect Ratio):** Replaced standalone `app/video-aspect-ratio/page.tsx` (originally contributed by Abhishek) with `<ToolPage tool={tool} />` -> `AspectRatio`, connected `validateVideoFile()` (250 MB desktop / 150 MB mobile; obsolete 200 MB warning absent), `probeVideo()`, `AbortController` cancellation, and resource cleanup while keeping working-memory budgets (250 MB / 150 MB) intact.
- **AI Studio UI Integration & Backend Limitation:** Ported all 8 original AI Studio UI components (`AiTools.tsx`, `ContentRepurposer.tsx`, `DemoScriptGenerator.tsx`, `ProductDescriptionGenerator.tsx`, `ScreenshotGuide.tsx`, `VoiceoverGenerator.tsx`) into `src/components/tools/registry.tsx` with `src/lib/ai.functions.ts`. Client-side UI, presets, sample loaders, and editors work; live AI generation requires a server-side `OPENAI_API_KEY` backend not present in this repository.
- **T-00009 (19-Tool Smoke Test):** Added `src/test/tools-smoke.test.tsx` mounting all 19 tools via `<ToolPage />` and verifying headings, related links, and core interactive controls.
- **Verification:** `pnpm exec tsc --noEmit` (0 errors), `pnpm exec eslint` on modified files (0 errors), `pnpm exec vitest run` (11/11 test files passed), `pnpm build` (exit 0), and browser parity checks across `/` and all 19 routes on `http://localhost:3005` vs `http://localhost:3001`.

**Updated by:** Jitendra Kumar Verma
**Date:** 05 December 2026

- **GIF Compressor:**
  - Replaced bulk all-frame RGBA decoding (`decompressFrames`) with streaming per-frame decoding (`decompressFrame`) and immediate output-canvas resizing in `src/components/tools/VideoTools.tsx`, eliminating unnecessary full-resolution frame retention (e.g. Case 1: 29.91 MB / 960×1707 @ 20% / 16 colors and Case 2: 70.70 MB / 960×540 @ 75% / 64 colors).
  - Extracted `src/lib/gif-memory.ts` (`GIF_MAX_FILE_SIZE_MB = 100`, `validateGifFile()`, `estimateGifProcessingMemory()`) to accurately budget compressed input, single-frame decoded source, resized output, intermediate buffers, and encoder memory against 250 MB desktop / 150 MB mobile safeguards with actionable warnings.
  - Aligned original animated GIF preview layout with MP4-to-GIF (`min-h-[260px]`, `max-h-[460px] object-contain`, `key={origUrl}` / `key={res.url}` reset), 5 distinct pre-completion progress stages + 100% completion, cancellation, canvas/blob cleanup, and non-empty output Blob checks.
- **MP4-to-GIF Converter:**
  - Replaced `public/samples/clip.webm` with a verified browser-compatible sample asset.
  - Fixed `<video>` play/pause and live loop preview (`src/lib/video-preview-loop.ts`: `normalizeLoopBounds`, `computeLoopAction`, `playVideoSafely`) to handle `play`/`timeupdate`/`ended` events, prevent seek loops while paused/seeking, clamp trim bounds, and clean up listeners/object URLs on re-upload.
  - Verified authoritative platform input limits in `src/lib/video-core/validation.ts` (`VIDEO_CONFIG`: 250 MB desktop, 150 MB mobile for Android/iPhone/iPad) before decoding/allocation, distinct from 250 MB / 150 MB working-memory budgets in `src/lib/video-core/memory-guard.ts`, plus 5 distinct conversion progress stages, cancellation, and resource cleanup.
- **Favicon Generator:**
  - Added object URL cleanup on logo replacement/unmount, empty ZIP/output protection, multi-size `.ico` + `site.webmanifest` + `snippet.html` packaging, and 5 distinct pre-completion progress stages + 100% completion messaging.
- **QR Code Generator:**
  - Added pure payload & validation engine (`src/lib/qr-payload.ts`) for all 6 types (Website, Text, Wi-Fi escaping & `nopass`, Email, Phone, vCard 3.0), separating Website and Text state, aligning SVG quiet-zone `margin: 4`, hardening logo upload validation/cleanup, and improving `QrCollage` item validation and canvas reuse.
  - Added country-aware phone validation (`libphonenumber-js/max`, `src/lib/qr-phone.ts`, `src/components/tools/PhoneCountryInput.tsx`) defaulting to India (`🇮🇳 +91`), supporting all 245 countries/territories with search, E.164 normalization, and shared country state across Phone QR and vCard.
  - Fixed vCard `URL:` property encoding (`www.marvedge.com` → `https://www.marvedge.com` emitted unescaped per RFC 2426 `uri` rules) and multi-line text wrapping in live preview, `exportBrandedQrPng`, and `wrapBrandedQrSvg` (`src/lib/qr-card.ts`) with zero card/viewport overflow while never truncating encoded QR payloads.
- **Security, CSP & Application Reliability:**
  - Enabled per-request dynamic SSR in `app/layout.tsx` (`await headers()`) with `cacheComponents: false` and `partialPrefetching: false` in `next.config.ts` so `proxy.ts` nonces stamp framework scripts cleanly for `strict-dynamic` CSP without hydration mismatches.
  - Added `media-src 'self' blob:` and `worker-src 'self' blob:` in `src/lib/links/security-headers.ts` for client-side video/worker processing, verified across production routes.
- **Tests & Verification:**
  - Automated Vitest: `pnpm test` (`vitest run`: 35/35 test files, 401/401 tests passed, including `jsqr` decoding for phone & vCard payloads) and `pnpm run test:links` (18/18 test files, 226/226 tests passed).
  - TypeScript & Lint & Build: `pnpm run typecheck` (0 errors), `eslint` on changed files (0 errors), `pnpm build` (exit 0, 35 routes).
  - Browser & Simulated Mobile Verification: Verified `/qr-code-generator`, `/mp4-to-gif`, `/gif-compressor`, and `/favicon-generator` in live headless Chromium on `http://localhost:3000` (including 1280×900 desktop & 375×812 mobile viewport overflow checks and simulated Android/iPhone/iPad UA limit boundary tests). Physical Android/iOS camera scanning was not executed from this workstation.

**Updated by:** Jitendra Kumar Verma
**Timestamp:** 05 December 2026 — 02:50 AM IST

- **Video Compressor (`VideoCompressor` in `src/components/tools/VideoTools.tsx`):**
  - **Original Issue & Root Cause:** `VideoCompressor` previously only showed a button label (`Compressing… ${p}%`) without a dedicated progress card, stage-specific status messages, output size/reduction summary, or job-ID guard against stale callbacks.
  - **My Contribution:** Added the shared bordered cream progress card (`bg-[#FAF7F0]`, `border-[#D6CCB5]`, `rounded-2xl`, `shadow-xs`, `role="progressbar"`), animated status indicator, honest `currentTime / duration` progress mapping during `MediaRecorder` recording, 7 stage-specific messages (*"Preparing your video..."*, *"Analyzing video details..."*, *"Setting up compression..."*, *"Compressing your video..."*, *"Optimizing the output..."*, *"Finalizing your compressed video..."*, *"Your video is ready to download!"*), actual output size and percentage reduction display, and `jobIdRef` stale-update protection alongside existing cancellation, retry, and resource cleanup.
- **Video Aspect Ratio Changer (`AspectRatio` in `src/components/tools/VideoTools.tsx`):**
  - **Original Issue & Root Cause:** `AspectRatio` previously only showed `Exporting… ${p}%` on the button without a dedicated progress card or stage-specific status messages.
  - **My Contribution:** Added the same shared bordered cream progress card (`role="progressbar"`), mapped actual `recordVideo` progress into 7 stage-specific messages (*"Preparing your video..."*, *"Analyzing source dimensions..."*, *"Calculating your new aspect ratio..."*, *"Reframing your video..."*, *"Rendering video frames..."*, *"Finalizing your export..."*, *"Your video is ready to download!"*), and ensured clean progress/status reset on cancel, retry, error, and file change while preserving 16:9, 9:16, 1:1, 4:5 ratios and blur/pad/crop modes.
- **QR Code Generator & Attribution Audit:**
  - Verified all 6 QR types (Website, Text, Wi-Fi, Email, Phone, vCard 3.0), `libphonenumber-js/max` country-aware phone validation (India `+91` default), vCard `URL:` unescaped normalization, multi-line text wrapping in preview/PNG/SVG, `margin: 4` SVG quiet-zone, logo upload cleanup, and `QrCollage` validation/canvas reuse in `082ef74`.
- **Verification:** `pnpm test` (`vitest run`: 35/35 test files, 401/401 tests passed), `pnpm run typecheck` (0 errors), `eslint` on `VideoTools.tsx` (0 errors), `git diff --check` (0 issues), and `pnpm build` (exit 0).

**Updated by:** Jitendra Kumar Verma
**Timestamp:** 07 December 2026 — 11:10 PM IST

- **Major Build & Release Readiness Integration:**
  - **Video Compressor (`VideoCompressor`):** Preserved 100 MB input limit, 25/50/100 MB presets, 128 kbps audio cap, `computeCompressionBitrates()` bitrate capping (never inflating small clips), 5-stage progress card, and GIF-Compressor-style before/after file size summary (Original size, Compressed/Output size, Space saved / Additional size generated, and percentage reduction/increase).
  - **Video Aspect Ratio Converter (`AspectRatio`):** Preserved 16:9, 9:16, 1:1, 4:5 ratios and blur/pad/crop modes with its 5-stage progress card and independent output rendering (no compression-specific statistics).
  - **QR Code Generator & QR Printer (`QrPrinter`):** Preserved `computePrintFitMetrics()` page-fit validation (A4, A5, A6, Letter; Portrait/Landscape) and restored `/marvedge-logo.png` in the print sheet footer.
  - **Regression Tests:** Added `src/test/video-compressor-regression.test.ts` and `src/test/qr-printer-fit.test.ts`.
