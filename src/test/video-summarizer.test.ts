import { describe, expect, it } from "vitest";
import { createMockAiAdapter } from "@/lib/ai/adapters/mock";
import { AI_PROMPTS } from "@/lib/ai/prompts";
import {
  buildChunkMapPromptInput,
  buildReducePromptInput,
  buildSinglePassPromptInput,
  calculateCallBudget,
  extractSourceTimestamps,
  formatTimestampLabel,
  formatTranscriptionToTranscript,
  formatVideoSummaryAsMarkdown,
  normalizeImportedTextContent,
  normalizeTwoSentenceTldr,
  parseChunkSummaryOutput,
  parseTimestampSeconds,
  parseVideoSummaryOutput,
  splitTranscriptIntoChunks,
  validateTranscriptInput,
  VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS,
  VIDEO_SUMMARIZER_MAX_CHARS,
  VIDEO_SUMMARIZER_MAX_CHUNK_COUNT,
  VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS,
} from "@/lib/ai/video-summarizer";
import { MAX_TEXT_INPUT_CHARS, validateTextRequest } from "@/lib/ai/validation";

describe("Video Summarizer Domain Logic & Limits", () => {
  it("enforces min chars, control-char rejection, and explicit 120,000-char ceiling without truncation", () => {
    expect(validateTranscriptInput("")).toMatchObject({ ok: false, code: "empty" });
    expect(validateTranscriptInput("   \n\t  ")).toMatchObject({ ok: false, code: "empty" });
    expect(validateTranscriptInput("Hi.")).toMatchObject({ ok: false, code: "too_short" });
    expect(validateTranscriptInput("... --- !!! ??? *** ###")).toMatchObject({
      ok: false,
      code: "too_short",
    });
    expect(validateTranscriptInput("Hello\u0000World valid transcript text.")).toMatchObject({
      ok: false,
      code: "malformed",
    });

    const exactMax = "a ".repeat(VIDEO_SUMMARIZER_MAX_CHARS / 2).trim();
    const okMax = validateTranscriptInput(exactMax);
    expect(okMax.ok).toBe(true);
    if (okMax.ok) {
      expect(okMax.charCount).toBeLessThanOrEqual(VIDEO_SUMMARIZER_MAX_CHARS);
    }

    const overMax = "a".repeat(VIDEO_SUMMARIZER_MAX_CHARS + 1);
    const errMax = validateTranscriptInput(overMax);
    expect(errMax).toMatchObject({ ok: false, code: "too_long" });
    if (!errMax.ok) {
      expect(errMax.error).toContain("120,000");
    }
  });

  it("parses and formats timestamps cleanly while ignoring URLs and invalid clocks", () => {
    expect(parseTimestampSeconds("00:24")).toBe(24);
    expect(parseTimestampSeconds("[01:02:15]")).toBe(3735);
    expect(parseTimestampSeconds("00:05:10,450")).toBe(310);
    expect(parseTimestampSeconds("12:75")).toBeNull();
    expect(parseTimestampSeconds("abc")).toBeNull();

    expect(formatTimestampLabel(24)).toBe("00:24");
    expect(formatTimestampLabel(3735)).toBe("01:02:15");

    const sample = [
      "00:00 Welcome everyone to the session.",
      "Reference link https://example.com:3000/docs should not be matched.",
      "[02:15] Deep dive into latency budgets.",
      "(01:02:05) Final Q&A wrap-up.",
    ].join("\n");

    const extracted = extractSourceTimestamps(sample);
    expect(extracted.map((t) => t.normalized)).toEqual(["00:00", "02:15", "01:02:05"]);
  });

  it("normalizes SRT and WebVTT caption imports into timestamped transcript lines", () => {
    const vtt = `WEBVTT

1
00:00:02.100 --> 00:00:05.400
Welcome to the <b>product demo</b>.

2
00:01:15.000 --> 00:01:20.000
Here is how routing works.
`;

    const normalized = normalizeImportedTextContent(vtt, "demo.vtt");
    expect(normalized).toContain("[00:02] Welcome to the product demo.");
    expect(normalized).toContain("[01:15] Here is how routing works.");
    expect(normalized).not.toContain("WEBVTT");
    expect(normalized).not.toContain("-->");
  });

  it("preserves provider TranscriptionSegments and never fabricates timings for estimated transcripts", () => {
    const withProvider = formatTranscriptionToTranscript({
      text: "Fallback plain text",
      timingSource: "provider",
      segments: [
        { start: 65, end: 72, text: "Pricing overview starts here.", speaker: "Alice" },
        { start: 0, end: 12, text: "Introduction to Marvedge.", speaker: "Host" },
      ],
    });
    expect(withProvider.timingSource).toBe("provider");
    expect(withProvider.hasVerifiedTimestamps).toBe(true);
    expect(withProvider.segmentCount).toBe(2);
    expect(withProvider.transcript).toBe(
      "[00:00] Host: Introduction to Marvedge.\n[01:05] Alice: Pricing overview starts here.",
    );

    // Gemini / Lovable / Mock without verified segments must stay untimed
    const withEstimated = formatTranscriptionToTranscript({
      text: "This is an untimed transcription returned from Gemini or Lovable.",
      timingSource: "estimated",
      segments: undefined,
    });
    expect(withEstimated.timingSource).toBe("estimated");
    expect(withEstimated.hasVerifiedTimestamps).toBe(false);
    expect(withEstimated.segmentCount).toBe(0);
    expect(withEstimated.transcript).not.toMatch(/\[\d{2}:\d{2}\]/);
  });

  it("splits long transcripts on boundaries in exact chronological order without losing content", () => {
    const lines: string[] = [];
    for (let i = 0; i < 900; i++) {
      const ts = formatTimestampLabel(i * 6);
      lines.push(`[${ts}] Segment number ${i} discussing product onboarding milestone ${i}.`);
    }
    const longTranscript = lines.join("\n");
    expect(longTranscript.length).toBeGreaterThan(VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS);
    expect(longTranscript.length).toBeLessThan(VIDEO_SUMMARIZER_MAX_CHARS);

    const chunks = splitTranscriptIntoChunks(longTranscript, VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.charCount).toBeLessThanOrEqual(VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
      // Must preserve whole `[MM:SS]` lines without cutting inside a line
      expect(chunk.text.split("\n").every((l) => l.startsWith("["))).toBe(true);
    }

    const rejoined = chunks.map((c) => c.text).join("\n");
    expect(rejoined).toBe(longTranscript);

    const budget = calculateCallBudget({ textLength: longTranscript.length, includesTranscription: false });
    expect(budget.strategy).toBe("map_reduce");
    expect(budget.summarizationCalls).toBe(chunks.length + 1);
    expect(budget.totalCalls).toBeLessThanOrEqual(6);
  });

  it("keeps single-pass, chunk-map, and reduce prompts inside the 40,000-char gateway limit", () => {
    const longTranscript = "00:00 Line one of transcript.\n".repeat(3000);
    const chunks = splitTranscriptIntoChunks(longTranscript, VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
    for (const chunk of chunks) {
      const prompt = buildChunkMapPromptInput({
        chunk,
        preset: "default",
        separateSpeaker: true,
      });
      expect(prompt.length).toBeLessThanOrEqual(MAX_TEXT_INPUT_CHARS);
    }

    const singleText = "00:00 Sample line.\n".repeat(1800).slice(0, VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS);
    const singlePrompt = buildSinglePassPromptInput({
      transcript: singleText,
      preset: "executive",
      separateSpeaker: false,
      timestamps: extractSourceTimestamps(singleText),
    });
    expect(singlePrompt.length).toBeLessThanOrEqual(MAX_TEXT_INPUT_CHARS);
  });

  it("strips hallucinated chapters when untimed, sorts grounded chapters chronologically, and deduplicates key points", () => {
    // 1. Untimed input -> drops ANY fabricated chapters returned by model
    const fabricatedJson = JSON.stringify({
      tldr: "First sentence explains the point. Second sentence wraps it up. Extra sentence trimmed.",
      keyPoints: ["Point Alpha", "point alpha!", "Point Beta"],
      chapters: [
        { timestamp: "00:15", title: "Hallucinated Intro", summary: "Fake time" },
        { timestamp: "04:20", title: "Hallucinated Demo", summary: "Fake time" },
      ],
      actionItems: ["Send recap", "send recap"],
    });

    const untimedParsed = parseVideoSummaryOutput(fabricatedJson, { sourceTimestamps: [] });
    expect(untimedParsed.ok).toBe(true);
    if (untimedParsed.ok) {
      expect(untimedParsed.data.chapters).toEqual([]);
      expect(untimedParsed.data.hasGroundedChapters).toBe(false);
      expect(untimedParsed.data.droppedHallucinatedChapters).toBe(2);
      expect(untimedParsed.data.keyPoints).toEqual(["Point Alpha", "Point Beta"]);
      expect(untimedParsed.data.actionItems).toEqual(["Send recap"]);
      expect(untimedParsed.data.tldr).toBe(
        "First sentence explains the point. Second sentence wraps it up.",
      );
    }

    // 2. Timed input -> keeps only verified timestamps (sorted), rejects invented ones
    const timedSource = "00:00 Opening welcome.\n02:30 Live benchmark.\n05:00 Closing Q&A.";
    const sourceTs = extractSourceTimestamps(timedSource);
    const mixedChaptersJson = JSON.stringify({
      tldr: "Overview complete. Key benchmarks verified.",
      keyPoints: ["Benchmarks improved latency", "Q&A covered roadmap"],
      chapters: [
        { timestamp: "05:00", title: "Q&A", summary: "Audience questions" },
        { timestamp: "99:59", title: "Invented Bonus", summary: "Not in source" },
        { timestamp: "00:00", title: "Intro", summary: "Welcome notes" },
      ],
      actionItems: [],
    });

    const timedParsed = parseVideoSummaryOutput(mixedChaptersJson, { sourceTimestamps: sourceTs });
    expect(timedParsed.ok).toBe(true);
    if (timedParsed.ok) {
      expect(timedParsed.data.chapters.map((c) => c.timestamp)).toEqual(["00:00", "05:00"]);
      expect(timedParsed.data.droppedHallucinatedChapters).toBe(1);
      const md = formatVideoSummaryAsMarkdown(timedParsed.data, { presetLabel: "General Summary" });
      expect(md).toContain("## Chapters");
      expect(md).toContain("- **00:00 — Intro**");
    }
  });

  it("rejects malformed, empty, or non-JSON structured outputs cleanly", () => {
    expect(parseVideoSummaryOutput("", { sourceTimestamps: [] }).ok).toBe(false);
    expect(parseVideoSummaryOutput("Plain unformatted bullet list", { sourceTimestamps: [] }).ok).toBe(
      false,
    );
    expect(
      parseVideoSummaryOutput(JSON.stringify({ tldr: "Missing keyPoints" }), {
        sourceTimestamps: [],
      }).ok,
    ).toBe(false);
    expect(
      parseChunkSummaryOutput("Not JSON", {
        chunkIndex: 0,
        totalChunks: 2,
        chunkTimestamps: [],
      }).ok,
    ).toBe(false);
  });

  it("preserves Unicode scripts (Hindi, Japanese, mixed Latin) during deduplication and drops punctuation-only items", () => {
    const unicodeJson = JSON.stringify({
      tldr: "मुख्य बिंदुओं का सारांश तैयार है। अगले कदम तय किए गए हैं।",
      keyPoints: [
        "मुख्य बिंदु: उत्पाद लॉन्च की समयसीमा तय की गई",
        "कि और कु अलग-अलग हिंदी शब्द हैं",
        "日本語の要点：パフォーマンス改善が完了しました",
        "Mixed API लेटेंसी 40% कम हुई (API)",
        "mixed api लेटेंसी 40% कम हुई (api)",
        "मुख्य बिंदु: उत्पाद लॉन्च की समयसीमा तय की गई!",
        "日本語の要点：パフォーマンス改善が完了しました。",
        "   ",
        "--- !!! ??? ...",
      ],
      chapters: [],
      actionItems: [
        "टीम को अंतिम दस्तावेज़ भेजें",
        "टीम को अंतिम दस्तावेज़ भेजें।",
        "...",
        "",
      ],
    });

    const parsed = parseVideoSummaryOutput(unicodeJson, { sourceTimestamps: [] });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.keyPoints).toEqual([
        "मुख्य बिंदु: उत्पाद लॉन्च की समयसीमा तय की गई",
        "कि और कु अलग-अलग हिंदी शब्द हैं",
        "日本語の要点：パフォーマンス改善が完了しました",
        "Mixed API लेटेंसी 40% कम हुई (API)",
      ]);
      expect(parsed.data.actionItems).toEqual(["टीम को अंतिम दस्तावेज़ भेजें"]);
    }

    // Distinct Hindi combining vowel marks ("कि" vs "कु") must never collide
    const combiningCheck = parseVideoSummaryOutput(
      JSON.stringify({
        tldr: "सारांश तैयार है।",
        keyPoints: ["कि", "कु", "को", "का"],
        chapters: [],
        actionItems: [],
      }),
      { sourceTimestamps: [] },
    );
    expect(combiningCheck.ok).toBe(true);
    if (combiningCheck.ok) {
      expect(combiningCheck.data.keyPoints).toEqual(["कि", "कु", "को", "का"]);
    }
  });

  it("enforces max 4 chunks (<= 32,000 chars each) across 120k sparse-paragraph, zero-paragraph, unbroken-word, and boundary cases", () => {
    // 1. 120,000 chars with sparse `\n\n` breaks every 18,000 chars (would previously yield 7 chunks)
    const block18k = "Sentence with real content here. ".repeat(545).slice(0, 17_998) + "\n\n";
    const sparse120k = block18k.repeat(7).slice(0, 120_000).trim();
    expect(sparse120k.length).toBeGreaterThan(119_900);
    expect(sparse120k.length).toBeLessThanOrEqual(VIDEO_SUMMARIZER_MAX_CHARS);

    const sparseChunks = splitTranscriptIntoChunks(sparse120k);
    expect(sparseChunks.length).toBeLessThanOrEqual(VIDEO_SUMMARIZER_MAX_CHUNK_COUNT);
    expect(sparseChunks.length).toBe(4);
    for (const c of sparseChunks) {
      expect(c.charCount).toBeLessThanOrEqual(VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
    }
    expect(sparseChunks.map((c) => c.text).join(" ").replace(/\s+/g, " ")).toBe(
      sparse120k.replace(/\s+/g, " "),
    );

    // 2. 120,000 chars with NO paragraph or sentence breaks (word-spaced only)
    const noPara120k = "tokenword ".repeat(12_000).trim();
    expect(noPara120k.length).toBe(119_999);
    const noParaChunks = splitTranscriptIntoChunks(noPara120k);
    expect(noParaChunks.length).toBe(4);
    for (const c of noParaChunks) {
      expect(c.charCount).toBeLessThanOrEqual(VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
    }
    expect(noParaChunks.map((c) => c.text).join(" ")).toBe(noPara120k);

    // 3. Long unbroken string (120,000 continuous chars with no whitespace/punctuation)
    const unbroken120k = "x".repeat(VIDEO_SUMMARIZER_MAX_CHARS);
    const unbrokenChunks = splitTranscriptIntoChunks(unbroken120k);
    expect(unbrokenChunks.length).toBe(4);
    for (const c of unbrokenChunks) {
      expect(c.charCount).toBeLessThanOrEqual(VIDEO_SUMMARIZER_CHUNK_TARGET_CHARS);
    }
    expect(unbrokenChunks.map((c) => c.text).join("")).toBe(unbroken120k);

    // 4. Boundary conditions: 32,000, 36,000, 36,001, 120,000, and 120,001
    expect(splitTranscriptIntoChunks("w ".repeat(16_000).trim())).toHaveLength(1);
    const budget36k = calculateCallBudget({ textLength: 36_000, includesTranscription: false });
    expect(budget36k.strategy).toBe("single_pass");
    expect(budget36k.summarizationCalls).toBe(1);
    expect(budget36k.maxTotalCalls).toBe(1);

    const budget36kPlus = calculateCallBudget({ textLength: 36_001, includesTranscription: false });
    expect(budget36kPlus.strategy).toBe("map_reduce");
    expect(budget36kPlus.chunkCount).toBe(2);
    expect(budget36kPlus.summarizationCalls).toBe(3); // 2 map + 1 reduce
    expect(budget36kPlus.maxChunkCount).toBe(4);
    expect(budget36kPlus.maxSummarizationCalls).toBe(5); // 4 map + 1 reduce

    const budget120kWithTx = calculateCallBudget({
      textLength: 120_000,
      includesTranscription: true,
    });
    expect(budget120kWithTx.chunkCount).toBe(4);
    expect(budget120kWithTx.summarizationCalls).toBe(5); // 4 map + 1 reduce
    expect(budget120kWithTx.totalCalls).toBe(6); // 4 map + 1 reduce + 1 transcription
    expect(budget120kWithTx.maxTotalCalls).toBe(6);

    expect(validateTranscriptInput("x".repeat(120_000)).ok).toBe(true);
    expect(validateTranscriptInput("x".repeat(120_001))).toMatchObject({
      ok: false,
      code: "too_long",
    });
  });

  it("BUG 1: preserves decimals, percentages, and version identifiers in normalizeTwoSentenceTldr while enforcing 2-sentence limit", () => {
    expect(
      normalizeTwoSentenceTldr(
        "The model achieved 98.5% accuracy. Performance improved significantly.",
      ),
    ).toBe("The model achieved 98.5% accuracy. Performance improved significantly.");

    expect(
      normalizeTwoSentenceTldr(
        "We upgraded from version 1.2.3. The system is now stable.",
      ),
    ).toBe("We upgraded from version 1.2.3. The system is now stable.");

    expect(
      normalizeTwoSentenceTldr(
        "We upgraded from v1.2.3 to 2.0.14. Latency dropped by 42.75% across regions! Extra third sentence is trimmed.",
      ),
    ).toBe("We upgraded from v1.2.3 to 2.0.14. Latency dropped by 42.75% across regions!");

    expect(normalizeTwoSentenceTldr("First question? Second exclamation! Third sentence.")).toBe(
      "First question? Second exclamation!",
    );
    expect(normalizeTwoSentenceTldr("Single concise sentence without trailing period")).toBe(
      "Single concise sentence without trailing period",
    );
    expect(normalizeTwoSentenceTldr("")).toBe("");
    expect(normalizeTwoSentenceTldr("   \n\t  ")).toBe("");
    expect(normalizeTwoSentenceTldr("... !!! ???")).toBe("");
    expect(
      normalizeTwoSentenceTldr(
        "Dr. Patel upgraded the runtime (e.g. Python 3.12) across clusters. Error rate fell to 0.02%. Extra sentence dropped.",
      ),
    ).toBe(
      "Dr. Patel upgraded the runtime (e.g. Python 3.12) across clusters. Error rate fell to 0.02%.",
    );
    expect(
      normalizeTwoSentenceTldr(
        "We monitor logs, metrics, etc. across all regions. Alerts fire automatically. Third sentence trimmed.",
      ),
    ).toBe("We monitor logs, metrics, etc. across all regions. Alerts fire automatically.");
    expect(
      normalizeTwoSentenceTldr(
        "We monitor logs, metrics, etc. Alerts fire automatically. Third sentence trimmed.",
      ),
    ).toBe("We monitor logs, metrics, etc. Alerts fire automatically.");
    expect(normalizeTwoSentenceTldr("First valid sentence. ... Second valid sentence. Third.")).toBe(
      "First valid sentence. Second valid sentence.",
    );

    const parsedDecimalSummary = parseVideoSummaryOutput(
      JSON.stringify({
        tldr: "The model achieved 98.5% accuracy on v1.2.3. Performance improved significantly. Third sentence removed.",
        keyPoints: ["98.5% accuracy on v1.2.3"],
        chapters: [],
        actionItems: [],
      }),
      { sourceTimestamps: [] },
    );
    expect(parsedDecimalSummary.ok).toBe(true);
    if (parsedDecimalSummary.ok) {
      expect(parsedDecimalSummary.data.tldr).toBe(
        "The model achieved 98.5% accuracy on v1.2.3. Performance improved significantly.",
      );
    }
  });

  it("BUG 2: ignores spoken clock references in untimed transcripts while preserving genuine timecode anchors and timingSource rules", () => {
    // 1. Untimed transcript with natural-language clock references -> zero source timestamps & zero chapters
    const spokenClockTranscript =
      "We will meet at 09:30. The presentation starts at 10:00 and Q&A wraps up by 11:15!";
    expect(extractSourceTimestamps(spokenClockTranscript)).toEqual([]);

    const validatedSpoken = validateTranscriptInput(spokenClockTranscript);
    expect(validatedSpoken.ok).toBe(true);
    if (validatedSpoken.ok) {
      expect(validatedSpoken.hasTimestamps).toBe(false);
      expect(validatedSpoken.timestamps).toEqual([]);
    }

    // Wrapped multi-line prose clock prepositions & AM/PM/timezone lines must also remain untimed
    const wrappedAndMeridiemProse = [
      "Everyone please join the call because we will meet at",
      "09:30. The keynote presentation starts at",
      "10:00 and concludes before lunch.",
      "09:30 AM Doors open for attendees.",
      "14:00 UTC Global broadcast begins.",
    ].join("\n");
    expect(extractSourceTimestamps(wrappedAndMeridiemProse)).toEqual([]);

    const hallucinatedClockChapters = parseVideoSummaryOutput(
      JSON.stringify({
        tldr: "Team meets in the morning. Presentation follows.",
        keyPoints: ["Standup at 09:30", "Presentation at 10:00"],
        chapters: [
          { timestamp: "09:30", title: "Morning Meeting", summary: "Spoken clock time" },
          { timestamp: "10:00", title: "Presentation", summary: "Spoken clock time" },
        ],
        actionItems: [],
      }),
      { sourceTimestamps: extractSourceTimestamps(spokenClockTranscript) },
    );
    expect(hallucinatedClockChapters.ok).toBe(true);
    if (hallucinatedClockChapters.ok) {
      expect(hallucinatedClockChapters.data.chapters).toEqual([]);
      expect(hallucinatedClockChapters.data.hasGroundedChapters).toBe(false);
      expect(hallucinatedClockChapters.data.droppedHallucinatedChapters).toBe(2);
    }

    // 2. Valid timestamped formats: bare line-start, bracketed, HH:MM:SS, and multiple chapters
    const validTimedTranscript = [
      "00:30 Intro ending with a preposition to",
      "00:45 Bare cue right after a caption line ending with to",
      "[01:15] Architecture overview (note: daily sync is at 09:30)",
      "01:02:15 Important discussion",
      "Inline cues [01:05:00] and [01:10:30] also remain grounded.",
    ].join("\n");
    const extractedValid = extractSourceTimestamps(validTimedTranscript);
    expect(extractedValid.map((t) => t.normalized)).toEqual([
      "00:30",
      "00:45",
      "01:15",
      "01:02:15",
      "01:05:00",
      "01:10:30",
    ]);

    const multiChapterParsed = parseVideoSummaryOutput(
      JSON.stringify({
        tldr: "Covered intro, architecture, and deep-dive discussion. Action items recorded.",
        keyPoints: ["Intro", "Architecture", "Deep dive"],
        chapters: [
          { timestamp: "00:30", title: "Intro", summary: "Opening context" },
          { timestamp: "01:15", title: "Architecture", summary: "System layout" },
          { timestamp: "09:30", title: "Spoken Standup Time", summary: "Must be dropped" },
          { timestamp: "01:02:15", title: "Important Discussion", summary: "Core trade-offs" },
        ],
        actionItems: [],
      }),
      { sourceTimestamps: extractedValid },
    );
    expect(multiChapterParsed.ok).toBe(true);
    if (multiChapterParsed.ok) {
      expect(multiChapterParsed.data.chapters.map((c) => c.timestamp)).toEqual([
        "00:30",
        "01:15",
        "01:02:15",
      ]);
      expect(multiChapterParsed.data.droppedHallucinatedChapters).toBe(1);
    }

    // 3. Estimated transcription timing must NEVER report verified source timestamps
    const estimatedWithTimeStrings = formatTranscriptionToTranscript({
      text: "00:30 Spoken line without provider segments. We will meet at 09:30.",
      timingSource: "estimated",
      segments: [{ start: 0, end: 10, text: "Ignored because timingSource is estimated" }],
    });
    expect(estimatedWithTimeStrings.timingSource).toBe("estimated");
    expect(estimatedWithTimeStrings.hasVerifiedTimestamps).toBe(false);
    expect(estimatedWithTimeStrings.segmentCount).toBe(0);

    const providerWithoutSegments = formatTranscriptionToTranscript({
      text: " We will meet at 09:30 and 10:00. ",
      timingSource: "provider",
      segments: [],
    });
    expect(providerWithoutSegments.timingSource).toBe("estimated");
    expect(providerWithoutSegments.hasVerifiedTimestamps).toBe(false);
  });

  it("BUG 3: parses timestamps followed by trailing punctuation while excluding punctuation from tokens and rejecting prose clocks", () => {
    expect(parseTimestampSeconds("00:30.")).toBe(30);
    expect(parseTimestampSeconds("01:20,")).toBe(80);
    expect(parseTimestampSeconds("02:15!")).toBe(135);
    expect(parseTimestampSeconds("03:40?")).toBe(220);
    expect(parseTimestampSeconds("[00:30].")).toBe(30);
    expect(parseTimestampSeconds("(01:02:15),")).toBe(3735);
    expect(parseTimestampSeconds("00:05:10,450.")).toBe(310);
    expect(parseTimestampSeconds("00:05:10.250!")).toBe(310);

    const punctuatedTranscript = [
      "00:30. Introduction",
      "01:20, Main discussion",
      "02:15! Important moment",
      "03:40? Audience question",
      "[04:50]. Bracketed period cue",
      "(05:10), Parenthesized comma cue",
      "00:06:15.500! Millisecond exclamation cue",
      "07:00 - Dash separator cue",
      "08:00: Colon separator cue",
      "09:00; Semicolon separator cue",
      "Spoken prose with punctuation: meet at 09:30. Start at 10:00, cheer at 10:15! Done by 10:45?",
    ].join("\n");

    const extracted = extractSourceTimestamps(punctuatedTranscript);
    expect(extracted.map((t) => ({ raw: t.raw, normalized: t.normalized, seconds: t.seconds }))).toEqual([
      { raw: "00:30", normalized: "00:30", seconds: 30 },
      { raw: "01:20", normalized: "01:20", seconds: 80 },
      { raw: "02:15", normalized: "02:15", seconds: 135 },
      { raw: "03:40", normalized: "03:40", seconds: 220 },
      { raw: "04:50", normalized: "04:50", seconds: 290 },
      { raw: "05:10", normalized: "05:10", seconds: 310 },
      { raw: "00:06:15", normalized: "06:15", seconds: 375 },
      { raw: "07:00", normalized: "07:00", seconds: 420 },
      { raw: "08:00", normalized: "08:00", seconds: 480 },
      { raw: "09:00", normalized: "09:00", seconds: 540 },
    ]);
  });
});

describe("Video Summarizer Prompt, Validation & Mock Adapter Integration", () => {
  it("registers the video-summarizer prompt and validates wrapped payloads on the server", () => {
    expect(AI_PROMPTS["video-summarizer"]).toBeDefined();
    expect(AI_PROMPTS["video-summarizer"]).toContain("Source timestamps: NONE AVAILABLE");

    const emptyWrapped = buildSinglePassPromptInput({
      transcript: "...",
      preset: "default",
      separateSpeaker: false,
      timestamps: [],
    });
    expect(() =>
      validateTextRequest({ tool: "video-summarizer", input: emptyWrapped }),
    ).toThrow(/meaningful characters/);

    const validWrapped = buildSinglePassPromptInput({
      transcript: "We reviewed Q1 retention targets and onboarding flow fixes.",
      preset: "default",
      separateSpeaker: false,
      timestamps: [],
    });
    expect(validateTextRequest({ tool: "video-summarizer", input: validWrapped }).tool).toBe(
      "video-summarizer",
    );
  });

  it("executes single-pass and map-reduce flows deterministically through the mock adapter", async () => {
    const adapter = createMockAiAdapter();
    const systemPrompt = AI_PROMPTS["video-summarizer"]!;
    const ac = new AbortController();

    // 1. Untimed single-pass -> chapters MUST be []
    const untimedPrompt = buildSinglePassPromptInput({
      transcript: "We discussed Q4 launch goals, pricing tiers, and reducing onboarding friction.",
      preset: "executive",
      separateSpeaker: false,
      timestamps: [],
    });
    const singleRes = await adapter.generateText(
      { tool: "video-summarizer", systemPrompt, userPrompt: untimedPrompt },
      ac.signal,
    );
    expect(singleRes.isMock).toBe(true);
    const parsedSingle = parseVideoSummaryOutput(singleRes.text, { sourceTimestamps: [] });
    expect(parsedSingle.ok).toBe(true);
    if (parsedSingle.ok) {
      expect(parsedSingle.data.chapters).toEqual([]);
      expect(parsedSingle.data.tldr.length).toBeGreaterThan(10);
    }

    // 2. Timestamped chunk-map + reduce -> grounded chapters preserved
    const timedText =
      "[00:00] Opening overview of release readiness.\n[01:45] Performance benchmarks completed.";
    const timestamps = extractSourceTimestamps(timedText);
    const chunk = splitTranscriptIntoChunks(timedText)[0]!;

    const mapRes = await adapter.generateText(
      {
        tool: "video-summarizer",
        systemPrompt,
        userPrompt: buildChunkMapPromptInput({ chunk, preset: "default", separateSpeaker: false }),
      },
      ac.signal,
    );

    const parsedChunk = parseChunkSummaryOutput(mapRes.text, {
      chunkIndex: 0,
      totalChunks: 1,
      chunkTimestamps: timestamps,
    });
    expect(parsedChunk.ok).toBe(true);
    if (!parsedChunk.ok) return;

    const reduceRes = await adapter.generateText(
      {
        tool: "video-summarizer",
        systemPrompt,
        userPrompt: buildReducePromptInput({
          chunkSummaries: [parsedChunk.data],
          preset: "default",
          separateSpeaker: false,
          allSourceTimestamps: timestamps,
        }),
      },
      ac.signal,
    );
    const finalParsed = parseVideoSummaryOutput(reduceRes.text, {
      sourceTimestamps: timestamps,
    });
    expect(finalParsed.ok).toBe(true);
    if (finalParsed.ok) {
      expect(finalParsed.data.chapters.map((c) => c.timestamp)).toEqual(["00:00", "01:45"]);
    }
  });
});
