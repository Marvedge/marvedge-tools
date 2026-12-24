"use client";

import { useEffect, useRef, useState } from "react";
import {
  encodeVideoToGif,
  probeVideo,
  validateVideoFile,
  isMobileBrowser,
  MOBILE_SAFE_THRESHOLD_MB,
  DEFAULT_THRESHOLD_MB,
  GIFEncoder,
  quantize,
  applyPalette,
  type VideoMetadata,
} from "@/lib/video-core";
import { parseGIF, decompressFrames } from "gifuct-js";
import { loadSample } from "@/lib/samples";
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
    if (Number.isFinite(num) && num >= 0 && videoRef.current) {
      videoRef.current.currentTime = num;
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
    const validation = validateVideoFile(file);
    if (!validation.valid) {
      handleReset();
      setErr(validation.error || "Unsupported file type. Please upload a valid MP4 video.");
      return;
    }
    setErr(null);
    setCodecWarning(null);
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
    setCodecWarning(null);
    setErr(null);
    setStartStr("0");
    setEndStr("3");
    setRes(null);
    setProgress(0);
    setProgressStatus("");
    v.reset();
  };

  // Enforce live sub-clip loop playback
  const handleTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!loopPreview) return;
    const vid = e.currentTarget;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if (vid.currentTime >= end || vid.currentTime < start) {
      vid.currentTime = start;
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
    setProgressStatus("Preparing video...");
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

      setProgress(100);
      setProgressStatus("Complete!");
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
              ref={videoRef}
              src={v.url}
              controls
              muted
              playsInline
              className="w-full rounded-2xl border border-[#D6CCB5] bg-[#000000]"
              onTimeUpdate={handleTimeUpdate}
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
                  onChange={(e) => setLoopPreview(e.target.checked)}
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
                    {progressStatus || (busy ? "Processing video..." : "Complete!")}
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
const COMPRESS_PRESETS = [
  { label: "Chat / Web — 25 MB", size: 25 },
  { label: "Standard — 50 MB", size: 50 },
  { label: "High quality — 100 MB", size: 100 },
] as const;
const COMPRESS_RESOLUTIONS = [1080, 720, 480, 360] as const;

export function VideoCompressor() {
  const v = useVideo();
  const [resolution, setResolution] = useState<number>(720);
  const [targetSize, setTargetSize] = useState<number>(25);
  const [p, setP] = useState(0);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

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

  const estimatedBitrate =
    v.dur > 0
      ? Math.max(
          150_000,
          Math.floor((targetSize * 1024 * 1024 * 8) / v.dur - COMPRESS_AUDIO_BITRATE),
        )
      : 0;

  const estimatedOutputSize =
    v.dur > 0 ? ((estimatedBitrate + COMPRESS_AUDIO_BITRATE) * v.dur) / 8 : 0;

  const handleFile = (f?: File) => {
    if (!f) return;
    setErr(null);
    setRes(null);
    setP(0);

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
    cancelledRef.current = true;
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    v.ref.current?.pause();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const handleReset = () => {
    if (busy) stopRecording();
    setBusy(false);
    setP(0);
    setErr(null);
    setRes(null);
    v.setDur(0);
    v.reset();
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

    cancelledRef.current = false;
    setBusy(true);
    setP(0);
    setErr(null);
    setRes(null);

    let canvasStream: MediaStream | null = null;
    let sourceStream: MediaStream | null = null;

    try {
      vid.pause();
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

      const totalTargetBitrate = (targetSize * 1024 * 1024 * 8) / v.dur;
      const videoBitrate = Math.max(
        150_000,
        Math.floor(totalTargetBitrate - COMPRESS_AUDIO_BITRATE),
      );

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
        audioBitsPerSecond: COMPRESS_AUDIO_BITRATE,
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

          if (cancelledRef.current) {
            reject(new DOMException("Compression cancelled", "AbortError"));
            return;
          }
          const blob = new Blob(chunks, { type: mimeType.split(";")[0] ?? "video/webm" });
          if (!blob.size) {
            reject(new Error("The compressed video is empty. Please try again."));
            return;
          }
          resolve(blob);
        };

        const loop = () => {
          if (cancelledRef.current || recorder.state !== "recording") return;
          context.drawImage(vid, 0, 0, outputWidth, outputHeight);
          if (v.dur > 0) {
            setP(Math.min(99, Math.round((vid.currentTime / v.dur) * 100)));
          }
          animationRef.current = requestAnimationFrame(loop);
        };

        vid.onended = () => {
          if (recorder.state !== "inactive") recorder.stop();
        };

        context.drawImage(vid, 0, 0, outputWidth, outputHeight);
        recorder.start(500);
        vid.play().then(loop, reject);
      });

      setP(100);
      setRes({
        blob: outputBlob,
        url: URL.createObjectURL(outputBlob),
        name: `${baseName(v.file.name)}-compressed.${extOf(outputBlob)}`,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setP(0);
      } else {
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
            note: `A 5-second dummy video — max ${COMPRESS_MAX_FILE_SIZE_MB} MB, compression runs in real time.`,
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
            onLoadedMetadata={(e) => v.setDur(e.currentTarget.duration)}
          />
          <div className="grid content-start gap-4">
            <p className="text-sm tabular-nums text-[#000000]">
              Original: <b>{fmtBytes(v.file!.size)}</b> · {v.dur.toFixed(1)}s
            </p>
            <Field label="Target preset">
              <div className="flex flex-wrap gap-2">
                {COMPRESS_PRESETS.map((preset) => (
                  <button
                    key={preset.size}
                    type="button"
                    aria-pressed={targetSize === preset.size}
                    onClick={() => setTargetSize(preset.size)}
                    className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      targetSize === preset.size
                        ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                        : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2]"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </Field>
            <Field
              label="Resolution"
              hint={`Estimated output ≈ ${fmtBytes(estimatedOutputSize)} (${Math.round(estimatedBitrate / 1000)} kbps video + 128 kbps audio)`}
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
              Processing plays the video in real time inside your browser — keep this tab open.
            </p>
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
    const value = JSON.parse(
      localStorage.getItem(PALETTE_STORAGE_KEY) || "[]"
    );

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
            typeof color === "string" &&
            /^#[0-9a-fA-F]{6}$/.test(color)
        ) &&
        (palette.gradientType === "linear" ||
          palette.gradientType === "radial") &&
        typeof palette.angle === "number" &&
        Number.isFinite(palette.angle)
    );
  } catch {
    return [];
  }
}

function savePalettes(palettes: SavedPalette[]) {
  try {
    localStorage.setItem(
      PALETTE_STORAGE_KEY,
      JSON.stringify(palettes)
    );
  } catch (error) {
    console.error("Unable to save custom palettes:", error);
  }
}

/* ---------- Aspect Ratio ---------- */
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
          Math.max(W, H) / 2
        );
      } else {
        const radians = (gradient.angle * Math.PI) / 180;
        const dx = Math.cos(radians) * W / 2;
        const dy = Math.sin(radians) * H / 2;

        canvasGradient = ctx.createLinearGradient(
          W / 2 - dx,
          H / 2 - dy,
          W / 2 + dx,
          H / 2 + dy
        );
      }

      gradient.colors.forEach((value, index) => {
        canvasGradient.addColorStop(
          index / (gradient.colors.length - 1),
          value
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
      current.map((color, i) => (i === index ? value : color))
    );
  };

  const addGradientColor = () => {
    if (gradientColors.length >= 8) return;

    setGradientColors((current) => [...current, "#7895B2"]);
  };

  const removeGradientColor = (index: number) => {
    if (gradientColors.length <= 2) return;

    setGradientColors((current) =>
      current.filter((_, i) => i !== index)
    );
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
      current.filter((palette) => palette.id !== id)
    );

    if (selectedPaletteId === id) {
      setSelectedPaletteId("");
    }
  };

  const [p, setP] = useState(0);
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
    setErr(null);
    setRes(null);
    setMeta(null);
    v.reset();
  };

  const cancelExport = () => {
    abortRef.current?.abort();
    abortRef.current = null;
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
    setP(0);
    setErr(null);
    setRes(null);

    try {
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
        setP,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setP(100);
      setRes({
        blob,
        url: URL.createObjectURL(blob),
        name: `${baseName(v.file.name)}-${ratio.replace(":", "x")}.${extOf(blob)}`,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setP(0);
      } else {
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

export function GifCompressor() {
  const [file, setFile] = useState<File | null>(null);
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

  // Revoke blob URL on component unmount to prevent memory leaks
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

  const choose = (f?: File | null) => {
    if (res?.url) {
      try {
        URL.revokeObjectURL(res.url);
      } catch {
        // Safe teardown
      }
    }
    setFile(f ?? null);
    setRes(null);
    setErr(null);
    setProgress(0);
    setProgressStatus("");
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

    if (file.size === 0) {
      return setErr("The selected file is empty (0 bytes). Please upload a valid animated GIF.");
    }

    if (
      file.type &&
      file.type !== "image/gif" &&
      !file.name.toLowerCase().endsWith(".gif")
    ) {
      return setErr("Unsupported format. Please select an animated .gif file.");
    }

    if (file.size > 50 * 1024 * 1024) {
      return setErr(
        "This GIF is larger than 50MB. Please select a smaller GIF to compress in browser.",
      );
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
    setProgress(0);
    setProgressStatus("Reading GIF file...");
    cancelRef.current = false;

    try {
      const buffer = await file.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) {
        throw new Error("The selected file is empty (0 bytes). Please upload a valid animated GIF.");
      }

      setProgress(5);
      setProgressStatus("Parsing GIF headers...");
      let gif;
      try {
        gif = parseGIF(buffer);
      } catch {
        throw new Error("That file couldn't be read as a GIF. Try another one.");
      }

      setProgress(10);
      setProgressStatus("Decompressing animation frames...");
      let frames;
      try {
        frames = decompressFrames(gif, true);
      } catch {
        throw new Error("Failed to decompress GIF animation frames.");
      }

      if (!frames || !frames.length) {
        throw new Error("This GIF contains no valid animation frames.");
      }

      const W = gif.lsd.width;
      const H = gif.lsd.height;
      if (!W || !H || W <= 0 || H <= 0) {
        throw new Error("Invalid GIF header dimensions.");
      }

      const full = document.createElement("canvas");
      full.width = W;
      full.height = H;
      const fctx = full.getContext("2d", { willReadFrequently: true });
      const patch = document.createElement("canvas");
      const pctx = patch.getContext("2d");
      const w = Math.max(1, Math.round((W * scale) / 100));
      const h = Math.max(1, Math.round((H * scale) / 100));
      const out = document.createElement("canvas");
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
      for (let i = 0; i < frames.length; i++) {
        if (cancelRef.current) {
          throw new Error("GIF compression cancelled.");
        }
        const f = frames[i]!;
        const { width, height, top, left } = f.dims;
        const before = f.disposalType === 3 ? fctx.getImageData(0, 0, W, H) : null;
        patch.width = width;
        patch.height = height;
        pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), width, height), 0, 0);
        fctx.drawImage(patch, left, top);
        delay += f.delay || 100;
        const keep = i % skip === 0 || i === frames.length - 1;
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

        // Map frame processing smoothly from 15% to 92%
        const fraction = (i + 1) / frames.length;
        const mappedPercent = Math.min(92, Math.max(15, Math.round(15 + fraction * 77)));
        setProgress(mappedPercent);
        setProgressStatus(`Optimizing frame ${i + 1} of ${frames.length}...`);
        if (i % 2 === 0) await tick();
      }

      setProgress(95);
      setProgressStatus("Finalizing compressed GIF...");
      enc.finish();
      const blob = new Blob([enc.bytes()], { type: "image/gif" });
      setProgress(100);
      setProgressStatus("Complete!");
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
      setBusy(false);
    }
  };
  const saved = res && file ? Math.round((1 - res.blob.size / file.size) * 100) : 0;
  return (
    <Panel>
      <Dropzone
        accept="image/gif"
        label={file ? `Selected: ${file.name} (${fmtBytes(file.size)})` : "Drop a GIF to compress"}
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
      {file && (
        <div className="grid gap-4 md:grid-cols-4">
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
              className="grid gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs md:col-span-4"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                <span className="flex items-center gap-2 text-[#4A4740]">
                  <span
                    className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                      busy ? "animate-pulse" : ""
                    }`}
                  />
                  {progressStatus || (busy ? "Compressing GIF..." : "Complete!")}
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

          <div className="flex items-end gap-2">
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