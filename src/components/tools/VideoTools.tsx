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
  Dropzone,
  DownloadBtn,
  ErrorNote,
  Field,
  Panel,
  baseName,
  download,
  fmtBytes,
  inputCls,
  rangeCls,
} from "./ui";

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
export function Mp4ToGif() {
  const v = useVideo();
  const [startStr, setStartStr] = useState("0");
  const [endStr, setEndStr] = useState("3");
  const [width, setWidth] = useState(480);
  const [fps, setFps] = useState(15); // Baseline 15 FPS per strategy specification
  const [colors, setColors] = useState(128);
  const [progress, setProgress] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [codecWarning, setCodecWarning] = useState<string | null>(null);
  const [fileSizeWarning, setFileSizeWarning] = useState<string | null>(null);
  const [loopPreview, setLoopPreview] = useState(true);

  const videoRef = useRef<HTMLVideoElement>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const lastLoopSeekTsRef = useRef(0);

  useEffect(() => {
    return () => {
      if (res?.url) {
        try {
          URL.revokeObjectURL(res.url);
        } catch {
          // Safe teardown on unmount or replacement
        }
      }
    };
  }, [res?.url]);

  // Derived numeric values for start and end
  const start = startStr.trim() === "" ? NaN : Number(startStr);
  const end = endStr.trim() === "" ? NaN : Number(endStr);

  const handleStartChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;
    // Allow only numeric digits and a single decimal point
    if (!/^[0-9]*\.?[0-9]*$/.test(val)) return;
    // Clean accidental leading zeros when typing integers (e.g. "05" -> "5", "055" -> "55", "020" -> "20")
    if (val.length > 1 && val.startsWith("0") && !val.startsWith("0.")) {
      val = val.replace(/^0+(?=\d)/, "");
    }
    setStartStr(val);
    const num = parseFloat(val);
    if (Number.isFinite(num) && num >= 0 && videoRef.current && !videoRef.current.seeking) {
      const dur = Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0
        ? videoRef.current.duration
        : v.dur;
      videoRef.current.currentTime = dur > 0 ? Math.min(num, Math.max(0, dur - 0.05)) : num;
    }
  };

  const handleEndChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;
    // Allow only numeric digits and a single decimal point
    if (!/^[0-9]*\.?[0-9]*$/.test(val)) return;
    // Clean accidental leading zeros when typing integers (e.g. "05" -> "5", "055" -> "55", "020" -> "20")
    if (val.length > 1 && val.startsWith("0") && !val.startsWith("0.")) {
      val = val.replace(/^0+(?=\d)/, "");
    }
    setEndStr(val);
  };

  const handleFilePick = (file?: File) => {
    if (!file) return;
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
      setBusy(false);
    }
    const validation = validateVideoFile(file);
    if (!validation.valid) {
      handleReset();
      setErr(validation.error || "Unsupported file type. Please upload a valid MP4 video.");
      return;
    }
    setErr(null);
    setCodecWarning(null);
    setFileSizeWarning(validateInputFileSize(file).warning ?? null);
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // Safe teardown
      }
    }
    if (res?.url) {
      try {
        URL.revokeObjectURL(res.url);
      } catch {
        // Safe teardown
      }
    }
    setRes(null);
    setProgress(0);
    setProgressStatus("");
    v.pick(file);
  };

  // Probe video whenever a new file is chosen
  useEffect(() => {
    let active = true;
    if (!v.file) return;

    probeVideo(v.file)
      .then((meta: VideoMetadata) => {
        if (!active) return;
        if (meta.codecWarning) {
          setCodecWarning(meta.codecWarning);
        } else {
          setCodecWarning(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setErr(err instanceof Error ? err.message : "Could not inspect video metadata.");
        }
      });

    return () => {
      active = false;
    };
  }, [v.file]);

  const handleReset = () => {
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
      setBusy(false);
    }
    setCodecWarning(null);
    setFileSizeWarning(null);
    setErr(null);
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // Safe teardown
      }
    }
    setStartStr("0");
    setEndStr("3");
    if (res?.url) {
      try {
        URL.revokeObjectURL(res.url);
      } catch {
        // Safe teardown
      }
    }
    setRes(null);
    setProgress(0);
    setProgressStatus("");
    v.reset();
  };

  // Enforce live sub-clip loop playback without fighting user seeks or pause
  const applyLoopAction = (
    event: "play" | "timeupdate" | "ended",
    vid: HTMLVideoElement,
    loopEnabled = loopPreview,
  ) => {
    const duration =
      Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : v.dur;
    const action = computeLoopAction({
      event,
      loopEnabled,
      currentTime: vid.currentTime,
      paused: vid.paused,
      seeking: vid.seeking,
      start,
      end,
      duration,
    });
    if (action.type !== "seek") return;

    const now = Date.now();
    if (event === "timeupdate" && now - lastLoopSeekTsRef.current < 120) {
      return;
    }
    lastLoopSeekTsRef.current = now;
    vid.currentTime = action.targetTime;
    if (action.shouldPlay && vid.paused) {
      void playVideoSafely(vid, (playErr) => setErr(playErr.message));
    }
  };

  const cancelEncoding = () => {
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
    }
    setBusy(false);
    setProgress(0);
    setProgressStatus("");
  };

  const run = async () => {
    const vid = videoRef.current;
    if (!vid || !v.file) return;

    if (!Number.isFinite(start) || start < 0) {
      return setErr("Start time must be a valid positive number.");
    }
    if (!Number.isFinite(end) || end <= 0) {
      return setErr("End time must be greater than zero.");
    }
    if (end <= start) {
      return setErr("End time must be greater than start time.");
    }
    if (end - start > 20) {
      return setErr("Keep clips under 20 seconds for a smooth GIF.");
    }
    if (v.dur > 0 && start >= v.dur) {
      return setErr("Start time cannot exceed the total video duration.");
    }
    if (v.dur > 0 && end > v.dur) {
      return setErr("End time cannot exceed the total video duration.");
    }
    if (!Number.isFinite(width) || width < 160 || width > 960) {
      return setErr("Target width must be between 160px and 960px.");
    }
    if (!Number.isFinite(fps) || fps < 5 || fps > 25) {
      return setErr("Frame rate must be between 5 and 25 FPS.");
    }
    if (!Number.isFinite(colors) || colors < 16 || colors > 256) {
      return setErr("Color count must be between 16 and 256.");
    }

    setBusy(true);
    setErr(null);
    setRes(null);
    setProgress(0);
    setProgressStatus("Queuing up your clip...");
    vid.pause();

    const abortCtrl = new AbortController();
    abortCtrlRef.current = abortCtrl;

    if (
      !Number.isFinite(vid.videoWidth) ||
      !Number.isFinite(vid.videoHeight) ||
      vid.videoWidth <= 0 ||
      vid.videoHeight <= 0
    ) {
      setBusy(false);
      setProgress(0);
      setProgressStatus("");
      return setErr(
        "Video dimensions could not be determined. Please ensure a valid video file is loaded.",
      );
    }

    const h = Math.round((vid.videoHeight / vid.videoWidth) * width);
    if (!Number.isFinite(h) || h <= 0) {
      setBusy(false);
      setProgress(0);
      setProgressStatus("");
      return setErr("Calculated video height is invalid.");
    }

    try {
      const result = await encodeVideoToGif({
        video: vid,
        filename: v.file.name,
        options: {
          startTime: start,
          endTime: end,
          width,
          height: h,
          fps,
          colors,
          thresholdMegabytes: isMobileBrowser()
            ? MOBILE_SAFE_THRESHOLD_MB
            : DEFAULT_THRESHOLD_MB,
        },
        signal: abortCtrl.signal,
        onProgress: ({ percent, statusText }) => {
          setProgress(percent);
          if (statusText) {
            setProgressStatus(statusText);
          }
        },
      });

      if (!result.blob || result.blob.size === 0) {
        throw new Error("Generated GIF is empty. Please try adjusting trim or quality settings.");
      }

      setProgress(100);
      setProgressStatus("Your GIF is ready to download!");
      setRes({
        blob: result.blob,
        url: result.url,
        name: result.filename,
      });
    } catch (err: unknown) {
      setProgress(0);
      setProgressStatus("");
      if (err instanceof DOMException && err.name === "AbortError") {
        setErr("GIF creation cancelled.");
      } else {
        setErr(err instanceof Error ? err.message : "GIF creation failed.");
      }
    } finally {
      setBusy(false);
      abortCtrlRef.current = null;
    }
  };

  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/mp4,video/*,.mp4,.mov,.webm"
          label="Drop an MP4, MOV or WebM clip"
          onFiles={([f]) => handleFilePick(f)}
          sample={{
            label: "Try a sample clip",
            busy: v.sampling,
            onPick: v.pickSample,
            note: "A 5-second dummy video so you can make a GIF straight away.",
          }}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="grid gap-3">
            <video
              key={v.url}
              ref={videoRef}
              src={v.url}
              controls
              muted
              playsInline
              className="w-full rounded-2xl border border-[#D6CCB5] bg-[#000000]"
              onPlay={(e) => applyLoopAction("play", e.currentTarget)}
              onTimeUpdate={(e) => applyLoopAction("timeupdate", e.currentTarget)}
              onEnded={(e) => applyLoopAction("ended", e.currentTarget)}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                v.setDur(d);
                const defaultEnd = Math.min(3, d);
                setEndStr(Number(defaultEnd.toFixed(1)).toString());
                setErr(null);
              }}
              onError={() => {
                if (codecWarning) {
                  setErr(
                    "This video cannot be decoded by your browser. It uses HEVC/H.265 or an unsupported codec. Please convert it to standard H.264 MP4 and try again.",
                  );
                } else {
                  setErr(
                    "Could not decode this video. The file appears to be corrupted or in an unreadable format.",
                  );
                }
              }}
            />
            <div className="flex items-center justify-between text-xs text-[#4A4740]">
              <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={loopPreview}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setLoopPreview(checked);
                    if (checked && videoRef.current && !videoRef.current.paused) {
                      applyLoopAction("play", videoRef.current, true);
                    }
                  }}
                  className="rounded border-[#D6CCB5] text-[#000000] focus:ring-[#7895B2]"
                />
                Loop preview between {Number.isFinite(start) ? start.toFixed(1) : "0.0"}s - {Number.isFinite(end) ? end.toFixed(1) : "0.0"}s
              </label>
              <Btn variant="ghost" onClick={handleReset}>
                Choose another video
              </Btn>
            </div>
            {fileSizeWarning && (
              <p className="rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-medium text-blue-800">
                {fileSizeWarning}
              </p>
            )}
            {codecWarning && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800">
                {codecWarning}
              </p>
            )}
          </div>
          <div className="grid content-start gap-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start (s)">
                <input
                  className={inputCls}
                  type="text"
                  inputMode="decimal"
                  value={startStr}
                  onChange={handleStartChange}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => {
                    if (startStr.trim() === "") setStartStr("0");
                  }}
                  placeholder="0"
                />
              </Field>
              <Field label="End (s)">
                <input
                  className={inputCls}
                  type="text"
                  inputMode="decimal"
                  value={endStr}
                  onChange={handleEndChange}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => {
                    if (endStr.trim() === "") {
                      setEndStr(v.dur > 0 ? Math.min(3, v.dur).toFixed(1) : "3");
                    }
                  }}
                  placeholder="3"
                />
              </Field>
            </div>
            <Field label={`Width ${width}px`}>
              <input
                type="range"
                min={160}
                max={960}
                step={20}
                value={width}
                onChange={(e) => setWidth(+e.target.value)}
                className={rangeCls}
              />
            </Field>
            <Field label={`Frame rate ${fps} fps`}>
              <input
                type="range"
                min={5}
                max={25}
                value={fps}
                onChange={(e) => setFps(+e.target.value)}
                className={rangeCls}
              />
            </Field>
            <Field label={`Colors ${colors}`} hint="Fewer colors = smaller file">
              <input
                type="range"
                min={16}
                max={256}
                step={16}
                value={colors}
                onChange={(e) => setColors(+e.target.value)}
                className={rangeCls}
              />
            </Field>

            {/* Real-time conversion progress bar */}
            {(busy || (res && progress === 100)) && (
              <div
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="GIF conversion progress"
                className="grid gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span
                      className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                        busy ? "animate-pulse" : ""
                      }`}
                    />
                    {progressStatus || (busy ? "Capturing the best frames..." : "Your GIF is ready to download!")}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">
                    {progress}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <Btn busy={busy} onClick={run}>
                <span className="tabular-nums">
                  {busy ? `Making GIF… ${progress}%` : "Create GIF"}
                </span>
              </Btn>
              {busy && (
                <button
                  type="button"
                  onClick={cancelEncoding}
                  className="rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <ErrorNote msg={err} />
      {res && <ResultBox res={res} kind="gif" />}
    </Panel>
  );
}

/* ---------- Shared recorder for compress / aspect ---------- */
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

/* ---------- Video Compressor (Original UI + T-00023 Presets & Bitrate Logic) ---------- */
const COMPRESS_MAX_FILE_SIZE_MB = 100;
const COMPRESS_AUDIO_BITRATE = 128_000;
export type CompressPreset =
  | { id: string; label: string; kind: "percent"; fraction: number }
  | { id: string; label: string; kind: "fixed"; sizeMb: number };

// Relative presets always shrink the file. Fixed presets are only offered when they
// are smaller than the uploaded file. A 100 MB preset is not offered because uploads
// are limited to COMPRESS_MAX_FILE_SIZE_MB, so it could never reduce a file.
export const COMPRESS_PRESETS: readonly CompressPreset[] = [
  { id: "pct-75", label: "Light (75% of original)", kind: "percent", fraction: 0.75 },
  { id: "pct-50", label: "Balanced (50% of original)", kind: "percent", fraction: 0.5 },
  { id: "pct-25", label: "Strong (25% of original)", kind: "percent", fraction: 0.25 },
  { id: "fixed-25", label: "Chat / Web (25 MB)", kind: "fixed", sizeMb: 25 },
  { id: "fixed-50", label: "Standard (50 MB)", kind: "fixed", sizeMb: 50 },
];
export const DEFAULT_COMPRESS_PRESET_ID = "pct-50";

/** Target output size in MB for a preset and a given input file size. */
export function resolveCompressionTargetMb(preset: CompressPreset, fileSizeBytes: number): number {
  if (preset.kind === "fixed") return preset.sizeMb;
  if (fileSizeBytes <= 0) return 0;
  return (fileSizeBytes * preset.fraction) / (1024 * 1024);
}

/** A preset is usable only if its target is smaller than the input file. */
export function isCompressionPresetUsable(preset: CompressPreset, fileSizeBytes: number): boolean {
  if (fileSizeBytes <= 0) return preset.kind === "percent";
  return resolveCompressionTargetMb(preset, fileSizeBytes) * 1024 * 1024 < fileSizeBytes;
}

/** The selected preset if it can shrink the file, otherwise the default relative preset. */
export function pickEffectivePreset(presetId: string, fileSizeBytes: number): CompressPreset {
  const selected = COMPRESS_PRESETS.find((preset) => preset.id === presetId);
  if (selected && isCompressionPresetUsable(selected, fileSizeBytes)) return selected;
  return COMPRESS_PRESETS.find((preset) => preset.id === DEFAULT_COMPRESS_PRESET_ID)!;
}
const COMPRESS_RESOLUTIONS = [1080, 720, 480, 360] as const;

export function getCompressionMilestoneMessage(pct: number): string {
  if (pct >= 100) return "Your compressed video is ready!";
  if (pct >= 80) return "Almost there! Finalizing your compressed video...";
  if (pct >= 60) return "Compressing video frames and processing audio...";
  if (pct >= 40) return "Optimizing video quality and compression settings...";
  if (pct >= 20) return "Analyzing video properties and estimating output size...";
  return "Preparing your video for the best compression...";
}

export function getAspectRatioMilestoneMessage(pct: number): string {
  if (pct >= 100) return "Your resized video is ready!";
  if (pct >= 80) return "Almost there! Finalizing your converted video...";
  if (pct >= 60) return "Processing video frames for the selected aspect ratio...";
  if (pct >= 40) return "Adjusting frame composition and fill style...";
  if (pct >= 20) return "Analyzing video dimensions and target layout...";
  return "Preparing your video for the new aspect ratio...";
}

export function computeCompressionBitrates(
  fileSizeBytes: number,
  durationSec: number,
  targetSizeMb: number,
  maxAudioBitrate = COMPRESS_AUDIO_BITRATE,
) {
  if (durationSec <= 0 || fileSizeBytes <= 0 || targetSizeMb <= 0) {
    return { totalBitrate: 0, videoBitrate: 0, audioBitrate: 0, estimatedOutputBytes: 0 };
  }
  const targetTotalBitrate = (targetSizeMb * 1024 * 1024 * 8) / durationSec;
  const sourceBitrate = (fileSizeBytes * 8) / durationSec;
  // Treat targetSizeMb as a maximum cap, never inflating small videos above 75% of source bitrate.
  const totalBitrate = Math.min(targetTotalBitrate, Math.max(100_000, sourceBitrate * 0.75));
  const audioBitrate = Math.min(maxAudioBitrate, Math.floor(totalBitrate * 0.25));
  const videoBitrate = Math.max(60_000, Math.floor(totalBitrate - audioBitrate));
  const estimatedOutputBytes = ((videoBitrate + audioBitrate) * durationSec) / 8;
  return { totalBitrate, videoBitrate, audioBitrate, estimatedOutputBytes };
}

export function VideoCompressor() {
  const v = useVideo();
  const [resolution, setResolution] = useState<number>(720);
  const [presetId, setPresetId] = useState<string>(DEFAULT_COMPRESS_PRESET_ID);
  const [p, setP] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const jobIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [container, setContainer] = useState<CompressionContainer>("webm");
  const [targetEncoder, setTargetEncoder] = useState<{ webm: boolean; mp4: boolean } | null>(null);
  const [resultInfo, setResultInfo] = useState<{ targetBytes: number; height: number; hitTarget: boolean } | null>(
    null,
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([canCompressToTarget("webm"), canCompressToTarget("mp4")]).then(([webm, mp4]) => {
      if (!alive) return;
      setTargetEncoder({ webm, mp4 });
      if (!webm && mp4) setContainer("mp4");
    });
    return () => {
      alive = false;
    };
  }, []);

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

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      abortRef.current?.abort();
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Safe teardown
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const fileSizeBytes = v.file?.size ?? 0;
  const activePreset = pickEffectivePreset(presetId, fileSizeBytes);
  const targetSize = resolveCompressionTargetMb(activePreset, fileSizeBytes);
  const compressionPlan = computeCompressionBitrates(fileSizeBytes, v.dur, targetSize);
  const estimatedBitrate = compressionPlan.videoBitrate;
  const estimatedOutputSize = compressionPlan.estimatedOutputBytes;
  const targetBytes = Math.round(targetSize * 1024 * 1024);
  const useTargetEncoder = Boolean(targetEncoder && targetEncoder[container]);

  const handleFile = (f?: File) => {
    if (!f) return;
    setErr(null);
    setRes(null);
    setResultInfo(null);
    setP(0);
    setProgressStatus("");

    if (!f.type.startsWith("video/")) {
      setErr("Please select a valid video file.");
      return;
    }

    const maxBytes = COMPRESS_MAX_FILE_SIZE_MB * 1024 * 1024;
    if (f.size > maxBytes) {
      setErr(
        `This file is ${fmtBytes(f.size)}. The current limit is ${COMPRESS_MAX_FILE_SIZE_MB} MB.`,
      );
      return;
    }

    v.setDur(0);
    v.pick(f);
  };

  const stopRecording = () => {
    jobIdRef.current += 1;
    cancelledRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    v.ref.current?.pause();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
    setBusy(false);
    setP(0);
    setProgressStatus("");
    setErr("Compression cancelled.");
  };

  const handleReset = () => {
    if (busy) stopRecording();
    setResultInfo(null);
    jobIdRef.current += 1;
    setBusy(false);
    setP(0);
    setProgressStatus("");
    setErr(null);
    setRes(null);
    v.setDur(0);
    v.reset();
  };

  // Preferred path: WebCodecs encode with a correction loop, so the file lands near the target.
  const runToTarget = async (file: File) => {
    const jobId = ++jobIdRef.current;
    cancelledRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;
    v.ref.current?.pause();
    setBusy(true);
    setErr(null);
    setRes(null);
    setResultInfo(null);
    setP(5);
    setProgressStatus("Reading your video...");
    try {
      const result = await compressToTargetSize(file, {
        targetBytes,
        maxHeight: resolution,
        container,
        signal: controller.signal,
        onProgress: (fraction, message) => {
          if (jobIdRef.current !== jobId) return;
          setP(Math.min(97, Math.max(5, Math.round(5 + fraction * 92))));
          setProgressStatus(message);
        },
      });
      if (cancelledRef.current || jobIdRef.current !== jobId) return;
      setP(100);
      setProgressStatus("Your video is ready to download!");
      setResultInfo({ targetBytes, height: result.height, hitTarget: result.hitTarget });
      setRes({
        blob: result.blob,
        url: URL.createObjectURL(result.blob),
        name: `${baseName(file.name)}-compressed.${extOf(result.blob)}`,
      });
    } catch (e) {
      if (jobIdRef.current !== jobId) return;
      setP(0);
      setProgressStatus("");
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setErr(e instanceof Error ? e.message : "Failed to compress video.");
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (jobIdRef.current === jobId) setBusy(false);
    }
  };

  const run = async () => {
    const vid = v.ref.current;
    if (!v.file || !vid) {
      setErr("Please select a video first.");
      return;
    }
    if (!vid.videoWidth || !vid.videoHeight || !v.dur) {
      setErr("Wait until the video has loaded before compressing.");
      return;
    }
    if (useTargetEncoder) {
      await runToTarget(v.file);
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setErr("Your browser does not support video recording.");
      return;
    }
    const mimeType =
      ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(
        (m) => MediaRecorder.isTypeSupported(m),
      ) ?? "";
    if (!mimeType) {
      setErr("Your browser does not support a compatible video format.");
      return;
    }

    const jobId = ++jobIdRef.current;
    cancelledRef.current = false;
    setBusy(true);
    setP(5);
    setProgressStatus("Preparing your video for compression...");
    setErr(null);
    setRes(null);
    setResultInfo(null);

    let canvasStream: MediaStream | null = null;
    let sourceStream: MediaStream | null = null;

    try {
      vid.pause();
      setP(10);
      setProgressStatus("Analyzing video quality and bitrate...");
      const outputHeight = Math.min(resolution, vid.videoHeight);
      const outputWidth = Math.max(
        2,
        Math.round(((vid.videoWidth / vid.videoHeight) * outputHeight) / 2) * 2,
      );

      const canvas = document.createElement("canvas");
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("Could not create the video processing canvas.");
      }

      const { videoBitrate, audioBitrate } = computeCompressionBitrates(
        v.file.size,
        v.dur,
        targetSize,
      );

      setP(15);
      setProgressStatus("Compressing your video...");

      canvasStream = canvas.captureStream(30);
      streamRef.current = canvasStream;

      const captureVideo = vid as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };
      sourceStream = captureVideo.captureStream?.() ?? captureVideo.mozCaptureStream?.() ?? null;
      sourceStream?.getAudioTracks().forEach((track) => {
        canvasStream?.addTrack(track);
      });

      const recorder = new MediaRecorder(canvasStream, {
        mimeType,
        videoBitsPerSecond: videoBitrate,
        audioBitsPerSecond: audioBitrate,
      });
      recorderRef.current = recorder;

      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };

      await seek(vid, 0);

      const outputBlob = await new Promise<Blob>((resolve, reject) => {
        recorder.onerror = () => reject(new Error("Compression failed during recording."));
        recorder.onstop = () => {
          if (animationRef.current !== null) {
            cancelAnimationFrame(animationRef.current);
            animationRef.current = null;
          }
          vid.onended = null;
          vid.pause();
          canvasStream?.getTracks().forEach((t) => t.stop());
          sourceStream?.getTracks().forEach((t) => t.stop());
          canvas.width = 0;
          canvas.height = 0;

          if (cancelledRef.current || jobIdRef.current !== jobId) {
            reject(new DOMException("Compression cancelled", "AbortError"));
            return;
          }
          setP(95);
          setProgressStatus("Optimizing file size and output quality...");
          const blob = new Blob(chunks, { type: mimeType.split(";")[0] ?? "video/webm" });
          if (!blob.size) {
            reject(new Error("The compressed video is empty. Please try again."));
            return;
          }
          setP(98);
          setProgressStatus("Finalizing your compressed video...");
          resolve(blob);
        };

        const loop = () => {
          if (cancelledRef.current || jobIdRef.current !== jobId || recorder.state !== "recording") return;
          context.drawImage(vid, 0, 0, outputWidth, outputHeight);
          if (v.dur > 0) {
            const ratio = Math.min(1, Math.max(0, vid.currentTime / v.dur));
            setP(Math.min(92, Math.max(15, Math.round(15 + ratio * 77))));
          }
          setProgressStatus("Compressing your video...");
          animationRef.current = requestAnimationFrame(loop);
        };

        vid.onended = () => {
          if (jobIdRef.current === jobId) {
            setP(95);
            setProgressStatus("Optimizing file size and output quality...");
          }
          if (recorder.state !== "inactive") recorder.stop();
        };

        context.drawImage(vid, 0, 0, outputWidth, outputHeight);
        recorder.start(500);
        setProgressStatus("Compressing your video...");
        vid.play().then(loop, reject);
      });

      if (cancelledRef.current || jobIdRef.current !== jobId) return;
      setP(100);
      setProgressStatus("Your video is ready to download!");
      setRes({
        blob: outputBlob,
        url: URL.createObjectURL(outputBlob),
        name: `${baseName(v.file.name)}-compressed.${extOf(outputBlob)}`,
      });
    } catch (e) {
      if (jobIdRef.current !== jobId) return;
      if (e instanceof DOMException && e.name === "AbortError") {
        setP(0);
        setProgressStatus("");
      } else {
        setP(0);
        setProgressStatus("");
        setErr(e instanceof Error ? e.message : "Failed to compress video.");
      }
    } finally {
      recorderRef.current = null;
      streamRef.current = null;
      setBusy(false);
    }
  };

  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/*"
          label="Drop a video to compress"
          onFiles={([f]) => handleFile(f)}
          sample={{
            label: "Try a sample clip",
            busy: v.sampling,
            onPick: async () => {
              setErr(null);
              try {
                handleFile(await loadSample("clip"));
              } catch (e) {
                setErr(e instanceof Error ? e.message : "Could not load the sample clip.");
              }
            },
            note: `A 5-second sample video. Uploads up to ${COMPRESS_MAX_FILE_SIZE_MB} MB.`,
          }}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <video
            ref={v.ref}
            src={v.url}
            controls
            playsInline
            className="w-full rounded-2xl border border-[#D6CCB5] bg-[#000000]"
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              v.setDur(Number.isFinite(dur) ? dur : 0);
            }}
            onError={() =>
              setErr(
                "Could not decode this video. The file may use an unsupported codec (such as HEVC/H.265) or be corrupted.",
              )
            }
          />
          <div className="grid content-start gap-4">
            <p className="text-sm tabular-nums text-[#000000]">
              Original: <b>{fmtBytes(v.file!.size)}</b> · {v.dur.toFixed(1)}s
            </p>
            <Field label="Target preset">
              <div className="flex flex-wrap gap-2">
                {COMPRESS_PRESETS.map((preset) => {
                  const usable = isCompressionPresetUsable(preset, fileSizeBytes);
                  const selected = activePreset.id === preset.id;
                  const targetMb = resolveCompressionTargetMb(preset, fileSizeBytes);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      disabled={!usable || busy}
                      title={usable ? undefined : "Larger than your file, so it cannot make it smaller"}
                      onClick={() => setPresetId(preset.id)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        !usable
                          ? "cursor-not-allowed border-[#E5DED0] bg-[#F4F1EA] text-[#A39E93] line-through"
                          : selected
                            ? "cursor-pointer border-[#000000] bg-[#000000] text-[#FFFFFF]"
                            : "cursor-pointer border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2]"
                      }`}
                    >
                      {preset.label}
                      {preset.kind === "percent" && fileSizeBytes > 0
                        ? ` · ${fmtBytes(targetMb * 1024 * 1024)}`
                        : ""}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field
              label="Resolution"
              hint={
                useTargetEncoder
                  ? `Target size: ${fmtBytes(targetBytes)}. The result is checked and re-encoded if it misses, so it lands within about 10% below the target. Resolution is the maximum, it is lowered only if the target is too small for it.`
                  : `Estimated output ≈ ${fmtBytes(estimatedOutputSize)} (${Math.round(estimatedBitrate / 1000)} kbps video + ${Math.round(compressionPlan.audioBitrate / 1000)} kbps audio). Your browser can only estimate, the real size depends on the video.`
              }
            >
              <select
                className={inputCls}
                value={resolution}
                onChange={(e) => setResolution(+e.target.value)}
              >
                {COMPRESS_RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}p
                  </option>
                ))}
              </select>
            </Field>
            {targetEncoder && (targetEncoder.webm || targetEncoder.mp4) && (
              <Field label="Output format">
                <select
                  className={inputCls}
                  value={container}
                  disabled={busy}
                  onChange={(e) => setContainer(e.target.value as CompressionContainer)}
                >
                  {targetEncoder.webm && <option value="webm">WebM (VP9) · most accurate size</option>}
                  {targetEncoder.mp4 && <option value="mp4">MP4 (H.264) · plays everywhere, size can vary more</option>}
                </select>
              </Field>
            )}
            {(busy || (res && p === 100)) && (
              <div
                role="progressbar"
                aria-valuenow={p}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Video compression progress"
                className="grid gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span
                      className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                        busy ? "animate-pulse" : ""
                      }`}
                    />
                    {getCompressionMilestoneMessage(p)}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">
                    {p}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, p))}%` }}
                  />
                </div>
                {res && p === 100 && v.file && (
                  <div className="flex items-center justify-between text-[11px] text-[#4A4740]">
                    <span>Output: {fmtBytes(res.blob.size)}</span>
                    <span>
                      {v.file.size > 0
                        ? (() => {
                            const diffPct = Math.round(((v.file.size - res.blob.size) / v.file.size) * 100);
                            return diffPct >= 0 ? `${diffPct}% smaller` : `${Math.abs(diffPct)}% larger`;
                          })()
                        : ""}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-2">
              <Btn busy={busy} onClick={run}>
                <span className="tabular-nums">{busy ? `Compressing… ${p}%` : "Compress video"}</span>
              </Btn>
              {busy && (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="cursor-pointer rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Cancel
                </button>
              )}
            </div>
            <p className="text-xs text-[#4A4740]">
              {useTargetEncoder
                ? "Everything runs inside your browser. Keep this tab open until it finishes."
                : "Processing plays the video in real time inside your browser. Keep this tab open."}
            </p>
            <Btn variant="ghost" onClick={handleReset}>
              Choose another video
            </Btn>
          </div>
        </div>
      )}
      <ErrorNote msg={err} />
      {res && v.file && (() => {
        const origSize = v.file.size;
        const outSize = res.blob.size;
        const diffBytes = origSize - outSize;
        const pct = origSize > 0 ? Math.round((Math.abs(diffBytes) / origSize) * 100) : 0;
        const isSmaller = diffBytes > 0;
        return (
          <div className="grid gap-2">
            <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-3 text-sm tabular-nums text-[#000000]">
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>
                  Original size: {fmtBytes(origSize)} → {isSmaller ? "Compressed" : "Output"} size: {fmtBytes(outSize)}
                </span>
                <span>
                  {isSmaller
                    ? `File size reduced: ${pct}%`
                    : `Output is ${pct}% larger than the original`}
                </span>
              </div>
              {resultInfo && (
                <div className="mt-1 text-xs text-[#4A4740]">
                  Target: {fmtBytes(resultInfo.targetBytes)} · Result is{" "}
                  {Math.round((outSize / resultInfo.targetBytes) * 100)}% of the target · {resultInfo.height}p
                  {resultInfo.hitTarget
                    ? ""
                    : outSize > resultInfo.targetBytes
                      ? ". This video could not get that small even at a lower resolution, so this is the smallest version."
                      : ". This is the closest version that stays under the target."}
                </div>
              )}
              <div className="mt-1 text-xs text-[#4A4740]">
                {isSmaller
                  ? `Space saved: ${fmtBytes(diffBytes)}`
                  : `Additional size generated: ${fmtBytes(Math.abs(diffBytes))} — Your browser's MediaRecorder could not reduce this file further. Try a lower resolution or shorter clip.`}
              </div>
            </div>
            <ResultBox res={res} kind="video" />
          </div>
        );
      })()}
    </Panel>
  );
}

/* ---------- Aspect Ratio ---------- */
export const ASPECT_RATIOS = {
  "16:9": [1280, 720],
  "9:16": [720, 1280],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;

export type AspectRatioKey = keyof typeof ASPECT_RATIOS;
export type AspectFillMode = "blur" | "pad" | "crop";

export function paintAspectFrame(
  ctx: CanvasRenderingContext2D,
  vid: HTMLVideoElement,
  W: number,
  H: number,
  mode: AspectFillMode,
  color: string,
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
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(vid, (W - vw * contain) / 2, (H - vh * contain) / 2, vw * contain, vh * contain);
}

export function AspectRatio() {
  const v = useVideo();
  const [ratio, setRatio] = useState<AspectRatioKey>("9:16");
  const [mode, setMode] = useState<AspectFillMode>("blur");
  const [color, setColor] = useState("#000000");
  const [p, setP] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [meta, setMeta] = useState<VideoMetadata | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pickSeqRef = useRef(0);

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
      paintAspectFrame(ctx, vid, W, H, mode, color);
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
  }, [v.url, ratio, mode, color, v.ref]);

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
        (ctx) => paintAspectFrame(ctx, vid, W, H, mode, color),
        (rawPct) => {
          if (controller.signal.aborted) return;
          const clamped = Math.min(100, Math.max(0, rawPct));
          const mapped = Math.min(95, Math.max(15, Math.round(15 + (clamped / 100) * 80)));
          setP(mapped);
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
            {(busy || (res && p === 100)) && (
              <div
                role="progressbar"
                aria-valuenow={p}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Video aspect ratio export progress"
                className="grid gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span
                      className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                        busy ? "animate-pulse" : ""
                      }`}
                    />
                    {getAspectRatioMilestoneMessage(p)}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">
                    {p}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, p))}%` }}
                  />
                </div>
              </div>
            )}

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
  const [err, setErr] = useState<string | null>(null);
  const [sampling, setSampling] = useState(false);
  const cancelRef = useRef(false);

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
    setErr("GIF compression cancelled.");
  };

  const run = async () => {
    if (!file) return;

    const fileCheck = validateGifFile(file);
    if (!fileCheck.valid) {
      return setErr(fileCheck.error);
    }

    setBusy(true);
    setErr(null);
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
          `This GIF needs more memory than this browser can safely use. Estimated peak memory: ${mem.estimatedPeakMb} MB | Safe limit: ${mem.safeLimitMb} MB. Try lowering Size %, keeping fewer frames, or reducing colors.`,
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
      {!file && (
        <Dropzone
          accept="image/gif"
          label="Drop a GIF to compress"
          onFiles={([f]) => choose(f)}
          sample={{
            label: "Try a sample GIF",
            busy: sampling,
            onPick: async () => {
              setSampling(true);
              try {
                choose(await loadSample("gif"));
              } catch {
                setErr("Couldn't load the sample GIF.");
              }
              setSampling(false);
            },
            note: "A dummy animation so you can see the size drop before using your own.",
          }}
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
                {origDims ? ` · ${origDims.w}×${origDims.h} px` : ""}
              </span>
            </div>
          </div>

          {/* Right column: Compression controls, progress, and actions */}
          <div className="grid content-start gap-4">
            <Field label={`Size ${scale}%`}>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                value={scale}
                onChange={(e) => setScale(+e.target.value)}
                className={rangeCls}
              />
            </Field>
            <Field label={skip === 1 ? "Keep all frames" : `Keep 1 in every ${skip} frames`}>
              <input
                type="range"
                min={1}
                max={4}
                value={skip}
                onChange={(e) => setSkip(+e.target.value)}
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
                onChange={(e) => setColors(+e.target.value)}
                className={rangeCls}
              />
            </Field>

            {/* Real-time conversion progress bar */}
            {(busy || (res && progress === 100)) && (
              <div
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="GIF compression progress"
                className="grid gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span
                      className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                        busy ? "animate-pulse" : ""
                      }`}
                    />
                    {progressStatus || (busy ? "Trimming extra weight..." : "Your GIF is ready to download!")}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">{progress}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                  <div
                    className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                    style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                  />
                </div>
              </div>
            )}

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
              <Btn variant="ghost" onClick={() => choose(null)}>
                Choose another GIF
              </Btn>
            </div>
          </div>
        </div>
      )}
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
          <ResultBox res={res} kind="gif" />
        </>
      )}
    </Panel>
  );
}