import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  computeCompressionBitrates,
  getAspectRatioMilestoneMessage,
  getCompressionMilestoneMessage,
} from "../components/tools/VideoTools";

describe("VideoCompressor & AspectRatio regressions", () => {
  it("caps bitrate for small videos so a 2.72 MB clip with 25 MB preset is not inflated", () => {
    const fileSizeBytes = Math.round(2.72 * 1024 * 1024);
    const durationSec = 5;
    const plan = computeCompressionBitrates(fileSizeBytes, durationSec, 25);

    expect(plan.estimatedOutputBytes).toBeLessThan(fileSizeBytes);
    expect(plan.videoBitrate + plan.audioBitrate).toBeLessThan((fileSizeBytes * 8) / durationSec);
  });

  it("respects targetSizeMb as a maximum cap for larger videos", () => {
    const fileSizeBytes = 80 * 1024 * 1024;
    const durationSec = 20;
    const plan = computeCompressionBitrates(fileSizeBytes, durationSec, 25);

    expect(plan.estimatedOutputBytes).toBeLessThanOrEqual(25 * 1024 * 1024 + 1024);
  });

  it("renders only one progressbar block in VideoCompressor and one in AspectRatio", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tools/VideoTools.tsx"),
      "utf8",
    );
    const compressorMatches = source.match(/aria-label="Video compression progress"/g) ?? [];
    const aspectMatches = source.match(/aria-label="Video aspect ratio export progress"/g) ?? [];

    expect(compressorMatches).toHaveLength(1);
    expect(aspectMatches).toHaveLength(1);
  });

  it("renders compression statistics only once (in VideoCompressor, not in AspectRatio or Mp4ToGif)", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tools/VideoTools.tsx"),
      "utf8",
    );
    const summaryMatches = source.match(/File size reduced:/g) ?? [];
    expect(summaryMatches).toHaveLength(1);
  });

  it("returns the exact milestone messages for VideoCompressor and AspectRatio", () => {
    expect(getCompressionMilestoneMessage(0)).toBe("Preparing your video for the best compression...");
    expect(getCompressionMilestoneMessage(25)).toBe("Analyzing video properties and estimating output size...");
    expect(getCompressionMilestoneMessage(45)).toBe("Optimizing video quality and compression settings...");
    expect(getCompressionMilestoneMessage(70)).toBe("Compressing video frames and processing audio...");
    expect(getCompressionMilestoneMessage(90)).toBe("Almost there! Finalizing your compressed video...");
    expect(getCompressionMilestoneMessage(100)).toBe("Your compressed video is ready!");

    expect(getAspectRatioMilestoneMessage(10)).toBe("Preparing your video for the new aspect ratio...");
    expect(getAspectRatioMilestoneMessage(30)).toBe("Analyzing video dimensions and target layout...");
    expect(getAspectRatioMilestoneMessage(50)).toBe("Adjusting frame composition and fill style...");
    expect(getAspectRatioMilestoneMessage(75)).toBe("Processing video frames for the selected aspect ratio...");
    expect(getAspectRatioMilestoneMessage(95)).toBe("Almost there! Finalizing your converted video...");
    expect(getAspectRatioMilestoneMessage(100)).toBe("Your resized video is ready!");
  });
});
