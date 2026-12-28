import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { YoutubeTitleGenerator } from "@/components/tools/AiTools";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiGatewayResult } from "@/lib/ai/types";

const mockCheckAiStatus = vi.fn<() => Promise<GatewayStatus>>();
const mockRunAiTool = vi.fn<
  (arg: {
    data: { tool: string; input: string; botToken?: string; honeypot?: string };
  }) => Promise<AiGatewayResult<{ text: string }>>
>();

vi.mock("@/lib/ai.functions", () => ({
  checkAiStatus: () => mockCheckAiStatus(),
  runAiTool: (arg: {
    data: { tool: string; input: string; botToken?: string; honeypot?: string };
  }) => mockRunAiTool(arg),
  runTranscribe: vi.fn(),
  runSpeech: vi.fn(),
}));

const DEFAULT_STATUS: GatewayStatus = {
  configured: true,
  mode: "live",
  provider: "gemini",
  previewMode: false,
  botProtectionRequired: false,
  limits: {
    maxTextChars: 40_000,
    maxAudioBytes: 24 * 1024 * 1024,
    maxSpeechChars: 4_000,
    dailySpendCapUsd: 2,
  },
};

function makeSuccessResponse(
  text: string,
  isMock = false,
): AiGatewayResult<{ text: string }> {
  return {
    ok: true,
    data: { text },
    meta: {
      requestId: "req-test-1",
      provider: isMock ? "mock" : "gemini",
      model: isMock ? "marvedge-mock-v1" : "gemini-2.5-flash",
      operation: "text",
      isMock,
      usage: { inputTokens: 100, outputTokens: 200, usageSource: "provider_reported" },
      cost: {
        estimatedCostMicrousd: 150,
        costStatus: "actual_usage_priced",
        reservationMicrousd: 500,
      },
    },
  };
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, val: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("YoutubeTitleGenerator UI & Integration Flows", () => {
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

  async function renderComponent() {
    await act(async () => {
      root.render(<YoutubeTitleGenerator />);
    });
  }

  function getTopicTextarea(): HTMLTextAreaElement {
    const areas = container.querySelectorAll("textarea");
    return areas[0]!;
  }

  function getKeywordInput(): HTMLInputElement {
    return container.querySelector('input[type="text"]')!;
  }

  function getGenerateButton(): HTMLButtonElement {
    return Array.from(container.querySelectorAll("button")).find((btn) =>
      /Generate Titles & Description|Generating High-CTR Assets/.test(btn.textContent || ""),
    )!;
  }

  it("renders initial sample preview with 5 title options and description", async () => {
    await renderComponent();

    expect(container.textContent).toContain("5 High-CTR Title Options");
    expect(container.textContent).toContain("Example Preview");
    expect(container.textContent).toContain(
      "I Tested 5 Budget Mics for 1 Year (The Winner Surprised Me)",
    );
  });

  it("validates empty, too-short, punctuation-only, and oversized inputs without calling gateway", async () => {
    await renderComponent();

    // 1. Empty submit
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
      /Please enter a video topic or transcript/i,
    );
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // 2. Too short ("ab")
    await act(async () => {
      setNativeValue(getTopicTextarea(), "ab");
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/at least 3 characters/i);
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // 3. Punctuation-only ("???")
    await act(async () => {
      setNativeValue(getTopicTextarea(), "???");
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/meaningful/i);
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // 4. Oversized input (> 39,500 chars)
    await act(async () => {
      setNativeValue(getTopicTextarea(), "a".repeat(39_501));
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/too long/i);
    expect(mockRunAiTool).not.toHaveBeenCalled();

    // 5. Oversized keyword (> 120 chars)
    await act(async () => {
      setNativeValue(getTopicTextarea(), "Valid topic about Docker containers");
      setNativeValue(getKeywordInput(), "k".repeat(121));
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/keyword cannot exceed/i);
    expect(mockRunAiTool).not.toHaveBeenCalled();
  });

  it("handles topic submission with loading state and renders generated titles + description", async () => {
    let resolveCall!: (val: AiGatewayResult<{ text: string }>) => void;
    mockRunAiTool.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCall = resolve;
        }),
    );

    await renderComponent();

    await act(async () => {
      const shortsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Shorts (9:16)"),
      )!;
      shortsBtn.click();
      setNativeValue(getTopicTextarea(), "Building a fast Next.js SaaS dashboard in one weekend");
      setNativeValue(getKeywordInput(), "nextjs saas");
    });

    await act(async () => {
      getGenerateButton().click();
    });

    // Loading state active while promise is pending
    expect(getGenerateButton().disabled).toBe(true);
    expect(getGenerateButton().textContent).toContain("Generating High-CTR Assets");

    await act(async () => {
      resolveCall(
        makeSuccessResponse(`---TITLES---
1. I Built a Next.js SaaS in 48 Hours
2. Stop Overcomplicating Your SaaS Stack
3. How Next.js 16 Sped Up Our Dashboard
4. Next.js SaaS Weekend Build Breakdown
---DESCRIPTION---
See how we shipped a clean Next.js SaaS dashboard in 48 hours without extra bloat.

#nextjs #saas #webdev #indiehacker`),
      );
    });

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    const sentPayload = mockRunAiTool.mock.calls[0]![0].data;
    expect(sentPayload.tool).toBe("youtube-title-generator");
    expect(sentPayload.input).toContain("YouTube Shorts (9:16)");
    expect(sentPayload.input).toContain("Target Keyword: nextjs saas");

    // Updated UI displays 4 distinct titles and clears Example Preview badge
    expect(getGenerateButton().disabled).toBe(false);
    expect(container.textContent).toContain("4 High-CTR Title Options");
    expect(container.textContent).not.toContain("Example Preview");
    expect(container.textContent).toContain("I Built a Next.js SaaS in 48 Hours");
    expect(container.textContent).toContain(
      "See how we shipped a clean Next.js SaaS dashboard in 48 hours without extra bloat.",
    );
  });

  it("sends full transcripts (> 1,500 chars) without truncation", async () => {
    const longTranscript = Array.from(
      { length: 45 },
      (_, idx) =>
        `[${String(idx).padStart(2, "0")}:00] Speaker explains PostgreSQL indexing, query plans, and connection pooling in detail.`,
    ).join("\n");
    expect(longTranscript.length).toBeGreaterThan(4000);

    mockRunAiTool.mockResolvedValue(
      makeSuccessResponse(`---TITLES---
1. Why Your Postgres Queries Are Slow (Indexing Fixed It)
2. PostgreSQL Query Plans Explained in Plain English
3. Fix Connection Pooling Bottlenecks Fast
---DESCRIPTION---
Step-by-step walkthrough covering indexes, EXPLAIN ANALYZE, and pooling.

#postgresql #databases #backend #engineering`),
    );

    await renderComponent();

    await act(async () => {
      setNativeValue(getTopicTextarea(), longTranscript);
    });

    await act(async () => {
      getGenerateButton().click();
    });

    expect(mockRunAiTool).toHaveBeenCalledTimes(1);
    const sentInput = mockRunAiTool.mock.calls[0]![0].data.input;
    expect(sentInput).toContain("Input Type: Video Transcript");
    expect(sentInput).toContain(longTranscript);
    expect(container.textContent).toContain("3 High-CTR Title Options");
    expect(container.textContent).toContain(
      "Why Your Postgres Queries Are Slow (Indexing Fixed It)",
    );
  });

  it("surfaces gateway timeouts, rate limits, provider errors, and rejects incomplete model outputs", async () => {
    await renderComponent();

    await act(async () => {
      setNativeValue(getTopicTextarea(), "Complete React testing tutorial for beginners");
    });

    // 1. Timeout error envelope
    mockRunAiTool.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "timeout",
        message: "The Gemini AI request timed out before completion.",
        status: 504,
        requestId: "req-timeout",
      },
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("timed out");
    expect(getGenerateButton().disabled).toBe(false);

    // 2. Rate limit with retryAfter
    mockRunAiTool.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "rate_limited",
        message: "Too many AI requests.",
        status: 429,
        retryAfter: 25,
        requestId: "req-rl",
      },
    });
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Retry in 25s");

    // 3. Duplicate / partial output rejection
    mockRunAiTool.mockResolvedValueOnce(
      makeSuccessResponse(`---TITLES---
1. Repeated Title
2. Repeated Title
3. Repeated Title
4. Repeated Title
5. Repeated Title
---DESCRIPTION---
Long enough description that should still be rejected when titles are duplicates.`),
    );
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
      /incomplete or duplicate output/i,
    );

    // 4. Thrown network error
    mockRunAiTool.mockRejectedValueOnce(new Error("Network connection dropped"));
    await act(async () => {
      getGenerateButton().click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Network connection dropped",
    );
  });

  it("ignores stale responses when user clicks Load Example mid-request", async () => {
    let resolveSlow!: (val: AiGatewayResult<{ text: string }>) => void;
    mockRunAiTool.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSlow = resolve;
        }),
    );

    await renderComponent();
    await act(async () => {
      setNativeValue(getTopicTextarea(), "Topic for in-flight request cancellation test");
    });

    await act(async () => {
      getGenerateButton().click();
    });
    expect(getGenerateButton().disabled).toBe(true);

    // Click Load Example while request is pending
    const loadExampleBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Load Example"),
    )!;
    await act(async () => {
      loadExampleBtn.click();
    });

    // Late response resolves after Load Example reset
    await act(async () => {
      resolveSlow(
        makeSuccessResponse(`---TITLES---
1. Stale Title Should Not Appear 1
2. Stale Title Should Not Appear 2
3. Stale Title Should Not Appear 3
---DESCRIPTION---
Stale description that should be ignored safely.`),
      );
    });

    expect(container.textContent).not.toContain("Stale Title Should Not Appear");
    expect(container.textContent).toContain("Example Preview");
    expect(getGenerateButton().disabled).toBe(false);
  });

  it("supports copy title, copy description, clipboard failure handling, and .txt download", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const createObjectURL = vi.fn().mockReturnValue("blob:mock-desc");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    await renderComponent();

    // Copy first title
    const copyTitleBtns = Array.from(
      container.querySelectorAll('button[title="Copy title"]'),
    ) as HTMLButtonElement[];
    await act(async () => {
      copyTitleBtns[0]!.click();
    });
    expect(writeText).toHaveBeenCalledWith(
      "I Tested 5 Budget Mics for 1 Year (The Winner Surprised Me)",
    );

    // Copy description
    const copyDescBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy Description"),
    )!;
    await act(async () => {
      copyDescBtn.click();
    });
    expect(writeText).toHaveBeenCalledTimes(2);

    // Download .txt
    const downloadBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download .txt"),
    )!;
    await act(async () => {
      downloadBtn.click();
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Graceful clipboard failure
    writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    await act(async () => {
      copyTitleBtns[1]!.click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
      /Could not copy title to clipboard/i,
    );
  });

  it("refreshes Turnstile tokens after failure and success, skips reset on validation failure, and surfaces site-key mismatch", async () => {
    const validOutput = `---TITLES---
1. Clean Turnstile Retry Title One
2. Clean Turnstile Retry Title Two
3. Clean Turnstile Retry Title Three
---DESCRIPTION---
Clean description confirming Turnstile retry and consecutive submission token rotation.`;

    // 1. Site-key mismatch blocks submission before invoking runAiTool
    mockCheckAiStatus.mockResolvedValueOnce({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
    });
    await renderComponent();
    expect(container.textContent).toContain("Human Verification Unavailable");

    await act(async () => {
      setNativeValue(getTopicTextarea(), "Testing Turnstile misconfiguration check");
    });
    await act(async () => {
      getGenerateButton().click();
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
      renderOpts?.callback(`ts-yt-token-${issuedCount}`);
    });
    window.turnstile = {
      render: (_el, opts) => {
        renderOpts = opts;
        issuedCount = 1;
        opts.callback("ts-yt-token-1");
        return "widget-yt-1";
      },
      reset: resetSpy,
      remove: vi.fn(),
    };
    mockCheckAiStatus.mockResolvedValue({
      ...DEFAULT_STATUS,
      botProtectionRequired: true,
      turnstileSiteKey: "site-yt-test",
    });

    try {
      await renderComponent();

      // 2. Client validation failure before request must NOT consume/reset token
      await act(async () => {
        setNativeValue(getTopicTextarea(), "");
      });
      await act(async () => {
        getGenerateButton().click();
      });
      expect(resetSpy).not.toHaveBeenCalled();
      expect(mockRunAiTool).not.toHaveBeenCalled();

      // 3. Failed gateway response resets consumed token so retry gets fresh token
      mockRunAiTool.mockResolvedValueOnce({
        ok: false,
        error: {
          code: "bot_blocked",
          message: "Bot verification failed. Please retry.",
          status: 403,
          requestId: "req-yt-err-1",
        },
      });
      await act(async () => {
        setNativeValue(getTopicTextarea(), "Building resilient AI forms in Next.js");
      });
      await act(async () => {
        getGenerateButton().click();
      });
      expect(mockRunAiTool.mock.calls[0]?.[0]?.data.botToken).toBe("ts-yt-token-1");
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(resetSpy).toHaveBeenCalledWith("widget-yt-1");

      // 4. Retry succeeds with refreshed token ts-yt-token-2 and rotates again afterward
      mockRunAiTool.mockResolvedValueOnce(makeSuccessResponse(validOutput));
      await act(async () => {
        getGenerateButton().click();
      });
      expect(mockRunAiTool.mock.calls[1]?.[0]?.data.botToken).toBe("ts-yt-token-2");
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("Clean Turnstile Retry Title One");

      // 5. Repeat submit after success sends ts-yt-token-3 instead of stale ts-yt-token-2
      mockRunAiTool.mockResolvedValueOnce(makeSuccessResponse(validOutput));
      await act(async () => {
        getGenerateButton().click();
      });
      expect(mockRunAiTool.mock.calls[2]?.[0]?.data.botToken).toBe("ts-yt-token-3");
      expect(resetSpy).toHaveBeenCalledTimes(3);
    } finally {
      delete window.turnstile;
    }
  });
});
