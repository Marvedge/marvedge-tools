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
});
