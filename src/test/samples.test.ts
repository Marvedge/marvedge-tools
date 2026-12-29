import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("dummy sample files", () => {
  const samplesSrc = read("src/lib/samples.ts");
  const assets = [...samplesSrc.matchAll(/\/samples\/([^"]+)/g)].map((m) => m[1] ?? "");

  it("bundles every sample asset the loader imports, non-empty", () => {
    // photo, portrait, logo, clip, gif, narration + 3 mock screens
    expect(assets.sort()).toEqual([
      "animation.gif", "clip.webm", "logo.png", "narration.mp3",
      "photo.jpg", "portrait.jpg", "screen-1.png", "screen-2.png", "screen-3.png",
    ]);
    for (const a of assets) {
      const p = resolve(root, "public/samples", a);
      expect(existsSync(p), `missing sample asset ${a}`).toBe(true);
      expect(statSync(p).size, `${a} looks empty`).toBeGreaterThan(1024);
    }
  });

  it("removes dummy sample triggers from non-AI free utility upload areas", () => {
    const freeTools = [
      "GifCompressor.tsx",
      "ImageTools.tsx",
      "Mp4ToGif.tsx",
      "PdfTool.tsx",
      "VideoAspectRatioChanger.tsx",
      "VideoCompressor.tsx",
    ];
    const dir = resolve(root, "src/components/tools");
    for (const f of freeTools) {
      const code = readFileSync(resolve(dir, f), "utf8");
      expect(code, `${f} should not pass sample= to Dropzone`).not.toMatch(/sample=\{\{/);
    }
  });
});
