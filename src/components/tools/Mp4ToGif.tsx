"use client";


import { useEffect, useRef, useState } from "react";
import {
  encodeVideoToGif,
  probeVideo,
  validateVideoFile,
  validateInputFileSize,
  isMobileBrowser,
  getAdaptiveMemoryBudget,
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
import { estimateMp4ToGifSize } from "@/lib/output-estimate";
import {
  classifyMp4ToGifQuality,
  classifyMp4ToGifWorkload,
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

const MP4_TO_GIF_TIPS: readonly ProTipItem[] = [
  {
    body: (
      <>
        Use <strong>10–15 FPS</strong> for smaller, smoother GIFs in many cases.
      </>
    ),
  },
  {
    heading: "Faster Conversion",
    body: (
      <>
        Using <strong>lower FPS, smaller dimensions, and fewer colors</strong> can make GIF
        conversion faster and reduce output size.
      </>
    ),
  },
  {
    body: (
      <>
        Try <strong>320–480 px</strong> width when smaller output is important.
      </>
    ),
  },
  {
    heading: "Maximum Settings",
    body: (
      <>
        <strong>Maximum width, FPS, and colors</strong> can produce larger, more detailed GIFs, but
        conversion may take longer.
      </>
    ),
  },
  {
    body: (
      <>
        <strong>Trim</strong> unnecessary video sections and <strong>preview</strong> the loop
        before downloading.
      </>
    ),
  },
  {
    heading: "Find the Balance",
    body: (
      <>
        Choose settings based on your needs—you don&apos;t always need{" "}
        <strong>maximum resolution and FPS</strong> for a good-looking GIF.
      </>
    ),
  },
  {
    heading: "Longer Videos",
    body: (
      <>
        <strong>Longer clips</strong> contain more frames to process and may take considerably
        longer to convert depending on your device.
      </>
    ),
  },
  {
    body: (
      <>
        Balance <strong>FPS, dimensions, and colors</strong> for your intended use and browser
        performance.
      </>
    ),
  },
];

/* ---------- MP4 → GIF ---------- */
export function computeDefaultEndSeconds(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.floor(duration) - 1);
}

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
  const resultRef = useScrollToResult(res?.url);
  const [err, setErr] = useState<string | null>(null);
  const [cancelMsg, setCancelMsg] = useState<string | null>(null);
  const [codecWarning, setCodecWarning] = useState<string | null>(null);
  const [fileSizeWarning, setFileSizeWarning] = useState<string | null>(null);
  const [loopPreview, setLoopPreview] = useState(true);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const lastLoopSeekTsRef = useRef(0);
  const jobIdRef = useRef(0);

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
    const num = parseFloat(val);
    if (Number.isFinite(num) && num >= 0 && videoRef.current && !videoRef.current.seeking) {
      const dur = Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0
        ? videoRef.current.duration
        : v.dur;
      videoRef.current.currentTime = dur > 0 ? Math.min(num, Math.max(0, dur - 0.05)) : num;
    }
  };

  const handleFilePick = (file?: File) => {
    if (!file) return;
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
      setBusy(false);
    }
    const MP4_MAX_BYTES = 200 * 1024 * 1024;
    if (file.size > MP4_MAX_BYTES) {
      handleReset();
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setErr(`That video is ${sizeMb} MB — maximum supported size for MP4 to GIF is 200 MB.`);
      return;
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
    setVideoDims(null);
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
    setVideoDims(null);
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
    jobIdRef.current += 1;
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
    }
    setBusy(false);
    setProgress(0);
    setProgressStatus("");
    setErr(null);
    setCancelMsg(POSITIVE_CANCEL_MESSAGE);
  };

  const run = async () => {
    const vid = videoRef.current;
    if (!vid || !v.file) return;

    // Clear any earlier GIF so an old result never sits next to a new error.
    const fail = (message: string) => {
      if (res?.url) {
        try {
          URL.revokeObjectURL(res.url);
        } catch {
          // Safe teardown
        }
      }
      setRes(null);
      setErr(message);
    };
    const durLabel = v.dur > 0 ? `${v.dur.toFixed(1)}s` : "";

    if (v.dur <= 0 || !Number.isFinite(v.dur)) {
      return fail("Wait until the video metadata has loaded.");
    }
    if (!Number.isFinite(start) || start < 0) {
      return fail("Start time must be a valid positive number.");
    }
    if (!Number.isFinite(end) || end <= 0) {
      return fail("End time must be greater than zero.");
    }
    if (end <= start) {
      return fail("End time must be greater than start time.");
    }
    if (v.dur > 0 && start >= v.dur) {
      return fail(`Start time must be less than the video length (${durLabel}).`);
    }
    if (v.dur > 0 && end > v.dur) {
      return fail(`End time cannot be more than the video length (${durLabel}).`);
    }
    const clipDuration = end - start;
    if (clipDuration < 1) {
      return fail("Minimum GIF duration is 1 second.");
    }
    if (clipDuration > 15) {
      return fail("Maximum GIF duration is 15 seconds.");
    }
    if (!Number.isFinite(width) || width < 160 || width > 960) {
      return fail("Target width must be between 160px and 960px.");
    }
    if (!Number.isFinite(fps) || fps < 5 || fps > 25) {
      return fail("Frame rate must be between 5 and 25 FPS.");
    }
    if (!Number.isFinite(colors) || colors < 16 || colors > 256) {
      return fail("Color count must be between 16 and 256.");
    }

    const jobId = ++jobIdRef.current;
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
    setProgress(0);
    setProgressStatus("Queuing up your clip...");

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

    const workerVid = document.createElement("video");
    workerVid.muted = true;
    workerVid.playsInline = true;
    workerVid.preload = "auto";
    workerVid.src = v.url;

    try {
      await new Promise<void>((resolve, reject) => {
        if (abortCtrl.signal.aborted) {
          reject(new DOMException("Export cancelled", "AbortError"));
          return;
        }
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error("Could not load video for GIF conversion."));
        };
        const onAbort = () => {
          cleanup();
          reject(new DOMException("Export cancelled", "AbortError"));
        };
        const cleanup = () => {
          workerVid.removeEventListener("loadeddata", onReady);
          workerVid.removeEventListener("error", onErr);
          abortCtrl.signal.removeEventListener("abort", onAbort);
        };
        workerVid.addEventListener("loadeddata", onReady);
        workerVid.addEventListener("error", onErr);
        abortCtrl.signal.addEventListener("abort", onAbort);
        workerVid.load();
      });

      const result = await encodeVideoToGif({
        video: workerVid,
        filename: v.file.name,
        options: {
          startTime: start,
          endTime: end,
          width,
          height: h,
          fps,
          colors,
          thresholdMegabytes: getAdaptiveMemoryBudget(isMobileBrowser()),
        },
        signal: abortCtrl.signal,
        onProgress: ({ percent, statusText }) => {
          if (jobIdRef.current !== jobId) return;
          setProgress((prev) => Math.max(prev, percent));
          if (statusText) {
            setProgressStatus(statusText);
          }
        },
      });

      if (jobIdRef.current !== jobId) {
        if (result.url) URL.revokeObjectURL(result.url);
        return;
      }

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
      if (jobIdRef.current !== jobId) return;
      setProgress(0);
      setProgressStatus("");
      if (err instanceof DOMException && err.name === "AbortError") {
        setErr(null);
        setCancelMsg(POSITIVE_CANCEL_MESSAGE);
      } else {
        setErr(err instanceof Error ? err.message : "Something interrupted the process. Your original file remains unchanged.");
      }
    } finally {
      workerVid.src = "";
      workerVid.load();
      if (jobIdRef.current === jobId) {
        setBusy(false);
        abortCtrlRef.current = null;
      }
    }
  };

  return (
    <Panel>
      {!v.url ? (
        <Dropzone
          accept="video/mp4,video/*,.mp4,.mov,.webm"
          label="Drop a video. Create something worth sharing."
          hint="MP4, MOV, or WebM · Up to 200 MB"
          maxBytes={200 * 1024 * 1024}
          onFiles={([f]) => handleFilePick(f)}
          enableUploadSources
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="grid content-start gap-3">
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
                const vw = e.currentTarget.videoWidth;
                const vh = e.currentTarget.videoHeight;
                setVideoDims(vw > 0 && vh > 0 ? { w: vw, h: vh } : null);
                setStartStr("0");
                setEndStr(String(computeDefaultEndSeconds(d)));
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A4740]">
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
                    const maxEnd = computeDefaultEndSeconds(v.dur);
                    if (endStr.trim() === "") {
                      setEndStr(String(maxEnd));
                    } else if (v.dur > 0 && Number(endStr) > maxEnd) {
                      setEndStr(String(maxEnd));
                    }
                  }}
                  placeholder="3"
                />
              </Field>
            </div>
            <ProTip tips={MP4_TO_GIF_TIPS} />
            <div className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5">
              <p className="text-xs font-bold text-[#000000]">Duration: 1–15 seconds</p>
              <p className="text-[11px] text-[#4A4740]">Choose a clip between 1 and 15 seconds.</p>
            </div>
            <Field label="Resolution">
              <select
                className={inputCls}
                value={
                  videoDims && width >= videoDims.w
                    ? "original"
                    : String(
                        videoDims
                          ? Math.round(
                              videoDims.w >= videoDims.h
                                ? (width * videoDims.h) / videoDims.w
                                : width,
                            )
                          : width,
                      )
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "original") {
                    if (videoDims?.w) setWidth(videoDims.w);
                    return;
                  }
                  const tier = Number(val);
                  if (!videoDims || videoDims.w <= 0 || videoDims.h <= 0) {
                    setWidth(tier);
                    return;
                  }
                  const targetW =
                    videoDims.w >= videoDims.h
                      ? Math.round((tier * videoDims.w) / videoDims.h)
                      : tier;
                  setWidth(Math.min(videoDims.w, Math.max(16, targetW)));
                }}
              >
                {(
                  [
                    { tier: 360, label: "360p" },
                    { tier: 480, label: "480p" },
                    { tier: 720, label: "720p" },
                    { tier: 1080, label: "1080p" },
                    { tier: 2160, label: "2160p (4K)" },
                  ] as const
                )
                  .filter((opt) => !videoDims || Math.min(videoDims.w, videoDims.h) >= opt.tier)
                  .map((opt) => (
                    <option key={opt.tier} value={String(opt.tier)}>
                      {opt.label}
                    </option>
                  ))}
                <option value="original">
                  {videoDims ? `Original (${videoDims.w}×${videoDims.h})` : "Original"}
                </option>
              </select>
            </Field>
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

            <EstimatedOutputSize
              actualBytes={!busy && res ? res.blob.size : null}
              formatLabel="Estimated GIF File Size"
              estimate={estimateMp4ToGifSize({
                startSec: start,
                endSec: end,
                sourceWidth: videoDims?.w,
                sourceHeight: videoDims?.h,
                targetWidth: width,
                fps,
                colors,
              })}
            />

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

            {busy && (
              <div
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="GIF conversion progress"
                className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#000000]" />
                    {getDecileProgressMessage(
                      "mp4-to-gif",
                      classifyMp4ToGifQuality({ width, fps, colors }).workload,
                      progress,
                    )}
                  </span>
                  <span className="tabular-nums font-bold text-[#000000]">
                    {progress}%
                  </span>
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
              <SuccessMessage message="Your GIF is ready. Preview and download it below." />
            )}
          </div>
        </div>
      )}
      <CancelNote msg={cancelMsg} />
      <ErrorNote msg={err} />
      {res && (
        <div ref={resultRef}>
          <ResultBox res={res} kind="gif" />
        </div>
      )}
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
