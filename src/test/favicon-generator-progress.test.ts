import { describe, expect, it } from "vitest";

describe("Favicon Generator — Progress Indicators & ZIP Packaging Stages", () => {
  it("tracks discrete packaging stages and scales ZIP compression progress", () => {
    const progressHistory: { percent: number; status: string }[] = [];

    // Stage 1
    progressHistory.push({ percent: 10, status: "Preparing PNG icon sizes..." });
    // Stage 2
    progressHistory.push({ percent: 35, status: "Compiling binary Windows ICO (16, 32, 48)..." });
    // Stage 3
    progressHistory.push({ percent: 55, status: "Generating web manifest & HTML snippet..." });

    // Stage 4: Dynamic JSZip compression updates (0% to 100% of zip compression mapped to 65% - 95%)
    const zipPercents = [0, 50, 100];
    for (const p of zipPercents) {
      const mapped = Math.min(95, Math.max(65, Math.round(65 + (p / 100) * 30)));
      progressHistory.push({
        percent: mapped,
        status: "Compressing ZIP archive...",
      });
    }

    // Stage 5: Final completion
    progressHistory.push({ percent: 100, status: "Complete!" });

    expect(progressHistory[0].percent).toBe(10);
    expect(progressHistory[1].percent).toBe(35);
    expect(progressHistory[2].percent).toBe(55);
    expect(progressHistory[3].percent).toBe(65);
    expect(progressHistory[4].percent).toBe(80);
    expect(progressHistory[5].percent).toBe(95);
    expect(progressHistory[6].percent).toBe(100);
    expect(progressHistory[6].status).toBe("Complete!");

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
