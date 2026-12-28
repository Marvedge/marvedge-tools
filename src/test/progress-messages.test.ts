import { describe, expect, it } from "vitest";
import {
  classifyMp4ToGifWorkload,
  classifyGifCompressorWorkload,
  classifyVideoCompressorWorkload,
  classifyAspectRatioWorkload,
  getProgressMessage,
  getSuccessMessage,
  createMonotonicProgress,
  POSITIVE_CANCEL_MESSAGE,
  type ToolKey,
  type WorkloadLevel,
} from "@/lib/progress-messages";

describe("Delightful Progress, Cancel, and Success Messages", () => {
  it("classifies workloads accurately across all four tools", () => {
    expect(classifyMp4ToGifWorkload({ width: 480, fps: 15, durationSec: 5 })).toBe("light");
    expect(classifyMp4ToGifWorkload({ width: 480, fps: 15, durationSec: 10 })).toBe("balanced");
    expect(classifyMp4ToGifWorkload({ width: 960, fps: 25, durationSec: 20 })).toBe("high");

    expect(classifyGifCompressorWorkload({ fileSizeBytes: 500 * 1024, scalePct: 75, colors: 64 })).toBe("light");
    expect(classifyGifCompressorWorkload({ fileSizeBytes: 8 * 1024 * 1024, scalePct: 90, colors: 128 })).toBe("high");

    expect(classifyVideoCompressorWorkload({ fileSizeBytes: 5 * 1024 * 1024, resolution: 720 })).toBe("light");
    expect(classifyVideoCompressorWorkload({ fileSizeBytes: 80 * 1024 * 1024, resolution: 1080 })).toBe("high");

    expect(classifyAspectRatioWorkload({ durationSec: 5, outWidth: 1080, outHeight: 1080 })).toBe("light");
    expect(classifyAspectRatioWorkload({ durationSec: 45, outWidth: 1080, outHeight: 1920 })).toBe("high");
  });

  it("provides unique, non-repeating messages across milestones for every tool and workload", () => {
    const tools: ToolKey[] = ["mp4-to-gif", "gif-compressor", "video-compressor", "aspect-ratio"];
    const workloads: WorkloadLevel[] = ["light", "balanced", "high"];
    const milestones = [10, 35, 65, 90];

    for (const tool of tools) {
      for (const workload of workloads) {
        const msgs = milestones.map((pct) => getProgressMessage(tool, workload, pct));
        // All 4 milestone messages within a workload must be unique
        expect(new Set(msgs).size).toBe(4);
      }
      expect(getSuccessMessage(tool).length).toBeGreaterThan(10);
    }

    expect(POSITIVE_CANCEL_MESSAGE).toContain("original file is safe");
  });

  it("enforces monotonic progress even when out-of-order or multi-pass percentages arrive", () => {
    const updates: number[] = [];
    const tracker = createMonotonicProgress((pct) => updates.push(pct));

    tracker.report(25);
    tracker.report(79);
    // Out-of-order / Pass-2 drop to 53% or 40% must be ignored
    tracker.report(53);
    tracker.report(40);
    tracker.report(85);
    tracker.complete();

    expect(updates).toEqual([25, 79, 85, 100]);

    tracker.reset();
    expect(updates[updates.length - 1]).toBe(0);
  });

  it("classifies all 27 (3x3x3) MP4-to-GIF slider combinations accurately", async () => {
    const { classifyMp4ToGifQuality } = await import("@/lib/progress-messages");
    const widths = [480, 640, 960];
    const fpsList = [10, 15, 25];
    const colorsList = [64, 128, 256];

    const results = [];
    for (const width of widths) {
      for (const fps of fpsList) {
        for (const colors of colorsList) {
          const res = classifyMp4ToGifQuality({ width, fps, colors });
          expect(res.score).toBeGreaterThanOrEqual(5);
          expect(res.score).toBeLessThanOrEqual(15);
          results.push(res);
        }
      }
    }
    expect(results).toHaveLength(27);
    expect(classifyMp4ToGifQuality({ width: 480, fps: 10, colors: 64 }).qualityLabel).toBe("Low Quality");
    expect(classifyMp4ToGifQuality({ width: 640, fps: 15, colors: 128 }).qualityLabel).toBe("Medium Quality");
    expect(classifyMp4ToGifQuality({ width: 960, fps: 15, colors: 256 }).qualityLabel).toBe("High Quality");
    expect(classifyMp4ToGifQuality({ width: 960, fps: 25, colors: 256 }).qualityLabel).toBe("Extreme Quality");
  });

  it("provides 30 unique decile progress messages (10 deciles x 3 tiers) for all 4 tools", async () => {
    const { getDecileProgressMessage } = await import("@/lib/progress-messages");
    const tools = ["mp4-to-gif", "gif-compressor", "video-compressor", "aspect-ratio"] as const;
    const tiers = ["light", "balanced", "high"] as const;
    const percents = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];

    for (const tool of tools) {
      const seen = new Set<string>();
      for (const tier of tiers) {
        for (const pct of percents) {
          seen.add(getDecileProgressMessage(tool, tier, pct));
        }
      }
      expect(seen.size).toBe(30);
    }
  });

  it("provides 50 unique decile progress messages (10 deciles x 5 presets) for Video Compressor", async () => {
    const { getVideoCompressorPresetMessage } = await import("@/lib/progress-messages");
    const presets = ["light", "balanced", "strong", "chat-web", "standard"] as const;
    const percents = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];
    const seen = new Set<string>();
    for (const preset of presets) {
      for (const pct of percents) {
        seen.add(getVideoCompressorPresetMessage(preset, pct));
      }
    }
    expect(seen.size).toBe(50);
  });
});
