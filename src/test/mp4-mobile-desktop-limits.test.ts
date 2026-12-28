import { describe, expect, it } from "vitest";
import {
  VIDEO_CONFIG,
  isMobileDevice,
  validateVideoFile,
} from "@/lib/video-core/validation";

const MB = 1024 * 1024;

function makeMockFile(sizeBytes: number, name = "clip.mp4", type = "video/mp4"): File {
  const blob = new Blob([new Uint8Array(0)], { type });
  Object.defineProperty(blob, "size", { value: sizeBytes });
  Object.defineProperty(blob, "name", { value: name });
  return blob as File;
}

describe("MP4-to-GIF Mobile & Desktop Input Limits (Simulated UA & Boundaries)", () => {
  const androidUa =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
  const iphoneUa =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const ipadUa =
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const desktopUa =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

  it("detects mobile/tablet vs desktop user agents accurately", () => {
    expect(isMobileDevice(androidUa)).toBe(true);
    expect(isMobileDevice(iphoneUa)).toBe(true);
    expect(isMobileDevice(ipadUa)).toBe(true);
    expect(isMobileDevice(desktopUa)).toBe(false);
    expect(VIDEO_CONFIG.MOBILE_MAX_FILE_SIZE_MB).toBe(150);
    expect(VIDEO_CONFIG.DESKTOP_MAX_FILE_SIZE_MB).toBe(250);
  });

  it.each([
    ["Android", androidUa],
    ["iPhone", iphoneUa],
    ["iPad", ipadUa],
  ])("%s enforces 150 MB boundary (149 MB & 150 MB accepted, 151 MB rejected)", (_label, ua) => {
    expect(validateVideoFile(makeMockFile(149 * MB), { userAgent: ua }).valid).toBe(true);
    expect(validateVideoFile(makeMockFile(150 * MB), { userAgent: ua }).valid).toBe(true);

    const over = validateVideoFile(makeMockFile(151 * MB), { userAgent: ua });
    expect(over.valid).toBe(false);
    expect(over.isMobile).toBe(true);
    expect(over.maxFileSizeMb).toBe(150);
  });

  it("Desktop enforces 250 MB boundary (249 MB & 250 MB accepted, 251 MB rejected)", () => {
    expect(validateVideoFile(makeMockFile(249 * MB), { userAgent: desktopUa }).valid).toBe(true);
    expect(validateVideoFile(makeMockFile(250 * MB), { userAgent: desktopUa }).valid).toBe(true);

    const over = validateVideoFile(makeMockFile(251 * MB), { userAgent: desktopUa });
    expect(over.valid).toBe(false);
    expect(over.isMobile).toBe(false);
    expect(over.maxFileSizeMb).toBe(250);
  });

  it("accepts MP4, MOV, and WebM formats within limits", () => {
    expect(validateVideoFile(makeMockFile(10 * MB, "a.mp4", "video/mp4"), { userAgent: desktopUa }).valid).toBe(true);
    expect(validateVideoFile(makeMockFile(10 * MB, "b.mov", "video/quicktime"), { userAgent: desktopUa }).valid).toBe(true);
    expect(validateVideoFile(makeMockFile(10 * MB, "c.webm", "video/webm"), { userAgent: desktopUa }).valid).toBe(true);
  });
});
