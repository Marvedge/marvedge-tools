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
