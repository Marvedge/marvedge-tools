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

export type QualityTier = "low" | "medium" | "high";
export type Mp4ToGifQualityLabel =
  | "Low Quality"
  | "Medium Quality"
  | "High Quality"
  | "Extreme Quality";
export type Mp4ToGifPresetLabel = "Fast" | "Balanced" | "High Quality" | "Maximum Quality";

export interface Mp4ToGifQualityClassification {
  widthTier: QualityTier;
  fpsTier: QualityTier;
  colorsTier: QualityTier;
  score: number;
  qualityLabel: Mp4ToGifQualityLabel;
  presetLabel: Mp4ToGifPresetLabel;
  workload: WorkloadLevel;
}

/**
 * Classifies all 27 (3x3x3) Width x FPS x Colors combinations using a weighted score.
 */
export function classifyMp4ToGifQuality(params: {
  width: number;
  fps: number;
  colors: number;
}): Mp4ToGifQualityClassification {
  const widthTier: QualityTier = params.width <= 520 ? "low" : params.width <= 720 ? "medium" : "high";
  const fpsTier: QualityTier = params.fps <= 12 ? "low" : params.fps <= 18 ? "medium" : "high";
  const colorsTier: QualityTier = params.colors <= 80 ? "low" : params.colors <= 160 ? "medium" : "high";

  const tierScore = (t: QualityTier) => (t === "low" ? 1 : t === "medium" ? 2 : 3);
  const score = tierScore(widthTier) * 2 + tierScore(fpsTier) * 2 + tierScore(colorsTier);

  if (score <= 7) {
    return { widthTier, fpsTier, colorsTier, score, qualityLabel: "Low Quality", presetLabel: "Fast", workload: "light" };
  }
  if (score <= 10) {
    return { widthTier, fpsTier, colorsTier, score, qualityLabel: "Medium Quality", presetLabel: "Balanced", workload: "balanced" };
  }
  if (score <= 13) {
    return { widthTier, fpsTier, colorsTier, score, qualityLabel: "High Quality", presetLabel: "High Quality", workload: "high" };
  }
  return { widthTier, fpsTier, colorsTier, score, qualityLabel: "Extreme Quality", presetLabel: "Maximum Quality", workload: "high" };
}

export interface GifCompressorQualityClassification {
  qualityLabel: "Low Quality" | "Medium Quality" | "High Quality";
  presetLabel: "Fast" | "Balanced" | "High Quality";
  workload: WorkloadLevel;
  score: number;
}

/**
 * Classifies GIF Compressor settings (scale%, frame skip, colors) into Fast / Balanced / High Quality.
 */
export function classifyGifCompressorQuality(params: {
  scale: number;
  skip: number;
  colors: number;
}): GifCompressorQualityClassification {
  const scaleScore = params.scale <= 60 ? 1 : params.scale <= 85 ? 2 : 3;
  const skipScore = params.skip >= 3 ? 1 : params.skip === 2 ? 2 : 3;
  const colorsScore = params.colors <= 80 ? 1 : params.colors <= 160 ? 2 : 3;
  const score = scaleScore * 2 + skipScore * 2 + colorsScore;

  if (score <= 7) {
    return { qualityLabel: "Low Quality", presetLabel: "Fast", workload: "light", score };
  }
  if (score <= 11) {
    return { qualityLabel: "Medium Quality", presetLabel: "Balanced", workload: "balanced", score };
  }
  return { qualityLabel: "High Quality", presetLabel: "High Quality", workload: "high", score };
}

function decileIndex(percent: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 {
  const clamped = Math.max(0, Math.min(99, Math.floor(percent)));
  return Math.min(9, Math.floor(clamped / 10)) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

const DECILE_MESSAGES: Record<ToolKey, Record<WorkloadLevel, readonly string[]>> = {
  "mp4-to-gif": {
    light: [
      "Your video is ready! We're preparing an optimized GIF conversion.",
      "Your video frames are being processed with speed-focused settings.",
      "Your GIF is taking shape with efficient frame optimization.",
      "We're refining colors to create a compact, smooth animation.",
      "Your selected settings are helping keep processing efficient.",
      "More frames are ready! Your GIF conversion is progressing.",
      "We're bringing your optimized animation together.",
      "Your GIF is moving closer to completion.",
      "Finalizing your optimized animation and output.",
      "Your GIF is almost ready for download!",
    ],
    balanced: [
      "Your balanced conversion settings are ready. Let's create your GIF!",
      "We're decoding your video while preserving a smooth viewing experience.",
      "Your animation frames are being carefully prepared.",
      "We're balancing color detail and efficient GIF encoding.",
      "Your GIF is developing with a thoughtful quality-to-size balance.",
      "Frame processing continues with your selected balanced settings.",
      "We're refining the animation for a crisp, consistent result.",
      "Your GIF is progressing through its final encoding stages.",
      "We're bringing quality and file efficiency together.",
      "Your balanced GIF is nearly ready to download!",
    ],
    high: [
      "Your high-quality conversion is underway. We're preparing every detail.",
      "Your video is being decoded to preserve rich visual information.",
      "We're carefully preparing detailed animation frames.",
      "Your selected color depth is helping preserve visual richness.",
      "Detailed frame processing is building your high-quality GIF.",
      "We're preserving more visual detail throughout your animation.",
      "Your detailed GIF is progressing through careful encoding.",
      "We're refining the remaining frames for a polished result.",
      "Your high-detail animation is approaching completion.",
      "Final quality checks are underway. Your GIF is almost ready!",
    ],
  },
  "gif-compressor": {
    light: [
      "Your GIF is ready! We're preparing a faster compression workflow.",
      "We're analyzing your animation for efficient optimization.",
      "GIF frames are being processed with speed-focused settings.",
      "We're optimizing colors to reduce unnecessary file weight.",
      "Your animation is progressing through efficient compression.",
      "More frames are optimized! Your GIF is getting lighter.",
      "We're refining the compressed animation.",
      "Your optimized GIF is moving closer to completion.",
      "We're preparing the final compressed output.",
      "Your optimized GIF is almost ready to download!",
    ],
    balanced: [
      "Your balanced GIF optimization is getting started.",
      "We're analyzing frame structure and animation details.",
      "Your frames are being prepared for balanced compression.",
      "We're optimizing the color palette while respecting visual quality.",
      "Your GIF is progressing through balanced frame optimization.",
      "We're reducing unnecessary data while preserving animation smoothness.",
      "Your optimized frames are coming together.",
      "We're refining the balance between file size and visual detail.",
      "Your compressed animation is entering final preparation.",
      "Your balanced GIF is nearly ready for download!",
    ],
    high: [
      "Your high-quality GIF optimization is underway.",
      "We're examining your GIF to preserve important animation details.",
      "Every retained frame is being prepared with care.",
      "We're optimizing the color palette to maintain visual richness.",
      "Your animation is progressing with quality-focused compression.",
      "We're carefully preserving frame timing and visual consistency.",
      "Your detailed animation is moving through final optimization.",
      "We're refining the output while retaining your selected quality.",
      "Your high-quality compressed GIF is nearly assembled.",
      "Finalizing your animation for a crisp, polished download!",
    ],
  },
  "video-compressor": {
    light: [
      "Probing video codec & bitrate...",
      "Calculating target file size...",
      "Configuring fast 128 kbps audio...",
      "Decoding source video frames...",
      "Encoding compact video stream...",
      "Balancing bitrate & clarity...",
      "Writing compressed media chunks...",
      "Muxing audio & video tracks...",
      "Checking target size bounds...",
      "Finalizing share-ready video...",
    ],
    balanced: [
      "Probing video stream metadata...",
      "Computing optimal target bitrate...",
      "Initializing encoder pipeline...",
      "Decoding frames in real time...",
      "Compressing video frames...",
      "Maintaining visual clarity...",
      "Muxing 128 kbps audio track...",
      "Writing compressed output...",
      "Verifying container integrity...",
      "Finalizing your compressed video...",
    ],
    high: [
      "Probing large video stream...",
      "Planning high-efficiency bitrate cap...",
      "Initializing heavy encode pipeline...",
      "Decoding high-res frames (takes longer)...",
      "Compressing dense video frames...",
      "Controlling peak bitrate spikes...",
      "Muxing audio & video streams...",
      "Writing large output chunks...",
      "Verifying playback compatibility...",
      "Wrapping up your compressed video...",
    ],
  },
  "aspect-ratio": {
    light: [
      "Probing source dimensions...",
      "Setting up target aspect frame...",
      "Initializing canvas compositor...",
      "Rendering reframed video...",
      "Encoding 4 Mbps video stream...",
      "Preserving audio track...",
      "Writing reframed chunks...",
      "Checking aspect alignment...",
      "Muxing final media container...",
      "Finalizing reframed video...",
    ],
    balanced: [
      "Probing video & aspect ratio...",
      "Configuring blur/pad/crop layout...",
      "Starting real-time compositor...",
      "Rendering reframed frames...",
      "Encoding at 4 Mbps target...",
      "Syncing audio & video tracks...",
      "Writing output stream...",
      "Verifying frame boundaries...",
      "Finalizing media container...",
      "Almost done—preparing download...",
    ],
    high: [
      "Probing high-res source video...",
      "Preparing high-res aspect canvas...",
      "Initializing 4 Mbps recorder...",
      "Rendering full-res frames (takes longer)...",
      "Compositing background & crop...",
      "Encoding high-density frames...",
      "Syncing audio track...",
      "Writing large video chunks...",
      "Verifying container headers...",
      "Finalizing your reframed video...",
    ],
  },
};

export type VideoCompressorPresetKey = "light" | "balanced" | "strong" | "chat-web" | "standard";

const VIDEO_COMPRESSOR_PRESET_MESSAGES: Record<VideoCompressorPresetKey, readonly string[]> = {
  light: [
    "Your video is ready! We're preparing a quality-focused compression process.",
    "Analyzing your video to preserve its original viewing experience.",
    "Your video is being optimized with gentle compression settings.",
    "We're reducing unnecessary file data while retaining visual detail.",
    "Your video is progressing with quality preservation in focus.",
    "We're refining the output for a clean and natural playback experience.",
    "Your optimized video is taking shape with carefully balanced details.",
    "We're preparing your lighter video file while preserving clarity.",
    "Your quality-focused compression is approaching completion.",
    "Finalizing your video for a smooth, high-quality download.",
  ],
  balanced: [
    "Your balanced compression is underway. Let's optimize your video!",
    "Analyzing video characteristics for efficient size reduction.",
    "Your video is being encoded with a balanced quality profile.",
    "We're optimizing bitrate and resolution for an efficient output.",
    "Your video is progressing toward its selected size target.",
    "Quality and file efficiency are coming together in your output.",
    "We're refining the encoding for a consistent playback experience.",
    "Your compressed video is moving closer to the target size.",
    "We're completing the final stages of balanced optimization.",
    "Your balanced video output is almost ready to download!",
  ],
  strong: [
    "Strong compression selected! Preparing your video for significant size reduction.",
    "Analyzing encoding options to achieve your smaller file-size target.",
    "Your video is being processed with size-focused compression settings.",
    "We're optimizing bitrate and video dimensions for a lighter output.",
    "Your video is progressing toward a more compact file.",
    "Advanced encoding adjustments are helping reduce unnecessary data.",
    "Your smaller video output is taking shape.",
    "We're refining compression to approach your selected target.",
    "Your size-optimized video is entering its final processing stage.",
    "Finalizing your compact video for download!",
  ],
  "chat-web": [
    "Preparing your video for convenient sharing across platforms.",
    "Analyzing your video for efficient web-friendly encoding.",
    "Your video is being optimized for easier online sharing.",
    "We're adjusting encoding settings for a compact web-ready output.",
    "Your share-ready video is progressing toward its 25 MB target.",
    "We're refining the output for convenient uploads and transfers.",
    "Your web-friendly video is taking shape.",
    "We're bringing your compressed video closer to its sharing target.",
    "Your online-ready video is approaching its final stage.",
    "Your share-ready video is almost ready to go!",
  ],
  standard: [
    "Your standard compression is underway. Preparing your video output.",
    "Analyzing your source video for the selected 50 MB target.",
    "Your video is being encoded with standard compression settings.",
    "We're optimizing the output for a practical file size.",
    "Your video is progressing toward the selected 50 MB target.",
    "We're refining the encoding for a dependable viewing experience.",
    "Your standard compressed video is taking shape.",
    "We're checking the output against your selected size goal.",
    "Your video is moving through its final optimization stage.",
    "Your standard video output is almost ready for download!",
  ],
};

export function getVideoCompressorPresetMessage(
  preset: VideoCompressorPresetKey,
  percent: number,
): string {
  return VIDEO_COMPRESSOR_PRESET_MESSAGES[preset][decileIndex(percent)];
}

export function getDecileProgressMessage(
  tool: ToolKey,
  workload: WorkloadLevel,
  percent: number,
): string {
  return DECILE_MESSAGES[tool][workload][decileIndex(percent)];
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
