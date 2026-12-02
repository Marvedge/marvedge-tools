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
    setFileSizeWarning(validation.warning || null);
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
    setFileSizeWarning(null);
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
    throw new DOMException("Recording cancelled", "AbortError");
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create video canvas");

  const stream = canvas.captureStream(30);
  const videoStream = (
    vid as HTMLVideoElement & {
      captureStream?: () => MediaStream;
    }
  ).captureStream?.();

  videoStream?.getAudioTracks().forEach((track) => {
    stream.addTrack(track);
  });

  const mime =
    [
      "video/mp4;codecs=avc1",
      "video/webm;codecs=vp9",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type)) ??
    "video/webm";

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: bitrate,
  });

  const chunks: Blob[] = [];
  let raf = 0;
  let settled = false;

  const previousEnded = vid.onended;
  const previousMuted = vid.muted;

  return new Promise<Blob>((resolve, reject) => {
    const cleanup = () => {
      cancelAnimationFrame(raf);
      vid.pause();
      vid.onended = previousEnded;
      vid.muted = previousMuted;

      stream.getTracks().forEach((track) => track.stop());
      videoStream?.getTracks().forEach((track) => track.stop());

      signal?.removeEventListener("abort", cancel);
    };

    const finish = (blob?: Blob, error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (error) reject(error);
      else if (blob) resolve(blob);
      else reject(new Error("Recording failed"));
    };

    const cancel = () => {
      if (recorder.state !== "inactive") {
        recorder.stop();
      }

      finish(
        undefined,
        new DOMException("Recording cancelled", "AbortError"),
      );
    };

    signal?.addEventListener("abort", cancel, { once: true });

    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };

    recorder.onerror = () => {
      finish(undefined, new Error("Video recording failed"));
    };

    recorder.onstop = () => {
      if (settled) return;

      finish(
        new Blob(chunks, {
          type: mime.split(";")[0] ?? "video/webm",
        }),
      );
    };

    vid.onended = () => {
      cancelAnimationFrame(raf);

      if (recorder.state !== "inactive") {
        recorder.stop();
      }
    };

    const loop = () => {
      if (settled || signal?.aborted) return;

      draw(ctx);
      onProgress(
        Math.round((vid.currentTime / vid.duration) * 100),
      );

      raf = requestAnimationFrame(loop);
    };

    const start = async () => {
      try {
        await seek(vid, 0);

        if (signal?.aborted) {
          cancel();
          return;
        }

        vid.muted = false;
        recorder.start(500);

        await vid.play();

        if (!settled) loop();
      } catch (error) {
        finish(
          undefined,
          error instanceof Error
            ? error
            : new Error("Could not start video recording"),
        );
      }
    };

    void start();
  });
}
const extOf = (b: Blob) => (b.type.includes("mp4") ? "mp4" : "webm");

/* ---------- Video Compressor ---------- */
export function VideoCompressor() {
  const v = useVideo();
  const abortRef = useRef<AbortController | null>(null);
  const [height, setHeight] = useState(720);
  const [mbps, setMbps] = useState(1.5);
  const [p, setP] = useState(0);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const est = v.dur ? (mbps * 1e6 * v.dur) / 8 : 0;
  const run = async () => {
    const vid = v.ref.current;
    if (!vid || !v.file || busy) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setRes(null);
    setP(0);

    try {
      const h = Math.min(height, vid.videoHeight);
      const w =
        Math.round(((vid.videoWidth / vid.videoHeight) * h) / 2) * 2;

      const blob = await recordVideo(
        vid,
        w,
        h,
        mbps * 1e6,
        (ctx) => ctx.drawImage(vid, 0, 0, w, h),
        setP,
        controller.signal,
      );

      if (controller.signal.aborted) return;

      setRes({
        blob,
        url: URL.createObjectURL(blob),
        name: `${baseName(v.file.name)}-compressed.${extOf(blob)}`,
      });
    } catch (error) {
      if (
        error instanceof DOMException &&
        error.name === "AbortError"
      ) {
        return;
      }

      console.error("Video compression failed:", error);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/*"
          label="Drop a video to compress"
          onFiles={([f]) => v.pick(f)}
          sample={{
            label: "Try a sample clip",
            busy: v.sampling,
            onPick: v.pickSample,
            note: "A 5-second dummy video — compression runs in real time.",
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
            <Field label="Resolution">
              <select
                className={inputCls}
                value={height}
                onChange={(e) => setHeight(+e.target.value)}
              >
                {[1080, 720, 480, 360].map((r) => (
                  <option key={r} value={r}>
                    {r}p
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`Quality ${mbps} Mbps`} hint={`Estimated output ≈ ${fmtBytes(est)}`}>
              <input
                type="range"
                min={0.3}
                max={6}
                step={0.1}
                value={mbps}
                onChange={(e) => setMbps(+e.target.value)}
                className={rangeCls}
              />
            </Field>
            <Btn busy={busy} onClick={run}>
              <span className="tabular-nums">{busy ? `Compressing… ${p}%` : "Compress video"}</span>
            </Btn>
            <p className="text-xs text-[#4A4740]">
              Processing plays the video in real time inside your browser — keep this tab open.
            </p>
            <Btn
              variant="ghost"
              onClick={() => {
                abortRef.current?.abort();
                abortRef.current = null;

                if (res) URL.revokeObjectURL(res.url);

                setRes(null);
                setP(0);
                setBusy(false);
                v.reset();
              }}
            >
              Choose another video
            </Btn>
          </div>
        </div>
      )}
      {res && <ResultBox res={res} kind="video" />}
    </Panel>
  );
}

/* ---------- Aspect Ratio ---------- */
const RATIOS = {
  "16:9": [1280, 720],
  "9:16": [720, 1280],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;
export function AspectRatio() {
  const v = useVideo();
  const [ratio, setRatio] = useState<keyof typeof RATIOS>("9:16");
  const [mode, setMode] = useState<"blur" | "pad" | "crop">("blur");
  const [color, setColor] = useState("#000000");
  const [p, setP] = useState(0);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const paint = (ctx: CanvasRenderingContext2D, vid: HTMLVideoElement, W: number, H: number) => {
    const vw = vid.videoWidth,
      vh = vid.videoHeight;
    if (!vw) return;
    const cover = Math.max(W / vw, H / vh),
      contain = Math.min(W / vw, H / vh);
    if (mode === "crop") {
      ctx.drawImage(vid, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover);
      return;
    }
    if (mode === "blur") {
      ctx.filter = "blur(24px) brightness(0.7)";
      ctx.drawImage(vid, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover);
      ctx.filter = "none";
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.drawImage(vid, (W - vw * contain) / 2, (H - vh * contain) / 2, vw * contain, vh * contain);
  };
  useEffect(() => {
    const vid = v.ref.current,
      c = preview.current;
    if (!vid || !c) return;
    const [W, H] = RATIOS[ratio];
    c.width = W / 4;
    c.height = H / 4;
    const ctx = c.getContext("2d")!;
    let raf = 0;
    const loop = () => {
      ctx.save();
      ctx.scale(0.25, 0.25);
      paint(ctx, vid, W, H);
      ctx.restore();
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [v.url, ratio, mode, color]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => {
    const vid = v.ref.current!;
    const [W, H] = RATIOS[ratio];
    setBusy(true);
    setRes(null);
    const blob = await recordVideo(vid, W, H, 4e6, (ctx) => paint(ctx, vid, W, H), setP);
    setRes({
      blob,
      url: URL.createObjectURL(blob),
      name: `${baseName(v.file!.name)}-${ratio.replace(":", "x")}.${extOf(blob)}`,
    });
    setBusy(false);
  };
  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/*"
          label="Drop a video to reframe"
          onFiles={([f]) => v.pick(f)}
          sample={{
            label: "Try a sample clip",
            busy: v.sampling,
            onPick: v.pickSample,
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
            <Field label="Aspect ratio">
              <div className="flex flex-wrap gap-2">
                {(Object.keys(RATIOS) as (keyof typeof RATIOS)[]).map((r) => (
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
                onChange={(e) => setMode(e.target.value as typeof mode)}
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
            <Btn busy={busy} onClick={run}>
              <span className="tabular-nums">{busy ? `Exporting… ${p}%` : "Export video"}</span>
            </Btn>
            <Btn variant="ghost" onClick={v.reset}>
              Choose another video
            </Btn>
          </div>
        </div>
      )}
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