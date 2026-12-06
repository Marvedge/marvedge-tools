import { describe, expect, it, vi } from "vitest";
import {
  computeLoopAction,
  normalizeLoopBounds,
  playVideoSafely,
} from "@/lib/video-preview-loop";

describe("MP4 Preview Playback & Loop Boundary Logic", () => {
  it("validates and clamps start/end bounds against video duration", () => {
    expect(normalizeLoopBounds(-1, 3, 5).valid).toBe(false);
    expect(normalizeLoopBounds(NaN, 3, 5).valid).toBe(false);
    expect(normalizeLoopBounds(3, 3, 5).valid).toBe(false);
    expect(normalizeLoopBounds(4, 2, 5).valid).toBe(false);

    // End beyond duration clamps cleanly to duration
    const clamped = normalizeLoopBounds(1, 10, 5);
    expect(clamped).toEqual({ valid: true, start: 1, end: 5 });
  });

  it("seeks to start when Play begins outside [start, end] with loop enabled", () => {
    const beforeStart = computeLoopAction({
      event: "play",
      loopEnabled: true,
      currentTime: 0,
      paused: false,
      seeking: false,
      start: 1.5,
      end: 3.5,
      duration: 5,
    });
    expect(beforeStart).toEqual({ type: "seek", targetTime: 1.5, shouldPlay: true });

    const afterEnd = computeLoopAction({
      event: "play",
      loopEnabled: true,
      currentTime: 4.0,
      paused: false,
      seeking: false,
      start: 1.5,
      end: 3.5,
      duration: 5,
    });
    expect(afterEnd).toEqual({ type: "seek", targetTime: 1.5, shouldPlay: true });

    const inside = computeLoopAction({
      event: "play",
      loopEnabled: true,
      currentTime: 2.0,
      paused: false,
      seeking: false,
      start: 1.5,
      end: 3.5,
      duration: 5,
    });
    expect(inside).toEqual({ type: "none" });
  });

  it("loops back to start on timeupdate when reaching end, without fighting seeking or pause", () => {
    // Reaches end while playing -> seek back to start
    expect(
      computeLoopAction({
        event: "timeupdate",
        loopEnabled: true,
        currentTime: 3.01,
        paused: false,
        seeking: false,
        start: 1,
        end: 3,
        duration: 5,
      }),
    ).toEqual({ type: "seek", targetTime: 1, shouldPlay: true });

    // Never fights an active seek
    expect(
      computeLoopAction({
        event: "timeupdate",
        loopEnabled: true,
        currentTime: 3.5,
        paused: false,
        seeking: true,
        start: 1,
        end: 3,
        duration: 5,
      }),
    ).toEqual({ type: "none" });

    // Never fights paused state
    expect(
      computeLoopAction({
        event: "timeupdate",
        loopEnabled: true,
        currentTime: 3.5,
        paused: true,
        seeking: false,
        start: 1,
        end: 3,
        duration: 5,
      }),
    ).toEqual({ type: "none" });
  });

  it("loops seamlessly on ended when end matches video duration", () => {
    expect(
      computeLoopAction({
        event: "ended",
        loopEnabled: true,
        currentTime: 5,
        paused: true,
        seeking: false,
        start: 2,
        end: 5,
        duration: 5,
      }),
    ).toEqual({ type: "seek", targetTime: 2, shouldPlay: true });
  });

  it("resumes normal playback when loop is disabled", () => {
    expect(
      computeLoopAction({
        event: "timeupdate",
        loopEnabled: false,
        currentTime: 4,
        paused: false,
        seeking: false,
        start: 1,
        end: 3,
        duration: 5,
      }),
    ).toEqual({ type: "none" });

    expect(
      computeLoopAction({
        event: "ended",
        loopEnabled: false,
        currentTime: 5,
        paused: true,
        seeking: false,
        start: 1,
        end: 3,
        duration: 5,
      }),
    ).toEqual({ type: "none" });
  });

  it("handles video.play() promises safely (ignoring AbortError, surfacing real errors)", async () => {
    const ok = await playVideoSafely({ play: () => Promise.resolve() });
    expect(ok).toBe(true);

    const onErr = vi.fn();
    const aborted = await playVideoSafely(
      { play: () => Promise.reject(new DOMException("interrupted", "AbortError")) },
      onErr,
    );
    expect(aborted).toBe(false);
    expect(onErr).not.toHaveBeenCalled();

    const failed = await playVideoSafely(
      { play: () => Promise.reject(new Error("Decode failed")) },
      onErr,
    );
    expect(failed).toBe(false);
    expect(onErr).toHaveBeenCalledWith(expect.objectContaining({ message: "Decode failed" }));
  });
});
