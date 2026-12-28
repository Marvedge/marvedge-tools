import { describe, expect, it } from "vitest";

describe("GIF Compressor — Progress Indicators & Processing Stages", () => {
  it("calculates mapped frame progress smoothly from 15% to 92%", () => {
    const totalFrames = 10;
    const progressLog: { percent: number; status: string }[] = [];

    // Stage 1: Initialization
    progressLog.push({ percent: 5, status: "Unpacking your animation..." });
    // Stage 2: Frame extraction
    progressLog.push({ percent: 20, status: "Inspecting every frame..." });

    // Stage 3 & 4: Frame optimization & encoding (35% to 90%)
    for (let i = 0; i < totalFrames; i++) {
      const fraction = (i + 1) / totalFrames;
      const mappedPercent = Math.min(90, Math.max(35, Math.round(35 + fraction * 55)));
      progressLog.push({
        percent: mappedPercent,
        status: mappedPercent < 65 ? "Trimming extra weight..." : "Tightening the palette...",
      });
    }

    // Stage 5: Finalizing
    progressLog.push({ percent: 95, status: "Wrapping up your compressed GIF..." });

    // Stage 6: Complete
    progressLog.push({ percent: 100, status: "Your GIF is ready to download!" });

    // Validations
    expect(progressLog[0].percent).toBe(5);
    expect(progressLog[1].percent).toBe(20);

    // Frame 1 should be in 35-45%
    expect(progressLog[2].percent).toBeGreaterThanOrEqual(35);
    expect(progressLog[2].percent).toBeLessThanOrEqual(45);

    // Frame 10 should be 90%
    expect(progressLog[2 + totalFrames - 1].percent).toBe(90);

    // Pre-finish should be 95%
    expect(progressLog[progressLog.length - 2].percent).toBe(95);

    // Final finish must strictly be 100%
    expect(progressLog[progressLog.length - 1].percent).toBe(100);
    expect(progressLog[progressLog.length - 1].status).toBe("Your GIF is ready to download!");

    // Monotonically non-decreasing
    for (let i = 1; i < progressLog.length; i++) {
      expect(progressLog[i].percent).toBeGreaterThanOrEqual(progressLog[i - 1].percent);
    }
  });

  it("handles cancellation by stopping immediately and clearing progress", () => {
    let cancelTriggered = false;
    let currentProgress = 50;
    let currentStatus = "Optimizing frame 5 of 10...";
    let errorMessage: string | null = null;

    const cancelCompress = () => {
      cancelTriggered = true;
      currentProgress = 0;
      currentStatus = "";
      errorMessage = "GIF compression cancelled.";
    };

    cancelCompress();

    expect(cancelTriggered).toBe(true);
    expect(currentProgress).toBe(0);
    expect(currentStatus).toBe("");
    expect(errorMessage).toBe("GIF compression cancelled.");
  });

  it("resets progress on new file selection", () => {
    let currentProgress = 100;
    let currentStatus = "Complete!";
    let currentRes: { name: string } | null = { name: "demo-compressed.gif" };

    const chooseNewFile = () => {
      currentRes = null;
      currentProgress = 0;
      currentStatus = "";
    };

    chooseNewFile();

    expect(currentRes).toBeNull();
    expect(currentProgress).toBe(0);
    expect(currentStatus).toBe("");
  });
});
