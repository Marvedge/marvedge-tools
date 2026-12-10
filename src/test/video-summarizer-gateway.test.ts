import { describe, expect, it } from "vitest";
import { createInMemoryAccountingStore } from "@/lib/ai/store.server";
import { executeAiText } from "@/lib/ai/gateway.server";
import { createMockAiAdapter } from "@/lib/ai/adapters/mock";
import {
  buildSinglePassPromptInput,
  parseVideoSummaryOutput,
} from "@/lib/ai/video-summarizer";

/**
 * Full gateway-pipeline integration check for `video-summarizer`.
 * Note: Requires clean compilation of `@/lib/links/ratelimit.server` (upstream PR #37 blocker).
 */
describe("Video Summarizer Full Gateway Pipeline", () => {
  it("runs executeAiText end-to-end with mock adapter and accounting store", async () => {
    const store = createInMemoryAccountingStore();
    const adapter = createMockAiAdapter();

    const promptInput = buildSinglePassPromptInput({
      transcript: "[00:00] Demo intro.\n[00:45] Feature breakdown.",
      preset: "default",
      separateSpeaker: false,
      timestamps: [{ seconds: 0, raw: "00:00", normalized: "00:00", lineIndex: 0 }],
    });

    const res = await executeAiText(
      { tool: "video-summarizer", input: promptInput },
      {
        adapter,
        store,
        identity: { visitorHash: "v1", ipHash: "ip1", rawIp: null, hadValidVisitorCookie: true },
        bypassBotCheckForInternalCaller: true,
      },
    );

    expect(res.response.ok).toBe(true);
    if (res.response.ok) {
      const parsed = parseVideoSummaryOutput(res.response.data.text, {
        sourceTimestamps: [{ seconds: 0, raw: "00:00", normalized: "00:00", lineIndex: 0 }],
      });
      expect(parsed.ok).toBe(true);
    }
  });
});
