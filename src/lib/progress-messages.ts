/**
 * Human-friendly, workload-aware progress, cancellation, and completion messages
 * for MP4 to GIF, GIF Compressor, Video Compressor, and Video Aspect Ratio Changer.
 */

export type ToolKey = "mp4-to-gif" | "gif-compressor" | "video-compressor" | "aspect-ratio";
export type WorkloadLevel = "light" | "balanced" | "high";

export function classifyMp4ToGifWorkload(params: {
  width: number;
  fps: number;
  durationSec: number;
}): WorkloadLevel {
  const frames = Math.max(1, Math.round(params.durationSec * params.fps));
  if (frames <= 80 && params.width <= 480) return "light";
  if (frames > 225 || params.width >= 720) return "high";
  return "balanced";
}

export function classifyGifCompressorWorkload(params: {
  fileSizeBytes: number;
  scalePct: number;
  colors: number;
}): WorkloadLevel {
  const mb = params.fileSizeBytes / (1024 * 1024);
  if (mb <= 1 && params.scalePct <= 75) return "light";
  if (mb > 5 || (params.scalePct >= 90 && params.colors >= 128)) return "high";
  return "balanced";
}

export function classifyVideoCompressorWorkload(params: {
  fileSizeBytes: number;
  resolution: number;
}): WorkloadLevel {
  const mb = params.fileSizeBytes / (1024 * 1024);
  if (mb <= 10 && params.resolution <= 720) return "light";
  if (mb > 50 || params.resolution >= 1080) return "high";
  return "balanced";
}

export function classifyAspectRatioWorkload(params: {
  durationSec: number;
  outWidth: number;
  outHeight: number;
}): WorkloadLevel {
  const pixels = params.outWidth * params.outHeight;
  if (params.durationSec <= 10 && pixels <= 1080 * 1080) return "light";
  if (params.durationSec > 30 || pixels > 1080 * 1350) return "high";
  return "balanced";
}

function milestoneIndex(percent: number): 0 | 1 | 2 | 3 {
  if (percent <= 25) return 0;
  if (percent <= 50) return 1;
  if (percent <= 75) return 2;
  return 3;
}

const MESSAGES: Record<ToolKey, Record<WorkloadLevel, readonly [string, string, string, string]>> = {
  "mp4-to-gif": {
    light: [
      "⚡ Off to a great start! Bringing your video frames to life...",
      "Halfway there! Your smooth animation is coming together.",
      "Just a little more magic — optimizing your GIF colors...",
      "Almost ready! Adding the final touches to your looping GIF...",
    ],
    balanced: [
      "🎬 Bringing your video frames to life...",
      "Making great progress! Crafting smooth motion for your GIF...",
      "Your animation is taking shape just as planned.",
      "A little more polishing and your looping GIF is ready!",
    ],
    high: [
      "🎨 Quality takes a little craftsmanship! Processing your detailed frames...",
      "Looking good! Carefully encoding your high-detail animation...",
      "Your detailed GIF is taking shape — thanks for letting us get the frames right!",
      "Almost there! Giving your selected quality settings the attention they need.",
    ],
  },
  "gif-compressor": {
    light: [
      "⚡ Off to a great start! Making your GIF lighter...",
      "Halfway there! Keeping your animation's character intact.",
      "Fine-tuning colors for a crisp, lightweight result...",
      "Almost ready for faster sharing!",
    ],
    balanced: [
      "✨ Making your GIF lighter while keeping its character...",
      "Your animation is getting a smart size makeover!",
      "Fine-tuning the balance between file size and quality...",
      "Almost ready! Putting the finishing touches on your GIF.",
    ],
    high: [
      "🎨 Careful compression! Working through your larger GIF frames...",
      "Looking good! Optimizing palette colors across your animation...",
      "Your lighter GIF is taking shape — thanks for your patience!",
      "Almost there! Wrapping up your compressed animation.",
    ],
  },
  "video-compressor": {
    light: [
      "⚡ Off to a great start! Giving your video a space-friendly makeover...",
      "Halfway there! Your compressed video is coming together.",
      "Keeping motion crisp while trimming extra weight...",
      "Almost ready! Putting the finishing touches on your video.",
    ],
    balanced: [
      "🎬 Giving your video a more space-friendly makeover...",
      "Working on a smarter balance between quality and size...",
      "Your compressed video is taking shape!",
      "A little more polishing and your video is ready!",
    ],
    high: [
      "🎨 Quality takes craftsmanship! Compressing your detailed video...",
      "Looking good! Carefully balancing resolution and bitrate...",
      "Your compressed video is taking shape — thanks for letting us get the details right!",
      "Almost there! Finalizing your compressed video.",
    ],
  },
  "aspect-ratio": {
    light: [
      "⚡ Off to a great start! Finding the right frame for your video...",
      "Halfway there! Your video is taking on its new shape.",
      "Adjusting composition to match your chosen format...",
      "Almost ready in your selected aspect ratio!",
    ],
    balanced: [
      "🎞️ Finding the right frame for your video...",
      "Your video is taking on its new shape!",
      "Adjusting the frame to match your chosen format...",
      "Almost ready in your selected aspect ratio!",
    ],
    high: [
      "🎨 Framing with care! Rendering your high-resolution composition...",
      "Looking good! Keeping every detail aligned in your new aspect ratio...",
      "Your reframed video is taking shape — thanks for your patience!",
      "Almost there! Finalizing your exported aspect ratio.",
    ],
  },
};

export function getProgressMessage(
  tool: ToolKey,
  workload: WorkloadLevel,
  percent: number,
): string {
  const idx = milestoneIndex(percent);
  return MESSAGES[tool][workload][idx];
}

export const POSITIVE_CANCEL_MESSAGE =
  "Oops, you cancelled this one! No worries — your original file is safe. Ready whenever you are! 💛";

const SUCCESS_MESSAGES: Record<ToolKey, string> = {
  "mp4-to-gif": "🎉 It's ready! Your looping GIF is waiting for you.",
  "gif-compressor": "🎉 Beautifully done! Your lighter GIF is ready to download.",
  "video-compressor": "🎉 All finished! Your compressed video is ready to download.",
  "aspect-ratio": "🎉 Mission accomplished! Your reframed video is ready.",
};

export function getSuccessMessage(tool: ToolKey): string {
  return SUCCESS_MESSAGES[tool];
}

/**
 * Ensures progress percentages are strictly non-decreasing within a single operation.
 * Prevents multi-pass encoders or out-of-order async callbacks from moving backwards.
 */
export function createMonotonicProgress(onUpdate: (percent: number) => void) {
  let highWaterMark = 0;

  return {
    report(rawPercent: number) {
      if (!Number.isFinite(rawPercent)) return;
      const clamped = Math.max(0, Math.min(99, Math.round(rawPercent)));
      if (clamped > highWaterMark) {
        highWaterMark = clamped;
        onUpdate(highWaterMark);
      }
    },
    complete() {
      highWaterMark = 100;
      onUpdate(100);
    },
    reset() {
      highWaterMark = 0;
      onUpdate(0);
    },
  };
}
