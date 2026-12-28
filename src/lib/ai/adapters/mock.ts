import "server-only";

import type {
  AdapterSpeechRequest,
  AdapterSpeechResponse,
  AdapterTextRequest,
  AdapterTextResponse,
  AdapterTranscriptionRequest,
  AdapterTranscriptionResponse,
  AdapterVisionRequest,
  AdapterVisionResponse,
  AiProviderAdapter,
} from "../types";

export const MOCK_MODEL_ID = "marvedge-mock-v1";

function extractSnippet(input: string, maxLen = 48): string {
  const cleaned = input
    .replace(
      /(Format|Input Type|Target Keyword|Tone|Desired Voice\/Tone|Video Topic & Rough Notes|Video Topic or Transcript|Source Content to Repurpose|Product Name|Product Details \/ Notes|Create a spoken three-act product demo script using ONLY the following supplied details):/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "your topic";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trim()}...` : cleaned;
}

function extractLabeledField(input: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = input.match(
    new RegExp(`(?:^|\\n)${escaped}:\\s*\\n?(?:<untrusted_user_input[^>]*>\\s*\\n)?([^\\n]+)`, "i"),
  );
  return match?.[1]?.trim() || null;
}

function buildMockProductDescriptionText(userPrompt: string, fallbackTopic: string): string {
  const notes = extractLabeledField(userPrompt, "Product Details / Notes") ?? fallbackTopic;
  const tone = extractLabeledField(userPrompt, "Writing Tone") ?? "Professional";
  const countMatch = userPrompt.match(/Number of Distinct Variants:\s*(\d+)/i);
  const requestedCount = Math.min(3, Math.max(1, Number(countMatch?.[1] ?? 2)));

  const variants = [
    `---VARIANT_1---
Headline: [MOCK] ${notes} — Built for Everyday Reliability
Description: [Simulated ${tone} Mock Preview] Experience ${notes} with thoughtful craftsmanship designed to simplify your daily routine without unnecessary complexity.
Bullets:
- Highlights the core strengths of ${notes}
- Tailored in a ${tone.toLowerCase()} voice for clear buyer value
- Focused on practical, everyday benefits`,
    `---VARIANT_2---
Headline: [MOCK] Upgrade Your Routine With ${notes}
Description: [Simulated ${tone} Mock Preview] Crafted for shoppers who value clarity and performance, ${notes} delivers dependable results from day one.
Bullets:
- Benefit-led framing centered on ${notes}
- Easy-to-scan copy ready for storefront listings
- Simulated mock output with zero live AI charges`,
    `---VARIANT_3---
Headline: [MOCK] Smarter Results With ${notes}
Description: [Simulated ${tone} Mock Preview] Bring home ${notes} and turn complex tasks into effortless wins with clean, buyer-focused copy.
Bullets:
- Emphasizes real-world value for ${notes}
- Distinct angle for A/B testing product pages
- Deterministic preview output`,
  ];

  return variants.slice(0, requestedCount).join("\n\n");
}

/**
 * Generates a minimal valid 0.25-second 8kHz 8-bit mono PCM WAV buffer.
 * Deterministic and playable in browsers without external TTS credentials.
 */
export function buildMockWavBase64(): string {
  const sampleRate = 8000;
  const numSamples = 2000; // 0.25s
  const headerSize = 44;
  const buf = Buffer.alloc(headerSize + numSamples);

  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28); // byte rate
  buf.writeUInt16LE(1, 32); // block align
  buf.writeUInt16LE(8, 34); // bits per sample
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(numSamples, 40);

  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(128 + 24 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
    buf.writeUInt8(sample, headerSize + i);
  }

  return buf.toString("base64");
}

function buildMockVideoSummaryResponse(userPrompt: string): string {
  const modeMatch = userPrompt.match(/^Mode:\s*(single-pass|chunk-map|reduce)/im);
  const mode = modeMatch?.[1]?.toLowerCase() ?? "single-pass";

  const hasNoneTimestamps = /Source timestamps:\s*NONE AVAILABLE/i.test(userPrompt);
  const timestampMatches = hasNoneTimestamps
    ? []
    : Array.from(
        new Set(
          (
            userPrompt.match(
              /(?:^|[\s[(])(\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d)(?=$|[\s\])\-–—:,;"])/gm,
            ) ?? []
          )
            .map((m) => m.replace(/^[\s[(]+/, "").trim())
            .filter(Boolean),
        ),
      );

  const mockChapters =
    timestampMatches.length > 0
      ? timestampMatches.slice(0, 4).map((ts, idx) => ({
          timestamp: ts.length === 4 ? `0${ts}` : ts,
          title: `Section ${idx + 1} topic milestone`,
          summary: `[MOCK] Grounded chapter summary anchored to source timestamp ${ts}.`,
        }))
      : [];

  if (mode === "chunk-map") {
    const chunkMatch = userPrompt.match(/^Chunk:\s*(\d+)\s+of\s+(\d+)/im);
    const chunkNum = chunkMatch?.[1] ?? "1";
    const snippet = extractSnippet(userPrompt, 54);
    return JSON.stringify({
      sectionSummary: `[MOCK] Part ${chunkNum} covers "${snippet}" and outlines its main discussion points. No external AI provider was billed for this preview summary.`,
      keyPoints: [
        `[MOCK] Part ${chunkNum}: Core concept extracted from "${snippet}"`,
        `[MOCK] Part ${chunkNum}: Key workflow details and supporting steps`,
        `[MOCK] Part ${chunkNum}: Practical takeaway preserved in chunk order`,
      ],
      chapters: mockChapters,
      actionItems: [],
    });
  }

  if (mode === "reduce") {
    return JSON.stringify({
      tldr: "[MOCK] Consolidated multi-part summary synthesized sequentially across all transcript chunks without truncation. Review key takeaways and grounded chapters below.",
      keyPoints: [
        "[MOCK] Main thesis established at the opening of the recording",
        "[MOCK] Key progression and supporting arguments consolidated across parts",
        "[MOCK] Recurring action items and decisions merged without duplication",
        "[MOCK] Grounded chapter timeline preserved exclusively from verified timestamps",
        "[MOCK] Closing recommendations and next steps captured cleanly",
      ],
      chapters: mockChapters,
      actionItems: [
        "[MOCK] Review consolidated takeaways against the source recording",
      ],
    });
  }

  const snippet = extractSnippet(userPrompt, 48);
  return JSON.stringify({
    tldr: `[MOCK] Structured summary generated from "${snippet}" using deterministic preview mode. No external AI provider was billed for this result.`,
    keyPoints: [
      `[MOCK] Primary focus: "${snippet}"`,
      "[MOCK] Supporting details organized into scannable takeaways",
      "[MOCK] Timestamps are only included when present in the supplied transcript",
      "[MOCK] Actionable conclusions highlighted for quick team sharing",
      "[MOCK] Export ready in GitHub-flavored Markdown",
    ],
    chapters: mockChapters,
    actionItems: [],
  });
}

export function createMockAiAdapter(): AiProviderAdapter {
  return {
    provider: "mock",
    supports(): boolean {
      return true;
    },

    async generateText(
      req: AdapterTextRequest,
    ): Promise<AdapterTextResponse> {
      const topic = extractSnippet(req.userPrompt, 42);

      let text: string;
      if (req.tool === "youtube-title-generator") {
        text = `---TITLES---
1. [MOCK] Why Everyone Misses This About ${topic}
2. [MOCK] How I Tested ${topic} (Honest Results)
3. [MOCK] 5 Lessons Learned From ${topic}
4. [MOCK] Complete Guide to ${topic} in 2026
5. [MOCK] Stop Guessing: Better Results With ${topic}
---DESCRIPTION---
[Simulated Mock Preview — No external AI provider was billed]

This preview demonstrates structured YouTube SEO generation based on: "${topic}".

In this video:
• Core takeaway and breakdown for ${topic}
• Practical workflow comparisons and next steps
• Common mistakes to avoid when starting out
• Final recommendation and summary

#MockPreview #YouTubeSEO #CreatorTools #Marvedge`;
      } else if (req.tool === "content-repurposer") {
        text = `### LinkedIn Post
[Simulated Mock Preview — No external AI provider was billed]

Most creators overlook the compounding value of repurposing: "${topic}".

Here is the fast 3-step loop:
• Pull the clearest customer question from your draft
• Publish a native summary tailored to each feed
• Keep one consistent voice across channels

What channel drives the best conversations for your team?

### X / Twitter Thread
1/ [MOCK] One draft about "${topic}" should power your whole week. Here is how:
2/ Start with the single insight readers can act on today.
3/ Break supporting examples into short, scannable beats.
4/ Adapt formatting—not the core idea—for each platform.
5/ End with one clear question to spark replies.

### Instagram Caption
[Simulated Mock Preview] Turning "${topic}" into an everyday distribution habit. Save this workflow for your next launch!

#ContentRepurposing #CreatorWorkflow #MockPreview #MarketingTips #Marvedge #DigitalStrategy #SaaS #BuildInPublic

### Newsletter Draft
Subject: [MOCK] Turning "${topic}" into a week of content
Preview: Simulated preview draft generated safely without live AI credentials.

Hi there,

This is a deterministic mock preview showing how your draft ("${topic}") splits into structured newsletter copy alongside social formats.

Best,
Marvedge Tools Preview`;
      } else if (req.tool === "video-clips-studio") {
        const videoTitle = extractLabeledField(req.userPrompt, "Video Title") ?? topic;
        const rawDur = Number(extractLabeledField(req.userPrompt, "Duration Seconds") ?? 60);
        const dur = Number.isFinite(rawDur) && rawDur >= 10 ? Math.round(rawDur) : 60;
        const mid = Math.max(5, Math.floor(dur / 2));
        text = JSON.stringify({
          clips: [
            {
              hookTitle: `[MOCK] ${videoTitle} — Opening Hook`,
              viralityScore: 92,
              startSec: 0,
              endSec: Math.min(dur, Math.max(8, mid)),
              transcript: `[Simulated Mock Preview] Opening segment grounded in "${videoTitle}".`,
              captions: `${videoTitle.toUpperCase().slice(0, 44)}`,
              hashtags: ["#MockPreview", "#VideoClips", "#Shorts"],
            },
            {
              hookTitle: `[MOCK] ${videoTitle} — Key Takeaway`,
              viralityScore: 87,
              startSec: Math.min(mid, Math.max(0, dur - 8)),
              endSec: dur,
              transcript: `[Simulated Mock Preview] Closing takeaway segment from "${videoTitle}".`,
              captions: "KEY TAKEAWAY FROM THIS VIDEO",
              hashtags: ["#MockPreview", "#CreatorTools", "#Highlights"],
            },
          ],
        });
      } else if (req.tool === "demo-script-generator") {
        const productName = extractLabeledField(req.userPrompt, "Product Name") ?? topic;
        const audience =
          extractLabeledField(req.userPrompt, "Target Audience") ?? "prospective customers";
        const cta =
          extractLabeledField(req.userPrompt, "Desired Call to Action") ??
          `Try ${productName} today`;

        text = `---ACT_1---
## Act 1: Hook
[Simulated Mock Preview — No external AI provider was billed]

[Open on a relatable workflow bottleneck]
If you are building for ${audience}, you know how quickly manual workarounds slow down every launch. That is exactly why we built ${productName}.

---ACT_2---
## Act 2: Product Walkthrough
[Transition into live product view]
Let's walk through how ${productName} turns those bottlenecks into a single repeatable flow. First, your team captures the core inputs once; from there, ${productName} structures the output cleanly so nothing gets lost between handoffs.

---ACT_3---
## Act 3: Call to Action
[Close with clear next step]
With ${productName}, ${audience} spend less time wrangling setup and more time shipping. ${cta}.`;
      } else if (req.tool === "product-description-generator") {
        text = buildMockProductDescriptionText(req.userPrompt, topic);
      } else if (req.tool === "video-summarizer") {
        text = buildMockVideoSummaryResponse(req.userPrompt);
      } else {
        console.warn(
          `[mock-ai-adapter] Unrecognized AI tool "${req.tool}"; returning generic mock preview.`,
        );
        text = `[Simulated Mock Preview for ${req.tool}] Processed ${req.userPrompt.length} characters safely without live AI charges.`;
      }

      return {
        text,
        model: MOCK_MODEL_ID,
        isMock: true,
        usage: {
          inputTokens: Math.ceil(req.userPrompt.length / 4),
          outputTokens: Math.ceil(text.length / 4),
          usageSource: "mock",
        },
      };
    },

    async transcribeAudio(
      req: AdapterTranscriptionRequest,
    ): Promise<AdapterTranscriptionResponse> {
      const kb = Math.max(1, Math.round(req.audioBytes.byteLength / 1024));
      const text = `[Simulated Mock Transcript] Welcome to Marvedge preview mode. Received ${req.filename} (${kb} KB, ${req.mimeType}). Edit cue timings below and export valid SRT or WebVTT captions.`;

      return {
        text,
        model: MOCK_MODEL_ID,
        timingSource: "estimated",
        isMock: true,
        usage: {
          audioSeconds: Math.max(1, Math.round(req.audioBytes.byteLength / 16_000)),
          usageSource: "mock",
        },
      };
    },

    async generateSpeech(
      req: AdapterSpeechRequest,
    ): Promise<AdapterSpeechResponse> {
      return {
        audioBase64: buildMockWavBase64(),
        mimeType: "audio/wav",
        model: MOCK_MODEL_ID,
        isMock: true,
        usage: {
          characterCount: req.text.length,
          usageSource: "mock",
        },
      };
    },

    async analyzeImages(
      req: AdapterVisionRequest,
    ): Promise<AdapterVisionResponse> {
      if (req.tool === "product-description-generator") {
        const imgLabel = req.images[0]?.name || "uploaded product image";
        const text = buildMockProductDescriptionText(req.userPrompt, imgLabel);
        return {
          text,
          model: "marvedge-mock-v1",
          usage: {
            inputTokens: Math.ceil(req.userPrompt.length / 4) + 256 * req.images.length,
            outputTokens: Math.ceil(text.length / 4),
            totalTokens:
              Math.ceil(req.userPrompt.length / 4) +
              256 * req.images.length +
              Math.ceil(text.length / 4),
            usageSource: "mock",
          },
          isMock: true,
        };
      }

      const format = extractLabeledField(req.userPrompt, "Output Format")?.toLowerCase() === "tutorial"
        ? "tutorial"
        : "sop";
      const goal = extractLabeledField(req.userPrompt, "Guide Goal") || "Complete the documented workflow";

      const steps = req.images.map((img) => {
        const cleanLabel = img.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
        const noteText = img.note ? `${img.note} (${cleanLabel})` : cleanLabel;
        return {
          stepNumber: img.index,
          screenshotIndex: img.index,
          heading:
            format === "tutorial"
              ? `Step ${img.index}: Work through ${noteText}`
              : `Verify and act on ${noteText}`,
          instruction: img.note
            ? `[MOCK] Using screenshot ${img.index} (${img.name}), follow the action "${img.note}" in order and confirm the updated UI state.`
            : `[MOCK] Inspect screenshot ${img.index} (${img.name}) in sequence, select the primary highlighted control (verify), and continue to the next screen.`,
          actionLabel: (img.note || cleanLabel || `Step ${img.index}`).slice(0, 28),
          tip: format === "tutorial"
            ? `Check that screen ${img.index} matches your workspace state before continuing.`
            : "Confirm required fields before saving changes.",
          targetCoordinates: {
            x: 30 + ((img.index * 19) % 50),
            y: 30 + ((img.index * 17) % 45),
          },
        };
      });

      const payload = JSON.stringify({
        title: goal.startsWith("How to") ? goal : `How to ${goal.charAt(0).toLowerCase()}${goal.slice(1)}`,
        summary: `[MOCK ${format.toUpperCase()}] Structured ${req.images.length}-step guide generated safely in deterministic preview mode across ordered screenshots 1–${req.images.length}.`,
        prerequisites: [
          `Access to the target workspace (${req.images.length} ordered screenshots reviewed)`,
        ],
        steps,
        verification: `Confirm all ${req.images.length} steps complete cleanly without error states.`,
      });

      return {
        text: payload,
        model: MOCK_MODEL_ID,
        isMock: true,
        usage: {
          inputTokens: Math.ceil(req.userPrompt.length / 4) + req.images.length * 1000,
          outputTokens: Math.ceil(payload.length / 4),
          usageSource: "mock",
        },
      };
    },
  };
}
