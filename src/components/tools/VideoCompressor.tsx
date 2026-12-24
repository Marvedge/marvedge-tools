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

const COMPRESS_MAX_FILE_SIZE_MB = 100;
const COMPRESS_AUDIO_BITRATE = 128_000;
const extOf = (b: Blob) => (b.type.includes("mp4") ? "mp4" : "webm");
import { loadSample } from "@/lib/samples";
import {
  classifyVideoCompressorWorkload,
  getProgressMessage,
  getSuccessMessage,
  POSITIVE_CANCEL_MESSAGE,
} from "@/lib/progress-messages";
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

const VIDEO_COMPRESSOR_TIPS: readonly ProTipItem[] = [
  {
    body: (
      <>
        Choose a <strong>suitable compression level</strong> for your target size.
      </>
    ),
  },
  {
    heading: "Processing Time",
    body: (
      <>
        <strong>Large videos and demanding settings</strong> can take longer to process depending on
        your browser.
      </>
    ),
  },
  {
    body: (
      <>
        Avoid <strong>unnecessary quality reduction</strong> on short or sharp clips.
      </>
    ),
  },
  {
    heading: "Quality vs Speed",
    body: (
      <>
        <strong>Higher quality settings</strong> may increase both output file size and processing
        time.
      </>
    ),
  },
  {
    heading: "Faster Results",
    body: (
      <>
        Choose an <strong>output resolution</strong> that matches your viewing needs instead of
        always selecting the highest resolution.
      </>
    ),
  },
  {
    heading: "Large Videos",
    body: (
      <>
        <strong>Longer and larger videos</strong> generally require more processing time; results
        also depend on your device.
      </>
    ),
  },
  {
    body: (
      <>
        <strong>Compare</strong> playback clarity with the original video before downloading.
      </>
    ),
  },
];

/* ---------- Video Compressor ---------- */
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
      setErr("🤔 Unsupported video format—try MP4, WebM, or MOV.");
      return;
    }

    const maxBytes = COMPRESS_MAX_FILE_SIZE_MB * 1024 * 1024;
    if (f.size > maxBytes) {
      setErr(
        `😅 Oops! That video is ${fmtBytes(f.size)}—max limit is ${COMPRESS_MAX_FILE_SIZE_MB} MB.`,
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
                  ? `Target: ${fmtBytes(targetBytes)}. Target size is approximate. Output is checked after encoding.`
                  : `Estimated Download Size ≈ ${fmtBytes(estimatedOutputSize)}. Approximate size; actual size may vary.`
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
            <ProTip tips={VIDEO_COMPRESSOR_TIPS} />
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
            {busy && (
              <div
                role="progressbar"
                aria-valuenow={p}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Video compression progress"
                className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                  <span className="flex items-center gap-2 text-[#4A4740]">
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#000000]" />
                    {getProgressMessage(
                      "video-compressor",
                      classifyVideoCompressorWorkload({
                        fileSizeBytes: v.file?.size ?? 0,
                        resolution,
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
              <SuccessNote msg={getSuccessMessage("video-compressor")} />
            )}
            <p className="text-xs text-[#4A4740]">
              Runs locally in your browser. Keep this tab open.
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
