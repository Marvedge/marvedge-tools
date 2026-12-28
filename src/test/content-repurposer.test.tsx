import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ContentRepurposer } from "@/components/tools/ContentRepurposer";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiGatewayResult } from "@/lib/ai/types";
import { validateTextRequest } from "@/lib/ai/validation";
import {
  PLATFORM_LIMITS,
  REPURPOSER_MAX_SOURCE_CHARS,
  REPURPOSER_MIN_SOURCE_CHARS,
  countXWeightedChars,
  parseAndValidateNewsletter,
  parseAndValidateXThread,
  parseRepurposedSections,
  parseRepurposedText,
  validateInstagramCaption,
  validateLinkedInPost,
  validateRepurposedChannels,
  validateRepurposerSource,
} from "@/lib/ai/repurposer";

const mockCheckAiStatus = vi.fn<() => Promise<GatewayStatus>>();
const mockRunAiTool = vi.fn<
  (arg: {
    data: { tool: string; input: string; botToken?: string; honeypot?: string };
  }) => Promise<AiGatewayResult<{ text: string }>>
>();

const mockRunVideoClipsScan = vi.fn();

vi.mock("@/lib/ai.functions", () => ({
  checkAiStatus: () => mockCheckAiStatus(),
  runAiTool: (arg: {
    data: { tool: string; input: string; botToken?: string; honeypot?: string };
  }) => mockRunAiTool(arg),
  runVideoClipsScan: (arg: unknown) => mockRunVideoClipsScan(arg),
  runTranscribe: vi.fn(),
  runSpeech: vi.fn(),
}));

const DEFAULT_STATUS: GatewayStatus = {
  configured: true,
  mode: "live",
  provider: "openai",
  previewMode: false,
  botProtectionRequired: false,
  limits: {
    maxTextChars: 40_000,
    maxAudioBytes: 24 * 1024 * 1024,
    maxSpeechChars: 4_000,
    dailySpendCapUsd: 5,
  },
};

const VALID_FOUR_CHANNEL_OUTPUT = `### LinkedIn Post
Most teams treat product recordings as one-off files instead of compounding distribution assets.

Here is the 3-step repurposing loop:
• Pull the clearest customer question
• Share a concise feed native insight
• Send a focused weekly digest

What channel drives your best replies?

### X / Twitter Thread
1/ One product recording should feed an entire week of distribution—not gather dust in Drive.
2/ Extract the 2-minute answer that resolves your buyers' biggest onboarding blocker.
3/ Turn that single insight into a scannable post for LinkedIn feeds.
4/ Pair a concise demo frame with 5 targeted hashtags for visual discovery.
5/ Wrap up with a sub-90-char preview and tight newsletter summary.

### Instagram Caption
One recording can power a full week of distribution without hiring extra editors.

#saas #contentmarketing #founderlife #buildinpublic #productled

### Newsletter Draft
Subject: Turn 1 product video into 4 channels
Preview: A repeatable workflow for multiplying reach from one recording.

Hi everyone,

Instead of recording from scratch every day, reuse your sharpest walkthrough clips across LinkedIn, X, Instagram, and email this week.

Best,
Editorial Team`;

function makeAiSuccess(
  text: string,
  isMock = false,
): AiGatewayResult<{ text: string }> {
  return {
    ok: true,
    data: { text },
    meta: {
      requestId: "req-repurpose-1",
      provider: isMock ? "mock" : "openai",
      model: isMock ? "marvedge-mock-v1" : "gpt-4o-mini",
      operation: "text",
      isMock,
      usage: { inputTokens: 120, outputTokens: 280, usageSource: isMock ? "mock" : "provider_reported" },
      cost: {
        estimatedCostMicrousd: isMock ? 0 : 180,
        costStatus: isMock ? "zero_mock" : "actual_usage_priced",
        reservationMicrousd: 400,
      },
    },
  };
}

async function flushUi(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setTextareaValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Content Repurposer Platform Limits & Validators", () => {
  describe("Source input validation (20..39,500 chars)", () => {
    it("enforces exact lower and upper boundaries without silent truncation", () => {
      expect(validateRepurposerSource("").ok).toBe(false);
      expect(validateRepurposerSource("a".repeat(REPURPOSER_MIN_SOURCE_CHARS - 1)).ok).toBe(false);

      const minOk = validateRepurposerSource("a".repeat(REPURPOSER_MIN_SOURCE_CHARS));
      expect(minOk.ok).toBe(true);

      const maxMinusOne = validateRepurposerSource("a".repeat(REPURPOSER_MAX_SOURCE_CHARS - 1));
      expect(maxMinusOne.ok).toBe(true);

      const exactMax = validateRepurposerSource("a".repeat(REPURPOSER_MAX_SOURCE_CHARS));
      expect(exactMax.ok).toBe(true);

      const overMax = validateRepurposerSource("a".repeat(REPURPOSER_MAX_SOURCE_CHARS + 1));
      expect(overMax.ok).toBe(false);
      if (!overMax.ok) {
        expect(overMax.error).toContain("39,500-character limit");
      }
    });

    it("enforces matching server-side validation for content-repurposer without breaking other tools", () => {
      expect(() =>
        validateTextRequest({
          tool: "content-repurposer",
          input: "Desired Voice/Tone: Casual\nSource Content to Repurpose:\nShort text",
        }),
      ).toThrow(/at least 20 meaningful characters/i);

      expect(() =>
        validateTextRequest({
          tool: "content-repurposer",
          input: `Desired Voice/Tone: Casual\nSource Content to Repurpose:\n${"b".repeat(REPURPOSER_MAX_SOURCE_CHARS + 1)}`,
        }),
      ).toThrow(/exceeds 39,500 characters|exceeds 40,000 characters/i);

      // 10,000 chars should pass server validation untouched
      const tenK = validateTextRequest({
        tool: "content-repurposer",
        input: `Desired Voice/Tone: Casual\nSource Content to Repurpose:\n${"c".repeat(10_000)}`,
      });
      expect(tenK.input.length).toBeGreaterThan(10_000);
    });
  });

  describe("LinkedIn post length validation", () => {
    it("checks exact boundaries (2999, 3000, 3001) and empty output", () => {
      const limit = PLATFORM_LIMITS.linkedin.maxChars;
      expect(limit).toBe(3000);

      expect(validateLinkedInPost("").valid).toBe(false);
      expect(validateLinkedInPost("x".repeat(limit - 1)).valid).toBe(true);

      const exact = validateLinkedInPost("x".repeat(limit));
      expect(exact.valid).toBe(true);
      expect(exact.remaining).toBe(0);

      const over = validateLinkedInPost("x".repeat(limit + 1));
      expect(over.valid).toBe(false);
      expect(over.remaining).toBe(-1);
      expect(over.errors[0]).toContain("exceeds the 3,000-character limit by 1 character");
    });
  });

  describe("X / Twitter 5-part thread parsing, t.co URL weighting, and validation", () => {
    it("validates a 5-tweet thread independently even when combined length exceeds 280 chars", () => {
      const tweetBody = "y".repeat(230); // 5 * ~233 = 1,165 chars combined (> 280 total), each <= 280
      const thread = [
        `1/ ${tweetBody}`,
        `2/ ${tweetBody}`,
        `3/ ${tweetBody}`,
        `4/ ${tweetBody}`,
        `5/ ${tweetBody}`,
      ].join("\n");

      const res = parseAndValidateXThread(thread);
      expect(res.valid).toBe(true);
      expect(res.tweetCount).toBe(5);
      expect(res.tweets.every((t) => t.valid && t.weightedLength <= 280)).toBe(true);
    });

    it("enforces exact X tweet boundaries (279, 280, 281)", () => {
      const makeThread = (fifthLen: number) => {
        const prefix = "5/ ";
        const body = "a".repeat(fifthLen - prefix.length);
        return ["1/ Hook", "2/ Step one", "3/ Step two", "4/ Step three", `${prefix}${body}`].join("\n");
      };

      const under = parseAndValidateXThread(makeThread(279));
      expect(under.valid).toBe(true);
      expect(under.tweets[4]?.weightedLength).toBe(279);

      const exact = parseAndValidateXThread(makeThread(280));
      expect(exact.valid).toBe(true);
      expect(exact.tweets[4]?.weightedLength).toBe(280);

      const over = parseAndValidateXThread(makeThread(281));
      expect(over.valid).toBe(false);
      expect(over.tweets[4]?.valid).toBe(false);
      expect(over.tweets[4]?.weightedLength).toBe(281);
      expect(over.errors.some((e) => e.includes("Tweet 5 exceeds 280"))).toBe(true);
    });

    it("counts short and long URLs as 23 characters via X t.co rules and weights emojis as 2", () => {
      const shortUrlWeight = countXWeightedChars("Check https://x.com"); // "Check " (6) + 23 = 29
      expect(shortUrlWeight.urlCount).toBe(1);
      expect(shortUrlWeight.weightedLength).toBe(29);

      const longUrl =
        "https://example.com/articles/super-long-guide-slug?utm_source=newsletter&utm_medium=social&ref=2026";
      const longUrlWeight = countXWeightedChars(`Read ${longUrl}.`); // "Read " (5) + 23 + "." (1) = 29
      expect(longUrlWeight.urlCount).toBe(1);
      expect(longUrlWeight.rawLength).toBeGreaterThan(95);
      expect(longUrlWeight.weightedLength).toBe(29);

      // A tweet whose raw string is > 310 chars remains valid when long URL shrinks to 23
      const threadWithLongUrl = [
        `1/ ${"a".repeat(245)} ${longUrl}`, // 3 + 245 + 1 + 23 = 272 <= 280
        "2/ Second point",
        "3/ Third point",
        "4/ Fourth point",
        "5/ Final CTA 🚀",
      ].join("\n");
      const validated = parseAndValidateXThread(threadWithLongUrl);
      expect(validated.valid).toBe(true);
      expect(validated.tweets[0]?.weightedLength).toBe(272);
      expect(validated.tweets[0]?.urlCount).toBe(1);
      // "5/ Final CTA " (13) + "🚀" (2) = 15 weighted chars
      expect(validated.tweets[4]?.weightedLength).toBe(15);
    });

    it("detects empty tweets, malformed numbering, missing tweets, and extra tweets", () => {
      // Empty tweet (#2 blank)
      const withEmpty = parseAndValidateXThread("1/ First\n2/\n3/ Third\n4/ Fourth\n5/ Fifth");
      expect(withEmpty.valid).toBe(false);
      expect(withEmpty.tweets[1]?.valid).toBe(false);
      expect(withEmpty.errors.some((e) => e.includes("Tweet 2 is empty"))).toBe(true);

      // Malformed / gapped numbering (1/, 3/, 4/, 5/, 6/)
      const gapped = parseAndValidateXThread("1/ One\n3/ Three\n4/ Four\n5/ Five\n6/ Six");
      expect(gapped.valid).toBe(false);
      expect(gapped.malformedNumbering).toBe(true);

      // Duplicate tweet numbers
      const duplicated = parseAndValidateXThread("1/ One\n1/ Duplicate\n3/ Three\n4/ Four\n5/ Five");
      expect(duplicated.valid).toBe(false);
      expect(duplicated.malformedNumbering).toBe(true);

      // Missing tweets (only 3 tweets)
      const tooFew = parseAndValidateXThread("1/ One\n2/ Two\n3/ Three");
      expect(tooFew.valid).toBe(false);
      expect(tooFew.tweetCount).toBe(3);
      expect(tooFew.errors.some((e) => e.includes("Expected 5 tweets"))).toBe(true);

      // Extra tweets (6 tweets)
      const tooMany = parseAndValidateXThread("1/ One\n2/ Two\n3/ Three\n4/ Four\n5/ Five\n6/ Extra");
      expect(tooMany.valid).toBe(false);
      expect(tooMany.tweetCount).toBe(6);
      expect(tooMany.errors.some((e) => e.includes("1 extra"))).toBe(true);
    });
  });

  describe("Instagram / Short caption validation", () => {
    it("validates caption + hashtags cleanly at exact boundaries (2199, 2200, 2201)", () => {
      const limit = PLATFORM_LIMITS.instagram.maxChars;
      expect(limit).toBe(2200);

      const withHashtags = validateInstagramCaption("Great launch tip!\n\n#saas #marketing #growth");
      expect(withHashtags.valid).toBe(true);
      expect(withHashtags.hashtagCount).toBe(3);

      const tags = " #saas #growth";
      expect(validateInstagramCaption("x".repeat(limit - 1 - tags.length) + tags).valid).toBe(true);

      const exact = validateInstagramCaption("x".repeat(limit - tags.length) + tags);
      expect(exact.valid).toBe(true);
      expect(exact.characterCount).toBe(2200);
      expect(exact.remaining).toBe(0);

      const over = validateInstagramCaption("x".repeat(limit + 1 - tags.length) + tags);
      expect(over.valid).toBe(false);
      expect(over.characterCount).toBe(2201);
      expect(over.errors[0]).toContain("exceeds the 2,200-character limit");
    });
  });

  describe("Newsletter Subject, Preview (<90), and Body validation", () => {
    it("checks exact preview boundaries (88, 89 valid; 90 invalid) and allows unbounded body", () => {
      const makeNewsletter = (previewLen: number, bodyLen = 120) =>
        `Subject: Weekly Release Digest\nPreview: ${"p".repeat(previewLen)}\n\n${"b".repeat(bodyLen)}`;

      const p88 = parseAndValidateNewsletter(makeNewsletter(88));
      expect(p88.valid).toBe(true);
      expect(p88.previewChars).toBe(88);

      const p89 = parseAndValidateNewsletter(makeNewsletter(89));
      expect(p89.valid).toBe(true);
      expect(p89.previewChars).toBe(89);

      const p90 = parseAndValidateNewsletter(makeNewsletter(90));
      expect(p90.valid).toBe(false);
      expect(p90.fieldValid.preview).toBe(false);
      expect(p90.errors.some((e) => e.includes("fewer than 90 characters"))).toBe(true);

      // No arbitrary body character limit
      const longBody = parseAndValidateNewsletter(makeNewsletter(45, 9_500));
      expect(longBody.valid).toBe(true);
      expect(longBody.bodyChars).toBe(9_500);
    });

    it("reports missing Subject, Preview, or Body individually", () => {
      const noSubject = parseAndValidateNewsletter("Preview: Short summary\n\nBody copy here.");
      expect(noSubject.valid).toBe(false);
      expect(noSubject.fieldValid.subject).toBe(false);
      expect(noSubject.fieldValid.preview).toBe(true);
      expect(noSubject.fieldValid.body).toBe(true);

      const noPreview = parseAndValidateNewsletter("Subject: Title here\n\nBody copy here.");
      expect(noPreview.valid).toBe(false);
      expect(noPreview.fieldValid.preview).toBe(false);

      const noBody = parseAndValidateNewsletter("Subject: Title here\nPreview: Short preview");
      expect(noBody.valid).toBe(false);
      expect(noBody.fieldValid.body).toBe(false);
    });
  });

  describe("Parser resilience for headings, missing, duplicate, empty, and malformed outputs", () => {
    it("parses all 4 sections including fenced markdown and alternate headings", () => {
      const fenced = `\`\`\`markdown
## 1. LinkedIn Feed Post
Insightful LinkedIn post body.

**Twitter / X Thread:**
1/ Hook
2/ Two
3/ Three
4/ Four
5/ Five

### Short Caption
Punchy caption #growth

### Email Newsletter Issue
Subject: Ship weekly
Preview: Quick digest for builders

Body paragraph.
\`\`\``;
      const parsed = parseRepurposedSections(fenced);
      expect(parsed.hasStructuredHeaders).toBe(true);
      expect(parsed.missingSections).toEqual([]);
      expect(parsed.emptySections).toEqual([]);
      expect(parsed.duplicateSections).toEqual([]);
      expect(parsed.channels.linkedin).toBe("Insightful LinkedIn post body.");
      expect(parsed.channels.twitter).toContain("1/ Hook");
      expect(parsed.channels.instagram).toBe("Punchy caption #growth");
      expect(parsed.channels.newsletter).toContain("Subject: Ship weekly");
    });

    it("detects missing, duplicate, and empty sections without discarding valid channels", () => {
      const partial = `### LinkedIn Post
Valid LinkedIn content.

### LinkedIn Post
Duplicate LinkedIn content.

### Instagram Caption

### Newsletter Draft
Subject: Digest
Preview: Quick note

Hello readers.`;
      const parsed = parseRepurposedSections(partial);
      expect(parsed.missingSections).toEqual(["twitter"]);
      expect(parsed.duplicateSections).toEqual(["linkedin"]);
      expect(parsed.emptySections).toEqual(["instagram"]);
      expect(parsed.channels.linkedin).toBe("Valid LinkedIn content.");
      expect(parsed.channels.newsletter).toContain("Hello readers.");

      const checked = validateRepurposedChannels(parsed.channels);
      expect(checked.linkedin.valid).toBe(true);
      expect(checked.newsletter.valid).toBe(true);
      expect(checked.twitter.valid).toBe(false);
      expect(checked.instagram.valid).toBe(false);
    });

    it("rejects plain unstructured output in strict parser while keeping legacy helper compatible", () => {
      const unstructured = "Here is a plain paragraph without any platform headings.";
      const strict = parseRepurposedSections(unstructured);
      expect(strict.hasStructuredHeaders).toBe(false);
      expect(strict.channels.linkedin).toBe("");
      expect(strict.missingSections).toEqual(["linkedin", "twitter", "instagram", "newsletter"]);

      // Legacy helper preserved for backward compatibility
      expect(parseRepurposedText(unstructured).linkedin).toBe(unstructured);
      expect(parseRepurposedText(unstructured, { fallbackToLinkedin: false }).linkedin).toBe("");
    });
  });
});

describe("ContentRepurposer UI Integration Flows (Mocked Gateway)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mockCheckAiStatus.mockResolvedValue(DEFAULT_STATUS);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  async function renderTool() {
    await act(async () => {
      root.render(<ContentRepurposer />);
    });
    await flushUi(15);
  }

  function clickButtonByText(text: string) {
    const btn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(text),
    );
    expect(btn).toBeTruthy();
    btn!.click();
    return btn!;
  }

  it("renders all 4 validated channels, live counters, per-tweet cards, and copy/download actions", async () => {
    mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
    await renderTool();

    const loadBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Load Example Draft"),
    )!;
    await act(async () => {
      loadBtn.click();
    });

    const sourceInput = container.querySelector(
      'textarea[aria-label="Paste Article, Transcript, or Draft"]',
    ) as HTMLTextAreaElement;
    expect(sourceInput.value.length).toBeGreaterThan(100);
    expect(container.querySelector('[data-testid="source-char-counter"]')?.textContent).toContain(
      "39,500 chars",
    );

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const clickAnchorSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:repurpose-test");
    const revokeObjectUrlSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="linkedin-char-count"]')?.textContent).toContain(
      "/ 3,000 chars",
    );

    // Copy & Download LinkedIn output
    await act(async () => {
      clickButtonByText("Copy");
      clickButtonByText("Download");
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("3-step repurposing loop"));
    expect(clickAnchorSpy).toHaveBeenCalledTimes(1);

    // Switch to X / Twitter Thread tab and verify 5 tweet cards
    await act(async () => {
      clickButtonByText("X / Twitter Thread");
    });
    expect(container.querySelector('[data-testid="x-thread-summary"]')?.textContent).toContain(
      "5 / 5 tweets",
    );
    expect(container.querySelectorAll('[data-testid="x-tweet-card"]')).toHaveLength(5);

    // Switch to Instagram Caption tab
    await act(async () => {
      clickButtonByText("Instagram Caption");
    });
    expect(container.querySelector('[data-testid="instagram-char-count"]')?.textContent).toContain(
      "5 hashtags",
    );

    // Switch to Newsletter Draft tab
    await act(async () => {
      clickButtonByText("Newsletter Draft");
    });
    const nlStats = container.querySelector('[data-testid="newsletter-field-counts"]')?.textContent;
    expect(nlStats).toContain("Subject");
    expect(nlStats).toContain("Preview");
    expect(nlStats).toContain("Body");

    clickAnchorSpy.mockRestore();
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
  });

  it("prevents silent truncation on 10,000+ char drafts and blocks >39,500 chars explicitly", async () => {
    mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
    await renderTool();

    const sourceInput = container.querySelector(
      'textarea[aria-label="Paste Article, Transcript, or Draft"]',
    ) as HTMLTextAreaElement;

    const tenKSource = "Word ".repeat(2_000).trim(); // 9,999 chars (> 5,000, < 39,500)
    await act(async () => {
      setTextareaValue(sourceInput, tenKSource);
    });

    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    const sentPayload = mockRunAiTool.mock.calls[0]![0].data.input;
    expect(sentPayload.length).toBeGreaterThan(9_999);

    // Over 39,500 chars shows explicit error and does not call gateway
    const tooLongSource = "z".repeat(REPURPOSER_MAX_SOURCE_CHARS + 5);
    await act(async () => {
      setTextareaValue(sourceInput, tooLongSource);
    });
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(10);

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("39,500-character limit");
  });

  it("rejects unstructured AI responses, clears stale results on failure, and surfaces partial issues", async () => {
    // 1. Successful initial generation
    mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
    await renderTool();

    const sourceInput = container.querySelector(
      'textarea[aria-label="Paste Article, Transcript, or Draft"]',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(sourceInput, "A valid initial draft with plenty of concrete details to repurpose.");
    });
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);
    expect(container.textContent).toContain("3-step repurposing loop");

    // 2. Subsequent gateway rate-limit error clears stale output and displays Retry-After message
    mockRunAiTool.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "rate_limited",
        message: "Rate limit exceeded.",
        status: 429,
        retryAfter: 18,
        requestId: "req-429",
      },
    });
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);

    expect(container.textContent).toContain("Rate limit exceeded. (Retry in 18s)");
    expect(container.textContent).not.toContain("3-step repurposing loop");
    expect(container.textContent).toContain("Ready to repurpose");

    // 3. Unstructured plain text does NOT dump into LinkedIn field
    mockRunAiTool.mockResolvedValueOnce(makeAiSuccess("Just a plain response with no channel headers."));
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "did not contain recognizable LinkedIn",
    );
    expect(container.textContent).not.toContain("Just a plain response with no channel headers.");

    // 4. Partial output preserves valid sections and reports missing Instagram explicitly
    const partialOutput = `### LinkedIn Post
Preserved LinkedIn post.

### X / Twitter Thread
1/ One
2/ Two
3/ Three
4/ Four
5/ Five

### Newsletter Draft
Subject: Weekly Note
Preview: Short preview line

Newsletter body copy.`;
    mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(partialOutput));
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    await flushUi(20);

    expect(container.textContent).toContain("Preserved LinkedIn post.");
    expect(container.textContent).toContain("Missing Instagram Caption section");
    expect(container.textContent).not.toContain("Repurposed into 4 channels!");
  });

  it("displays loading state during generation and live-validates channel edits", async () => {
    let resolveCall!: (val: AiGatewayResult<{ text: string }>) => void;
    mockRunAiTool.mockReturnValueOnce(
      new Promise((res) => {
        resolveCall = res;
      }),
    );

    await renderTool();
    const sourceInput = container.querySelector(
      'textarea[aria-label="Paste Article, Transcript, or Draft"]',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(sourceInput, "A clear software release note explaining how teams save time weekly.");
    });

    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Repurpose Content"),
    )!;
    await act(async () => {
      submitBtn.click();
    });
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.textContent).toContain("Repurposing across channels");

    await act(async () => {
      resolveCall(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
    });
    await flushUi(20);
    expect(submitBtn.disabled).toBe(false);

    // Editing LinkedIn output past 3,000 chars updates live counter & shows accessible error without truncating
    const outputArea = container.querySelector(
      'textarea[aria-label="LinkedIn Post output"]',
    ) as HTMLTextAreaElement;
    const overLimitPost = "a".repeat(3005);
    await act(async () => {
      setTextareaValue(outputArea, overLimitPost);
    });
    expect(outputArea.value.length).toBe(3005);
    expect(container.querySelector('[data-testid="linkedin-char-count"]')?.textContent).toContain(
      "3,005 / 3,000 chars",
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "exceeds the 3,000-character limit by 5 characters",
    );
  });

  it("refreshes Turnstile tokens after failure and success, skips reset on validation failure, and surfaces site-key mismatch", async () => {
    // 1. Site-key mismatch blocks submission before invoking runAiTool
    mockCheckAiStatus.mockResolvedValueOnce({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
    });
    await renderTool();

    const mismatchInput = container.querySelector(
      'textarea[aria-label="Paste Article, Transcript, or Draft"]',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(
        mismatchInput,
        "A valid source draft explaining multi-channel repurposing for verification testing.",
      );
    });
    await act(async () => {
      clickButtonByText("Repurpose Content");
    });
    expect(container.textContent).toContain("Human Verification Misconfigured");
    expect(container.textContent).toContain("no public Turnstile site key is configured");
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // Re-mount cleanly with valid Turnstile site key
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);

    let renderOpts: { callback: (tok: string) => void } | null = null;
    let issuedCount = 0;
    const resetSpy = vi.fn(() => {
      issuedCount += 1;
      renderOpts?.callback(`ts-rep-token-${issuedCount}`);
    });
    window.turnstile = {
      render: (_el, opts) => {
        renderOpts = opts;
        issuedCount = 1;
        opts.callback("ts-rep-token-1");
        return "widget-rep-1";
      },
      reset: resetSpy,
      remove: vi.fn(),
    };
    mockCheckAiStatus.mockResolvedValue({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
      turnstileSiteKey: "site-rep-test",
    });

    try {
      await renderTool();

      // 2. Client validation failure must NOT reset Turnstile token
      await act(async () => {
        clickButtonByText("Repurpose Content");
      });
      expect(resetSpy).not.toHaveBeenCalled();
      expect(mockRunAiTool).not.toHaveBeenCalled();

      const sourceInput = container.querySelector(
        'textarea[aria-label="Paste Article, Transcript, or Draft"]',
      ) as HTMLTextAreaElement;
      await act(async () => {
        setTextareaValue(
          sourceInput,
          "A clear software release note explaining how teams repurpose recordings across social channels.",
        );
      });

      // 3. Failure resets consumed token ts-rep-token-1 -> ts-rep-token-2
      mockRunAiTool.mockResolvedValueOnce({
        ok: false,
        error: {
          code: "bot_blocked",
          message: "Bot verification failed.",
          status: 403,
          requestId: "req-rep-err-1",
        },
      });
      await act(async () => {
        clickButtonByText("Repurpose Content");
      });
      await flushUi(20);
      expect(mockRunAiTool.mock.calls[0]?.[0]?.data.botToken).toBe("ts-rep-token-1");
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(resetSpy).toHaveBeenCalledWith("widget-rep-1");

      // 4. Retry succeeds with ts-rep-token-2 and rotates to ts-rep-token-3
      mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
      await act(async () => {
        clickButtonByText("Repurpose Content");
      });
      await flushUi(20);
      expect(mockRunAiTool.mock.calls[1]?.[0]?.data.botToken).toBe("ts-rep-token-2");
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("3-step repurposing loop");

      // 5. Consecutive submit uses ts-rep-token-3 instead of stale ts-rep-token-2
      mockRunAiTool.mockResolvedValueOnce(makeAiSuccess(VALID_FOUR_CHANNEL_OUTPUT));
      await act(async () => {
        clickButtonByText("Repurpose Content");
      });
      await flushUi(20);
      expect(mockRunAiTool.mock.calls[2]?.[0]?.data.botToken).toBe("ts-rep-token-3");
      expect(resetSpy).toHaveBeenCalledTimes(3);
    } finally {
      delete window.turnstile;
    }
  });

  it("Video Clips Studio processes https://www.youtube.com/shorts/qVMdwstXVHY without Micro-SaaS demo fallback and clears stale clips on failure", async () => {
    await renderTool();

    await act(async () => {
      clickButtonByText("Video Clips Studio");
    });

    const urlInput = container.querySelector('input[aria-label="Video URL"]') as HTMLInputElement;
    expect(urlInput).toBeTruthy();

    // Empty submission shows validation error and does not display Micro-SaaS demo clips
    await act(async () => {
      clickButtonByText("Scan for Clips");
    });
    expect(container.textContent).toContain("Please paste a YouTube, Vimeo, or Loom video URL");
    expect(container.textContent).not.toContain("Micro-SaaS Playbook");
    expect(mockRunVideoClipsScan).not.toHaveBeenCalled();

    // Submit the reported YouTube Shorts URL
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(urlInput, "https://www.youtube.com/shorts/qVMdwstXVHY");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
      urlInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    mockRunVideoClipsScan.mockResolvedValueOnce({
      ok: true,
      data: {
        source: {
          platform: "youtube",
          videoId: "qVMdwstXVHY",
          canonicalUrl: "https://www.youtube.com/shorts/qVMdwstXVHY",
          embedUrl: "https://www.youtube-nocookie.com/embed/qVMdwstXVHY",
          title: "How To Become An AI Engineer In 2026",
          authorName: "Erik Cupsa",
          durationSec: 56,
          hasTranscript: false,
          isShort: true,
        },
        clips: [
          {
            id: "clip-1",
            hookTitle: "AI Engineering Roadmap for 2026",
            viralityScore: 94,
            startSec: 0,
            endSec: 28,
            transcript: "Everything to learn and build for AI engineering in 2026.",
            captions: "AI ENGINEERING IN 2026 EXPLAINED IN 60 SECONDS",
            hashtags: ["#aiengineer", "#roadmap", "#ai"],
          },
        ],
      },
      meta: {
        requestId: "req-vc-1",
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        operation: "text",
        isMock: false,
        usage: { inputTokens: 100, outputTokens: 120, usageSource: "provider_reported" },
        cost: { estimatedCostMicrousd: 330, costStatus: "actual_usage_priced", reservationMicrousd: 500 },
      },
    });

    await act(async () => {
      clickButtonByText("Scan for Clips");
    });
    await flushUi(20);

    expect(mockRunVideoClipsScan).toHaveBeenCalledTimes(1);
    expect(mockRunVideoClipsScan.mock.calls[0]?.[0]?.data.url).toBe(
      "https://www.youtube.com/shorts/qVMdwstXVHY",
    );
    expect(container.textContent).toContain("How To Become An AI Engineer In 2026");
    expect(container.textContent).toContain("AI Engineering Roadmap for 2026");
    expect(container.textContent).not.toContain("Micro-SaaS");
    expect(container.innerHTML).not.toContain("/samples/clip.webm");

    const watchLink = container.querySelector(
      'a[href="https://www.youtube.com/watch?v=qVMdwstXVHY&t=0s"]',
    );
    expect(watchLink).toBeTruthy();

    // Reset to scan another video and fail: stale clips must NEVER reappear
    await act(async () => {
      clickButtonByText("Scan Another Video");
    });
    expect(container.textContent).not.toContain("How To Become An AI Engineer In 2026");

    const nextInput = container.querySelector('input[aria-label="Video URL"]') as HTMLInputElement;
    await act(async () => {
      setter.call(nextInput, "https://www.youtube.com/watch?v=aaaaaaaaaaa");
      nextInput.dispatchEvent(new Event("input", { bubbles: true }));
      nextInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    mockRunVideoClipsScan.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "validation_error",
        message: "YouTube video not found or invalid. Check the URL and try again.",
        status: 400,
        requestId: "req-vc-err",
      },
    });

    await act(async () => {
      clickButtonByText("Scan for Clips");
    });
    await flushUi(20);

    expect(container.textContent).toContain("YouTube video not found or invalid");
    expect(container.textContent).not.toContain("AI Engineering Roadmap for 2026");
    expect(container.textContent).not.toContain("Micro-SaaS");
  });
});
