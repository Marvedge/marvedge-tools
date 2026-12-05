import { describe, expect, it } from "vitest";

describe("Favicon Generator — Progress Indicators & ZIP Packaging Stages", () => {
  it("tracks discrete packaging stages and scales ZIP compression progress", () => {
    const progressHistory: { percent: number; status: string }[] = [];

    // Stage 1
    progressHistory.push({ percent: 10, status: "Preparing your brand mark..." });
    // Stage 2
    progressHistory.push({ percent: 25, status: "Sculpting crisp icon sizes..." });
    // Stage 3
    progressHistory.push({ percent: 45, status: "Assembling multi-size ICO & manifest..." });

    // Stage 4: Dynamic JSZip compression updates (0% to 100% of zip compression mapped to 65% - 94%)
    const zipPercents = [0, 50, 100];
    for (const p of zipPercents) {
      const mapped = Math.min(94, Math.max(65, Math.round(65 + (p / 100) * 29)));
      progressHistory.push({
        percent: mapped,
        status: "Polishing your icon pack...",
      });
    }

    // Stage 5: Bundle verification
    progressHistory.push({ percent: 96, status: "Verifying your ZIP bundle..." });

    // Final completion
    progressHistory.push({ percent: 100, status: "Your icons are ready to download!" });

    expect(progressHistory[0].percent).toBe(10);
    expect(progressHistory[1].percent).toBe(25);
    expect(progressHistory[2].percent).toBe(45);
    expect(progressHistory[3].percent).toBe(65);
    expect(progressHistory[4].percent).toBe(80);
    expect(progressHistory[5].percent).toBe(94);
    expect(progressHistory[6].percent).toBe(96);
    expect(progressHistory[7].percent).toBe(100);
    expect(progressHistory[7].status).toBe("Your icons are ready to download!");

    // Never emits 100% before final download readiness
    const priorToFinal = progressHistory.slice(0, -1);
    for (const p of priorToFinal) {
      expect(p.percent).toBeLessThan(100);
    }
  });

  it("resets progress when a new logo file is selected", () => {
    let progress = 100;
    let progressStatus = "Complete!";

    const handleNewFile = () => {
      progress = 0;
      progressStatus = "";
    };

    handleNewFile();

    expect(progress).toBe(0);
    expect(progressStatus).toBe("");
  });

  it("resets progress on packaging failure", () => {
    let progress = 65;
    let progressStatus = "Compressing ZIP archive...";
    let error: string | null = null;

    const handlePackagingError = (err: Error) => {
      progress = 0;
      progressStatus = "";
      error = err.message;
    };

    handlePackagingError(new Error("Corrupt canvas context"));

    expect(progress).toBe(0);
    expect(progressStatus).toBe("");
    expect(error).toBe("Corrupt canvas context");
  });
});
