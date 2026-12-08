export interface LoopBounds {
  valid: boolean;
  start: number;
  end: number;
}

/**
 * Normalizes and validates loop preview boundaries against the video duration.
 */
export function normalizeLoopBounds(
  start: number,
  end: number,
  duration: number,
): LoopBounds {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= 0) {
    return { valid: false, start: 0, end: 0 };
  }
  const hasDuration = Number.isFinite(duration) && duration > 0;
  const clampedStart = hasDuration ? Math.min(start, Math.max(0, duration - 0.05)) : start;
  const clampedEnd = hasDuration ? Math.min(end, duration) : end;
  if (clampedEnd <= clampedStart) {
    return { valid: false, start: clampedStart, end: clampedEnd };
  }
  return { valid: true, start: clampedStart, end: clampedEnd };
}

export type LoopAction =
  | { type: "none" }
  | { type: "seek"; targetTime: number; shouldPlay: boolean };

/**
 * Pure decision function for MP4 loop-preview playback across timeupdate, play, and ended events.
 */
export function computeLoopAction(params: {
  event: "play" | "timeupdate" | "ended";
  loopEnabled: boolean;
  currentTime: number;
  paused: boolean;
  seeking: boolean;
  start: number;
  end: number;
  duration: number;
}): LoopAction {
  if (!params.loopEnabled) {
    return { type: "none" };
  }

  const bounds = normalizeLoopBounds(params.start, params.end, params.duration);
  if (!bounds.valid) {
    return { type: "none" };
  }

  if (params.event === "ended") {
    return { type: "seek", targetTime: bounds.start, shouldPlay: true };
  }

  if (params.event === "play") {
    if (
      params.currentTime < bounds.start - 0.05 ||
      params.currentTime >= bounds.end - 0.02
    ) {
      return { type: "seek", targetTime: bounds.start, shouldPlay: true };
    }
    return { type: "none" };
  }

  // timeupdate: never fight an active seek or a paused player
  if (params.seeking || params.paused) {
    return { type: "none" };
  }

  if (params.currentTime >= bounds.end - 0.02) {
    return { type: "seek", targetTime: bounds.start, shouldPlay: true };
  }

  if (params.currentTime < bounds.start - 0.15) {
    return { type: "seek", targetTime: bounds.start, shouldPlay: false };
  }

  return { type: "none" };
}

/**
 * Safely calls `video.play()` and handles AbortError / autoplay rejections cleanly.
 */
export async function playVideoSafely(
  video: Pick<HTMLVideoElement, "play">,
  onError?: (err: Error) => void,
): Promise<boolean> {
  try {
    const res = video.play();
    if (res && typeof res.then === "function") {
      await res;
    }
    return true;
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return false;
    }
    if (onError) {
      onError(err instanceof Error ? err : new Error("Video playback failed."));
    }
    return false;
  }
}
