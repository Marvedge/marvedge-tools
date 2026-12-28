"use client";

import { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  Youtube,
  FileText,
  Check,
  Copy,
  Download,
  RotateCcw,
  Film,
  Smartphone,
  Tag,
  Trash2,
  Loader2,
  X,
  Plus,
} from "lucide-react";
import { runAiTool, runTranscribe, checkAiStatus } from "@/lib/ai.functions";
import type { GatewayStatus } from "@/lib/ai/gateway.server";

import type { TranscriptionTimingSource } from "@/lib/ai/types";
import {
  extractAudioInBrowser,
  MAX_BROWSER_EXTRACT_SOURCE_BYTES,
  TARGET_EXTRACTION_SAMPLE_RATE,
} from "@/lib/ai/audio-extract";
import {
  MAX_AUDIO_FILE_BYTES,
  SUBTITLE_FILE_ACCEPT,
  validateClientMediaFile,
} from "@/lib/ai/media";
import {
  buildCues,
  formatPlainTranscript,
  formatSrt,
  formatTimestamp,
  formatVtt,
  validateSubtitleCues,
  type SubtitleCue,
} from "@/lib/ai/subtitles";
import {
  buildYoutubePromptInput,
  parseYoutubeOutput,
  validateParsedYoutubeOutput,
  validateYoutubeInput,
  type YoutubeToneOption,
  type YoutubeVideoFormat,
} from "@/lib/ai/youtube";
import { AiStatusBanner, TurnstileWidget, formatGatewayError, isTurnstileMisconfigured } from "./AiGatewayUi";
import { loadSample, loadScreens } from "@/lib/samples";
import {
  Btn,
  CopyBtn,
  DownloadBtn,
  Dropzone,
  ErrorNote,
  Field,
  Panel,
  download,
  inputCls,
  loadImage,
} from "./ui";

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Please check your AI configuration.";

// ---------------------------------------------------------------------------
// 1. AI YouTube Title & Description Generator
// ---------------------------------------------------------------------------

type ToneOption = YoutubeToneOption;
type VideoFormat = YoutubeVideoFormat;

export { parseYoutubeOutput };

export const SAMPLE_YT_DATA = {
  topic:
    "I tested five budget microphones under $50 for a full year of podcasting, and the cheapest one beat the most expensive one on every blind listen test.",
  keyword: "budget microphone for youtube",
  tone: "Curiosity" as ToneOption,
  format: "long" as VideoFormat,
  titles: [
    "I Tested 5 Budget Mics for 1 Year (The Winner Surprised Me)",
    "Stop Buying Expensive Microphones Until You Watch This",
    "The $40 Mic That Beats $300 Studio Setups",
    "Best Budget Microphones for YouTube in 2026",
    "Why 90% of Creators Pick the Wrong Microphone",
  ],
  description: `Looking for the best budget microphone without spending hundreds on studio gear? In this video, I tested 5 popular mics under $50 for a full year of real-world recording.

In this video:
• Blind audio comparisons across quiet & noisy rooms
• USB vs XLR setup simplicity for beginners
• Durability tests after 12 months of daily use
• The clear $40 winner that shocked audio engineers

Links & Resources:
👉 [Subscribe Here]: https://youtube.com/@yourchannel?sub_confirmation=1
🎬 [Watch Next]: https://youtube.com/watch?v=example

#BudgetMic #YouTubeAudio #MicrophoneReview #ContentCreator #AudioGear`,
};

export function YoutubeTitleGenerator() {
  const [topic, setTopic] = useState("");
  const [keyword, setKeyword] = useState("");
  const [tone, setTone] = useState<ToneOption>("Curiosity");
  const [format, setFormat] = useState<VideoFormat>("long");

  const [titles, setTitles] = useState<string[]>(SAMPLE_YT_DATA.titles);
  const [description, setDescription] = useState<string>(SAMPLE_YT_DATA.description);
  const [isSample, setIsSample] = useState(true);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedTitleIdx, setCopiedTitleIdx] = useState<number | null>(null);
  const [copiedDesc, setCopiedDesc] = useState(false);
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    checkAiStatus()
      .then((res) => {
        if (active) setGatewayStatus(res);
      })
      .catch(() => {
        if (active) setGatewayStatus(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  const handleCopyTitle = async (text: string, idx: number) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(text);
      setCopiedTitleIdx(idx);
      showToast(`Copied Title #${idx + 1}!`);
      setTimeout(() => setCopiedTitleIdx(null), 1800);
    } catch {
      setErr("Could not copy title to clipboard. Please copy it manually.");
    }
  };

  const handleCopyDesc = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(description);
      setCopiedDesc(true);
      showToast("Copied Description to clipboard!");
      setTimeout(() => setCopiedDesc(false), 1800);
    } catch {
      setErr("Could not copy description to clipboard. Please copy it manually.");
    }
  };

  const loadSampleData = () => {
    reqSeqRef.current += 1;
    setBusy(false);
    setTopic(SAMPLE_YT_DATA.topic);
    setKeyword(SAMPLE_YT_DATA.keyword);
    setTone(SAMPLE_YT_DATA.tone);
    setFormat(SAMPLE_YT_DATA.format);
    setTitles(SAMPLE_YT_DATA.titles);
    setDescription(SAMPLE_YT_DATA.description);
    setIsSample(true);
    setErr(null);
  };

  const handleGenerate = async () => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErr(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return;
    }

    const validation = validateYoutubeInput({
      source: topic,
      keyword,
      inputMode: "auto",
    });
    if (!validation.ok) {
      setErr(validation.error);
      return;
    }

    const seq = ++reqSeqRef.current;
    setBusy(true);
    setErr(null);
    let requestAttempted = false;

    try {
      const input = buildYoutubePromptInput({
        format,
        keyword: validation.keyword,
        tone,
        source: validation.source,
        inputMode: validation.inputMode,
      });

      requestAttempted = true;
      const res = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (seq !== reqSeqRef.current) return;

      if (!res.ok) {
        setErr(formatGatewayError(res.error));
        return;
      }

      const parsed = parseYoutubeOutput(res.data.text);
      const checked = validateParsedYoutubeOutput(parsed);
      if (!checked.ok) {
        setErr(checked.error);
        return;
      }

      setTitles(checked.titles);
      setDescription(checked.description);
      setIsSample(false);
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setErr(errMsg(e));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        if (requestAttempted && gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        setBusy(false);
      }
    }
  };

  return (
    <Panel>
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-full bg-[#000000] px-4 py-2.5 text-xs font-semibold text-white shadow-2xl border border-white/20"
        >
          <Check className="h-4 w-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/80 pb-4">
        <div>
          <h2 className="text-base font-bold text-[#000000]">AI YouTube Title & Description Generator</h2>
          <p className="text-xs text-[#4A4740]">
            Generate high-CTR titles and SEO-grounded descriptions in seconds.
          </p>
        </div>

        <button
          type="button"
          onClick={loadSampleData}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white transition-colors"
        >
          <Sparkles className="h-3.5 w-3.5 text-[#537190]" />
          <span>Load Example</span>
        </button>
      </div>

      <AiStatusBanner status={gatewayStatus} />

      {gatewayStatus?.botProtectionRequired && (
        <TurnstileWidget
          required={gatewayStatus.botProtectionRequired}
          siteKey={gatewayStatus.turnstileSiteKey}
          onToken={setBotToken}
          resetKey={turnstileResetKey}
        />
      )}

      {/* 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start pt-1">
        {/* Left Column: Input Form */}
        <div className="grid min-w-0 grid-cols-1 gap-5 lg:col-span-5">
          {/* Format Toggle */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#000000]">
              Format
            </label>
            <div className="flex rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-1">
              <button
                type="button"
                onClick={() => setFormat("long")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                  format === "long"
                    ? "bg-[#000000] text-white shadow-sm"
                    : "text-[#4A4740] hover:text-[#000000]"
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                <span>Long Video (16:9)</span>
              </button>
              <button
                type="button"
                onClick={() => setFormat("shorts")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                  format === "shorts"
                    ? "bg-[#000000] text-white shadow-sm"
                    : "text-[#4A4740] hover:text-[#000000]"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Shorts (9:16)</span>
              </button>
            </div>
          </div>

          {/* Topic / Summary Input */}
          <Field label="Video Topic & Key Insights" hint="What is the video about? Paste rough notes or a script excerpt.">
            <textarea
              rows={5}
              className={inputCls}
              placeholder="e.g. I tested 5 budget podcast microphones for a year. The $40 one beat the $300 setup..."
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
          </Field>

          {/* SEO Keyword & Tone */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Target Keyword (Optional)" hint="Primary search query">
              <div className="relative">
                <input
                  type="text"
                  className={inputCls}
                  placeholder="e.g. budget microphone"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
                <Tag className="pointer-events-none absolute right-3 top-3 h-3.5 w-3.5 text-[#4A4740]/60" />
              </div>
            </Field>

            <Field label="Hook Tone">
              <select
                className={inputCls}
                value={tone}
                onChange={(e) => setTone(e.target.value as ToneOption)}
              >
                <option value="Curiosity">Curiosity / Mystery</option>
                <option value="How-to">How-to / Actionable</option>
                <option value="Listicle">Listicle / Numerical</option>
                <option value="Bold & punchy">Bold & Punchy</option>
                <option value="Storytelling">Personal Story</option>
              </select>
            </Field>
          </div>

          {/* Submit CTA */}
          <div>
            <Btn onClick={handleGenerate} busy={busy} disabled={busy}>
              <Sparkles className="h-4 w-4 text-[#7895B2]" />
              <span>{busy ? "Generating High-CTR Assets…" : "Generate Titles & Description"}</span>
            </Btn>
          </div>

          <ErrorNote msg={err} />
        </div>

        {/* Right Column: Output Assets */}
        <div className="grid min-w-0 grid-cols-1 gap-6 lg:col-span-7">
          {/* Titles Block */}
          <div className="rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#D6CCB5]/60 mb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#000000] text-white">
                  <Youtube className="h-3 w-3 text-[#7895B2]" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                  {titles.length} High-CTR Title Option{titles.length === 1 ? "" : "s"}
                </span>
              </div>
              {isSample && (
                <span className="rounded-full bg-[#E8DFCA] px-2.5 py-0.5 text-[10px] font-bold text-[#000000]/70">
                  Example Preview
                </span>
              )}
            </div>

            <div className="grid gap-2.5">
              {titles.map((t, idx) => (
                <div
                  key={idx}
                  className="group flex items-center justify-between gap-3 rounded-2xl border border-[#D6CCB5]/70 bg-white p-3 transition hover:border-[#7895B2] hover:shadow-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#E8DFCA] text-[11px] font-bold text-[#000000]">
                      {idx + 1}
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-[#000000] leading-snug">
                      {t}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        t.length <= 60
                          ? "text-emerald-700 bg-emerald-50"
                          : t.length <= 70
                            ? "text-amber-700 bg-amber-50"
                            : "text-red-700 bg-red-50"
                      }`}
                      title="YouTube truncates titles past ~70 chars on mobile"
                    >
                      {t.length} chars
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyTitle(t, idx)}
                      className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] hover:bg-white text-[#000000] transition active:scale-95 cursor-pointer"
                      title="Copy title"
                    >
                      {copiedTitleIdx === idx ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#4A4740]" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Description Block */}
          <div className="rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#D6CCB5]/60 mb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#000000] text-white">
                  <FileText className="h-3 w-3 text-[#7895B2]" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                  SEO Description & Chapter Outlines
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyDesc}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1 text-xs font-semibold text-[#000000] hover:border-[#7895B2] transition shadow-2xs"
                >
                  {copiedDesc ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[#4A4740]" />
                  )}
                  <span>{copiedDesc ? "Copied" : "Copy Description"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => download(new Blob([description], { type: "text/plain" }), "youtube-description.txt")}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1 text-xs font-semibold text-[#000000] hover:border-[#7895B2] transition shadow-2xs"
                >
                  <Download className="h-3.5 w-3.5 text-[#4A4740]" />
                  <span>Download .txt</span>
                </button>
              </div>
            </div>

            <textarea
              rows={8}
              readOnly
              className="w-full rounded-2xl border border-[#D6CCB5]/80 bg-white p-3.5 font-mono text-xs leading-relaxed text-[#1F2937] outline-none"
              value={description}
            />
          </div>
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// 2. AI Subtitle & Caption Generator
// ---------------------------------------------------------------------------

export {
  buildCues,
  formatTimestamp,
  formatSrt,
  formatVtt,
  type SubtitleCue,
} from "@/lib/ai/subtitles";

export const SAMPLE_SUBTITLES: SubtitleCue[] = [
  { start: 0.0, end: 3.4, text: "Welcome to Marvedge. Today we are demonstrating how fast" },
  { start: 3.4, end: 7.1, text: "raw screen recordings transform into clear, captioned walkthroughs." },
  { start: 7.1, end: 11.0, text: "Uploaded media is transcribed by our AI gateway into editable cues." },
  { start: 11.0, end: 15.0, text: "Edit timings below and download ready-to-publish SRT or VTT captions." },
];

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

const fileToBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const b64 = result.split(",")[1] ?? "";
      resolve(b64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(f);
  });

export function SubtitleGenerator() {
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [url, setUrl] = useState("");
  const [isVideo, setIsVideo] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const [extractAudioFirst, setExtractAudioFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sampling, setSampling] = useState(false);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [timingSource, setTimingSource] = useState<TranscriptionTimingSource | null>(null);
  const [isMockResult, setIsMockResult] = useState(false);
  const [isSamplePreview, setIsSamplePreview] = useState(false);
  const [copiedKind, setCopiedKind] = useState<"srt" | "transcript" | null>(null);
  const reqSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const extractAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    checkAiStatus()
      .then((res) => {
        if (active) setGatewayStatus(res);
      })
      .catch(() => {
        if (active) setGatewayStatus(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  useEffect(() => {
    return () => {
      extractAbortRef.current?.abort();
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const cancelExtraction = () => {
    reqSeqRef.current += 1;
    inFlightRef.current = false;
    extractAbortRef.current?.abort();
    extractAbortRef.current = null;
    setExtracting(false);
    setInspecting(false);
    setExtractionStatus("Audio extraction cancelled.");
  };

  const probeMediaDuration = async (objectUrl: string, video: boolean): Promise<number> => {
    return new Promise<number>((resolve) => {
      let settled = false;
      const mediaEl = document.createElement(video ? "video" : "audio");
      const timer = setTimeout(() => {
        finish(60);
      }, 1500);

      const cleanup = () => {
        clearTimeout(timer);
        mediaEl.onloadedmetadata = null;
        mediaEl.onerror = null;
        mediaEl.removeAttribute("src");
        if (typeof mediaEl.load === "function") {
          mediaEl.load();
        }
      };

      const finish = (seconds: number) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(seconds);
      };

      mediaEl.onloadedmetadata = () => {
        const d = mediaEl.duration;
        finish(Number.isFinite(d) && d > 0 ? d : 60);
      };
      mediaEl.onerror = () => {
        finish(60);
      };
      mediaEl.src = objectUrl;
    });
  };

  const handlePick = async (f?: File, options?: { skipExtraction?: boolean }) => {
    if (!f) return;
    if (inFlightRef.current || inspecting || extracting || busy) return;
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErr(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return;
    }

    inFlightRef.current = true;
    const seq = ++reqSeqRef.current;
    let transcribeAttempted = false;
    setErr(null);
    setCues([]);
    setTimingSource(null);
    setIsMockResult(false);
    setIsSamplePreview(false);
    setExtractionStatus(null);
    setInspecting(true);

    try {
      const headerBuffer = await f.slice(0, 16).arrayBuffer();
      if (seq !== reqSeqRef.current) return;
      const headerBytes = new Uint8Array(headerBuffer);
      const validation = validateClientMediaFile(f, headerBytes, {
        allowOverMaxBeforeExtraction: extractAudioFirst && !options?.skipExtraction,
      });

      if (!validation.ok) {
        setInspecting(false);
        setErr(validation.error);
        return;
      }

      setInspecting(false);

      let fileForUpload: File = f;
      let uploadMime = validation.mimeType;
      let knownDuration: number | undefined;
      const sourceIsVideo = uploadMime.startsWith("video/") || f.type.startsWith("video/");

      if (extractAudioFirst && !options?.skipExtraction) {
        if (f.size > MAX_BROWSER_EXTRACT_SOURCE_BYTES) {
          setErr(
            `Source file is ${formatMb(f.size)}, which exceeds the ${formatMb(MAX_BROWSER_EXTRACT_SOURCE_BYTES)} limit for in-browser audio extraction.`,
          );
          return;
        }

        const abortController = new AbortController();
        extractAbortRef.current = abortController;
        setExtracting(true);
        setExtractionStatus(
          `Extracting mono ${TARGET_EXTRACTION_SAMPLE_RATE / 1000} kHz WAV audio in your browser...`,
        );

        try {
          const extracted = await extractAudioInBrowser(f, { signal: abortController.signal });
          if (seq !== reqSeqRef.current) return;

          const postHeader = new Uint8Array(await extracted.file.slice(0, 16).arrayBuffer());
          const extractedCheck = validateClientMediaFile(extracted.file, postHeader);
          if (!extractedCheck.ok) {
            setExtracting(false);
            extractAbortRef.current = null;
            setExtractionStatus(null);
            setErr(extractedCheck.error);
            return;
          }

          fileForUpload = extracted.file;
          uploadMime = extractedCheck.mimeType;
          knownDuration = extracted.durationSeconds;
          setExtractionStatus(
            extracted.reducedSize
              ? `Extracted mono WAV (${formatMb(extracted.originalBytes)} -> ${formatMb(extracted.extractedBytes)}).`
              : `Extracted mono WAV (${formatMb(extracted.extractedBytes)}; original was ${formatMb(extracted.originalBytes)}).`,
          );
        } catch (extractErr) {
          if (seq !== reqSeqRef.current) return;
          setExtracting(false);
          extractAbortRef.current = null;
          setExtractionStatus(null);
          if (extractErr instanceof DOMException && extractErr.name === "AbortError") {
            setExtractionStatus("Audio extraction cancelled.");
            return;
          }
          setErr(errMsg(extractErr));
          return;
        } finally {
          if (extractAbortRef.current === abortController) {
            extractAbortRef.current = null;
          }
          setExtracting(false);
        }
      }

      if (!uploadMime || fileForUpload.size > MAX_AUDIO_FILE_BYTES) {
        setErr(`Media must be under 24 MiB (${formatMb(MAX_AUDIO_FILE_BYTES)}).`);
        return;
      }

      const didExtractAudio = Boolean(extractAudioFirst && !options?.skipExtraction);
      setLastFile(f);
      const objectUrl = URL.createObjectURL(fileForUpload);
      setUrl(objectUrl);
      setIsVideo(!didExtractAudio && sourceIsVideo);

      const duration = knownDuration ?? (await probeMediaDuration(objectUrl, !didExtractAudio && sourceIsVideo));
      if (seq !== reqSeqRef.current) return;

      setBusy(true);
      const b64 = await fileToBase64(fileForUpload);
      if (seq !== reqSeqRef.current) return;

      transcribeAttempted = true;
      const res = await runTranscribe({
        data: {
          audio: b64,
          mime: uploadMime,
          name: fileForUpload.name,
          ...(botToken ? { botToken } : {}),
        },
      });

      if (seq !== reqSeqRef.current) return;
      if (!res.ok) {
        setErr(formatGatewayError(res.error));
        setBusy(false);
        return;
      }

      const text = res.data.text;
      if (!text.trim()) {
        throw new Error("No speech was detected in that file.");
      }

      const nextCues = buildCues(text, duration, res.data.segments);
      setCues(nextCues);
      setTimingSource(res.data.timingSource ?? "estimated");
      setIsMockResult(res.meta.isMock);
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setErr(errMsg(e));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        if (transcribeAttempted && gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        inFlightRef.current = false;
        setInspecting(false);
        setExtracting(false);
        setBusy(false);
      }
    }
  };

  const loadSampleNarration = async () => {
    if (sampling || busy || inspecting || extracting) return;
    setSampling(true);
    setErr(null);
    setExtractionStatus(null);
    try {
      const sampleFile = await loadSample("narration");
      if (gatewayStatus?.configured) {
        await handlePick(sampleFile, { skipExtraction: true });
      } else {
        setLastFile(sampleFile);
        setUrl(URL.createObjectURL(sampleFile));
        setIsVideo(false);
        setCues(SAMPLE_SUBTITLES);
        setTimingSource("estimated");
        setIsMockResult(false);
        setIsSamplePreview(true);
      }
    } catch (e) {
      setErr(errMsg(e));
    }
    setSampling(false);
  };

  const handleCopy = async (kind: "srt" | "transcript", content: string) => {
    if (!canExport) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API is unavailable in this browser.");
      }
      await navigator.clipboard.writeText(content);
      setCopiedKind(kind);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKind(null), 1500);
    } catch {
      setErr("Could not copy to clipboard. Use the download buttons to save your subtitles.");
    }
  };

  const cueValidation = cues.length > 0 ? validateSubtitleCues(cues) : null;
  const canExport = cues.length > 0 && Boolean(cueValidation?.valid);

  const updateCueTiming = (index: number, field: "start" | "end", rawValue: string) => {
    const parsed = rawValue.trim() === "" ? Number.NaN : Number(rawValue);
    setCues((prev) => prev.map((c, idx) => (idx === index ? { ...c, [field]: parsed } : c)));
  };

  const addCue = () => {
    setCues((prev) => {
      const lastValidEnd = prev.reduce((max, c) => (Number.isFinite(c.end) && c.end > max ? c.end : max), 0);
      const start = Number(lastValidEnd.toFixed(3));
      const end = Number((start + 3).toFixed(3));
      return [...prev, { start, end, text: "New subtitle line" }];
    });
  };

  const deleteCue = (index: number) => {
    setCues((prev) => prev.filter((_, idx) => idx !== index));
  };

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/80 pb-4">
        <div>
          <h2 className="text-base font-bold text-[#000000]">AI Subtitle & Caption Generator</h2>
          <p className="text-xs text-[#4A4740]">
            Transcribe speech from audio or video via our AI gateway and export editable SRT or WebVTT subtitle files.
          </p>
        </div>

        <button
          type="button"
          disabled={sampling || busy || inspecting || extracting}
          onClick={loadSampleNarration}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white transition-colors disabled:opacity-50"
        >
          {sampling ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7895B2]" /> : <Sparkles className="h-3.5 w-3.5 text-[#537190]" />}
          <span>{sampling ? "Loading Sample…" : "Try Sample Narration"}</span>
        </button>
      </div>

      <AiStatusBanner status={gatewayStatus} />

      {gatewayStatus?.botProtectionRequired && (
        <TurnstileWidget
          required={gatewayStatus.botProtectionRequired}
          siteKey={gatewayStatus.turnstileSiteKey}
          onToken={setBotToken}
          resetKey={turnstileResetKey}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D6CCB5]/80 bg-[#FAF7F0] px-3.5 py-2.5 text-xs">
        <label className="flex cursor-pointer items-start gap-2.5 text-[#000000]">
          <input
            type="checkbox"
            checked={extractAudioFirst}
            disabled={busy || inspecting || extracting || sampling}
            onChange={(e) => setExtractAudioFirst(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-[#D6CCB5] accent-[#000000]"
          />
          <span>
            <span className="font-semibold">Extract audio in browser before upload (16 kHz mono WAV)</span>
            <span className="block text-[11px] text-[#4A4740]">
              Optional client-side conversion for video or large files; converted WAV must still fit under 24 MiB.
            </span>
          </span>
        </label>

        {extracting && (
          <button
            type="button"
            onClick={cancelExtraction}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#D6CCB5] bg-white px-3 py-1 text-xs font-semibold text-[#000000] hover:border-red-400 hover:text-red-700"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cancel Extraction</span>
          </button>
        )}
      </div>

      <Dropzone
        accept={SUBTITLE_FILE_ACCEPT}
        disabled={busy || inspecting || extracting || sampling}
        hint="Drag & drop or click to choose · max 24 MiB · uploaded to our configured AI gateway for transcription"
        label={
          inspecting
            ? "Checking media format and size..."
            : extracting
              ? "Extracting mono audio in your browser..."
              : busy
                ? "Transcribing speech... this can take a moment"
                : "Drop an audio or video file (up to 24 MiB)"
        }
        onFiles={([f]) => handlePick(f)}
        sample={{
          label: "Try a sample narration",
          busy: sampling,
          onPick: loadSampleNarration,
          note: "A 15-second narration sample ready for timing adjustment.",
        }}
      />

      {extractionStatus && (
        <p className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2 text-xs text-[#4A4740]">
          {extractionStatus}
        </p>
      )}

      <ErrorNote msg={err} />

      {url && (
        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 flex flex-col items-center">
          {isVideo ? (
            <video src={url} controls className="max-h-72 rounded-xl border border-black/10 shadow-xs" />
          ) : (
            <audio src={url} controls className="w-full max-w-lg" />
          )}
        </div>
      )}

      {cues.length > 0 && (
        <div className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#000000]">
                Subtitle Cues ({cues.length}) — edit timing, speaker, or text in real time:
              </span>
              {timingSource === "provider" ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                  Provider Timestamps
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                  Estimated Timestamps
                </span>
              )}
              {isMockResult ? (
                <span className="rounded-full bg-[#7895B2]/20 px-2 py-0.5 text-[10px] font-bold text-[#1F2937]">
                  Simulated Mock
                </span>
              ) : isSamplePreview ? (
                <span className="rounded-full bg-[#E8DFCA] px-2 py-0.5 text-[10px] font-bold text-[#000000]/70">
                  Sample Preview
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#4A4740]">Start (s) · End (s) · Speaker · Text</span>
              <button
                type="button"
                onClick={addCue}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-1 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Cue</span>
              </button>
            </div>
          </div>

          {timingSource !== "provider" && (
            <p className="text-xs text-[#4A4740]">
              Timings were estimated evenly across the audio duration because the active model returned plain text without timestamps. Review cue boundaries before publishing.
            </p>
          )}

          {cueValidation && !cueValidation.valid && cueValidation.summary && (
            <ErrorNote msg={`Fix timing or empty cue text before exporting: ${cueValidation.summary}`} />
          )}

          <div className="grid max-h-[440px] min-w-0 gap-2.5 overflow-x-hidden overflow-y-auto pr-1 sm:gap-2">
            {cues.map((c, i) => {
              const rowError = cueValidation?.errors[i];
              return (
                <div key={i} className="grid min-w-0 gap-1">
                  <div
                    data-testid={`subtitle-cue-row-${i + 1}`}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-[#D6CCB5]/70 bg-[#FAF7F0]/55 p-2 sm:grid-cols-[84px_84px_110px_minmax(0,1fr)_auto] sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0"
                  >
                    <input
                      aria-label={`Cue ${i + 1} start time`}
                      className={`${inputCls} min-w-0 px-2 font-mono text-xs tabular-nums text-center sm:px-3.5 ${rowError ? "border-red-500" : ""}`}
                      type="number"
                      min={0}
                      step={0.01}
                      value={Number.isFinite(c.start) ? Number(c.start.toFixed(3)) : ""}
                      onChange={(e) => updateCueTiming(i, "start", e.target.value)}
                    />
                    <input
                      aria-label={`Cue ${i + 1} end time`}
                      className={`${inputCls} min-w-0 px-2 font-mono text-xs tabular-nums text-center sm:px-3.5 ${rowError ? "border-red-500" : ""}`}
                      type="number"
                      min={0}
                      step={0.01}
                      value={Number.isFinite(c.end) ? Number(c.end.toFixed(3)) : ""}
                      onChange={(e) => updateCueTiming(i, "end", e.target.value)}
                    />
                    <input
                      aria-label={`Cue ${i + 1} speaker`}
                      placeholder="Speaker"
                      className={`${inputCls} col-span-2 min-w-0 px-2.5 text-xs sm:col-span-1 sm:px-3.5`}
                      value={c.speaker ?? ""}
                      onChange={(e) =>
                        setCues((prev) =>
                          prev.map((x, j) =>
                            j === i
                              ? { ...x, speaker: e.target.value.length > 0 ? e.target.value : undefined }
                              : x,
                          ),
                        )
                      }
                    />
                    <input
                      aria-label={`Cue ${i + 1} text`}
                      placeholder="Caption text"
                      className={`${inputCls} col-span-3 min-w-0 text-xs sm:col-span-1 ${rowError ? "border-red-500" : ""}`}
                      value={c.text}
                      onChange={(e) =>
                        setCues((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Delete cue ${i + 1}`}
                      onClick={() => deleteCue(i)}
                      className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center justify-self-end rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-red-400 hover:text-red-700 sm:justify-self-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {rowError && <span className="text-[11px] font-medium text-red-700">{rowError}</span>}
                </div>
              );
            })}
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#D6CCB5]/80">
            {lastFile && (
              <button
                type="button"
                disabled={busy || inspecting || extracting}
                onClick={() => handlePick(lastFile)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3.5 py-2 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-[#FAF7F0] transition disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-[#7895B2]" : ""}`} />
                <span>Re-transcribe</span>
              </button>
            )}

            <DownloadBtn
              disabled={!canExport}
              onClick={() => download(new Blob([formatSrt(cues)], { type: "text/plain" }), "subtitles.srt")}
            >
              Download SRT
            </DownloadBtn>

            <DownloadBtn
              disabled={!canExport}
              onClick={() => download(new Blob([formatVtt(cues)], { type: "text/vtt" }), "subtitles.vtt")}
            >
              Download VTT
            </DownloadBtn>

            <Btn variant="ghost" disabled={!canExport} onClick={() => handleCopy("srt", formatSrt(cues))}>
              {copiedKind === "srt" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copiedKind === "srt" ? "Copied SRT" : "Copy SRT"}
            </Btn>

            <Btn variant="ghost" disabled={!canExport} onClick={() => handleCopy("transcript", formatPlainTranscript(cues))}>
              {copiedKind === "transcript" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copiedKind === "transcript" ? "Copied Transcript" : "Copy Transcript"}
            </Btn>
          </div>

          <p className="text-[11px] text-[#4A4740]">
            Exports downloadable .srt and .vtt sidecar subtitle files (this tool does not burn captions directly into video frames).
          </p>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// 3. VideoSummarizer & AiTextTool (Original Marvedge UI)
// ---------------------------------------------------------------------------

function Output({
  text,
  presetLabel,
  onRegenerate,
  busy,
}: {
  text: string;
  presetLabel?: string;
  onRegenerate?: () => void;
  busy?: boolean;
}) {
  if (!text) return null;
  return (
    <div aria-live="polite" className="grid gap-4 rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/70 pb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#000000] text-white">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
              Summary Result
            </span>
            {presetLabel && (
              <span className="ml-2 rounded-full bg-[#E8DFCA] px-2.5 py-0.5 text-[11px] font-semibold text-[#000000]/80">
                {presetLabel}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onRegenerate && (
            <button
              type="button"
              disabled={busy}
              onClick={onRegenerate}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-[#FAF7F0] disabled:opacity-50 active:scale-95 shadow-2xs"
              title="Regenerate with current settings"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-[#7895B2]" : ""}`} />
              <span>Regenerate</span>
            </button>
          )}
          <CopyBtn text={text} />
          <button
            type="button"
            onClick={() => download(new Blob([text], { type: "text/markdown" }), "video-summary.md")}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-[#FAF7F0]"
          >
            <Download className="h-3.5 w-3.5" />
            Save .md
          </button>
        </div>
      </div>
      <div className="whitespace-pre-wrap font-sans text-[15px] leading-relaxed text-[#000000]">{text}</div>
    </div>
  );
}

type FieldDef = { key: string; label: string; type?: "textarea" | "select"; options?: string[]; placeholder?: string };
type ToolCfg = { fields: FieldDef[]; cta: string; demo: Record<string, string> };
const CONFIG: Record<string, ToolCfg> = {
  "video-summarizer": {
    cta: "Summarize",
    fields: [
      { key: "Transcript", label: "Paste the video transcript", type: "textarea", placeholder: "Paste a transcript (with timestamps if you have them)..." },
      { key: "Length", label: "Summary length", type: "select", options: ["Short", "Medium", "Detailed"] },
    ],
    demo: {
      Transcript:
        "00:00 Welcome back. Today I'm showing how a plain product walkthrough becomes an interactive demo.\n00:24 First, upload your recording — the tool runs in your browser, so the file never leaves your machine.\n01:02 Next, pick the steps your buyer actually cares about and hide the setup screens.\n01:41 Then put a call to action on the last step so viewers click straight through to pricing.\n02:10 Teams using these demos say sales conversations start with fewer, sharper questions.\n02:48 That's the loop: record once, publish everywhere, and see which step sells.",
      Length: "Medium",
    },
  },
  "youtube-title-generator": {
    cta: "Generate titles",
    fields: [
      { key: "Topic or transcript", label: "What's your video about?", type: "textarea", placeholder: "e.g. I tested 5 budget mics for podcasting..." },
      { key: "Audience", label: "Who is it for?", placeholder: "Beginner podcasters" },
      { key: "Style", label: "Style", type: "select", options: ["Curiosity", "How-to", "Listicle", "Bold & punchy"] },
    ],
    demo: {
      "Topic or transcript":
        "I tested five budget microphones under $50 for a full year of podcasting, and the cheapest one beat the most expensive one on every listen test.",
      Audience: "Beginner podcasters",
      Style: "Curiosity",
    },
  },
  "content-repurposer": {
    cta: "Repurpose",
    fields: [
      { key: "Source content", label: "Paste your blog post or transcript", type: "textarea" },
      { key: "Voice", label: "Voice", type: "select", options: ["Same as original", "Professional", "Casual", "Witty"] },
    ],
    demo: {
      "Source content":
        "Most teams record more product video than they can ever edit. Six walkthroughs a week, and only the best three get cut into something shareable — the rest sit in a drive. The fix isn't hiring another editor. It's shrinking what you already have: pull the three moments that answer the buyer's question, turn them into a loop you can post natively, and let the rest become a written guide. One recording should feed the whole channel, not one post.",
      Voice: "Casual",
    },
  },
  "product-description-generator": {
    cta: "Write description",
    fields: [
      { key: "Product name", label: "Product name", placeholder: "Aurora ceramic mug" },
      { key: "Details", label: "Key details & features", type: "textarea", placeholder: "350ml, handmade, dishwasher safe..." },
      { key: "Audience", label: "Ideal customer", placeholder: "Coffee lovers who like slow mornings" },
      { key: "Tone", label: "Tone", type: "select", options: ["Warm", "Luxury", "Playful", "Technical", "Minimal"] },
    ],
    demo: {
      "Product name": "Aurora ceramic mug",
      Details: "350ml stoneware, reactive lavender glaze, handmade in small batches, dishwasher and microwave safe, matte unglazed base",
      Audience: "Coffee lovers who like slow mornings",
      Tone: "Warm",
    },
  },
  "demo-script-generator": {
    cta: "Write demo script",
    fields: [
      { key: "Product", label: "Product name & what it does", type: "textarea", placeholder: "Marvedge turns product walkthroughs into interactive demos..." },
      { key: "Key features", label: "Features to show", type: "textarea" },
      { key: "Audience", label: "Who's watching?", placeholder: "Sales leaders at B2B SaaS companies" },
      { key: "Length", label: "Length", type: "select", options: ["60 seconds", "2 minutes", "3 minutes"] },
    ],
    demo: {
      Product: "Marvedge — turns product walkthroughs into interactive demos",
      "Key features": "Upload a recording, choose the steps buyers care about, add a call to action, share one link",
      Audience: "Sales leaders at B2B SaaS companies",
      Length: "60 seconds",
    },
  },
};

export { VideoSummarizer } from "./VideoSummarizer";

export function AiTextTool({ slug }: { slug: string }) {
  const cfg = CONFIG[slug]!;
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(cfg.fields.map((f) => [f.key, cfg.demo?.[f.key] ?? f.options?.[0] ?? ""]))
  );
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = runAiTool;
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await run({ data: { tool: slug, input: cfg.fields.map((f) => `${f.key}: ${vals[f.key]}`).join("\n\n") } });
      if (!res.ok) {
        throw new Error(res.error.message);
      }
      setOut(res.data.text);
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  };
  const ready = cfg.fields
    .filter((f) => f.type === "textarea" || !f.options)
    .some((f) => (vals[f.key] ?? "").trim().length > 2);
  return (
    <Panel>
      <div className="grid gap-4 md:grid-cols-2">
        {cfg.fields.map((f) => (
          <div key={f.key} className={f.type === "textarea" ? "md:col-span-2" : ""}>
            <Field label={f.label}>
              {f.type === "textarea" ? (
                <textarea
                  rows={6}
                  className={inputCls}
                  placeholder={f.placeholder}
                  value={vals[f.key]}
                  onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
                />
              ) : f.type === "select" ? (
                <select
                  className={inputCls}
                  value={vals[f.key]}
                  onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
                >
                  {f.options!.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  className={inputCls}
                  placeholder={f.placeholder}
                  value={vals[f.key]}
                  onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
                />
              )}
            </Field>
          </div>
        ))}
      </div>
      <p className="text-xs text-[#4A4740]">Example content is filled in so you can see it work — replace it with your own.</p>
      <div className="flex flex-wrap gap-2">
        <Btn busy={busy} disabled={!ready} onClick={go}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {busy ? "Thinking..." : cfg.cta}
        </Btn>
        <Btn variant="ghost" onClick={() => setVals(Object.fromEntries(cfg.fields.map((f) => [f.key, f.options?.[0] ?? ""])))}>
          Clear example
        </Btn>
      </div>
      <ErrorNote msg={err} />
      <Output text={out} onRegenerate={go} busy={busy} />
    </Panel>
  );
}

/* ---------- Screenshot to Guide ---------- */
async function toDataUrl(f: File) {
  const img = await loadImage(f);
  const s = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = img.naturalWidth * s;
  c.height = img.naturalHeight * s;
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8);
}
export { ScreenshotGuide } from "./ScreenshotGuide";
