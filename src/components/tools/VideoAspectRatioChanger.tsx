"use client";


import { useEffect, useRef, useState } from "react";
import {
  encodeVideoToGif,
  probeVideo,
  validateVideoFile,
  validateInputFileSize,
  isMobileBrowser,
  MOBILE_SAFE_THRESHOLD_MB,
  DEFAULT_THRESHOLD_MB,
  GIFEncoder,
  quantize,
  applyPalette,
  type VideoMetadata,
} from "@/lib/video-core";
import { parseGIF, decompressFrame } from "gifuct-js";
import {
  estimateGifProcessingMemory,
  validateGifFile,
} from "@/lib/gif-memory";
import {
  computeLoopAction,
  playVideoSafely,
} from "@/lib/video-preview-loop";
import { loadSample } from "@/lib/samples";
import {
  canCompressToTarget,
  compressToTargetSize,
  type CompressionContainer,
} from "@/lib/video-core/compress-to-target";
import {
  Btn,
  CancelNote,
  Dropzone,
  DownloadBtn,
  SuccessMessage,
  ErrorNote,
  EstimatedOutputSize,
  Field,
  Panel,
  ProTip,
  SuccessNote,
  type ProTipItem,
  baseName,
  download,
  fmtBytes,
  inputCls,
  rangeCls,
  useScrollToResult,
} from "./ui";
import { estimateAspectRatioVideoSize } from "@/lib/output-estimate";
import {
  classifyAspectRatioWorkload,
  getProgressMessage,
  getSuccessMessage,
  POSITIVE_CANCEL_MESSAGE,
} from "@/lib/progress-messages";

const seek = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((res) => {
    if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return res();
    v.onseeked = () => res();
    v.currentTime = t;
  });

function useVideo() {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [dur, setDur] = useState(0);
  const [sampling, setSampling] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);

  const pick = (f?: File) => {
    if (!f) return;
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Safe teardown
      }
    }
    setFile(f);
    setUrl(URL.createObjectURL(f));
  };

  const pickSample = async () => {
    setSampling(true);
    try {
      pick(await loadSample("clip"));
    } finally {
      setSampling(false);
    }
  };
  const reset = () => {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Safe teardown
      }
    }
    setFile(null);
    setUrl("");
  };
  useEffect(() => {
    return () => {
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Teardown on unmount
        }
      }
    };
  }, [url]);
  return { file, url, dur, setDur, ref, pick, pickSample, sampling, reset };
}

type Res = { blob: Blob; url: string; name: string };

function ResultBox({ res, kind }: { res: Res; kind: "gif" | "video" }) {
  return (
    <div
      aria-live="polite"
      className="grid gap-3 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4"
    >
      {kind === "gif" ? (
        // eslint-disable-next-line @next/next/no-img-element -- Dynamic in-memory blob URL output
        <img
          key={res.url}
          src={res.url}
          alt="Converted GIF preview"
          className="max-h-80 rounded-lg border border-[#D6CCB5]"
        />
      ) : (
        <video src={res.url} controls className="max-h-80 rounded-lg bg-[#000000]" />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold tabular-nums text-[#000000]">
          {fmtBytes(res.blob.size)}
        </span>
        <DownloadBtn onClick={() => download(res.blob, res.name)} />
      </div>
    </div>
  );
}

/* ---------- MP4 → GIF ---------- */
export function getAspectRatioMilestoneMessage(pct: number): string {
  if (pct >= 100) return "Your resized video is ready!";
  if (pct >= 80) return "Almost there! Finalizing your converted video...";
  if (pct >= 60) return "Processing video frames for the selected aspect ratio...";
  if (pct >= 40) return "Adjusting frame composition and fill style...";
  if (pct >= 20) return "Analyzing video dimensions and target layout...";
  return "Preparing your video for the new aspect ratio...";
}

export const ASPECT_RATIOS = {
  "16:9": [1280, 720],
  "9:16": [720, 1280],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;

export type AspectRatioKey = keyof typeof ASPECT_RATIOS;
export type GradientType = "linear" | "radial";

export type AspectGradientConfig = {
  colors: string[];
  type: GradientType;
  angle: number;
};

type GradientPreset = { label: string; from: string; to: string };

const PLATFORM_GRADIENTS: Record<string, GradientPreset[]> = {
  Instagram: [
    { label: "IG Sunset", from: "#f97316", to: "#db2777" },
    { label: "IG Berry", from: "#ec4899", to: "#7c3aed" },
    { label: "IG Amber", from: "#f59e0b", to: "#ef4444" },
    { label: "IG Dusk", from: "#8b5cf6", to: "#ec4899" },
  ],
  YouTube: [
    { label: "YT Crimson", from: "#dc2626", to: "#18181b" },
    { label: "YT Cinema", from: "#18181b", to: "#3f3f46" },
    { label: "YT Studio", from: "#991b1b", to: "#09090b" },
    { label: "YT Slate", from: "#0f172a", to: "#dc2626" },
  ],
  Facebook: [
    { label: "FB Classic", from: "#1877f2", to: "#0f172a" },
    { label: "FB Sky", from: "#3b82f6", to: "#1d4ed8" },
    { label: "FB Indigo", from: "#1e3a8a", to: "#0284c7" },
    { label: "FB Clean", from: "#2563eb", to: "#60a5fa" },
  ],
  TikTok: [
    { label: "TT Neon", from: "#09090b", to: "#fe2c55" },
    { label: "TT Cyan", from: "#09090b", to: "#25f4ee" },
    { label: "TT Pulse", from: "#25f4ee", to: "#fe2c55" },
    { label: "TT Stage", from: "#18181b", to: "#3f3f46" },
  ],
  Snapchat: [
    { label: "Snap Gold", from: "#facc15", to: "#18181b" },
    { label: "Snap Pop", from: "#fde047", to: "#f97316" },
    { label: "Snap Night", from: "#09090b", to: "#eab308" },
    { label: "Snap Crisp", from: "#fef08a", to: "#ca8a04" },
  ],
  LinkedIn: [
    { label: "LI Pro", from: "#0a66c2", to: "#0f172a" },
    { label: "LI Navy", from: "#1e3a8a", to: "#334155" },
    { label: "LI Steel", from: "#0284c7", to: "#1e293b" },
    { label: "LI Slate", from: "#334155", to: "#0f172a" },
  ],
  Pinterest: [
    { label: "Pin Red", from: "#e60023", to: "#450a0a" },
    { label: "Pin Wine", from: "#9f1239", to: "#881337" },
    { label: "Pin Warm", from: "#e60023", to: "#f97316" },
    { label: "Pin Rose", from: "#be123c", to: "#18181b" },
  ],
  Twitter: [
    { label: "X Noir", from: "#09090b", to: "#27272a" },
    { label: "X Midnight", from: "#0f172a", to: "#1e293b" },
    { label: "X Blue", from: "#1d9bf0", to: "#0f172a" },
    { label: "X Carbon", from: "#18181b", to: "#3f3f46" },
  ],
  Custom: [
    { label: "Midnight", from: "#1e293b", to: "#7c3aed" },
    { label: "Sunset", from: "#f97316", to: "#db2777" },
    { label: "Ocean", from: "#0284c7", to: "#0d9488" },
    { label: "Emerald", from: "#065f46", to: "#10b981" },
  ],
};

function getPlatformGradientPresets(platform: string, formatName?: string): GradientPreset[] {
  const base = PLATFORM_GRADIENTS[platform] ?? PLATFORM_GRADIENTS.Custom;
  if (formatName && /ad|promoted|in-stream|spark/i.test(formatName)) {
    return [
      { label: "Ad Contrast", from: "#09090b", to: base[0].from },
      ...base.slice(0, 3),
    ];
  }
  if (formatName && /reels|shorts|stories|snap/i.test(formatName)) {
    return [
      base[0],
      { label: "Vertical Glow", from: base[0].from, to: base[1].to },
      ...base.slice(2),
    ];
  }
  return base;
}

export type AspectFillMode = "blur" | "pad" | "gradient" | "image" | "crop";

const PALETTE_STORAGE_KEY = "marvedge-video-custom-palettes";

type SavedPalette = {
  id: string;
  name: string;
  colors: string[];
  gradientType: GradientType;
  angle: number;
};

function loadSavedPalettes(): SavedPalette[] {
  try {
    const value = JSON.parse(localStorage.getItem(PALETTE_STORAGE_KEY) || "[]");

    if (!Array.isArray(value)) return [];

    return value.filter(
      (palette): palette is SavedPalette =>
        typeof palette?.id === "string" &&
        typeof palette?.name === "string" &&
        Array.isArray(palette?.colors) &&
        palette.colors.length >= 2 &&
        palette.colors.length <= 8 &&
        palette.colors.every(
          (color: unknown) =>
            typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color),
        ) &&
        (palette.gradientType === "linear" || palette.gradientType === "radial") &&
        typeof palette.angle === "number" &&
        Number.isFinite(palette.angle),
    );
  } catch {
    return [];
  }
}

function savePalettes(palettes: SavedPalette[]) {
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(palettes));
  } catch (error) {
    console.error("Unable to save custom palettes:", error);
  }
}

export function paintAspectFrame(
  ctx: CanvasRenderingContext2D,
  vid: HTMLVideoElement,
  W: number,
  H: number,
  mode: AspectFillMode,
  color: string,
  bgOpts?: {
    gradFrom?: string;
    gradTo?: string;
    bgImage?: HTMLImageElement | null;
    gradient?: AspectGradientConfig;
  },
) {
  const vw = vid.videoWidth;
  const vh = vid.videoHeight;
  if (!vw || !vh) return;
  const cover = Math.max(W / vw, H / vh);
  const contain = Math.min(W / vw, H / vh);
  if (mode === "crop") {
    ctx.drawImage(vid, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover);
    return;
  }
  if (mode === "blur") {
    ctx.save();
    ctx.filter = "blur(24px) brightness(0.7)";
    ctx.drawImage(vid, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover);
    ctx.restore();
  } else if (mode === "gradient") {
    const gradient = bgOpts?.gradient;
    if (gradient && gradient.colors.length >= 2) {
      let canvasGradient: CanvasGradient;
      if (gradient.type === "radial") {
        canvasGradient = ctx.createRadialGradient(
          W / 2,
          H / 2,
          0,
          W / 2,
          H / 2,
          Math.max(W, H) / 2,
        );
      } else {
        const radians = (gradient.angle * Math.PI) / 180;
        const dx = (Math.cos(radians) * W) / 2;
        const dy = (Math.sin(radians) * H) / 2;
        canvasGradient = ctx.createLinearGradient(
          W / 2 - dx,
          H / 2 - dy,
          W / 2 + dx,
          H / 2 + dy,
        );
      }
      gradient.colors.forEach((value, index) => {
        canvasGradient.addColorStop(index / (gradient.colors.length - 1), value);
      });
      ctx.fillStyle = canvasGradient;
    } else {
      const canvasGradient = ctx.createLinearGradient(0, 0, W, H);
      canvasGradient.addColorStop(0, bgOpts?.gradFrom || "#1e293b");
      canvasGradient.addColorStop(1, bgOpts?.gradTo || "#7c3aed");
      ctx.fillStyle = canvasGradient;
    }
    ctx.fillRect(0, 0, W, H);
  } else if (mode === "image" && bgOpts?.bgImage && bgOpts.bgImage.complete && bgOpts.bgImage.naturalWidth > 0) {
    const img = bgOpts.bgImage;
    const imgCover = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    ctx.drawImage(
      img,
      (W - img.naturalWidth * imgCover) / 2,
      (H - img.naturalHeight * imgCover) / 2,
      img.naturalWidth * imgCover,
      img.naturalHeight * imgCover,
    );
  } else {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(vid, (W - vw * contain) / 2, (H - vh * contain) / 2, vw * contain, vh * contain);
}

export type ExportVideoFormat = "mp4" | "mov" | "m4v";

const EXPORT_FORMAT_MIMES: Record<ExportVideoFormat, string[]> = {
  mp4: ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4"],
  mov: ["video/quicktime;codecs=avc1", "video/quicktime"],
  m4v: ["video/x-m4v;codecs=avc1", "video/x-m4v"],
};

export function getExportContainerSupport(fmt: ExportVideoFormat): {
  supported: boolean;
  mimeType: string | null;
  requiresRemux?: boolean;
} {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { supported: false, mimeType: null };
  }
  for (const mime of EXPORT_FORMAT_MIMES[fmt]) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return { supported: true, mimeType: mime, requiresRemux: false };
    }
  }
  // MOV and M4V are ISO BMFF containers; if MediaRecorder supports video/mp4,
  // we can remux the ftyp box brand cleanly into QuickTime ('qt  ') or M4V ('M4V ').
  if (fmt === "mov" || fmt === "m4v") {
    for (const mp4Mime of EXPORT_FORMAT_MIMES.mp4) {
      if (MediaRecorder.isTypeSupported(mp4Mime)) {
        return { supported: true, mimeType: mp4Mime, requiresRemux: true };
      }
    }
  }
  return { supported: false, mimeType: null };
}

export async function remuxIsoBmffContainer(
  blob: Blob,
  target: ExportVideoFormat,
): Promise<Blob> {
  if (target === "mp4") {
    return blob.type.startsWith("video/mp4") ? blob : new Blob([blob], { type: "video/mp4" });
  }
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const targetMime = target === "mov" ? "video/quicktime" : "video/x-m4v";
  const brand = target === "mov" ? [0x71, 0x74, 0x20, 0x20] : [0x4d, 0x34, 0x56, 0x20]; // 'qt  ' | 'M4V '

  // Verify ISO BMFF 'ftyp' box at offset 4..7 and rewrite major brand (8..11)
  if (
    bytes.length >= 16 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    bytes.set(brand, 8);
  }
  return new Blob([bytes], { type: targetMime });
}

async function recordVideo(
  vid: HTMLVideoElement,
  w: number,
  h: number,
  bitrate: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  onProgress: (p: number) => void,
  signal?: AbortSignal,
  preferredMimeType?: string,
): Promise<Blob> {
  if (signal?.aborted) {
    throw new DOMException("Export cancelled", "AbortError");
  }
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Video recording is not supported in this browser.");
  }

  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  if (typeof c.captureStream !== "function") {
    c.width = 0;
    c.height = 0;
    throw new Error("Canvas stream capture is not supported in this browser.");
  }

  const ctx = c.getContext("2d");
  if (!ctx) {
    c.width = 0;
    c.height = 0;
    throw new Error("Could not acquire 2D canvas context for video export.");
  }

  const stream = c.captureStream(30);
  try {
    const captureVid = vid as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const vs = captureVid.captureStream?.() ?? captureVid.mozCaptureStream?.();
    vs?.getAudioTracks().forEach((t) => stream.addTrack(t));
  } catch {
    // Some browsers restrict audio track capture on local video elements.
  }

  const mime =
    preferredMimeType ||
    (["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(
      (m) => MediaRecorder.isTypeSupported(m),
    ) ??
      "");
  if (!mime) {
    stream.getTracks().forEach((t) => t.stop());
    c.width = 0;
    c.height = 0;
    throw new Error("This browser does not support MP4 or WebM video recording.");
  }

  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const prevMuted = vid.muted;
  let raf = 0;
  let settled = false;

  const cleanup = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    vid.onended = null;
    try {
      vid.pause();
    } catch {
      // Ignore pause errors in non-media test environments
    }
    vid.muted = prevMuted;
    stream.getTracks().forEach((t) => t.stop());
    c.width = 0;
    c.height = 0;
  };

  await seek(vid, 0);
  if (signal?.aborted) {
    cleanup();
    throw new DOMException("Export cancelled", "AbortError");
  }

  vid.muted = false;

  return new Promise<Blob>((resolve, reject) => {
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      try {
        if (rec.state === "recording") rec.stop();
      } catch {
        // Ignore stop errors during abort
      }
      cleanup();
      reject(new DOMException("Export cancelled", "AbortError"));
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    rec.onerror = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(new Error("An error occurred while recording the exported video."));
    };

    rec.onstop = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      cleanup();
      const blob = new Blob(chunks, { type: mime.split(";")[0] ?? "video/webm" });
      if (!blob.size) {
        reject(new Error("The exported video is empty. Please try again."));
        return;
      }
      resolve(blob);
    };

    const loop = () => {
      if (settled || signal?.aborted) return;
      draw(ctx);
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        onProgress(Math.min(99, Math.round((vid.currentTime / vid.duration) * 100)));
      }
      raf = requestAnimationFrame(loop);
    };

    vid.onended = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (rec.state === "recording") {
        rec.stop();
      }
    };

    draw(ctx);
    rec.start(500);
    vid.play().then(
      () => {
        if (!settled && !signal?.aborted) {
          loop();
        }
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        try {
          if (rec.state === "recording") rec.stop();
        } catch {
          // Ignore stop errors
        }
        cleanup();
        reject(err instanceof Error ? err : new Error("Could not play video for export."));
      },
    );
  });
}
const extOf = (b: Blob) => (b.type.includes("mp4") ? "mp4" : "webm");

const ASPECT_RATIO_TIPS: readonly ProTipItem[] = [
  {
    body: (
      <>
        <strong>16:9</strong> for landscape, <strong>9:16</strong> for vertical,{" "}
        <strong>1:1</strong> for square.
      </>
    ),
  },
  {
    heading: "Output Dimensions",
    body: (
      <>
        <strong>Higher dimensions</strong> may increase processing time and file size.
      </>
    ),
  },
  {
    body: (
      <>
        Keep <strong>key subjects</strong> inside the visible frame.
      </>
    ),
  },
  {
    heading: "Choose Wisely",
    body: (
      <>
        Match dimensions to your <strong>target platform</strong> instead of maxing out.
      </>
    ),
  },
  {
    heading: "Faster Processing",
    body: (
      <>
        <strong>Smaller dimensions</strong> can often make processing faster.
      </>
    ),
  },
  {
    heading: "Preview First",
    body: (
      <>
        Check <strong>cropping and framing</strong> before exporting.
      </>
    ),
  },
];

function PlatformLogo({ name }: { name: string }) {
  switch (name) {
    case "YouTube":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8z" fill="#FF0000" />
          <path d="M9.75 15.5V8.5l6.25 3.5-6.25 3.5z" fill="#FFFFFF" />
        </svg>
      );
    case "Instagram":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient id="ig-grad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#FD5949" />
              <stop offset="50%" stopColor="#D6249F" />
              <stop offset="100%" stopColor="#285AEB" />
            </linearGradient>
          </defs>
          <rect width="24" height="24" rx="6" fill="url(#ig-grad)" />
          <circle cx="12" cy="12" r="4.5" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="17.5" cy="6.5" r="1.2" fill="#FFFFFF" />
        </svg>
      );
    case "Facebook":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="12" fill="#1877F2" />
          <path d="M15.1 12.7l.5-3.2h-3.1V7.4c0-.9.4-1.7 1.8-1.7h1.4V2.9s-1.3-.2-2.5-.2c-2.5 0-4.2 1.5-4.2 4.3v2.5H6.2v3.2H9V20.5h3.5v-7.8h2.6z" fill="#FFFFFF" />
        </svg>
      );
    case "Twitter":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" rx="5" fill="#000000" />
          <path d="M17.2 5.5h2.2l-4.8 5.5 5.6 7.5h-4.4l-3.4-4.5-4 4.5H6.2l5.1-5.9-5.4-7.1h4.5l3.1 4.1 3.7-4.1zm-.8 11.7h1.2L9.7 6.8H8.4l8 10.4z" fill="#FFFFFF" />
        </svg>
      );
    case "LinkedIn":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" rx="4" fill="#0A66C2" />
          <path d="M6.9 9.5H4.2V19h2.7V9.5zm-1.3-4.3a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM19.8 13.5c0-2.6-1.4-4.1-3.6-4.1-1.6 0-2.4.9-2.8 1.5V9.5h-2.6c0 .8 0 9.5 0 9.5h2.6v-5.3c0-.3 0-.6.1-.8.2-.6.8-1.2 1.7-1.2 1.2 0 1.7.9 1.7 2.2V19h2.9v-5.5z" fill="#FFFFFF" />
        </svg>
      );
    case "Pinterest":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="12" fill="#E60023" />
          <path d="M12.3 5.5c-3.7 0-5.8 2.5-5.8 4.9 0 1.4.6 2.6 1.7 3.1.2.1.3 0 .4-.2l.3-1c0-.1 0-.2-.1-.3-.4-.4-.6-1-.6-1.7 0-2.1 1.6-3.7 4-3.7 2.1 0 3.4 1.3 3.4 3.1 0 2.3-1.1 4.1-2.6 4.1-.8 0-1.4-.7-1.2-1.5.2-.9.7-1.9.7-2.6 0-.6-.3-1.1-1-1.1-.8 0-1.4.8-1.4 1.9 0 .7.2 1.2.2 1.2l-1 4.1c-.2 1-.1 2.2 0 2.3 0 .1.1.1.2 0 .1-.1 1-1.3 1.3-2.3l.5-1.9c.3.5 1.1.9 1.9.9 2.5 0 4.3-2.3 4.3-5.3 0-2.5-2.1-4.5-5.2-4.5z" fill="#FFFFFF" />
        </svg>
      );
    case "TikTok":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" rx="5" fill="#000000" />
          <path d="M16.6 8.2a3.8 3.8 0 0 1-2.2-2.4h-2.1v8.7a2.1 2.1 0 1 1-1.5-2V10.3a4.3 4.3 0 1 0 3.7 4.2V9.9a5.8 5.8 0 0 0 3.3 1v-2.1c-.4 0-.8-.2-1.2-.6z" fill="#25F4EE" />
          <path d="M15.8 8.2a3.8 3.8 0 0 1-2.2-2.4h-1.8v8.7a2.1 2.1 0 1 1-1.5-2V10.3a4.3 4.3 0 1 0 3.7 4.2V9.9a5.8 5.8 0 0 0 3.3 1V8.8c-.5 0-1-.2-1.5-.6z" fill="#FE2C55" opacity="0.85" />
        </svg>
      );
    case "Snapchat":
      return (
        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" rx="5" fill="#FFFC00" />
          <path d="M12 5.2c-2.2 0-3.7 1.5-3.7 3.8v1.3c-.4.2-.8.1-1.1.1-.3 0-.5.2-.4.5.1.3.5.5.9.6.2.1.3.2.2.4-.5 1.2-1.4 2-2.5 2.4-.3.1-.4.4-.2.6.4.4 1.2.6 1.9.8.2.1.3.3.3.5.1.4.3.6.7.6.4 0 .9-.2 1.6-.2.7 0 1.3.5 2.3.5s1.6-.5 2.3-.5c.7 0 1.2.2 1.6.2.4 0 .6-.2.7-.6 0-.2.1-.4.3-.5.7-.2 1.5-.4 1.9-.8.2-.2.1-.5-.2-.6-1.1-.4-2-1.2-2.5-2.4-.1-.2 0-.3.2-.4.4-.1.8-.3.9-.6.1-.3-.1-.5-.4-.5-.3 0-.7.1-1.1-.1V9c0-2.3-1.5-3.8-3.7-3.8z" fill="#FFFFFF" stroke="#000000" strokeWidth="1.1" />
        </svg>
      );
    default:
      return (
        <svg className="h-5 w-5 shrink-0 text-[#000000]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M8 9h8v6H8z" />
        </svg>
      );
  }
}

function FormatIcon({ label, ratio }: { label: string; ratio: AspectRatioKey }) {
  const lower = label.toLowerCase();
  if (lower.includes("ad") || lower.includes("promoted")) {
    return (
      <svg className="h-4 w-4 shrink-0 text-[#537190]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m3 11 18-5v12L3 14v-3z" />
        <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
      </svg>
    );
  }
  if (lower.includes("stories") || lower.includes("snap")) {
    return (
      <svg className="h-4 w-4 shrink-0 text-[#D6249F]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="6" y="2" width="12" height="20" rx="3" />
        <circle cx="12" cy="18" r="1" />
      </svg>
    );
  }
  if (lower.includes("cover")) {
    return (
      <svg className="h-4 w-4 shrink-0 text-[#1877F2]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="5" width="20" height="12" rx="2" />
        <path d="M6 17v2h12v-2" />
      </svg>
    );
  }
  if (ratio === "1:1") {
    return (
      <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="2" />
      </svg>
    );
  }
  if (ratio === "9:16" || ratio === "4:5") {
    return (
      <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="6" y="3" width="12" height="18" rx="2" />
      </svg>
    );
  }
  return (
    <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <polygon points="10 9 15 12 10 15 10 9" fill="currentColor" />
    </svg>
  );
}

export function AspectRatio() {
  const v = useVideo();
  const [ratio, setRatio] = useState<AspectRatioKey>("9:16");
  const [platform, setPlatform] = useState<string>("Custom");
  const [platformMenuOpen, setPlatformMenuOpen] = useState<boolean>(false);
  const [formatMenuOpen, setFormatMenuOpen] = useState<boolean>(false);
  const dropdownContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!platformMenuOpen && !formatMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (dropdownContainerRef.current && !dropdownContainerRef.current.contains(e.target as Node)) {
        setPlatformMenuOpen(false);
        setFormatMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPlatformMenuOpen(false);
        setFormatMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [platformMenuOpen, formatMenuOpen]);
  const [formatIdx, setFormatIdx] = useState<number>(0);
  const [customW, setCustomW] = useState<number>(1080);
  const [customH, setCustomH] = useState<number>(1920);
  const [lockRatio, setLockRatio] = useState<boolean>(true);
  const [mode, setMode] = useState<AspectFillMode>("blur");
  const [exportFormat, setExportFormat] = useState<ExportVideoFormat>("mp4");
  const [color, setColor] = useState("#000000");
  const [gradientColors, setGradientColors] = useState<string[]>([
    "#1e293b",
    "#7c3aed",
  ]);
  const [gradientType, setGradientType] = useState<GradientType>("linear");
  const [gradientAngle, setGradientAngle] = useState(45);
  const [paletteName, setPaletteName] = useState("");
  const [savedPalettes, setSavedPalettes] = useState<SavedPalette[]>([]);
  const [selectedPaletteId, setSelectedPaletteId] = useState("");
  const [palettesLoaded, setPalettesLoaded] = useState(false);
  const [gradFrom, setGradFrom] = useState("#1e293b");
  const [gradTo, setGradTo] = useState("#7c3aed");
  const [bgImageUrl, setBgImageUrl] = useState<string>("");
  const [bgImageEl, setBgImageEl] = useState<HTMLImageElement | null>(null);
  const bgImageInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!bgImageUrl) {
      setBgImageEl(null);
      return;
    }
    const img = new Image();
    img.onload = () => setBgImageEl(img);
    img.src = bgImageUrl;
    return () => {
      try {
        URL.revokeObjectURL(bgImageUrl);
      } catch {
        // teardown
      }
    };
  }, [bgImageUrl]);
  const [p, setP] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const resultRef = useScrollToResult(res?.url);
  const [err, setErr] = useState<string | null>(null);
  const [meta, setMeta] = useState<VideoMetadata | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pickSeqRef = useRef(0);

  useEffect(() => {
    setSavedPalettes(loadSavedPalettes());
    setPalettesLoaded(true);
  }, []);

  useEffect(() => {
    if (palettesLoaded) {
      savePalettes(savedPalettes);
    }
  }, [savedPalettes, palettesLoaded]);

  const updateGradientColor = (index: number, value: string) => {
    const updated = gradientColors.map((color, i) =>
      i === index ? value : color,
    );
    setGradientColors(updated);
    setGradFrom(updated[0] ?? "#1e293b");
    setGradTo(updated[updated.length - 1] ?? "#7c3aed");
  };

  const addGradientColor = () => {
    if (gradientColors.length >= 8) return;
    setGradientColors([...gradientColors, "#7895B2"]);
    setGradTo("#7895B2");
  };

  const removeGradientColor = (index: number) => {
    if (gradientColors.length <= 2) return;
    const updated = gradientColors.filter((_, i) => i !== index);
    setGradientColors(updated);
    setGradFrom(updated[0] ?? "#1e293b");
    setGradTo(updated[updated.length - 1] ?? "#7c3aed");
  };

  const saveCurrentPalette = () => {
    const name = paletteName.trim();
    if (!name) return;

    const palette: SavedPalette = {
      id: crypto.randomUUID(),
      name,
      colors: [...gradientColors],
      gradientType,
      angle: gradientAngle,
    };

    setSavedPalettes((current) => [...current, palette]);
    setSelectedPaletteId(palette.id);
    setPaletteName("");
  };

  const applyPalette = (id: string) => {
    const palette = savedPalettes.find((item) => item.id === id);
    if (!palette) return;

    setGradientColors([...palette.colors]);
    setGradientType(palette.gradientType);
    setGradientAngle(palette.angle);
    setGradFrom(palette.colors[0] ?? "#1e293b");
    setGradTo(palette.colors[palette.colors.length - 1] ?? "#7c3aed");
    setSelectedPaletteId(id);
  };

  const deletePalette = (id: string) => {
    setSavedPalettes((current) =>
      current.filter((palette) => palette.id !== id),
    );

    if (selectedPaletteId === id) {
      setSelectedPaletteId("");
    }
  };

  // Revoke exported result URL whenever replaced or unmounted.
  useEffect(() => {
    return () => {
      if (res?.url) {
        try {
          URL.revokeObjectURL(res.url);
        } catch {
          // Safe teardown
        }
      }
    };
  }, [res]);

  // Abort any active export on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const handleFile = async (f?: File) => {
    if (!f) return;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setP(0);
    setProgressStatus("");
    setErr(null);
    setRes(null);
    setMeta(null);

    const validation = validateVideoFile(f);
    if (!validation.valid) {
      setErr(validation.error ?? "Invalid video file.");
      return;
    }

    const seq = ++pickSeqRef.current;
    try {
      const probed = await probeVideo(f);
      if (seq !== pickSeqRef.current) return;
      setMeta(probed);
      v.pick(f);
    } catch (e) {
      if (seq !== pickSeqRef.current) return;
      setErr(e instanceof Error ? e.message : "Could not read video metadata.");
    }
  };

  const handleSample = async () => {
    setErr(null);
    const seq = ++pickSeqRef.current;
    try {
      const sampleFile = await loadSample("clip");
      if (seq !== pickSeqRef.current) return;
      await handleFile(sampleFile);
    } catch (e) {
      if (seq !== pickSeqRef.current) return;
      setErr(e instanceof Error ? e.message : "Could not load the sample clip.");
    }
  };

  const handleReset = () => {
    pickSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setP(0);
    setProgressStatus("");
    setErr(null);
    setRes(null);
    setMeta(null);
    v.reset();
  };

  const cancelExport = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setP(0);
    setProgressStatus("");
  };

  useEffect(() => {
    const vid = v.ref.current;
    const c = preview.current;
    if (!vid || !c) return;
    const container = getExportContainerSupport(exportFormat);
    if (!container.supported || !container.mimeType) {
      setErr(
        `${exportFormat.toUpperCase()} container export is not supported by this browser's MediaRecorder. Please select a supported format (such as MP4).`,
      );
      return;
    }

    const [W, H] = platform === "Custom" ? [customW, customH] : ASPECT_RATIOS[ratio];
    c.width = W / 4;
    c.height = H / 4;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const renderFrame = () => {
      ctx.save();
      ctx.scale(0.25, 0.25);
      paintAspectFrame(ctx, vid, W, H, mode, color, {
        gradFrom,
        gradTo,
        bgImage: bgImageEl,
        gradient: {
          colors: gradientColors,
          type: gradientType,
          angle: gradientAngle,
        },
      });
      ctx.restore();
    };
    const loop = () => {
      renderFrame();
      raf = requestAnimationFrame(loop);
    };
    vid.addEventListener("loadeddata", renderFrame);
    loop();
    return () => {
      cancelAnimationFrame(raf);
      vid.removeEventListener("loadeddata", renderFrame);
    };
  }, [
    v.url,
    ratio,
    platform,
    customW,
    customH,
    mode,
    exportFormat,
    color,
    v.ref,
    gradientColors,
    gradientType,
    gradientAngle,
    gradFrom,
    gradTo,
    bgImageEl,
  ]);

  const run = async () => {
    const vid = v.ref.current;
    if (!vid || !v.file) return;
    if (!vid.videoWidth || !vid.videoHeight) {
      setErr("Wait until the video finishes loading before exporting.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const container = getExportContainerSupport(exportFormat);
    if (!container.supported || !container.mimeType) {
      setErr(
        `${exportFormat.toUpperCase()} container export is not supported by this browser's MediaRecorder. Please select a supported format (such as MP4).`,
      );
      return;
    }

    const [W, H] = platform === "Custom" ? [customW, customH] : ASPECT_RATIOS[ratio];
    setBusy(true);
    setP(5);
    setProgressStatus("Preparing your video for reframing...");
    setErr(null);
    setRes(null);

    try {
      setP(10);
      setProgressStatus("Analyzing video dimensions and aspect ratio...");
      setP(15);
      setProgressStatus("Calculating your new frame layout...");
      const rawBlob = await recordVideo(
        vid,
        W,
        H,
        4e6,
        (ctx) =>
          paintAspectFrame(ctx, vid, W, H, mode, color, {
            gradFrom,
            gradTo,
            bgImage: bgImageEl,
            gradient: {
              colors: gradientColors,
              type: gradientType,
              angle: gradientAngle,
            },
          }),
        (rawPct) => {
          if (controller.signal.aborted) return;
          const clamped = Math.min(100, Math.max(0, rawPct));
          const mapped = Math.min(95, Math.max(15, Math.round(15 + (clamped / 100) * 80)));
          setP((prev) => Math.max(prev, mapped));
          setProgressStatus("Reframing and rendering your video...");
        },
        controller.signal,
        container.mimeType,
      );
      if (controller.signal.aborted) return;
      setP(98);
      setProgressStatus("Finalizing your video export...");
      const blob = container.requiresRemux
        ? await remuxIsoBmffContainer(rawBlob, exportFormat)
        : rawBlob;
      setP(100);
      setProgressStatus("Your video is ready to download!");
      setRes({
        blob,
        url: URL.createObjectURL(blob),
        name: `${baseName(v.file.name)}-${ratio.replace(":", "x")}.${exportFormat}`,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setP(0);
        setProgressStatus("");
      } else {
        setP(0);
        setProgressStatus("");
        setErr(e instanceof Error ? e.message : "Failed to export video.");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setBusy(false);
    }
  };

  const [outW, outH] = platform === "Custom" ? [customW, customH] : ASPECT_RATIOS[ratio];

  return (
    <Panel>
      <input
        ref={videoFileInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />
      {!v.url ? (
        <Dropzone
          accept="video/*"
          label="Choose your frame. Make every video fit perfectly."
          hint="MP4, MOV, or WebM · Up to 1 GB"
          onFiles={([f]) => {
            void handleFile(f);
          }}
          showUploadButton
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr_280px]">
          <div className="grid min-w-0 content-start gap-2">
            <video
              ref={v.ref}
              src={v.url}
              controls
              muted
              playsInline
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) v.setDur(d);
              }}
              className="w-full rounded-2xl border border-[#D6CCB5] bg-[#000000]"
            />
            {meta && (
              <p className="text-xs font-medium text-[#4A4740] tabular-nums">
                Source: {meta.width} × {meta.height} px · {meta.aspectRatio.toFixed(2)}:1
              </p>
            )}
          </div>
          <div className="grid-dots flex items-center justify-center rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
            <canvas
              ref={preview}
              style={{ aspectRatio: `${outW} / ${outH}` }}
              className="max-h-80 max-w-full rounded-lg border border-[#D6CCB5] shadow-sm"
            />
          </div>
          <div className="grid min-w-0 w-full content-start gap-4">
            <Field label="Aspect ratio">
              <div className="flex flex-wrap gap-2">
                {(Object.keys(ASPECT_RATIOS) as AspectRatioKey[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={ratio === r}
                    onClick={() => setRatio(r)}
                    className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${ratio === r
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
                      }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </Field>
            {(() => {
              const PLATFORMS: Record<string, readonly { label: string; ratio: AspectRatioKey }[]> = {
                Custom: [],
                YouTube: [
                  { label: "YouTube Shorts — 9:16", ratio: "9:16" },
                  { label: "Standard YouTube Video — 16:9", ratio: "16:9" },
                  { label: "Square Video — 1:1", ratio: "1:1" },
                  { label: "Skippable In-stream Ad — 16:9", ratio: "16:9" },
                  { label: "Vertical Video Ad — 9:16", ratio: "9:16" },
                ],
                Instagram: [
                  { label: "Instagram Reels — 9:16", ratio: "9:16" },
                  { label: "Instagram Stories — 9:16", ratio: "9:16" },
                  { label: "Feed Portrait Post — 4:5", ratio: "4:5" },
                  { label: "Feed Square Post — 1:1", ratio: "1:1" },
                  { label: "Feed Landscape Post — 16:9", ratio: "16:9" },
                  { label: "Reels Ads — 9:16", ratio: "9:16" },
                  { label: "Stories Ads — 9:16", ratio: "9:16" },
                  { label: "Feed Ads — 4:5", ratio: "4:5" },
                ],
                Facebook: [
                  { label: "Facebook Reels — 9:16", ratio: "9:16" },
                  { label: "Facebook Stories — 9:16", ratio: "9:16" },
                  { label: "Feed Portrait Video — 4:5", ratio: "4:5" },
                  { label: "Feed Square Video — 1:1", ratio: "1:1" },
                  { label: "Feed Landscape Video — 16:9", ratio: "16:9" },
                  { label: "Cover Video — 16:9", ratio: "16:9" },
                  { label: "Feed Ads — 4:5", ratio: "4:5" },
                  { label: "Stories Ads — 9:16", ratio: "9:16" },
                ],
                TikTok: [
                  { label: "TikTok Video — 9:16", ratio: "9:16" },
                  { label: "In-Feed Video — 9:16", ratio: "9:16" },
                  { label: "Stories — 9:16", ratio: "9:16" },
                  { label: "Spark Ads — 9:16", ratio: "9:16" },
                  { label: "Feed Ads — 9:16", ratio: "9:16" },
                ],
                Twitter: [
                  { label: "Tweet Video Landscape — 16:9", ratio: "16:9" },
                  { label: "Tweet Video Square — 1:1", ratio: "1:1" },
                  { label: "Tweet Video Portrait — 4:5", ratio: "4:5" },
                  { label: "Tweet Video Vertical — 9:16", ratio: "9:16" },
                  { label: "Promoted Video Landscape — 16:9", ratio: "16:9" },
                  { label: "Promoted Video Square — 1:1", ratio: "1:1" },
                  { label: "Promoted Video Vertical — 9:16", ratio: "9:16" },
                  { label: "In-Stream Video Ads Landscape — 16:9", ratio: "16:9" },
                ],
                LinkedIn: [
                  { label: "Shared Video Landscape Wide — 16:9", ratio: "16:9" },
                  { label: "Shared Video Landscape — 4:3", ratio: "16:9" },
                  { label: "Shared Video Square — 1:1", ratio: "1:1" },
                  { label: "Shared Video Portrait — 4:5", ratio: "4:5" },
                  { label: "Shared Video Vertical — 9:16", ratio: "9:16" },
                  { label: "Video Ad Landscape 360p — 4:3", ratio: "16:9" },
                  { label: "Video Ad Landscape 480p — 4:3", ratio: "16:9" },
                  { label: "Video Ad Landscape 720p — 4:3", ratio: "16:9" },
                ],
                Pinterest: [
                  { label: "Video Pin Widescreen — 16:9", ratio: "16:9" },
                  { label: "Video Pin Square — 1:1", ratio: "1:1" },
                  { label: "Video Pin Portrait — 4:5", ratio: "4:5" },
                  { label: "Video Pin Vertical Landscape — 2:3", ratio: "4:5" },
                  { label: "Video Pin Vertical — 9:16", ratio: "9:16" },
                  { label: "Promoted Video Widescreen — 16:9", ratio: "16:9" },
                  { label: "Promoted Video Square — 1:1", ratio: "1:1" },
                  { label: "Promoted Video Portrait — 4:5", ratio: "4:5" },
                ],
                Snapchat: [
                  { label: "Snap Video — 9:16", ratio: "9:16" },
                  { label: "Spotlight Video — 9:16", ratio: "9:16" },
                  { label: "Story Video — 9:16", ratio: "9:16" },
                  { label: "Video Ad — 9:16", ratio: "9:16" },
                  { label: "Long Form Video Ad — 9:16", ratio: "9:16" },
                ],
              };
              const formats = PLATFORMS[platform] ?? [];
              return (
                <div ref={dropdownContainerRef} className="grid min-w-0 w-full gap-3">
                  <Field label="Resize for">
                    <div className="relative min-w-0 w-full">
                      <button
                        type="button"
                        onClick={() => {
                          setPlatformMenuOpen((o) => !o);
                          setFormatMenuOpen(false);
                        }}
                        className={`${inputCls} flex w-full cursor-pointer items-center justify-between gap-2 text-left`}
                      >
                        <span className="flex items-center gap-2.5">
                          <PlatformLogo name={platform} />
                          <span className="font-medium text-[#000000]">{platform}</span>
                        </span>
                        <span className="text-xs text-[#4A4740]">▾</span>
                      </button>
                      {platformMenuOpen && (
                        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] py-1 shadow-xl">
                          {Object.keys(PLATFORMS).map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => {
                                setPlatform(p);
                                setPlatformMenuOpen(false);
                                setFormatIdx(0);
                                const first = PLATFORMS[p]?.[0];
                                if (first) setRatio(first.ratio);
                              }}
                              className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs font-medium hover:bg-[#FAF7F0] ${
                                platform === p ? "bg-[#FAF7F0] font-semibold text-[#000000]" : "text-[#000000]"
                              }`}
                            >
                              <PlatformLogo name={p} />
                              <span>{p}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </Field>
                  {platform === "Custom" && (
                    <div className="grid gap-2 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Width (px)">
                          <input
                            type="number"
                            min={16}
                            max={3840}
                            value={customW}
                            onChange={(e) => {
                              const w = Math.max(16, Math.min(3840, Number(e.target.value) || 16));
                              setCustomW(w);
                              if (lockRatio && customW > 0) {
                                setCustomH(Math.max(16, Math.min(3840, Math.round((w * customH) / customW))));
                              }
                            }}
                            className={inputCls}
                          />
                        </Field>
                        <Field label="Height (px)">
                          <input
                            type="number"
                            min={16}
                            max={3840}
                            value={customH}
                            onChange={(e) => {
                              const h = Math.max(16, Math.min(3840, Number(e.target.value) || 16));
                              setCustomH(h);
                              if (lockRatio && customH > 0) {
                                setCustomW(Math.max(16, Math.min(3840, Math.round((h * customW) / customH))));
                              }
                            }}
                            className={inputCls}
                          />
                        </Field>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#4A4740]">
                        <input
                          type="checkbox"
                          checked={lockRatio}
                          onChange={(e) => setLockRatio(e.target.checked)}
                          className="accent-[#000000]"
                        />
                        Lock aspect ratio
                      </label>
                    </div>
                  )}
                  {formats.length > 0 && (
                    <Field label="Format">
                      <div className="relative min-w-0 w-full">
                        <button
                          type="button"
                          onClick={() => {
                            setFormatMenuOpen((o) => !o);
                            setPlatformMenuOpen(false);
                          }}
                          className={`${inputCls} flex w-full cursor-pointer items-center justify-between gap-2 text-left`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <FormatIcon label={formats[formatIdx]?.label ?? ""} ratio={formats[formatIdx]?.ratio ?? ratio} />
                            <span className="truncate font-medium text-[#000000]">
                              {formats[formatIdx]?.label ?? ""}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs text-[#4A4740]">▾</span>
                        </button>
                        {formatMenuOpen && (
                          <div className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] py-1 shadow-xl">
                            {formats.map((f, i) => (
                              <button
                                key={f.label}
                                type="button"
                                onClick={() => {
                                  setFormatIdx(i);
                                  setRatio(f.ratio);
                                  setFormatMenuOpen(false);
                                }}
                                className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium hover:bg-[#FAF7F0] ${
                                  formatIdx === i ? "bg-[#FAF7F0] font-semibold text-[#000000]" : "text-[#000000]"
                                }`}
                              >
                                <FormatIcon label={f.label} ratio={f.ratio} />
                                <span className="truncate">{f.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </Field>
                  )}
                </div>
              );
            })()}
            <Field label="Crop options">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={mode === "crop"}
                  onClick={() => setMode("crop")}
                  className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    mode === "crop"
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000] hover:border-[#000000]"
                  }`}
                >
                  Fill
                </button>
                <button
                  type="button"
                  aria-pressed={mode !== "crop"}
                  onClick={() => {
                    if (mode === "crop") setMode("blur");
                  }}
                  className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    mode !== "crop"
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000] hover:border-[#000000]"
                  }`}
                >
                  Fit
                </button>
              </div>
            </Field>
            <Field label="Fill style">
              <select
                className={inputCls}
                value={mode}
                onChange={(e) => setMode(e.target.value as AspectFillMode)}
              >
                <option value="blur">Blurred background</option>
                <option value="pad">Solid color bars</option>
                <option value="gradient">Gradient background</option>
                <option value="image">Custom background image</option>
                <option value="crop">Crop to fill</option>
              </select>
            </Field>
            {mode === "pad" && (
              <Field label="Bar color">
                <input
                  type="color"
                  aria-label="Bar color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-11 w-full cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-1"
                />
              </Field>
            )}
            {mode === "gradient" && (
              <div className="space-y-4 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                <h3 className="text-sm font-semibold text-[#25231F]">
                  Custom Gradient
                </h3>

                <Field label="Gradient type">
                  <select
                    className={inputCls}
                    value={gradientType}
                    onChange={(e) =>
                      setGradientType(e.target.value as GradientType)
                    }
                  >
                    <option value="linear">Linear</option>
                    <option value="radial">Radial</option>
                  </select>
                </Field>

                {gradientType === "linear" && (
                  <Field label={`Gradient angle: ${gradientAngle}°`}>
                    <input
                      type="range"
                      min="0"
                      max="360"
                      value={gradientAngle}
                      onChange={(e) =>
                        setGradientAngle(Number(e.target.value))
                      }
                      className="w-full"
                    />
                  </Field>
                )}

                <div className="space-y-3">
                  <label className="text-sm font-medium text-[#25231F]">
                    Gradient colors
                  </label>

                  {gradientColors.map((gradientColor, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label={`Gradient color ${index + 1}`}
                        value={gradientColor}
                        onChange={(e) =>
                          updateGradientColor(index, e.target.value)
                        }
                        className="h-10 w-12 cursor-pointer rounded-lg border border-[#D6CCB5] bg-white p-1"
                      />

                      <input
                        type="text"
                        aria-label={`Gradient color HEX ${index + 1}`}
                        value={gradientColor}
                        pattern="^#[0-9a-fA-F]{6}$"
                        onChange={(e) => {
                          const value = e.target.value;
                          if (/^#[0-9a-fA-F]{6}$/.test(value)) {
                            updateGradientColor(index, value);
                          }
                        }}
                        className={`${inputCls} min-w-0 flex-1`}
                      />

                      <button
                        type="button"
                        onClick={() => removeGradientColor(index)}
                        disabled={gradientColors.length <= 2}
                        className="rounded-lg border border-[#D6CCB5] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label={`Remove gradient color ${index + 1}`}
                      >
                        Remove
                      </button>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={addGradientColor}
                    disabled={gradientColors.length >= 8}
                    className="rounded-lg border border-[#7895B2] px-4 py-2 text-sm font-medium text-[#25231F] disabled:opacity-40"
                  >
                    + Add color
                  </button>
                </div>

                <div
                  className="h-16 w-full rounded-xl border border-[#D6CCB5]"
                  style={{
                    background:
                      gradientType === "linear"
                        ? `linear-gradient(${gradientAngle}deg, ${gradientColors.join(", ")})`
                        : `radial-gradient(circle, ${gradientColors.join(", ")})`,
                  }}
                  aria-label="Gradient preview"
                  role="img"
                />
                <div className="space-y-3 border-t border-[#D6CCB5] pt-4">
                  <h3 className="text-sm font-semibold text-[#25231F]">
                    Saved palettes
                  </h3>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={paletteName}
                      onChange={(e) => setPaletteName(e.target.value)}
                      placeholder="Enter palette name"
                      maxLength={40}
                      className={`${inputCls} min-w-0 flex-1`}
                      aria-label="Palette name"
                    />

                    <button
                      type="button"
                      onClick={saveCurrentPalette}
                      disabled={!paletteName.trim()}
                      className="rounded-lg bg-[#25231F] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                    >
                      Save
                    </button>
                  </div>

                  {savedPalettes.length > 0 && (
                    <div className="flex gap-2">
                      <select
                        className={`${inputCls} min-w-0 flex-1`}
                        value={selectedPaletteId}
                        onChange={(e) => applyPalette(e.target.value)}
                        aria-label="Select saved palette"
                      >
                        <option value="">Select a saved palette</option>
                        {savedPalettes.map((palette) => (
                          <option key={palette.id} value={palette.id}>
                            {palette.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => deletePalette(selectedPaletteId)}
                        disabled={!selectedPaletteId}
                        className="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-600 disabled:opacity-40"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
            <ProTip tips={ASPECT_RATIO_TIPS} />
            {mode === "gradient" && (() => {
              const presets = getPlatformGradientPresets(platform);
              const isCustomGradient = !presets.some(
                (p) => p.from.toLowerCase() === gradFrom.toLowerCase() && p.to.toLowerCase() === gradTo.toLowerCase(),
              );
              return (
                <Field label={`Gradient colors (${platform}${isCustomGradient ? " · Custom" : ""})`}>
                  <div className="grid gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((g) => {
                        const active =
                          g.from.toLowerCase() === gradFrom.toLowerCase() &&
                          g.to.toLowerCase() === gradTo.toLowerCase();
                        return (
                          <button
                            key={g.label}
                            type="button"
                            onClick={() => {
                              setGradFrom(g.from);
                              setGradTo(g.to);
                              setGradientColors([g.from, g.to]);
                              setGradientType("linear");
                              setGradientAngle(45);
                              setSelectedPaletteId("");
                            }}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              active
                                ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                                : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000] hover:border-[#000000]"
                            }`}
                          >
                            <span
                              className="h-3 w-3 rounded-full border border-[#000000]/20"
                              style={{ background: `linear-gradient(135deg, ${g.from}, ${g.to})` }}
                            />
                            {g.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="color"
                        aria-label="Gradient start color"
                        value={gradFrom}
                        onChange={(e) => updateGradientColor(0, e.target.value)}
                        className="h-10 w-full cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-1"
                      />
                      <input
                        type="color"
                        aria-label="Gradient end color"
                        value={gradTo}
                        onChange={(e) =>
                          updateGradientColor(
                            gradientColors.length - 1,
                            e.target.value,
                          )
                        }
                        className="h-10 w-full cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-1"
                      />
                    </div>
                  </div>
                </Field>
              );
            })()}
            {mode === "image" && (
              <Field label="Background image">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={bgImageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setBgImageUrl(URL.createObjectURL(f));
                      }
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => bgImageInputRef.current?.click()}
                    className="cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#000000]"
                  >
                    {bgImageUrl ? "Replace image" : "Upload background image"}
                  </button>
                  {bgImageUrl && (
                    <button
                      type="button"
                      onClick={() => setBgImageUrl("")}
                      className="cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1.5 text-xs font-semibold text-[#4A4740] hover:border-[#000000] hover:text-[#000000]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </Field>
            )}
            <Field label="Export format">
              <select
                aria-label="Export format"
                className={inputCls}
                value={exportFormat}
                onChange={(e) => {
                  setExportFormat(e.target.value as ExportVideoFormat);
                  setErr(null);
                }}
              >
                <option value="mp4">MP4</option>
                <option value="mov">MOV</option>
                <option value="m4v">M4V</option>
              </select>
              {!getExportContainerSupport(exportFormat).supported && (
                <p className="mt-1 text-[11px] font-medium text-amber-700">
                  {exportFormat.toUpperCase()} is not natively supported by this browser&apos;s MediaRecorder.
                </p>
              )}
            </Field>
            <ProTip
              tips={
                platform === "Custom"
                  ? [
                      {
                        body: (
                          <>
                            <strong>Custom ({customW}×{customH})</strong>: Use Lock aspect ratio to scale proportionally, or unlock to set exact pixel bounds.
                          </>
                        ),
                      },
                      ...ASPECT_RATIO_TIPS,
                    ]
                  : [
                      {
                        body: (
                          <>
                            <strong>{platform} ({ratio})</strong>:{" "}
                            {ratio === "9:16"
                              ? "Keep captions and subjects centered inside vertical safe zones."
                              : ratio === "4:5" || ratio === "1:1"
                                ? "Balanced feed framing—use Blur or Pad to avoid cropping edges."
                                : "Widescreen 16:9 framing—use Crop to fill or Blur for vertical clips."}
                          </>
                        ),
                      },
                      ...ASPECT_RATIO_TIPS,
                    ]
              }
            />
            <EstimatedOutputSize
              actualBytes={!busy && res ? res.blob.size : null}
              formatLabel="Estimated Video File Size"
              estimate={estimateAspectRatioVideoSize({
                durationSec: meta?.duration ?? v.dur,
                outWidth: outW,
                outHeight: outH,
                fillMode: mode === "image" ? "pad" : mode,
                hasAudio: meta?.hasAudio ?? true,
              })}
            />
            <div className="flex gap-2">
              <Btn busy={busy} onClick={run}>
                <span className="tabular-nums">{busy ? `Exporting… ${p}%` : "Export video"}</span>
              </Btn>
              {busy && (
                <button
                  type="button"
                  onClick={cancelExport}
                  className="cursor-pointer rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Cancel
                </button>
              )}
            </div>
            {busy && (
              <div
                role="progressbar"
                aria-valuenow={p}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Video aspect ratio export progress"
                className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#000000]" />
                    {getProgressMessage(
                      "aspect-ratio",
                      classifyAspectRatioWorkload({
                        durationSec: meta?.duration ?? v.dur ?? 5,
                        outWidth: outW,
                        outHeight: outH,
                      }),
                      p,
                    )}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">
                    {p}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, p))}%` }}
                  />
                </div>
              </div>
            )}
            {!busy && res && p === 100 && (
              <SuccessMessage message="Your resized video is ready. Preview and download it below." />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => videoFileInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000]"
              >
                Choose Another File
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1.5 text-xs font-semibold text-[#4A4740] transition-colors hover:border-[#000000] hover:text-[#000000]"
              >
                Next Session
              </button>
            </div>
          </div>
        </div>
      )}
      <ErrorNote msg={err} />
      {res && (
        <div ref={resultRef}>
          <ResultBox res={res} kind="video" />
        </div>
      )}
    </Panel>
  );
}

/* ---------- GIF Compressor ---------- */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const nextPaint = () =>
  typeof requestAnimationFrame === "function"
    ? new Promise<void>((r) => requestAnimationFrame(() => r()))
    : Promise.resolve();

