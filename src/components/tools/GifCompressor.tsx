"use client";


import { useEffect, useRef, useState } from "react";
import { Undo2, Redo2, Upload, RotateCcw } from "lucide-react";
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

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const nextPaint = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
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
import { estimateGifCompressorSize } from "@/lib/output-estimate";
import {
  classifyGifCompressorQuality,
  classifyGifCompressorWorkload,
  getDecileProgressMessage,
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

const GIF_COMPRESSOR_TIPS: readonly ProTipItem[] = [
  {
    body: (
      <>
        Adjust <strong>compression strength</strong> to balance size and quality.
      </>
    ),
  },
  {
    heading: "Faster Compression",
    body: (
      <>
        <strong>Smaller dimensions and fewer colors</strong> can reduce the amount of data the
        compressor needs to process.
      </>
    ),
  },
  {
    body: (
      <>
        <strong>Reduce colors</strong> when flat graphics don&apos;t need all 256 shades.
      </>
    ),
  },
  {
    heading: "Compression Quality",
    body: (
      <>
        <strong>Stronger compression</strong> may take longer depending on the GIF and selected
        settings.
      </>
    ),
  },
  {
    body: (
      <>
        Compare the <strong>original and compressed preview</strong> and review frame settings
        before saving.
      </>
    ),
  },
  {
    heading: "Large GIFs",
    body: (
      <>
        GIFs with <strong>many frames or large dimensions</strong> can require more processing time
        and memory.
      </>
    ),
  },
  {
    heading: "Balanced Settings",
    body: (
      <>
        Try <strong>moderate compression first</strong>, then increase it if you need a smaller file.
      </>
    ),
  },
];

/* ---------- GIF Compressor ---------- */
export function GifCompressor() {
  const [file, setFile] = useState<File | null>(null);
  const [origUrl, setOrigUrl] = useState<string>("");
  const [origDims, setOrigDims] = useState<{ w: number; h: number } | null>(null);
  const [scale, setScale] = useState(75);
  const [skip, setSkip] = useState(1);
  const [colors, setColors] = useState(64);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [res, setRes] = useState<Res | null>(null);
  const resultRef = useScrollToResult(res?.url);
  const [err, setErr] = useState<string | null>(null);
  const [cancelMsg, setCancelMsg] = useState<string | null>(null);
  const [sampling, setSampling] = useState(false);
  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState<Array<{ scale: number; skip: number; colors: number }>>([
    { scale: 75, skip: 1, colors: 64 },
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const applySettings = (next: { scale?: number; skip?: number; colors?: number }) => {
    const updated = {
      scale: next.scale ?? scale,
      skip: next.skip ?? skip,
      colors: next.colors ?? colors,
    };
    setScale(updated.scale);
    setSkip(updated.skip);
    setColors(updated.colors);
    setHistory((prev) => [...prev.slice(0, historyIndex + 1), updated]);
    setHistoryIndex((idx) => idx + 1);
  };

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const undo = () => {
    if (!canUndo) return;
    const prevIdx = historyIndex - 1;
    const entry = history[prevIdx];
    setHistoryIndex(prevIdx);
    setScale(entry.scale);
    setSkip(entry.skip);
    setColors(entry.colors);
  };

  const redo = () => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    const entry = history[nextIdx];
    setHistoryIndex(nextIdx);
    setScale(entry.scale);
    setSkip(entry.skip);
    setColors(entry.colors);
  };

  const nextSession = () => {
    choose(null);
    const initial = { scale: 75, skip: 1, colors: 64 };
    setScale(initial.scale);
    setSkip(initial.skip);
    setColors(initial.colors);
    setHistory([initial]);
    setHistoryIndex(0);
  };

  // Revoke blob URLs on component unmount or replacement to prevent memory leaks
  useEffect(() => {
    return () => {
      if (res?.url) {
        try {
          URL.revokeObjectURL(res.url);
        } catch {
          // teardown
        }
      }
    };
  }, [res?.url]);

  useEffect(() => {
    return () => {
      if (origUrl) {
        try {
          URL.revokeObjectURL(origUrl);
        } catch {
          // teardown
        }
      }
    };
  }, [origUrl]);

  const choose = (f?: File | null) => {
    cancelRef.current = true;
    setBusy(false);
    if (res?.url) {
      try {
        URL.revokeObjectURL(res.url);
      } catch {
        // Safe teardown
      }
    }
    if (origUrl) {
      try {
        URL.revokeObjectURL(origUrl);
      } catch {
        // Safe teardown
      }
    }
    setRes(null);
    setProgress(0);
    setProgressStatus("");
    setOrigDims(null);

    if (!f) {
      setFile(null);
      setOrigUrl("");
      setErr(null);
      return;
    }

    const fileCheck = validateGifFile(f);
    if (!fileCheck.valid) {
      setFile(null);
      setOrigUrl("");
      setErr(fileCheck.error);
      return;
    }

    const previewUrl = URL.createObjectURL(f);
    setFile(f);
    setOrigUrl(previewUrl);
    setErr(null);
  };

  const cancelCompress = () => {
    cancelRef.current = true;
    setBusy(false);
    setProgress(0);
    setProgressStatus("");
    setErr(null);
    setCancelMsg(POSITIVE_CANCEL_MESSAGE);
  };

  const run = async () => {
    if (!file) return;

    const fileCheck = validateGifFile(file);
    if (!fileCheck.valid) {
      return setErr(fileCheck.error);
    }

    setBusy(true);
    setErr(null);
    setCancelMsg(null);
    if (res?.url) {
      try {
        URL.revokeObjectURL(res.url);
      } catch {
        // Safe teardown
      }
    }
    setRes(null);
    setProgress(5);
    setProgressStatus("Unpacking your animation...");
    cancelRef.current = false;
    let full: HTMLCanvasElement | null = null;
    let patch: HTMLCanvasElement | null = null;
    let out: HTMLCanvasElement | null = null;

    try {
      await nextPaint();
      if (cancelRef.current) throw new Error("GIF compression cancelled.");

      const buffer = await file.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) {
        throw new Error("The selected file is empty (0 bytes). Please upload a valid animated GIF.");
      }

      setProgress(20);
      setProgressStatus("Inspecting every frame...");
      await nextPaint();
      if (cancelRef.current) throw new Error("GIF compression cancelled.");

      let gif;
      try {
        gif = parseGIF(buffer);
      } catch {
        throw new Error("That file couldn't be read as a GIF. Try another one.");
      }

      const rawFrames = gif.frames.filter((fr) => Boolean(fr.image));
      if (!rawFrames.length) {
        throw new Error("This GIF contains no valid animation frames.");
      }

      const W = gif.lsd.width;
      const H = gif.lsd.height;
      if (!W || !H || W <= 0 || H <= 0) {
        throw new Error("Invalid GIF header dimensions.");
      }

      let maxFramePixels = 0;
      let hasDisposal3 = false;
      for (const fr of rawFrames) {
        const desc = fr.image?.descriptor;
        if (desc) {
          const px = desc.width * desc.height;
          if (px > maxFramePixels) maxFramePixels = px;
        }
        if (fr.gce?.extras?.disposal === 3) {
          hasDisposal3 = true;
        }
      }

      const mem = estimateGifProcessingMemory({
        fileSizeBytes: file.size,
        width: W,
        height: H,
        frameCount: rawFrames.length,
        maxFramePixels: maxFramePixels || W * H,
        hasDisposal3,
        scale,
        skip,
        colors,
      });
      const w = mem.outputWidth;
      const h = mem.outputHeight;

      if (mem.exceedsBudget) {
        throw new Error(
          `This GIF exceeds the temporary Processing Memory Limit (${mem.safeLimitMb} MB, estimated peak: ${mem.estimatedPeakMb} MB). This is separate from downloaded file size. Try lowering Size %, keeping fewer frames, or reducing colors.`,
        );
      }

      full = document.createElement("canvas");
      full.width = W;
      full.height = H;
      const fctx = full.getContext("2d", { willReadFrequently: true });
      patch = document.createElement("canvas");
      const pctx = patch.getContext("2d");
      out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      const octx = out.getContext("2d", { willReadFrequently: true });

      if (!fctx || !pctx || !octx) {
        throw new Error(
          "Failed to allocate 2D canvas context for GIF frames. Your device or browser may be low on memory.",
        );
      }

      octx.imageSmoothingQuality = "high";
      const enc = GIFEncoder();
      // What the viewer currently shows, so unchanged pixels can be left transparent.
      let shown: Uint8Array | null = null;
      let shownValid = false;
      let delay = 0;
      for (let i = 0; i < rawFrames.length; i++) {
        if (cancelRef.current) {
          throw new Error("GIF compression cancelled.");
        }
        let f;
        try {
          f = decompressFrame(rawFrames[i]!, gif.gct, true);
        } catch {
          throw new Error("Failed to decompress GIF animation frames.");
        }
        if (!f || !f.patch) continue;
        const { width, height, top, left } = f.dims;
        const before = f.disposalType === 3 ? fctx.getImageData(0, 0, W, H) : null;
        patch.width = width;
        patch.height = height;
        pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), width, height), 0, 0);
        fctx.drawImage(patch, left, top);
        delay += f.delay || 100;
        const keep = i % skip === 0 || i === rawFrames.length - 1;
        if (keep) {
          octx.clearRect(0, 0, w, h);
          octx.drawImage(full, 0, 0, w, h);
          const { data } = octx.getImageData(0, 0, w, h);
          let hasAlpha = false;
          for (let p = 3; p < data.length; p += 4)
            if (data[p]! < 128) {
              hasAlpha = true;
              break;
            }
          if (hasAlpha) {
            // Real transparency in the source: write the full frame and clear it before the next.
            const palette = quantize(data, colors, { format: "rgba4444", oneBitAlpha: true });
            const index = applyPalette(data, palette, "rgba4444");
            const t = palette.findIndex((c) => (c[3] ?? 255) === 0);
            enc.writeFrame(index, w, h, {
              palette,
              delay,
              dispose: 2,
              transparent: t >= 0,
              transparentIndex: Math.max(0, t),
            });
            shownValid = false;
          } else {
            // Reserve one palette slot as "transparent = keep the previous pixel".
            const palette = quantize(data, Math.max(2, colors - 1));
            const T = palette.length;
            palette.push([0, 0, 0]);
            const index = applyPalette(data, palette.slice(0, T));
            if (!shown) shown = new Uint8Array(w * h * 3);
            const first = !shownValid;
            for (let p = 0; p < index.length; p++) {
              const c = palette[index[p]!]!,
                o = p * 3;
              if (
                !first &&
                Math.abs(c[0]! - shown[o]!) +
                Math.abs(c[1]! - shown[o + 1]!) +
                Math.abs(c[2]! - shown[o + 2]!) <=
                18
              ) {
                index[p] = T;
              } else {
                shown[o] = c[0]!;
                shown[o + 1] = c[1]!;
                shown[o + 2] = c[2]!;
              }
            }
            enc.writeFrame(index, w, h, {
              palette,
              delay,
              dispose: 1,
              transparent: !first,
              transparentIndex: T,
            });
            shownValid = true;
          }
          delay = 0;
        }
        if (f.disposalType === 2) fctx.clearRect(left, top, width, height);
        else if (before) fctx.putImageData(before, 0, 0);
        // Release decoded patch/pixels immediately for GC
        f = undefined;

        // Map frame processing smoothly from 35% to 90%
        const fraction = (i + 1) / rawFrames.length;
        const mappedPercent = Math.min(90, Math.max(35, Math.round(35 + fraction * 55)));
        setProgress(mappedPercent);
        setProgressStatus(
          mappedPercent < 65 ? "Trimming extra weight..." : "Tightening the palette...",
        );
        if (i % 2 === 0) await tick();
      }

      setProgress(95);
      setProgressStatus("Wrapping up your compressed GIF...");
      await nextPaint();
      if (cancelRef.current) throw new Error("GIF compression cancelled.");

      enc.finish();
      const blob = new Blob([enc.bytes()], { type: "image/gif" });
      if (blob.size === 0) {
        throw new Error("Compressed GIF output is empty. Please try different settings.");
      }
      if (blob.size >= file.size) {
        throw new Error(
          `This GIF is already highly optimized (${fmtBytes(file.size)}). With current settings, output was ${fmtBytes(blob.size)} — lower Size, Colors, or Frame Skip to make it smaller.`,
        );
      }
      setProgress(100);
      setProgressStatus("Your GIF is ready to download!");
      setRes({
        blob,
        url: URL.createObjectURL(blob),
        name: `${baseName(file.name)}-compressed.gif`,
      });
    } catch (err: unknown) {
      setProgress(0);
      setProgressStatus("");
      setRes(null);
      if (err instanceof Error) {
        setErr(err.message);
      } else {
        setErr("That file couldn't be read as a GIF. Try another one.");
      }
    } finally {
      if (full) {
        full.width = 0;
        full.height = 0;
      }
      if (patch) {
        patch.width = 0;
        patch.height = 0;
      }
      if (out) {
        out.width = 0;
        out.height = 0;
      }
      setBusy(false);
    }
  };
  const saved = res && file ? Math.round((1 - res.blob.size / file.size) * 100) : 0;
  return (
    <Panel>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) choose(f);
          e.target.value = "";
        }}
      />
      {!file && (
        <Dropzone
          accept="image/gif"
          label="Drop a GIF. Make it lighter, keep it brilliant."
          hint="Animated GIF (.gif) · Up to 50 MB"
          maxBytes={50 * 1024 * 1024}
          onFiles={([f]) => choose(f)}
          showUploadButton
        />
      )}
      {file && origUrl && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Left column: Original animated GIF preview matching MP4-to-GIF layout */}
          <div className="grid content-start gap-3">
            <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- Dynamic in-memory blob URL preview */}
              <img
                key={origUrl}
                src={origUrl}
                alt="Original GIF preview"
                onLoad={(e) => {
                  const imgEl = e.currentTarget;
                  if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
                    setOrigDims({ w: imgEl.naturalWidth, h: imgEl.naturalHeight });
                  }
                }}
                onError={() => {
                  setErr("That file couldn't be read as an animated GIF. Please choose a valid .gif file.");
                }}
                className="max-h-[460px] w-full rounded-xl object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#4A4740]">
              <span className="truncate text-[#000000]">Original: {file.name}</span>
              <span className="tabular-nums">
                {fmtBytes(file.size)}
                {origDims ? ` · ${origDims.w}×${origDims.h} px` : ""} · Max: 50 MB
              </span>
            </div>
          </div>

          {/* Right column: Compression controls, progress, and actions */}
          <div className="grid content-start gap-4">
            {(() => {
              const detected = classifyGifCompressorQuality({ scale, skip, colors });
              const matchesPreset =
                (scale === 50 && skip === 3 && colors === 64) ||
                (scale === 75 && skip === 2 && colors === 128) ||
                (scale === 100 && skip === 1 && colors === 256);
              return (
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#000000]">PRESETS</span>
                      {(
                        [
                          { label: "Fast", s: 50, k: 3, c: 64 },
                          { label: "Balanced", s: 75, k: 2, c: 128 },
                          { label: "High Quality", s: 100, k: 1, c: 256 },
                        ] as const
                      ).map((preset) => {
                        const active = detected.presetLabel === preset.label;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              applySettings({ scale: preset.s, skip: preset.k, colors: preset.c });
                            }}
                            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                              active
                                ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                                : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000] hover:border-[#000000]"
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={undo}
                          disabled={!canUndo || busy}
                          title="Undo setting change"
                          aria-label="Undo"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#000000] transition-colors hover:border-[#000000] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Undo2 className="h-3 w-3" aria-hidden="true" />
                          Undo
                        </button>
                        <button
                          type="button"
                          onClick={redo}
                          disabled={!canRedo || busy}
                          title="Redo setting change"
                          aria-label="Redo"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#000000] transition-colors hover:border-[#000000] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Redo2 className="h-3 w-3" aria-hidden="true" />
                          Redo
                        </button>
                      </div>
                    </div>
                    {!matchesPreset && (
                      <span className="rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4A4740]">
                        CUSTOM
                      </span>
                    )}
                  </div>
                  {!matchesPreset && (
                    <p className="text-[11px] text-[#4A4740]">Custom settings applied</p>
                  )}
                </div>
              );
            })()}
            <Field label={`Size ${scale}%`}>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                value={scale}
                onChange={(e) => applySettings({ scale: +e.target.value })}
                className={rangeCls}
              />
            </Field>
            <Field label={skip === 1 ? "Keep all frames" : `Keep 1 in every ${skip} frames`}>
              <input
                type="range"
                min={1}
                max={4}
                value={skip}
                onChange={(e) => applySettings({ skip: +e.target.value })}
                className={rangeCls}
              />
            </Field>
            <Field label={`Colors ${colors}`}>
              <input
                type="range"
                min={16}
                max={256}
                step={16}
                value={colors}
                onChange={(e) => applySettings({ colors: +e.target.value })}
                className={rangeCls}
              />
            </Field>
            <ProTip tips={GIF_COMPRESSOR_TIPS} />
            <EstimatedOutputSize
              actualBytes={!busy && res ? res.blob.size : null}
              formatLabel="Estimated GIF File Size"
              estimate={estimateGifCompressorSize({
                originalBytes: file?.size,
                sourceWidth: origDims?.w,
                sourceHeight: origDims?.h,
                scalePct: scale,
                skipFrames: skip,
                colors,
              })}
            />

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Btn busy={busy} onClick={run}>
                <span className="tabular-nums">
                  {busy ? `Compressing… ${progress}%` : "Compress GIF"}
                </span>
              </Btn>
              {busy && (
                <button
                  type="button"
                  onClick={cancelCompress}
                  className="cursor-pointer rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Choose Another File
              </button>
              <button
                type="button"
                onClick={nextSession}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1.5 text-xs font-semibold text-[#4A4740] transition-colors hover:border-[#000000] hover:text-[#000000]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Next Session
              </button>
            </div>

            {busy && (
              <div
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="GIF compression progress"
                className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#000000]" />
                    {getDecileProgressMessage(
                      "gif-compressor",
                      classifyGifCompressorQuality({ scale, skip, colors }).workload,
                      progress,
                    )}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">{progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                  />
                </div>
              </div>
            )}
            {!busy && res && progress === 100 && (
              <SuccessMessage message="Your compressed GIF is ready. Preview and download it below." />
            )}
          </div>
        </div>
      )}
      <CancelNote msg={cancelMsg} />
      <ErrorNote msg={err} />
      {res && file && (
        <>
          <p className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-3 text-sm font-semibold tabular-nums text-[#000000]">
            {fmtBytes(file.size)} → {fmtBytes(res.blob.size)}{" "}
            {saved > 0 ? `(${saved}% smaller)` : ""}
          </p>
          {saved <= 0 && (
            <p className="text-sm text-[#4A4740]">
              This GIF is already well optimised. Lower the size or colours, or keep fewer frames,
              and try again.
            </p>
          )}
          <div ref={resultRef}>
            <ResultBox res={res} kind="gif" />
          </div>
        </>
      )}
    </Panel>
  );
}
