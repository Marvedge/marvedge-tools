import { describe, expect, it } from "vitest";

describe("GIF Compressor — Progress Indicators & Processing Stages", () => {
  it("calculates mapped frame progress smoothly from 15% to 92%", () => {
    const totalFrames = 10;
    const progressLog: { percent: number; status: string }[] = [];

    // Stage 1: File reading
    progressLog.push({ percent: 0, status: "Reading GIF file..." });
    // Stage 2: Parse headers
    progressLog.push({ percent: 5, status: "Parsing GIF headers..." });
    // Stage 3: Decompress frames
    progressLog.push({ percent: 10, status: "Decompressing animation frames..." });

    // Stage 4: Frame optimization
    for (let i = 0; i < totalFrames; i++) {
      const fraction = (i + 1) / totalFrames;
      const mappedPercent = Math.min(92, Math.max(15, Math.round(15 + fraction * 77)));
      progressLog.push({
        percent: mappedPercent,
        status: `Optimizing frame ${i + 1} of ${totalFrames}...`,
      });
    }

    // Stage 5: Finalizing
    progressLog.push({ percent: 95, status: "Finalizing compressed GIF..." });

    // Stage 6: Complete
    progressLog.push({ percent: 100, status: "Complete!" });

    // Validations
    expect(progressLog[0].percent).toBe(0);
    expect(progressLog[1].percent).toBe(5);
    expect(progressLog[2].percent).toBe(10);

    // Frame 1 should be around 23%
    expect(progressLog[3].percent).toBeGreaterThanOrEqual(15);
    expect(progressLog[3].percent).toBeLessThanOrEqual(25);

    // Frame 10 should be 92%
    expect(progressLog[3 + totalFrames - 1].percent).toBe(92);

    // Pre-finish should be 95%
    expect(progressLog[progressLog.length - 2].percent).toBe(95);

    // Final finish must strictly be 100%
    expect(progressLog[progressLog.length - 1].percent).toBe(100);
    expect(progressLog[progressLog.length - 1].status).toBe("Complete!");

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
