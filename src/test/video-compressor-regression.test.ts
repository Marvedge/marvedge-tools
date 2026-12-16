import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  COMPRESS_PRESETS,
  computeCompressionBitrates,
  isCompressionPresetUsable,
  pickEffectivePreset,
  resolveCompressionTargetMb,
  getAspectRatioMilestoneMessage,
  getCompressionMilestoneMessage,
} from "../components/tools/VideoCompressor";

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
    const compressorSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tools/VideoCompressor.tsx"),
      "utf8",
    );
    const aspectSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/tools/VideoAspectRatioChanger.tsx"),
      "utf8",
    );
    const compressorMatches = compressorSource.match(/aria-label="Video compression progress"/g) ?? [];
    const aspectMatches = aspectSource.match(/aria-label="Video aspect ratio export progress"/g) ?? [];

    expect(compressorMatches).toHaveLength(1);
    expect(aspectMatches).toHaveLength(1);
  });

  it("renders compression statistics only once (in VideoCompressor, not in AspectRatio or Mp4ToGif)", () => {
    const source = [
      "src/components/tools/VideoCompressor.tsx",
      "src/components/tools/VideoAspectRatioChanger.tsx",
      "src/components/tools/Mp4ToGif.tsx",
    ]
      .map((file) => fs.readFileSync(path.resolve(process.cwd(), file), "utf8"))
      .join("\n");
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

describe("VideoCompressor presets (B00004)", () => {
  const MB = 1024 * 1024;
  const byId = (id: string) => COMPRESS_PRESETS.find((preset) => preset.id === id)!;

  it("offers 75%, 50% and 25% relative presets and no 100 MB preset", () => {
    const ids = COMPRESS_PRESETS.map((preset) => preset.id);
    expect(ids).toEqual(expect.arrayContaining(["pct-75", "pct-50", "pct-25"]));
    expect(COMPRESS_PRESETS.some((preset) => preset.kind === "fixed" && preset.sizeMb >= 100)).toBe(false);
  });

  it("resolves relative presets from the input file size", () => {
    expect(resolveCompressionTargetMb(byId("pct-50"), 40 * MB)).toBeCloseTo(20);
    expect(resolveCompressionTargetMb(byId("pct-25"), 40 * MB)).toBeCloseTo(10);
    expect(resolveCompressionTargetMb(byId("fixed-25"), 40 * MB)).toBe(25);
  });

  it("disables fixed presets that are not smaller than the input", () => {
    const small = 0.09 * MB; // a 90 KB clip
    expect(isCompressionPresetUsable(byId("fixed-25"), small)).toBe(false);
    expect(isCompressionPresetUsable(byId("fixed-50"), small)).toBe(false);
    expect(isCompressionPresetUsable(byId("pct-50"), small)).toBe(true);
    expect(isCompressionPresetUsable(byId("fixed-25"), 80 * MB)).toBe(true);
  });

  it("falls back to the 50% preset when the selected preset cannot shrink the file", () => {
    expect(pickEffectivePreset("fixed-50", 10 * MB).id).toBe("pct-50");
    expect(pickEffectivePreset("fixed-25", 80 * MB).id).toBe("fixed-25");
    expect(pickEffectivePreset("unknown", 10 * MB).id).toBe("pct-50");
  });

  it("never plans an output larger than the input for any usable preset", () => {
    for (const size of [0.09 * MB, 3 * MB, 40 * MB, 99 * MB]) {
      for (const preset of COMPRESS_PRESETS.filter((p) => isCompressionPresetUsable(p, size))) {
        const plan = computeCompressionBitrates(size, 10, resolveCompressionTargetMb(preset, size));
        expect(plan.estimatedOutputBytes).toBeLessThan(size);
      }
    }
  });
});
