# Peer QA Report — Shambhavi's AI Tools Implementation

**Repository:** `Marvedge/marvedge-tools`
**Author Tested:** Shambhavi
**Report Date:** 2026-12-16
**Scope:** Documentation-only consolidation of peer QA verification and static audit findings across Shambhavi's four assigned AI tool tasks. No source code bugs were modified or fixed as part of this report.

---

## 1. Purpose and Scope

This report consolidates the peer QA testing, automated test runs, code/documentation audits, and verification blockers observed across Shambhavi's four assigned AI tool deliverables:

1. **AI Video Summarizer — PR #46** (`https://github.com/Marvedge/marvedge-tools/pull/46`)
2. **AI Voiceover Generator — PR #48** (`https://github.com/Marvedge/marvedge-tools/pull/48`)
3. **Voiceover Page FAQ and AI Gateway Mock Audit** (against PR #48 / `7e42f92`)
4. **AI Screenshot-to-Guide — PR #64** (`https://github.com/Marvedge/marvedge-tools/pull/64`)

Throughout all peer QA passes, strict test-only rules applied: no application code, tests, dependencies, configurations, or existing branches/PRs were modified, and pre-existing dirty working-tree changes were preserved untouched.

---

## 2. Shared Test Environment & Workspace Blockers

Every local runtime peer-QA check ran against the same local workspace checkout, which created a consistent structural blocker across all four tasks:

- **Local branch / `HEAD` during QA:** `fix/issue-55-compatibility-mobile-layout` (`9db250a`, branched off `origin/master` `371776a` prior to fetching PR #64 merge commit `82b291ae`).
- **Pre-PR working-tree divergence on disk:** In the local working directory, `git status --short` showed pre-PR baseline files on disk, with feature files from merged PRs marked `D` (deleted/absent on disk), including:
  - PR #46 files (`VideoSummarizer.tsx`, `src/lib/ai/video-summarizer.ts`, `src/test/video-summarizer*.test.*`)
  - All 28 PR #48 files (`VoiceoverGenerator.tsx`, `app/api/voiceover/generate/route.ts`, `src/lib/voiceover/*`, `docker/piper/*`, `docs/voiceover/*`, `src/test/voiceover*.test.ts`, `.github/workflows/voiceover-ci.yml`)
  - PR #64 files (`ScreenshotGuide.tsx`, while `src/lib/ai/screenshot-guide.ts` and `src/test/screenshot-guide.test.tsx` were absent from both disk and local git history prior to `origin/master` fetch)
  - Local `src/components/tools/registry.tsx` lacked PR #48 (`voiceover-generator`) and PR #64 (`screenshot-to-guide`) routes on disk.
- **Tooling / credentials unavailable locally:**
  - Playwright is not configured (`node_modules/playwright` and `playwright.config.ts` absent) and `chrome_devtools` could not connect (no active `DevToolsActivePort`).
  - Live AI provider keys (`OPENAI_API_KEY`, `LOVABLE_API_KEY`, `GEMINI_API_KEY`), `PIPER_TTS_URL`, and `IP_HASH_SALT` were unset in `.env.local` (`DATABASE_URL` was present).
- **Important distinction:** Because local runtime execution of the target PR suites was blocked by the stale/deleted local working tree, code, FAQ, contract, and security inspections for PR #48 (`7e42f92`) and PR #64 (`82b291ae`) were performed statically from PR commits / read-only GitHub snapshots. **Static inspection is explicitly separated below from runtime-tested results and must not be treated as successful runtime verification.**

---

## 3. Executive Summary Table

| # | Task | PR / Commit Inspected | Local Runtime Status | CI / Review Metadata Observed | Final QA Status |
|---|---|---|---|---|---|
| 1 | **AI Video Summarizer** | PR #46 (`38a05eed` / merged `e876ac36`) | **Blocked** (`video-summarizer.test.ts` missing on disk) | Approved by `Ash1912`; `38a05eed` had no check-runs recorded | **UNAVAILABLE / NOT VERIFIED** (No independent peer QA run executed; author caveats only) |
| 2 | **AI Voiceover Generator** | PR #48 (`7e42f92` / merged `40fcde60`) | **Blocked** (28 PR files `D` on disk; no Piper/browser) | `Voiceover CI` passed on `87568fa` & `7e42f92`; `reviews: []` | **BLOCKED** |
| 3 | **Voiceover FAQ & AI Gateway Mock Audit** | PR #48 (`7e42f92` vs local workspace) | **Blocked** (PR files `D` on disk; `typecheck` local-only passed) | `Voiceover CI` ran 37 unit + Python test; integration skipped | **BLOCKED** (with confirmed metadata/FAQ defects in `7e42f92`) |
| 4 | **AI Screenshot-to-Guide** | PR #64 (`272a336d` / merged `82b291ae`) | **Blocked** (`screenshot-guide.test.tsx` missing on disk; no browser/keys) | Only `Voiceover CI` ran on `272a336d`; `reviews: []` | **BLOCKED** (with 4 confirmed static bugs & 7 inspection findings) |

---

## 4. Automated Tests Executed & Observed Results

### 4.1 Commands Executed Locally in Workspace

| Command | Scope | Exit / Result | Exact Counts / Output Observed |
|---|---|---|---|
| `npx vitest run src/test/video-summarizer.test.ts` | PR #46 targeted suite | **FAIL** (exit `1`) | `No test files found, exiting with code 1` (file marked `D` on local disk). |
| `npx vitest run src/test/voiceover.test.ts` | PR #48 targeted suite | **FAIL** (exit `1`) | `No test files found, exiting with code 1` (file marked `D` on local disk). |
| `npx vitest run src/test/screenshot-guide.test.tsx` | PR #64 targeted suite | **FAIL** (exit `1`) | `No test files found, exiting with code 1` (file absent from local disk). |
| `npm test` (`vitest run`) | Local working-tree Vitest suite | **PASS** (exit `0`) | **15 test files passed, 196 tests passed** — exercises pre-PR working-tree files only (excludes PR #46, PR #48, and PR #64 suites). |
| `npm run test:links` | Node Vitest suite (`vitest.node.config.ts`) | **PASS** (exit `0`) | **11 test files passed, 117 tests passed** — local working-tree link/rate-limit suites only. |
| `npm run typecheck` (`tsc --noEmit`) | TypeScript compiler check | **PASS** (exit `0`) | Verified local pre-PR working-tree files only (without PR #48 or PR #64 files). |
| `npx vitest run src/test/ai-gateway.test.ts src/test/ai-tools.test.ts` | Local AI Gateway & AI Tools suites | **PASS** (exit `0`) | **2 test files passed, 63 tests passed** (`37` in `ai-gateway.test.ts`, `26` in `ai-tools.test.ts`) — reflects local working tree, **not** PR #64 `executeAiVision` or PR #48 Piper studio. |

### 4.2 Remote GitHub CI & Review Records Observed (Read-Only API)

- **PR #46 (`38a05eed548bdd2c9b6de8831bbd080107d6332c`):** Merged (`e876ac36cc91ea7dc33aa9916ed2bf0c61ed3e3a`); PR review `#6280548344` (`APPROVED` by `Ash1912` on `2026-12-10T13:18:03Z`). GitHub check-runs query returned no check-runs on `38a05eed`.
- **PR #48 (`87568faf79fbd6b63cff8df8b7d84f488b541198` & `7e42f92ce454e8607314dc8221ec56c2a87756a4`):** Merged (`40fcde60995c8b0c7d7e672a9703446ccc211bfc`); `reviews: []`, `comments: []`. GitHub Actions workflow `Voiceover CI` (`#49254426144` on `87568fa`, `#49295730868` on `7e42f92`) completed `success` running `pnpm db:generate`, `pnpm db:validate`, `vitest run src/test/voiceover.test.ts`, `pnpm test:links`, targeted ESLint, and `python -m unittest discover -s docker/piper -p "test_*.py" -v`. Note: `Voiceover CI` did **not** run `src/test/voiceover.piper.integration.test.ts` (live CPU synthesis) or Next.js production browser checks; PR #48 defines `37` `it(...)` cases in `src/test/voiceover.test.ts`, `2` in `src/test/voiceover.piper.integration.test.ts`, and `1` `def test_` in `docker/piper/test_server.py`.
- **PR #64 (`272a336d7cd4032a070bf5bb5ab58a19009e615e` / `82b291ae08a70ae83412c56f4e6686d3b957387a`):** Merged (`82b291ae`); `reviews: []`. On `272a336d`, only `Voiceover CI` (`Voiceover Unit, Links, Lint, Prisma & Python Checks`, `#49516072684`) executed (`completed / success`), which does **not** run `src/test/screenshot-guide.test.tsx`. Merge commit `82b291ae` had no check-runs recorded.

---

## 5. Task 1: AI Video Summarizer — PR #46

### Availability Note
No dedicated independent peer-QA session or peer test report for **PR #46 (`feat(ai): implement transcript-first video summarizer`)** exists in the workspace documentation or conversation history, and PR #46's implementation/test files were absent (`D`) on local disk during testing. Per QA policy, findings and test runs that were not executed are **marked unavailable rather than fabricated**.

### Verified Facts Observed
- **PR Status:** Merged to `master` at `e876ac36cc91ea7dc33aa9916ed2bf0c61ed3e3a` (head `38a05eed548bdd2c9b6de8831bbd080107d6332c`), approved by `Ash1912` on `2026-12-10T13:18:03Z`.
- **Local Check Executed:** `npx vitest run src/test/video-summarizer.test.ts` → **FAIL (exit 1)** (`No test files found` — PR #46 files deleted on local disk).
- **Author-Documented Verification Caveats (from PR #46 description, not independently re-executed):**
  - Author reported `43/43` targeted Vitest tests and targeted ESLint passing on base commit `71c03262`.
  - Author explicitly documented that `pnpm typecheck`, `pnpm build`, `pnpm test:links`, `src/test/video-summarizer-gateway.test.ts`, `src/test/ai-gateway.test.ts`, and `src/test/tools-smoke.test.tsx` were blocked on base `71c03262` by pre-existing baseline merge issues (later resolved on `master`), and that **staging E2E verification with live providers had not been run**.
- **Existing Workspace Reference:** `docs/T-00019-complete-marvedge-ui-integration-audit.md` (earlier pre-PR-#46 UI audit) listed `/video-summarizer` as `PARTIAL` pending `OPENAI_API_KEY`.
- **Task 1 Status:** **UNAVAILABLE / NOT VERIFIED** (requires clean checkout of `master` and dedicated QA execution across UI, map-reduce chunking, timestamp grounding, and gateway routes).

---

## 6. Task 2: AI Voiceover Generator — PR #48

### Summary of Scope
Peer QA of PR #48 (`feat(voiceover): AI Voiceover Generator with Piper CPU sidecar`, head `7e42f92`) covering the 6 voices, 4 tones, script character boundaries, multi-take chunking/WAV stitching, inline player, rate limits, and deployment readiness.

### Confirmed Defects & Environment Issues (Observed in Workspace / `7e42f92`)

1. **Workspace Blocker — PR #48 files absent on disk (`Blocking` / `Environment`)**
   - **Actual Behaviour:** All 28 PR #48 files are marked `D` on disk in the local checkout, `src/components/tools/registry.tsx` falls through to `<AiToolPlaceholder slug="voiceover-generator" />`, and `npx vitest run src/test/voiceover.test.ts` fails (`No test files found`). Local `src/lib/tool-seo-ai.ts` still exposes stale `4,000`-character and legacy Gemini voice (`Kore, Puck, Charon, Aoede, Fenrir, Leda`) copy.
   - **Expected Behaviour:** Target branch workspace matches PR #48 so `/voiceover-generator` renders `VoiceoverGenerator` and `src/test/voiceover.test.ts` runs locally.
2. **Requirement Discrepancy — `1,000` vs `4,000` character script limit (`Medium` / `Requirement Discrepancy`)**
   - **Actual Behaviour:** PR #48 (`7e42f92`) implements a **1,000-character limit** across `src/lib/voiceover/config.ts` (`SCRIPT_MAX_CHARACTER_LIMIT = 1000`, `SCRIPT_TAKE_TARGET_CHARACTERS = 500`), `VoiceoverGenerator.tsx`, `gateway.ts`, `docker/piper/server.py`, `tool-faqs.ts`, `tool-seo-ai.ts`, and `tools.ts`, whereas earlier task requirements and stale local `src/lib/tool-seo-ai.ts` / `src/lib/ai/validation.ts` (`MAX_SPEECH_TEXT_CHARS = 4_000`) reference `4,000` characters.
   - **Expected Behaviour:** Product specs, PR implementation, SEO copy, and legacy `/api/ai` speech docs should agree on a single authoritative limit.
3. **Human Listening QA Incomplete Across Voice Catalogue (`Medium` / `Quality Assurance Gap`)**
   - **Actual Behaviour:** Per `7e42f92:docs/voiceover/THIRD_PARTY_LICENSES.md` and `VoiceoverGenerator.tsx`, manual human listening QA (`2026-12-14`) is recorded only for `Mason`, `Grant`, and `Natalie` (whose upstream `MODEL_CARD` metadata still marks gender `"Awaiting human confirmation"`). No human listening QA is recorded for `Clara`, `Graham`, or `Hannah`.
   - **Expected Behaviour:** All 6 offered voices (`Clara`, `Mason`, `Graham`, `Hannah`, `Grant`, `Natalie`) complete human listening QA and voice metadata confirmation before external release.

### Code-Inspection Findings Requiring Runtime Reproduction (`7e42f92`)

1. **Client vs. server mismatch on unbroken tokens of `501–1,000` characters (`Low` / `Validation`)**
   - **Actual Behaviour:** In `7e42f92:VoiceoverGenerator.tsx`, `canGenerate = !metrics.isEmpty && !isOverLimit && !busy` enables the Generate button up to 1,000 characters, but `splitScriptIntoTakes(..., 500)` in `gateway.ts` / `utils.ts` rejects any whitespace-free token > 500 characters with HTTP `400 INVALID_REQUEST`.
   - **Expected Behaviour:** Either warn/disable client-side for > 500-character unbroken tokens or handle splitting consistently.
2. **Raw UTF-16 `.length` validation before trimming (`Low` / `Validation`)**
   - **Actual Behaviour:** Client (`scriptText.length`) and server (`rawTextCandidate.length > 1000`) count raw UTF-16 code units before `.trim()`, causing leading/trailing whitespace or surrogate-pair emojis near `1,000` chars to fail with `400 SCRIPT_TOO_LONG`.
   - **Expected Behaviour:** Trim outer whitespace consistently before enforcing the character limit and document code-unit vs. grapheme semantics.
3. **Pre-Issue-#53 `resolveVoiceoverClientIp()` fallback in PR #48 (`Info` / `Security` — historical at `7e42f92`)**
   - **Actual Behaviour:** `7e42f92:ratelimit.server.ts:144` delegated to pre-hardening `getClientIp()` and checked `x-vercel-forwarded-for` only when `VERCEL === "1"`. (Note: `getClientIp()` on `master` was later hardened via Issue #53 / PR #61.)
   - **Expected Behaviour:** Production rate limiting relies strictly on trusted platform IP headers and fails closed when unavailable.

### Testing Gaps & Unverified Items (Task 2)
- Local execution of `src/test/voiceover.test.ts`, `src/test/voiceover.piper.integration.test.ts`, and `docker/piper/test_server.py`.
- Live Docker Piper CPU synthesis across all 6 voices & 4 delivery tones (`VOICEOVER_PIPER_URL` not running/configured).
- Live Neon PostgreSQL staging persistence for `public.rate_limits` (`10/min`, `60/hr`) and `503` fail-closed behavior (`IP_HASH_SALT` unset locally).
- Live browser UI, accessibility, keyboard interaction, and `.wav` download checks.
- Legal Counsel approval (`piper-tts==1.9.0` + `espeak-ng` `GPL-3.0-or-later`, and `Natalie` / `en_US-kathleen-medium` `CC BY 4.0` attribution notice).

- **Task 2 Status:** **BLOCKED**

---

## 7. Task 3: Voiceover Page FAQ and AI Gateway Mock Audit

### Summary of Scope
Focused QA audit of PR #48 (`7e42f92`) comparing UI controls, `tool-faqs.ts`, `tool-seo-ai.ts`, `app/page.tsx`, `src/lib/voiceover/config.ts`, `MockVoiceoverGatewayAdapter`, CSP/production-mode status, and provider/voice confirmation.

### Confirmed Defects & FAQ Mismatches (`7e42f92` vs Implementation & Local Tree)

1. **Homepage Tool Card Advertises `48kHz` Instead of `24 kHz` (`Medium` / `Documentation & UI Mismatch`)**
   - **Actual Behaviour:** In `7e42f92:app/page.tsx` (and local `app/page.tsx`), the `"voiceover-generator"` preview card badge renders `Studio Voice · 48kHz`, contradicting PR #48's actual **24,000 Hz (`24 kHz`), 16-bit, mono WAV** output documented and enforced across `config.ts`, `gateway.ts`, `VoiceoverGenerator.tsx`, `tool-faqs.ts`, and `tool-seo-ai.ts`.
   - **Expected Behaviour:** Homepage badge matches the implemented `24 kHz` WAV audio specification.
2. **Overstated FAQ Privacy Claim Regarding Retention and Model Training (`Medium` / `Documentation & Privacy`)**
   - **Actual Behaviour:** `7e42f92:src/lib/tool-faqs.ts` FAQ Q10 (*"Is my script text stored or shared?"*) states unconditionally: *"Your script is sent securely to the speech provider solely to synthesize audio. It is processed ephemerally and never stored or used to train models."* While `VOICEOVER_STUDIO_CONFIG.gateway.privacyDisclosure` notes internal Piper worker processing without external third-party audio API calls, `gateway.ts` also tracks planned providers (`kokoro`, `gemini`), and no retention/training guarantee audit backs this generic provider claim.
   - **Expected Behaviour:** Privacy copy accurately describes the active internal sidecar behavior without making unverified guarantees across external speech providers.
3. **Duplicate Unrendered FAQ Array vs. Live Page FAQ Source (`Low` / `Architecture & Docs`)**
   - **Actual Behaviour:** `7e42f92:src/lib/voiceover/config.ts` exports `VOICEOVER_FAQ_ITEMS` (6 items) verified by `src/test/voiceover.test.ts`, **but** `VOICEOVER_FAQ_ITEMS` is never imported by `VoiceoverGenerator.tsx` or any page (`git grep VOICEOVER_FAQ_ITEMS 7e42f92`). The live `/voiceover-generator` page renders `toolFaqs["voiceover-generator"]` (10 items in `src/lib/tool-faqs.ts`) via `app/[slug]/page.tsx` and `src/components/ToolFaq.tsx`.
   - **Expected Behaviour:** Maintain a single canonical FAQ source so UI updates and automated checks cannot drift from what renders on `/voiceover-generator`.
4. **Local Working-Tree Metadata Stale Compared to PR #48 (`Environment / Workspace Discrepancy`)**
   - **Actual Behaviour:** Local on-disk `src/lib/tools.ts:90` still states *"Download WAV or MP3 audio"*, and local `src/lib/tool-faqs.ts` retains *"zero latency"*, `4,000` characters, and legacy Gemini voices (`Kore, Puck, Charon, Aoede, Fenrir, Leda`). (Updated on `7e42f92`, absent from local disk.)
   - **Expected Behaviour:** Local workspace synced cleanly to `master` before live FAQ QA.

### Requirement & Control Discrepancies (`7e42f92`)

- **Speed Control (`"speed slider"` vs 4 preset buttons):** Task prompt referenced a `"speed slider"`, whereas `7e42f92:VoiceoverGenerator.tsx` renders **four discrete preset `<button>` pills (`0.75x`, `1x`, `1.25x`, `1.5x`, default `1x`)**—no `<input type="range">` slider and no continuous intermediate steps (e.g., `1.1x`). Client speed changes `audio.playbackRate` locally and never sends `synthesisSpeed` (server rejects `synthesisSpeed` with `422 UNSUPPORTED_SYNTHESIS_SPEED`). `7e42f92:tool-faqs.ts` (`"client-side Playback speed control (0.75x to 1.5x) for browser preview only"`) and `tool-seo-ai.ts` (`"speed pills"`) align with the UI buttons; additionally, Delivery Tone presets (`Energetic`, `Calm`, `Dramatic`, `Natural`) adjust server-side Piper `length_scale` (`0.9`, `1.12`, `1.06`, `1.0`).
- **Accents & Formats:** `accent` / `localeCode` overrides are rejected (`422 UNSUPPORTED_ACCENT`; English-first MVP) and non-`wav` `outputFormat` (e.g., `mp3`) is rejected (`422 UNSUPPORTED_OUTPUT_FORMAT`). All 6 voices map 1:1 with no duplicate/Gemini aliases.

### Provider & Stakeholder Confirmations

- **Speech Provider Documented (`7e42f92`):** Self-hosted `piper-tts==1.9.0` (`OHF-Voice/piper1-gpl`, `GPL-3.0-or-later`) HTTP CPU sidecar mapping `Clara` (`en_US-ljspeech-medium`), `Mason` (`en_US-mike-medium`), `Graham` (`en_US-norman-medium`), `Hannah` (`en_US-kristin-medium`), `Grant` (`en_US-joe-medium`), and `Natalie` (`en_US-kathleen-medium`, `CC BY 4.0` attribution required). `kokoro` and `gemini` return `503 PROVIDER_UNAVAILABLE`; `mock` uses `MockVoiceoverGatewayAdapter`.
- **Saiyam Gupta (`saiyam@marvedge.com`) Confirmation:** Repo-wide `git grep -i "saiyam"` on both `7e42f92` and `master` matched only `docs/link-shortener/DESIGN.md`, and PR #48 has `reviews: []` and `comments: []`.
  > **Speech provider and voice selection confirmation from Saiyam Gupta could not be verified.**
- **Meera's Production-Mode Review:** **Unverified / Pending** (`git grep -i "meera" 7e42f92` returned `0` matches; PR #48 has `reviews: []`).

### AI Gateway Mock & CSP / Production-Mode Gaps

- **AI Gateway Mock (Code Inspection vs. Runtime):** `7e42f92:MockVoiceoverGatewayAdapter` returns deterministic 24 kHz, 16-bit, mono PCM WAV payloads across word-boundary `~500`-char takes while retaining real fail-closed validation and rate-limiting in `processVoiceoverGenerateRequest`. Unused `getServerGeminiCredentialsStatus()` remains in `voiceover.test.ts` despite `DEFAULT_VOICEOVER_PROVIDER = "piper"`. **Runtime execution against the mock failed locally** (`No test files found`), and mock payloads cannot validate real speech audio quality.
- **CSP & Production Mode:** `7e42f92:src/lib/links/security-headers.ts` + `proxy.ts` add `media-src 'self' blob:` (unit-tested in `links-security-headers.test.ts`), and `docs/voiceover/DEPLOYMENT.md` records isolated Chromium Blob playback QA on `2026-12-14`; however, local working-tree files lacked `media-src` CSP, live Next.js production-mode (`next start`) browser playback could not be executed locally, and Meera's production-mode review remains unverified.

- **Task 3 Status:** **BLOCKED**

---

## 8. Task 4: AI Screenshot-to-Guide — PR #64

### Workspace Status & Runtime Blockers
- **Local runtime verification is `BLOCKED`:** PR #64 (`82b291ae`) was absent from local git history prior to `origin/master` fetch, `ScreenshotGuide.tsx` was deleted (`D`) on disk in the dirty checkout, `src/test/screenshot-guide.test.tsx` was not present on disk (`npx vitest run src/test/screenshot-guide.test.tsx` exited `1`: `No test files found`), browser automation (`chrome_devtools` / Playwright) was unavailable, and no vision provider API keys were configured.
- All findings below for PR #64 are derived from **read-only static inspection of PR #64 (`82b291ae`)**, **not** live runtime execution.

### Confirmed Bugs (Inspected in PR #64 at `82b291ae`)

1. **Per-screen context notes (`shot.note`) lack any UI input despite FAQ/SEO/Backend claims (`High` / `Functional & Docs Mismatch`)**
   - **Actual Behaviour:** In `ScreenshotGuide.tsx` (lines 889–945), thumbnail cards render only the `<img>`, step number badge, Move Earlier/Later buttons, and Remove button—there is no input anywhere in `ScreenshotGuide.tsx` to enter or edit `shot.note`. Yet `ShotItem.note`, `handleGenerate` (line 595), `validation.ts` (line 505), `gateway.server.ts` (line 985), `tool-faqs.ts` (*"Can I add brief notes to guide the AI?"*), and `tool-seo-ai.ts` (*"Per-screen context notes"*, *"add a one-line context note per screen"*) rely on and advertise per-screen user notes.
   - **Expected Behaviour:** Users can add/edit per-screen notes on each screenshot card, or FAQ/SEO copy reflects actual capabilities.
2. **Prerequisites and verification check are non-editable (contradicting FAQ), while hidden `step.tip` is silently exported (`Medium` / `Functional & Docs Mismatch`)**
   - **Actual Behaviour:** `ScreenshotGuide.tsx` renders `guide.prerequisites` (lines 1155–1166) and `guide.verification` (lines 1794–1801) as read-only static text, and never renders `step.tip` at all (`0` matches in `ScreenshotGuide.tsx`). Meanwhile, `tool-faqs.ts` claims *"The generated title, summary overview, prerequisites, and individual step descriptions are fully editable in the browser canvas"*, and `formatGuideAsMarkdown` / `formatGuideAsRichTextHtml` / `formatGuideAsHtml` (`src/lib/ai/screenshot-guide.ts`, lines 511–513, 534–536, 610–615, 653–655) export AI-generated `step.tip` values without showing them or letting users edit them first.
   - **Expected Behaviour:** All exported guide sections (`prerequisites`, `verification`, `step.tip`) are visible and editable in the UI, or excluded/documented accurately.
3. **Markdown and Rich Text exports omit screenshot references; standalone HTML drops visual hotspot overlays (`Medium` / `Export Fidelity`)**
   - **Actual Behaviour:** `formatGuideAsMarkdown` (`src/lib/ai/screenshot-guide.ts`, lines 490–545) and `formatGuideAsRichTextHtml` (lines 568–621) omit screenshot references (`imageUrl`, `screenshotIndex`, filename, or `![...]` image syntax), retaining only `(Target: <label>)`. `formatGuideAsHtml` (lines 647–669) embeds sanitized `<img src="...">` elements (`data:image/png|jpeg|webp` or `/samples/...`, escaping XSS content and blocking `javascript:` URLs) but does not render the visual hotspot pin/box/arrow/beacon coordinates (`x`, `y`, `color`, `shape`, `size`, `pulse`).
   - **Expected Behaviour:** Exports consistently preserve screenshot references and annotation visuals/metadata across formats.
4. **Clipboard failures silently swallowed and misreported as success (`Low` / `Error Handling`)**
   - **Actual Behaviour:** In `ScreenshotGuide.tsx`, `exportCopyMarkdown` (`void navigator.clipboard?.writeText(text); showToast(...)`, lines 673–677) and the `exportCopyRichText` fallback (`void navigator.clipboard?.writeText(plainText); showToast(...)`, lines 711–712) do not `await` or handle `writeText` promise rejections, displaying *"Copied ... Markdown!"* / *"Copied text to clipboard!"* even when clipboard access fails or is absent.
   - **Expected Behaviour:** Await clipboard writes, catch failures, and show an error toast rather than falsely reporting success.

### Code-Inspection Findings Requiring Runtime Reproduction (`82b291ae`)

1. **Concurrent drops/pastes can bypass the 10-screenshot client cap (`ScreenshotGuide.tsx`, lines 341–372):** `handleFiles` captures `remainingSlots = SCREENSHOT_GUIDE_MAX_COUNT - shots.length` before awaiting `prepareScreenshotUpload(...)` in a loop, then appends via `setShots((prev) => [...prev, ...preparedShots])` without clamping `prev.length` inside the state updater (server `validateVisionRequest` still enforces `MAX_VISION_IMAGES = 10`).
2. **No client-side 2 MB per-image / 8 MB total compressed size guard before `/api/ai` submission (`screenshot-guide.ts`, lines 227–292; `ScreenshotGuide.tsx`, lines 586–610):** `prepareScreenshotUpload` encodes once at quality `0.84` (with `"image/png"` fallback for PNGs) without checking `compressedBytes <= 2 MB` or cumulative `<= 8 MB` on the client; additionally, 8 MB binary expands to ~10.7 MB of base64 JSON over `/api/ai`, risking serverless HTTP body-cap errors before reaching `validateVisionRequest`.
3. **Malformed, empty, or refusal AI outputs silently produce synthetic `(verify)` steps (`screenshot-guide.ts`, lines 331–486):** When vision returns `""`, `{ "steps": [] }`, or a non-JSON refusal matching zero `Step N:` regex items, `parseScreenshotGuideResponse` generates fallback steps (`"Complete action on screenshot N (verify)"`) instead of warning the user.
4. **Gemini `analyzeImages` assumes `parts[0].text` (`src/lib/ai/adapters/gemini.ts`, line 430):** Reading only `candidates[0].content.parts[0].text` can fail with an empty-response error if Gemini returns a `thought` part or multiple parts. Needs live Gemini reproduction.
5. **In-flight generation is not aborted on `Clear all` / `Reset to sample`, and `Regenerate Guide` stays enabled with `0` shots (`ScreenshotGuide.tsx`, lines 429–432, 880–883, 1030–1043, 1068–1077).**
6. **Direct state mutation on step edits & `Date.now()` ID collision risk (`ScreenshotGuide.tsx`, lines 518, 1188–1203):** `copy[idx].heading = ...` mutates step objects in a shallow-copied array; `addStepAfter` uses `step-${Date.now()}`.
7. **Minor SEO/keyboard-focus gaps (`tool-seo-ai.ts`, lines 937, 959; `ScreenshotGuide.tsx`, line 939):** SEO cites *"Try sample screenshots"* and *"Copy clean plain text with zero bloated HTML spans"* while UI labels are *"Reset to instant 3-step sample demo →"* and Markdown/HTML exports; thumbnail Remove `<button>` lacks `focus-within:opacity-100`.

### Static Security/Privacy Observations vs. Runtime Gaps (Task 4)
- **Confirmed by code inspection only (unverified at runtime):** `app/api/ai/route.ts` rejects client `systemPrompt`, `temperature`, and `maxTokens` on `operation: "vision"` (`hasOwnProperty` check → `400 validation_error`) and sets `Cache-Control: no-store`; `AiUsageLog` (`prisma/schema.prisma`) and `emitStructuredLog` (`store.server.ts`) exclude image bytes and prompts (`reserveBudget` error catch logs raw Prisma diagnostic metadata via `console.error`); `validateScreenshotFile` and `validateVisionRequest` enforce PNG/JPEG/WebP magic bytes and reject SVG/mismatched files.
- **Unavailable runtime checks:** Execution of `src/test/screenshot-guide.test.tsx` (`13` tests), real browser upload/EXIF/canvas resizing (`<= 1280px`), drag-and-drop/pointer-pin/print-PDF/clipboard workflows, live OpenAI/Lovable/Gemini vision calls, and live Neon PostgreSQL accounting/privacy verification.

- **Task 4 Status:** **BLOCKED**

---

## 9. Overall Conclusion & Next Steps

- **Task 1 (PR #46):** **UNAVAILABLE / NOT VERIFIED** (no prior peer QA run recorded; test files absent on local disk).
- **Task 2 (PR #48):** **BLOCKED** (PR files absent on local disk; missing Piper runtime, browser automation, Neon staging checks, Legal sign-off, and listening QA for `Clara`, `Graham`, `Hannah`).
- **Task 3 (Voiceover FAQ & AI Gateway Mock Audit):** **BLOCKED** (local execution blocked by missing PR files; confirmed defects in `7e42f92` for `48kHz` homepage card badge, unconditional privacy/training FAQ wording, duplicate unrendered FAQ array, unverified Saiyam Gupta confirmation, and unverified Meera production-mode review).
- **Task 4 (PR #64):** **BLOCKED** (local runtime verification blocked because PR #64 files were absent on local disk and browser/live vision keys were unavailable; static audit identified 4 confirmed bugs and 7 code-inspection findings requiring runtime reproduction).

**Recommended Follow-Up:**
1. Run all targeted Vitest, ESLint, TypeScript, and Playwright/browser checks from a clean up-to-date `master` checkout containing PRs #46, #48, and #64 with staging env vars configured.
2. Triage and fix the confirmed UI/FAQ/export mismatches in PR #48 (`48kHz` card, FAQ privacy wording, `VOICEOVER_FAQ_ITEMS` duplication) and PR #64 (`shot.note` UI input, editable `prerequisites`/`verification`/`step.tip`, export fidelity, clipboard rejection handling).
3. Complete outstanding sign-offs: Saiyam Gupta provider/voice confirmation, Meera's production-mode CSP review, remaining human listening QA (`Clara`, `Graham`, `Hannah`), and Legal Counsel approval before promoting Voiceover beyond `INTERNAL / STAGING ONLY`.
