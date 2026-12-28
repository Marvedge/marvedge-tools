# T-00041: AI Product Demo Script Generator

## Overview

The **AI Product Demo Script Generator** (`/demo-script-generator`) helps SaaS founders, sales engineers, and marketers turn raw product details into a natural, speaker-ready **three-act product demonstration script** using the existing Marvedge server-only AI gateway.

## Input Fields

| Field | Required | Max Length | Purpose |
|---|---|---|---|
| `productName` | Yes (min 2 chars) | 120 | Product name spoken in the script and used in export filenames |
| `productDescription` | Optional* | 2,000 | Plain-language summary of what the product does |
| `targetAudience` | Optional | 500 | Intended viewers or buyers |
| `problemSolved` | Optional* | 1,500 | Core customer pain point or bottleneck |
| `keyFeatures` | Optional* | 3,000 | Important features to demonstrate and their practical benefits |
| `uniqueSellingPoints` | Optional* | 1,500 | Differentiators vs. alternatives |
| `supportingEvidence` | Optional | 2,000 | Real examples or verified details (never fabricated if omitted) |
| `callToAction` | Optional | 500 | Desired closing next step |
| `additionalInstructions` | Optional | 1,000 | Tone, pacing, or presentation notes |

> \*At least one of `productDescription`, `problemSolved`, `keyFeatures`, or `uniqueSellingPoints` is required so the AI works from real product facts rather than inventing details.

## Three-Act Output Structure

1. **Act 1: Hook** (`---ACT_1---`) — Introduces the audience's problem, captures attention, establishes why the product matters, and builds curiosity.
2. **Act 2: Product Walkthrough** (`---ACT_2---`) — Introduces the product, demonstrates key features with practical benefits tied to audience problems, and uses natural spoken transitions.
3. **Act 3: Call to Action** (`---ACT_3---`) — Summarizes core value, reinforces why the audience should care, and closes with a relevant CTA from the user's input.

## AI Gateway Integration

- **Prompt:** `AI_PROMPTS["demo-script-generator"]` in `src/lib/ai/prompts.ts`.
- **Validation & Parsing:** `src/lib/ai/demo-script.ts` (`demoScriptInputSchema`, `buildDemoScriptUserPrompt`, `parseDemoScriptOutput`, `.txt` and `.md` export formatters).
- **Server Action:** `generateDemoScript` in `src/lib/ai.functions.ts` calls `generateText` in `src/lib/ai/service.server.ts` (`temperature: 0.6`, `maxTokens: 2500`).
- **UI & Routing:** `src/components/tools/DemoScriptGenerator.tsx` registered under `"demo-script-generator"` in `src/components/tools/registry.tsx` and `src/lib/tools.ts`, served at `/demo-script-generator`.

## Environment Configuration

Uses the existing server-only AI provider configuration in `.env.local` (never exposed to the client):
- `OPENAI_API_KEY` (optional `OPENAI_BASE_URL`, `OPENAI_MODEL`)
- `LOVABLE_API_KEY`
- `GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` (optional `GEMINI_MODEL`)

If none are set, `checkAiStatus()` surfaces a non-blocking configuration banner and `generateDemoScript` returns `AI_CONFIG_ERROR`.

## Testing Instructions

```bash
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

Mocked unit and component tests live in `src/test/ai-demo-script.test.ts` (no live AI API calls required).

## Manual Verification Scenarios

1. **Validation:** Submit with empty `productName`, then with `productName` only (no description/features/problem) — verify clear inline alert messages.
2. **Sample & Generation:** Click **Load Sample Product** on `/demo-script-generator`, click **Generate Script**, verify loading state and 3 distinct Act cards (**Hook**, **Product Walkthrough**, **Call to Action**).
3. **Copy & Export:** Test **Copy** on individual acts, **Copy** for the full script, **Export .txt**, **Export .md**, and **Regenerate**.
4. **Responsive Layout:** Verify form and 3-act output stack cleanly on mobile and desktop viewports.

## Known Limitations

- Live script generation requires at least one server-side AI provider key (`OPENAI_API_KEY`, `LOVABLE_API_KEY`, or `GEMINI_API_KEY`).
- Output quality depends on the detail provided in the input form because the prompt strictly prohibits inventing capabilities, statistics, testimonials, or integrations.
