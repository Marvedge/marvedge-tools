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
export type AspectFillMode = "blur" | "pad" | "gradient" | "crop";
export type GradientType = "linear" | "radial";

export type AspectGradientConfig = {
  colors: string[];
  type: GradientType;
  angle: number;
};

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
  gradient?: AspectGradientConfig,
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
  } else {
    if (mode === "gradient" && gradient && gradient.colors.length >= 2) {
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
        canvasGradient.addColorStop(
          index / (gradient.colors.length - 1),
          value,
        );
      });

      ctx.fillStyle = canvasGradient;
    } else {
      ctx.fillStyle = color;
    }

    ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(vid, (W - vw * contain) / 2, (H - vh * contain) / 2, vw * contain, vh * contain);
}

async function recordVideo(
  vid: HTMLVideoElement,
  w: number,
  h: number,
  bitrate: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  onProgress: (p: number) => void,
  signal?: AbortSignal,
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
    ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(
      (m) => MediaRecorder.isTypeSupported(m),
    ) ?? "";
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

export function AspectRatio() {
  const v = useVideo();
  const [ratio, setRatio] = useState<AspectRatioKey>("9:16");
  const [mode, setMode] = useState<AspectFillMode>("blur");
  const [color, setColor] = useState("#000000");
  const [gradientColors, setGradientColors] = useState<string[]>([
    "#FF512F",
    "#DD2476",
  ]);
  const [gradientType, setGradientType] = useState<GradientType>("linear");
  const [gradientAngle, setGradientAngle] = useState(45);
  const [paletteName, setPaletteName] = useState("");
  const [savedPalettes, setSavedPalettes] = useState<SavedPalette[]>([]);
  const [selectedPaletteId, setSelectedPaletteId] = useState("");
  const [palettesLoaded, setPalettesLoaded] = useState(false);
  const [p, setP] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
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
    setGradientColors((current) =>
      current.map((color, i) => (i === index ? value : color)),
    );
  };

  const addGradientColor = () => {
    if (gradientColors.length >= 8) return;
    setGradientColors((current) => [...current, "#7895B2"]);
  };

  const removeGradientColor = (index: number) => {
    if (gradientColors.length <= 2) return;
    setGradientColors((current) => current.filter((_, i) => i !== index));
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
    const [W, H] = ASPECT_RATIOS[ratio];
    c.width = W / 4;
    c.height = H / 4;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const renderFrame = () => {
      ctx.save();
      ctx.scale(0.25, 0.25);
      paintAspectFrame(ctx, vid, W, H, mode, color, {
        colors: gradientColors,
        type: gradientType,
        angle: gradientAngle,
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
    mode,
    color,
    v.ref,
    gradientColors,
    gradientType,
    gradientAngle,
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

    const [W, H] = ASPECT_RATIOS[ratio];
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
      const blob = await recordVideo(
        vid,
        W,
        H,
        4e6,
        (ctx) =>
          paintAspectFrame(ctx, vid, W, H, mode, color, {
            colors: gradientColors,
            type: gradientType,
            angle: gradientAngle,
          }),
        (rawPct) => {
          if (controller.signal.aborted) return;
          const clamped = Math.min(100, Math.max(0, rawPct));
          const mapped = Math.min(95, Math.max(15, Math.round(15 + (clamped / 100) * 80)));
          setP((prev) => Math.max(prev, mapped));
          setProgressStatus("Reframing and rendering your video...");
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setP(98);
      setProgressStatus("Finalizing your video export...");
      setP(100);
      setProgressStatus("Your video is ready to download!");
      setRes({
        blob,
        url: URL.createObjectURL(blob),
        name: `${baseName(v.file.name)}-${ratio.replace(":", "x")}.${extOf(blob)}`,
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

  const [outW, outH] = ASPECT_RATIOS[ratio];

  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/*"
          label="Drop a video to reframe"
          onFiles={([f]) => {
            void handleFile(f);
          }}
          sample={{
            label: "Try a sample clip",
            busy: v.sampling,
            onPick: () => {
              void handleSample();
            },
            note: "A 5-second dummy video so you can preview every ratio.",
          }}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr_280px]">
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
          <div className="grid-dots flex items-center justify-center rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
            <canvas
              ref={preview}
              className="max-h-80 max-w-full rounded-lg border border-[#D6CCB5] shadow-sm"
            />
          </div>
          <div className="grid content-start gap-4">
            {meta && (
              <p className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-2 text-xs text-[#4A4740] tabular-nums">
                Source: {meta.width}×{meta.height} ({meta.aspectRatio.toFixed(2)}:1) · Output:{" "}
                {outW}×{outH}
              </p>
            )}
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
            <Field label="Fill style">
              <select
                className={inputCls}
                value={mode}
                onChange={(e) => setMode(e.target.value as AspectFillMode)}
              >
                <option value="blur">Blurred background</option>
                <option value="pad">Solid color bars</option>
                <option value="gradient">Custom Gradient</option>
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
            <EstimatedOutputSize
              actualBytes={!busy && res ? res.blob.size : null}
              formatLabel="Estimated Video File Size"
              estimate={estimateAspectRatioVideoSize({
                durationSec: meta?.duration ?? v.dur,
                outWidth: outW,
                outHeight: outH,
                fillMode: mode,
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
              <SuccessNote msg={getSuccessMessage("aspect-ratio")} />
            )}
            <Btn variant="ghost" onClick={handleReset}>
              Choose another video
            </Btn>
          </div>
        </div>
      )}
      <ErrorNote msg={err} />
      {res && <ResultBox res={res} kind="video" />}
    </Panel>
  );
}

/* ---------- GIF Compressor ---------- */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const nextPaint = () =>
  typeof requestAnimationFrame === "function"
    ? new Promise<void>((r) => requestAnimationFrame(() => r()))
    : Promise.resolve();

