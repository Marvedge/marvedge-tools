"use client";

import { useState, useRef, useEffect } from "react";
import {
  Link2,
  Sparkles,
  Flame,
  Clock,
  Play,
  Pause,
  Copy,
  Download,
  Volume2,
  VolumeX,
  CheckCircle2,
  RotateCcw,
  FileText,
  Video,
  Share2,
  Check,
  AlertCircle,
  Upload,
  ExternalLink,
} from "lucide-react";
import { runAiTool, checkAiStatus, runVideoClipsScan } from "@/lib/ai.functions";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import {
  buildTimestampedVideoUrl,
  parseVideoClipUrl,
  type ClipItem,
  type VideoClipSourceMetadata,
} from "@/lib/ai/video-clips";
import {
  EMPTY_REPURPOSED_CHANNELS,
  PLATFORM_LIMITS,
  REPURPOSER_MAX_SOURCE_CHARS,
  REPURPOSER_MIN_SOURCE_CHARS,
  buildRepurposerPromptInput,
  countWords,
  parseRepurposedSections,
  parseRepurposedText,
  validateRepurposedChannels,
  validateRepurposerSource,
  type RepurposedChannels,
  type RepurposerChannel,
} from "@/lib/ai/repurposer";
import { AiStatusBanner, TurnstileWidget, formatGatewayError, isTurnstileMisconfigured } from "./AiGatewayUi";
import {
  Btn,
  CopyBtn,
  DownloadBtn,
  ErrorNote,
  Field,
  Panel,
  download,
  inputCls,
} from "./ui";

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Please check your AI configuration.";

// ---------------------------------------------------------------------------
// 1. Types & Helpers for Video Repurposer
// ---------------------------------------------------------------------------

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export type AspectRatioType = "9:16" | "16:9" | "1:1" | "4:5";

export interface AspectRatioOption {
  id: AspectRatioType;
  label: string;
  tag: string;
  iconBox: string;
  containerClass: string;
}

export const ASPECT_RATIOS: AspectRatioOption[] = [
  {
    id: "9:16",
    label: "9:16 Vertical",
    tag: "Shorts / Reels / TikTok",
    iconBox: "w-2.5 h-4",
    containerClass: "aspect-[9/16] max-w-[280px]",
  },
  {
    id: "16:9",
    label: "16:9 Landscape",
    tag: "YouTube / Desktop",
    iconBox: "w-4 h-2.5",
    containerClass: "aspect-[16/9] max-w-[420px]",
  },
  {
    id: "1:1",
    label: "1:1 Square",
    tag: "LinkedIn / X Feeds",
    iconBox: "w-3 h-3",
    containerClass: "aspect-square max-w-[310px]",
  },
  {
    id: "4:5",
    label: "4:5 Portrait",
    tag: "Instagram Feed",
    iconBox: "w-3 h-3.5",
    containerClass: "aspect-[4/5] max-w-[290px]",
  },
];

const SOURCES: Array<{ id: string; label: string; url?: string; isUpload?: boolean }> = [
  { id: "youtube-short", label: "YouTube Short Sample", url: "https://www.youtube.com/shorts/qVMdwstXVHY" },
  { id: "upload", label: "Upload Video File", isUpload: true },
];

// ---------------------------------------------------------------------------
// 2. Sample Data for Text Repurposer
// ---------------------------------------------------------------------------

const SAMPLE_SOURCE_TEXT = `Most software teams record far more video than they can ever edit or publish. Six walkthroughs a week, and only the best two get cut into something shareable — the rest sit untouched in a shared drive.

The fix isn't hiring another full-time video editor. It's shrinking what you already have:
1. Pull the 2-3 key moments that answer the customer's actual question.
2. Turn them into a lightweight loop you can post natively to LinkedIn and X.
3. Repurpose the spoken insights into a written guide and newsletter issue.

One recording should feed your entire distribution channel for a week, not just one afternoon post.`;

export { parseRepurposedText };

const CHANNEL_LABELS: Record<RepurposerChannel, string> = {
  linkedin: "LinkedIn Post",
  twitter: "X / Twitter Thread",
  instagram: "Instagram Caption",
  newsletter: "Newsletter Draft",
};

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function ContentRepurposer() {
  const [activeTab, setActiveTab] = useState<"text" | "video">("text");

  // Text repurposer state
  const [sourceText, setSourceText] = useState("");
  const [voice, setVoice] = useState("Casual");
  const [busyText, setBusyText] = useState(false);
  const [errText, setErrText] = useState<string | null>(null);
  const [generationIssues, setGenerationIssues] = useState<string[]>([]);
  const [repurposed, setRepurposed] = useState<RepurposedChannels>(EMPTY_REPURPOSED_CHANNELS);
  const [hasGeneratedAttempt, setHasGeneratedAttempt] = useState(false);
  const [activeTextChannel, setActiveTextChannel] = useState<RepurposerChannel>("linkedin");
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [isMockResult, setIsMockResult] = useState(false);

  // Video repurposer state
  const [urlInput, setUrlInput] = useState("");
  const [videoSource, setVideoSource] = useState<VideoClipSourceMetadata | null>(null);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [viewState, setViewState] = useState<"input" | "scanning" | "results">("input");
  const [scanStep, setScanStep] = useState(0);
  const [errVideo, setErrVideo] = useState<string | null>(null);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [activeClipId, setActiveClipId] = useState<string>("");
  const [activeAr, setActiveAr] = useState<AspectRatioType>("9:16");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const reqSeqRef = useRef(0);
  const videoReqSeqRef = useRef(0);
  const uploadedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (uploadedUrlRef.current) {
        URL.revokeObjectURL(uploadedUrlRef.current);
        uploadedUrlRef.current = null;
      }
    };
  }, []);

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

  // Text Handlers
  const loadExampleText = () => {
    reqSeqRef.current += 1;
    setBusyText(false);
    setSourceText(SAMPLE_SOURCE_TEXT);
    setVoice("Casual");
    setErrText(null);
  };

  const handleRepurposeText = async () => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErrText(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return;
    }

    const validated = validateRepurposerSource(sourceText);
    if (!validated.ok) {
      setErrText(validated.error);
      return;
    }

    const seq = ++reqSeqRef.current;
    setBusyText(true);
    setErrText(null);
    setGenerationIssues([]);
    let requestAttempted = false;

    try {
      const input = buildRepurposerPromptInput({
        voice,
        source: validated.source,
      });

      requestAttempted = true;
      const res = await runAiTool({
        data: {
          tool: "content-repurposer",
          input,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (seq !== reqSeqRef.current) return;

      if (!res.ok) {
        setRepurposed(EMPTY_REPURPOSED_CHANNELS);
        setHasGeneratedAttempt(false);
        setIsMockResult(false);
        setErrText(formatGatewayError(res.error));
        return;
      }

      const parsed = parseRepurposedSections(res.data.text);
      if (!parsed.hasStructuredHeaders) {
        setRepurposed(EMPTY_REPURPOSED_CHANNELS);
        setHasGeneratedAttempt(false);
        setIsMockResult(false);
        setErrText(
          "The AI response did not contain recognizable LinkedIn, X/Twitter, Instagram, and Newsletter section headers. Please try again.",
        );
        return;
      }

      const issues: string[] = [];
      for (const ch of parsed.missingSections) {
        issues.push(`Missing ${CHANNEL_LABELS[ch]} section in AI response.`);
      }
      for (const ch of parsed.emptySections) {
        issues.push(`${CHANNEL_LABELS[ch]} section was empty in AI response.`);
      }
      for (const ch of parsed.duplicateSections) {
        issues.push(`Duplicate ${CHANNEL_LABELS[ch]} section detected; kept the first draft.`);
      }

      const checked = validateRepurposedChannels(parsed.channels);
      setRepurposed(parsed.channels);
      setHasGeneratedAttempt(true);
      setGenerationIssues(issues);
      setIsMockResult(res.meta.isMock);

      if (!parsed.channels[activeTextChannel]) {
        const firstPopulated = (["linkedin", "twitter", "instagram", "newsletter"] as const).find(
          (ch) => Boolean(parsed.channels[ch]),
        );
        if (firstPopulated) setActiveTextChannel(firstPopulated);
      }

      if (issues.length === 0 && checked.allValid) {
        showToast(res.meta.isMock ? "Generated simulated mock preview!" : "Repurposed into 4 channels!");
      } else {
        const readyCount = parsed.foundSections.length - parsed.emptySections.length;
        showToast(`Generated ${readyCount} of 4 sections — review validation notes.`);
      }
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setRepurposed(EMPTY_REPURPOSED_CHANNELS);
        setHasGeneratedAttempt(false);
        setIsMockResult(false);
        setErrText(errMsg(e));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        if (requestAttempted && gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        setBusyText(false);
      }
    }
  };

  const sourceCharCount = sourceText.trim().length;
  const sourceWordCount = countWords(sourceText);
  const sourceOverLimit = sourceCharCount > REPURPOSER_MAX_SOURCE_CHARS;
  const hasAnyOutput = Boolean(
    repurposed.linkedin || repurposed.twitter || repurposed.instagram || repurposed.newsletter,
  );
  const showValidationState = hasAnyOutput || hasGeneratedAttempt;
  const channelValidation = validateRepurposedChannels(repurposed);

  // Video Handlers
  const clearVideoResults = () => {
    setClips([]);
    setVideoSource(null);
    setActiveClipId("");
    setIsPlaying(false);
    setToast(null);
  };

  const resetUploadedUrl = (nextUrl: string | null) => {
    if (uploadedUrlRef.current && uploadedUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(uploadedUrlRef.current);
    }
    uploadedUrlRef.current = nextUrl;
    setUploadedVideoUrl(nextUrl);
  };

  const runScanRequest = async (payload: {
    url?: string;
    uploadedVideo?: { title: string; durationSec: number; transcript?: string };
  }) => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErrVideo(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return;
    }

    const seq = ++videoReqSeqRef.current;
    setErrVideo(null);
    clearVideoResults();
    setViewState("scanning");
    setScanStep(0);

    const progressTimer = setInterval(() => {
      setScanStep((prev) => (prev < 3 ? prev + 1 : prev));
    }, 650);

    let requestAttempted = false;
    try {
      requestAttempted = true;
      const res = await runVideoClipsScan({
        data: {
          ...payload,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (seq !== videoReqSeqRef.current) return;

      if (!res.ok) {
        clearVideoResults();
        setViewState("input");
        setErrVideo(formatGatewayError(res.error));
        return;
      }

      setVideoSource(res.data.source);
      setClips(res.data.clips);
      setActiveClipId(res.data.clips[0]?.id ?? "");
      setViewState("results");
      showToast(
        res.meta.isMock
          ? `Detected ${res.data.clips.length} simulated mock clips`
          : `Detected ${res.data.clips.length} clips for "${res.data.source.title}"`,
      );
    } catch (e) {
      if (seq === videoReqSeqRef.current) {
        clearVideoResults();
        setViewState("input");
        setErrVideo(errMsg(e));
      }
    } finally {
      clearInterval(progressTimer);
      if (seq === videoReqSeqRef.current && requestAttempted && gatewayStatus?.botProtectionRequired) {
        setBotToken("");
        setTurnstileResetKey((k) => k + 1);
      }
    }
  };

  const handleStartScan = async () => {
    const parsed = parseVideoClipUrl(urlInput);
    if (!parsed.ok) {
      clearVideoResults();
      setErrVideo(parsed.error);
      return;
    }
    resetUploadedUrl(null);
    await runScanRequest({ url: parsed.canonicalUrl });
  };

  const handleSourceSelect = (src: (typeof SOURCES)[number]) => {
    if (src.isUpload) {
      fileInputRef.current?.click();
      return;
    }
    if (src.url) {
      setErrVideo(null);
      setUrlInput(src.url);
      showToast(`Selected ${src.label}`);
    }
  };

  const readVideoDuration = (objectUrl: string): Promise<number> =>
    new Promise((resolve) => {
      const el = document.createElement("video");
      el.preload = "metadata";
      el.src = objectUrl;
      el.onloadedmetadata = () => {
        const d = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : 60;
        resolve(Math.max(5, d));
      };
      el.onerror = () => resolve(60);
    });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size === 0) {
      setErrVideo("The selected video file is empty.");
      return;
    }

    const cleanTitle = file.name.replace(/\.[^/.]+$/, "") || "Uploaded Video";
    setUrlInput(file.name);
    const objectUrl = URL.createObjectURL(file);
    resetUploadedUrl(objectUrl);
    const durationSec = await readVideoDuration(objectUrl);
    await runScanRequest({
      uploadedVideo: {
        title: cleanTitle,
        durationSec,
      },
    });
  };

  const activeClip = clips.find((c) => c.id === activeClipId) ?? clips[0] ?? null;

  const handleTrimNudge = (type: "start" | "end", delta: number) => {
    if (!activeClip) return;
    const maxDur = videoSource?.durationSec ?? 3600;
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== activeClip.id) return c;
        if (type === "start") {
          const nextVal = Math.max(0, Math.min(c.startSec + delta, c.endSec - 3));
          return { ...c, startSec: nextVal };
        } else {
          const nextVal = Math.min(maxDur, Math.max(c.startSec + 3, c.endSec + delta));
          return { ...c, endSec: nextVal };
        }
      }),
    );
  };

  const handleCopyHook = async () => {
    if (!activeClip) return;
    const textToCopy = `${activeClip.hookTitle}\n\n${activeClip.hashtags.join(" ")}`;
    try {
      await navigator.clipboard.writeText(textToCopy);
      showToast("Hook & hashtags copied!");
    } catch {
      setErrVideo("Could not copy to clipboard in this browser.");
    }
  };

  const handleDownload = () => {
    if (!activeClip) return;
    const header = videoSource ? `${videoSource.title} (${videoSource.canonicalUrl || videoSource.platform})\n` : "";
    const content = `${header}${activeClip.hookTitle} [${formatTime(activeClip.startSec)} - ${formatTime(activeClip.endSec)}]\n\n${activeClip.transcript}\n\n${activeClip.hashtags.join(" ")}`;
    const blob = new Blob([content], { type: "text/plain" });
    download(blob, `${activeClip.id}-clip-notes.txt`);
    showToast("Clip notes downloaded!");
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

      {/* Mode Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/80 pb-4">
        <div>
          <h2 className="text-base font-bold text-[#000000]">AI Content Repurposer</h2>
          <p className="text-xs text-[#4A4740]">
            Transform one piece of core content into posts, threads, newsletters, and viral short clips.
          </p>
        </div>

        <div className="flex rounded-full border border-[#D6CCB5] bg-[#FAF7F0] p-1">
          <button
            type="button"
            onClick={() => setActiveTab("text")}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
              activeTab === "text"
                ? "bg-[#000000] text-white shadow-xs"
                : "text-[#4A4740] hover:text-[#000000]"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Article & Social Repurposer</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("video")}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
              activeTab === "video"
                ? "bg-[#000000] text-white shadow-xs"
                : "text-[#4A4740] hover:text-[#000000]"
            }`}
          >
            <Video className="h-3.5 w-3.5" />
            <span>Video Clips Studio</span>
          </button>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────── */}
      {/* TAB 1: TEXT & SOCIAL REPURPOSER                                     */}
      {/* ─────────────────────────────────────────────────────────────────── */}
      {activeTab === "text" && (
        <div className="grid gap-6">
          <AiStatusBanner status={gatewayStatus} />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
              Source Content
            </span>
            <button
              type="button"
              onClick={loadExampleText}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white transition"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#537190]" />
              <span>Load Example Draft</span>
            </button>
          </div>

          <div className="grid gap-4 lg:grid-cols-12 items-start">
            <div className="grid gap-4 lg:col-span-5">
              <Field
                label="Paste Article, Transcript, or Draft"
                hint={`Paste ${REPURPOSER_MIN_SOURCE_CHARS.toLocaleString()} to ${REPURPOSER_MAX_SOURCE_CHARS.toLocaleString()} characters (~6,000 words max) to repurpose.`}
              >
                <textarea
                  rows={8}
                  aria-label="Paste Article, Transcript, or Draft"
                  aria-invalid={sourceOverLimit || undefined}
                  className={inputCls}
                  placeholder="Paste your blog article, podcast transcript, meeting notes, or thought-leadership draft..."
                  value={sourceText}
                  onChange={(e) => setSourceText(e.target.value)}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-0.5">
                  <span
                    data-testid="source-char-counter"
                    aria-live="polite"
                    className={
                      sourceOverLimit
                        ? "font-semibold text-[#9F2D18]"
                        : "text-[#4A4740]"
                    }
                  >
                    {sourceCharCount.toLocaleString()} / {REPURPOSER_MAX_SOURCE_CHARS.toLocaleString()} chars · {sourceWordCount.toLocaleString()} word{sourceWordCount === 1 ? "" : "s"}
                  </span>
                  {sourceOverLimit && (
                    <span className="font-semibold text-[#9F2D18]">
                      Over limit by {(sourceCharCount - REPURPOSER_MAX_SOURCE_CHARS).toLocaleString()} chars
                    </span>
                  )}
                </div>
              </Field>

              <Field label="Voice / Tone">
                <select
                  aria-label="Voice / Tone"
                  className={inputCls}
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                >
                  <option value="Casual">Casual & Conversational</option>
                  <option value="Professional">Professional & Authoritative</option>
                  <option value="Witty">Witty & Punchy</option>
                  <option value="Direct">Direct / Bullet-Led</option>
                  <option value="Storyteller">Storyteller / First-Person</option>
                </select>
              </Field>

              {gatewayStatus?.botProtectionRequired && (
                <TurnstileWidget
                  required={gatewayStatus.botProtectionRequired}
                  siteKey={gatewayStatus.turnstileSiteKey}
                  onToken={setBotToken}
                  resetKey={turnstileResetKey}
                />
              )}

              <Btn onClick={handleRepurposeText} busy={busyText} disabled={busyText}>
                <Sparkles className="h-4 w-4 text-[#7895B2]" />
                <span>{busyText ? "Repurposing across channels…" : "Repurpose Content"}</span>
              </Btn>

              <ErrorNote msg={errText} />
            </div>

            {/* Right Column: Multichannel Outputs */}
            <div className="grid gap-4 lg:col-span-7">
              {generationIssues.length > 0 && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="rounded-2xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-xs text-[#9F2D18]"
                >
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Incomplete AI response — valid channels were preserved:</span>
                  </p>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                    {generationIssues.map((issue, idx) => (
                      <li key={idx}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap gap-2 border-b border-[#D6CCB5]/80 pb-2" role="tablist" aria-label="Repurposed output channels">
                {(
                  [
                    { id: "linkedin", label: "LinkedIn Post" },
                    { id: "twitter", label: "X / Twitter Thread" },
                    { id: "instagram", label: "Instagram Caption" },
                    { id: "newsletter", label: "Newsletter Draft" },
                  ] as const
                ).map((tab) => {
                  const isTabValid = channelValidation[tab.id].valid;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTextChannel === tab.id}
                      onClick={() => setActiveTextChannel(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        activeTextChannel === tab.id
                          ? "bg-[#000000] text-white shadow-xs"
                          : "border border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:text-[#000000]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      {showValidationState && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            isTabValid
                              ? activeTextChannel === tab.id
                                ? "bg-emerald-500/20 text-emerald-200"
                                : "bg-emerald-100 text-emerald-800"
                              : activeTextChannel === tab.id
                                ? "bg-red-500/25 text-red-100"
                                : "bg-red-100 text-[#9F2D18]"
                          }`}
                        >
                          {isTabValid ? (
                            <>
                              <Check className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Valid</span>
                            </>
                          ) : (
                            <>
                              <AlertCircle className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Check</span>
                            </>
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-5 shadow-xs grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#D6CCB5]/60">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                      {activeTextChannel === "linkedin" && "LinkedIn Feed Post"}
                      {activeTextChannel === "twitter" && "5-Part X / Twitter Thread"}
                      {activeTextChannel === "instagram" && "Instagram Caption & Hashtags"}
                      {activeTextChannel === "newsletter" && "Email Newsletter Issue"}
                    </span>
                    {isMockResult && repurposed[activeTextChannel] && (
                      <span className="rounded-full bg-[#7895B2]/20 px-2 py-0.5 text-[10px] font-bold text-[#1F2937]">
                        Simulated Mock
                      </span>
                    )}
                  </div>

                  {repurposed[activeTextChannel] && (
                    <div className="flex items-center gap-2">
                      <CopyBtn text={repurposed[activeTextChannel]} />
                      <DownloadBtn
                        onClick={() =>
                          download(
                            new Blob([repurposed[activeTextChannel]], { type: "text/plain" }),
                            `repurposed-${activeTextChannel}.txt`,
                          )
                        }
                      >
                        Download
                      </DownloadBtn>
                    </div>
                  )}
                </div>

                {showValidationState ? (
                  <div className="grid gap-3">
                    <textarea
                      rows={11}
                      aria-label={`${CHANNEL_LABELS[activeTextChannel]} output`}
                      aria-invalid={!channelValidation[activeTextChannel].valid || undefined}
                      className="w-full rounded-xl border border-[#D6CCB5]/80 bg-white p-3.5 font-sans text-xs sm:text-sm leading-relaxed text-[#1F2937] outline-none focus-visible:border-[#000000] focus-visible:ring-2 focus-visible:ring-[#7895B2]/40"
                      value={repurposed[activeTextChannel]}
                      placeholder={`No ${CHANNEL_LABELS[activeTextChannel]} content generated yet. Paste or edit copy here.`}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setRepurposed((prev) => ({
                          ...prev,
                          [activeTextChannel]: nextVal,
                        }));
                      }}
                    />

                    {/* Channel-specific live counts & validation feedback */}
                    {activeTextChannel === "linkedin" && (
                      <div className="rounded-xl border border-[#D6CCB5]/80 bg-white p-3 text-xs grid gap-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span data-testid="linkedin-char-count" className="font-mono font-semibold text-[#000000]">
                            {channelValidation.linkedin.characterCount.toLocaleString()} / {PLATFORM_LIMITS.linkedin.maxChars.toLocaleString()} chars
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              channelValidation.linkedin.valid
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-[#9F2D18]"
                            }`}
                          >
                            {channelValidation.linkedin.valid ? "Within LinkedIn limit" : "Requires attention"}
                          </span>
                        </div>
                        {channelValidation.linkedin.errors.map((e, i) => (
                          <p key={i} role="alert" className="font-medium text-[#9F2D18]">
                            {e}
                          </p>
                        ))}
                        {channelValidation.linkedin.warnings.map((w, i) => (
                          <p key={i} className="text-[#4A4740]">
                            {w}
                          </p>
                        ))}
                      </div>
                    )}

                    {activeTextChannel === "twitter" && (
                      <div className="rounded-xl border border-[#D6CCB5]/80 bg-white p-3 text-xs grid gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span data-testid="x-thread-summary" className="font-mono font-semibold text-[#000000]">
                            {channelValidation.twitter.tweetCount} / {PLATFORM_LIMITS.twitter.expectedTweets} tweets · max {PLATFORM_LIMITS.twitter.maxTweetChars} weighted chars/tweet
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              channelValidation.twitter.valid
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-[#9F2D18]"
                            }`}
                          >
                            {channelValidation.twitter.valid ? "Valid 5-part thread" : "Thread issues detected"}
                          </span>
                        </div>

                        {channelValidation.twitter.errors.length > 0 && (
                          <div role="alert" className="grid gap-0.5 text-[#9F2D18] font-medium">
                            {channelValidation.twitter.errors.map((e, i) => (
                              <p key={i}>{e}</p>
                            ))}
                          </div>
                        )}

                        {channelValidation.twitter.tweets.length > 0 && (
                          <div className="grid gap-1.5">
                            {channelValidation.twitter.tweets.map((tweet, idx) => (
                              <div
                                key={`${tweet.tweetNumber}-${idx}`}
                                data-testid="x-tweet-card"
                                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                                  tweet.valid
                                    ? "border-[#D6CCB5]/70 bg-[#FAF7F0]"
                                    : "border-[#D95338]/40 bg-[#D95338]/10"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-bold text-[#000000]">
                                    Tweet {tweet.declaredNumber ?? tweet.tweetNumber}
                                  </span>
                                  {tweet.urlCount > 0 && (
                                    <span className="text-[11px] text-[#4A4740]">
                                      ({tweet.urlCount} URL · {PLATFORM_LIMITS.twitter.urlTransformedLength} chars each)
                                    </span>
                                  )}
                                  {!tweet.valid && (
                                    <span className="text-[11px] font-medium text-[#9F2D18] truncate">
                                      {tweet.errors[0]}
                                    </span>
                                  )}
                                </div>
                                <span
                                  className={`font-mono font-semibold ${
                                    tweet.valid ? "text-[#1F2937]" : "text-[#9F2D18]"
                                  }`}
                                >
                                  {tweet.weightedLength} / {tweet.limit} chars · {tweet.valid ? "Valid" : "Invalid"}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {activeTextChannel === "instagram" && (
                      <div className="rounded-xl border border-[#D6CCB5]/80 bg-white p-3 text-xs grid gap-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span data-testid="instagram-char-count" className="font-mono font-semibold text-[#000000]">
                            {channelValidation.instagram.characterCount.toLocaleString()} / {PLATFORM_LIMITS.instagram.maxChars.toLocaleString()} chars · {channelValidation.instagram.hashtagCount} hashtag{channelValidation.instagram.hashtagCount === 1 ? "" : "s"}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              channelValidation.instagram.valid
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-[#9F2D18]"
                            }`}
                          >
                            {channelValidation.instagram.valid ? "Within Instagram limit" : "Requires attention"}
                          </span>
                        </div>
                        {channelValidation.instagram.errors.map((e, i) => (
                          <p key={i} role="alert" className="font-medium text-[#9F2D18]">
                            {e}
                          </p>
                        ))}
                        {channelValidation.instagram.warnings.map((w, i) => (
                          <p key={i} className="text-[#4A4740]">
                            {w}
                          </p>
                        ))}
                      </div>
                    )}

                    {activeTextChannel === "newsletter" && (
                      <div className="rounded-xl border border-[#D6CCB5]/80 bg-white p-3 text-xs grid gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#000000]">Newsletter Structure &amp; Field Counts</span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              channelValidation.newsletter.valid
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-[#9F2D18]"
                            }`}
                          >
                            {channelValidation.newsletter.valid ? "All fields valid" : "Requires attention"}
                          </span>
                        </div>
                        <div className="grid gap-1.5 sm:grid-cols-3" data-testid="newsletter-field-counts">
                          <div className="rounded-lg border border-[#D6CCB5]/70 bg-[#FAF7F0] px-2.5 py-1.5">
                            <div className="font-semibold text-[#000000]">Subject</div>
                            <div className={channelValidation.newsletter.fieldValid.subject ? "font-mono text-[#1F2937]" : "font-mono text-[#9F2D18]"}>
                              {channelValidation.newsletter.subjectChars} chars · {channelValidation.newsletter.fieldValid.subject ? "Present" : "Missing"}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[#D6CCB5]/70 bg-[#FAF7F0] px-2.5 py-1.5">
                            <div className="font-semibold text-[#000000]">Preview (&lt; 90)</div>
                            <div className={channelValidation.newsletter.fieldValid.preview ? "font-mono text-[#1F2937]" : "font-mono text-[#9F2D18]"}>
                              {channelValidation.newsletter.previewChars} / {PLATFORM_LIMITS.newsletter.maxPreviewChars} chars · {channelValidation.newsletter.fieldValid.preview ? "Valid" : "Invalid"}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[#D6CCB5]/70 bg-[#FAF7F0] px-2.5 py-1.5">
                            <div className="font-semibold text-[#000000]">Body</div>
                            <div className={channelValidation.newsletter.fieldValid.body ? "font-mono text-[#1F2937]" : "font-mono text-[#9F2D18]"}>
                              {channelValidation.newsletter.bodyChars.toLocaleString()} chars · {channelValidation.newsletter.bodyWords.toLocaleString()} words
                            </div>
                          </div>
                        </div>
                        {channelValidation.newsletter.errors.map((e, i) => (
                          <p key={i} role="alert" className="font-medium text-[#9F2D18]">
                            {e}
                          </p>
                        ))}
                        {channelValidation.newsletter.warnings.map((w, i) => (
                          <p key={i} className="text-[#4A4740]">
                            {w}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center p-12 text-center text-[#4A4740]">
                    <Share2 className="h-8 w-8 text-[#7895B2] mb-3 opacity-60" />
                    <p className="text-sm font-semibold text-[#000000]">Ready to repurpose</p>
                    <p className="text-xs max-w-sm mt-1">
                      Paste your draft or click &ldquo;Load Example Draft&rdquo;, select your tone, and generate 4 platform-ready formats at once.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────── */}
      {/* TAB 2: VIDEO CLIPS STUDIO                                           */}
      {/* ─────────────────────────────────────────────────────────────────── */}
      {activeTab === "video" && (
        <div className="grid gap-6">
          {viewState === "input" && (
            <div className="flex flex-col items-center justify-center py-8 text-center max-w-2xl mx-auto">
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1 text-xs font-semibold text-[#4A4740]">
                <Sparkles className="h-3.5 w-3.5 text-[#7895B2]" />
                <span>AI Video Moment Extractor</span>
              </div>

              <h3 className="text-2xl sm:text-3xl font-extrabold text-[#000000] mb-2 font-serif">
                Turn Long Videos Into Viral Short Clips
              </h3>
              <p className="text-xs sm:text-sm text-[#4A4740] mb-6">
                Paste a link from YouTube, Vimeo, Loom or upload a recording to automatically detect high-energy hooks and format for vertical feeds.
              </p>

              {/* URL Input Bar */}
              <div className="w-full flex items-center gap-2 rounded-2xl border-2 border-[#D6CCB5] bg-white p-2 shadow-xs focus-within:border-[#000000]">
                <Link2 className="h-5 w-5 text-[#7895B2] shrink-0 ml-2" />
                <input
                  type="text"
                  aria-label="Video URL"
                  placeholder="Paste YouTube, Vimeo, Loom link or upload clip..."
                  className="flex-1 text-xs sm:text-sm outline-none px-2 text-[#000000]"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (errVideo) setErrVideo(null);
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    void handleStartScan();
                  }}
                  className="rounded-xl bg-[#000000] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1A1917] cursor-pointer"
                >
                  Scan for Clips
                </button>
              </div>

              {errVideo && (
                <div className="w-full mt-3 text-left">
                  <ErrorNote msg={errVideo} />
                </div>
              )}

              {gatewayStatus?.botProtectionRequired && gatewayStatus.turnstileSiteKey && (
                <div className="mt-4">
                  <TurnstileWidget
                    siteKey={gatewayStatus.turnstileSiteKey}
                    onToken={setBotToken}
                    resetKey={turnstileResetKey}
                  />
                </div>
              )}

              {/* Source Quick-Select Chips */}
              <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
                <span className="text-xs text-[#4A4740] mr-1">Quick Samples:</span>
                {SOURCES.map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => handleSourceSelect(src)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1 text-[11px] font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white transition cursor-pointer"
                  >
                    {src.isUpload ? <Upload className="h-3 w-3" /> : <Play className="h-3 w-3 fill-current" />}
                    <span>{src.label}</span>
                  </button>
                ))}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  void handleFileChange(e);
                }}
              />
            </div>
          )}

          {viewState === "scanning" && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#000000] text-white shadow-md mb-4">
                <Sparkles className="h-8 w-8 text-[#7895B2] animate-spin" />
              </div>
              <h3 className="text-xl font-bold text-[#000000] mb-2 font-serif">
                Scanning Video Moments
              </h3>
              <p className="text-xs sm:text-sm text-[#4A4740] max-w-sm mb-4">
                Fetching video details and extracting candidate short-clip hooks...
              </p>
              <div className="w-48 bg-[#E8DFCA] rounded-full h-1.5 overflow-hidden">
                <div
                  className="bg-[#000000] h-full transition-all duration-300"
                  style={{ width: `${(scanStep + 1) * 25}%` }}
                />
              </div>
            </div>
          )}

          {viewState === "results" && videoSource && activeClip && (
            <div className="grid gap-6">
              {/* Telemetry Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                <div>
                  <h4 className="text-sm font-bold text-[#000000]">{videoSource.title}</h4>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A4740] mt-0.5">
                    <Clock className="h-3 w-3 text-[#7895B2]" />
                    <span className="font-semibold text-emerald-700">{clips.length} clips detected</span>
                    {videoSource.authorName && (
                      <>
                        <span>·</span>
                        <span>{videoSource.authorName}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>Duration: {formatTime(videoSource.durationSec)}</span>
                    <span>·</span>
                    <span>Active clip: {activeClip.hookTitle}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearVideoResults();
                      resetUploadedUrl(null);
                      setErrVideo(null);
                      setViewState("input");
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#7895B2] transition shadow-2xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#7895B2]" />
                    <span>Scan Another Video</span>
                  </button>
                </div>
              </div>

              {/* 2-Column Studio Layout */}
              <div className="grid gap-6 lg:grid-cols-12 items-start">
                {/* Left Column: Clips List */}
                <div className="grid gap-3 lg:col-span-5">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                    AI Selected Clips ({clips.length})
                  </span>

                  {clips.map((clip) => {
                    const isSelected = clip.id === activeClipId;
                    return (
                      <div
                        key={clip.id}
                        onClick={() => {
                          setActiveClipId(clip.id);
                          if (videoRef.current && uploadedVideoUrl) {
                            videoRef.current.currentTime = clip.startSec;
                          }
                        }}
                        className={`group flex flex-col gap-2 rounded-2xl border p-4 cursor-pointer transition-all ${
                          isSelected
                            ? "border-[#000000] bg-[#FAF7F0] shadow-sm ring-1 ring-[#000000]"
                            : "border-[#D6CCB5] bg-white hover:border-[#7895B2]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <span className="text-xs sm:text-sm font-bold text-[#000000] leading-snug">
                            {clip.hookTitle}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200 shrink-0">
                            <Flame className="h-3 w-3 text-amber-500 fill-amber-500" />
                            <span>{clip.viralityScore}</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] font-mono text-[#4A4740]">
                          <span>
                            {formatTime(clip.startSec)} &rarr; {formatTime(clip.endSec)} ({clip.endSec - clip.startSec}s)
                          </span>
                          <span className="text-[10px] text-emerald-700 font-sans font-semibold">
                            {isSelected ? "● Active in Player" : "Select"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Right Column: Player & Aspect Ratio Controls */}
                <div className="grid gap-5 lg:col-span-7">
                  <div className="rounded-3xl border border-[#000000] bg-[#1A1917] p-5 text-white shadow-xl">
                    <div className="flex items-center justify-between mb-3 text-xs text-[#AEBDCA]">
                      <span className="font-semibold text-white truncate max-w-xs">
                        {activeClip.hookTitle}
                      </span>
                      <span className="font-mono text-[11px] bg-white/10 px-2 py-0.5 rounded-md">
                        {formatTime(activeClip.startSec)} &ndash; {formatTime(activeClip.endSec)}
                      </span>
                    </div>

                    {/* Player Viewport: real uploaded <video> or submitted URL preview */}
                    <div className="relative mx-auto flex items-center justify-center overflow-hidden rounded-2xl bg-black border border-white/10">
                      {uploadedVideoUrl ? (
                        <>
                          <video
                            ref={videoRef}
                            src={uploadedVideoUrl}
                            loop
                            muted={isMuted}
                            playsInline
                            className={`w-full object-cover transition-all ${
                              ASPECT_RATIOS.find((a) => a.id === activeAr)?.containerClass || "aspect-[9/16] max-w-[280px]"
                            }`}
                            onPlay={() => setIsPlaying(true)}
                            onPause={() => setIsPlaying(false)}
                          />

                          {/* Video Micro Play/Pause Controls */}
                          <div className="absolute top-3 right-3 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (videoRef.current) {
                                  if (isPlaying) videoRef.current.pause();
                                  else videoRef.current.play();
                                }
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-black/90 transition cursor-pointer"
                            >
                              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsMuted(!isMuted)}
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-black/90 transition cursor-pointer"
                            >
                              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </>
                      ) : (
                        <div
                          className={`relative w-full flex flex-col items-center justify-center bg-[#111110] p-4 text-center ${
                            ASPECT_RATIOS.find((a) => a.id === activeAr)?.containerClass || "aspect-[9/16] max-w-[280px]"
                          }`}
                        >
                          {videoSource.thumbnailDataUrl && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={videoSource.thumbnailDataUrl}
                              alt={videoSource.title}
                              className="absolute inset-0 h-full w-full object-cover opacity-55"
                            />
                          )}
                          <div className="relative z-10 flex flex-col items-center gap-2 rounded-xl bg-black/75 p-3 backdrop-blur-xs border border-white/15">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#AEBDCA]">
                              {videoSource.platform} · {videoSource.videoId}
                            </span>
                            <p className="text-xs font-bold text-white line-clamp-2">
                              {videoSource.title}
                            </p>
                            {videoSource.canonicalUrl && (
                              <a
                                href={buildTimestampedVideoUrl(videoSource, activeClip.startSec)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-bold text-black hover:bg-[#FAF7F0] transition"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Watch at {formatTime(activeClip.startSec)}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Animated Subtitle Caption Overlay */}
                      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center text-center">
                        <span className="rounded-lg bg-black/75 px-3 py-1 font-black uppercase tracking-tight text-xs sm:text-sm text-[#FACC15] drop-shadow-md border border-yellow-400/40">
                          {activeClip.captions}
                        </span>
                      </div>
                    </div>

                    {/* Aspect Ratio Switcher */}
                    <div className="mt-4 pt-4 border-t border-white/10">
                      <label className="text-xs font-semibold text-[#AEBDCA] block mb-2">
                        Aspect Ratio Framing:
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {ASPECT_RATIOS.map((ar) => (
                          <button
                            key={ar.id}
                            type="button"
                            onClick={() => setActiveAr(ar.id)}
                            className={`py-2 px-1 text-xs font-medium rounded-xl text-center transition flex flex-col items-center justify-center gap-1 cursor-pointer ${
                              activeAr === ar.id
                                ? "bg-white text-black shadow-sm font-bold"
                                : "text-[#AEBDCA] hover:text-white hover:bg-white/10"
                            }`}
                          >
                            <span>{ar.label.split(" ")[0]}</span>
                            <span className="text-[10px] font-mono opacity-70">{ar.id}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Timeline Nudge Controls */}
                    <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="text-xs text-[#AEBDCA] block font-semibold">Fine Trim (Nudge):</span>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs font-mono text-white/90">
                            Start: {formatTime(activeClip.startSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleTrimNudge("start", -1)}
                            className="bg-white/10 hover:bg-white/20 rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer"
                          >
                            -1s
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTrimNudge("start", 1)}
                            className="bg-white/10 hover:bg-white/20 rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer"
                          >
                            +1s
                          </button>
                        </div>
                      </div>

                      <div>
                        <span className="text-xs text-[#AEBDCA] block font-semibold">End:</span>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs font-mono text-white/90">
                            {formatTime(activeClip.endSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleTrimNudge("end", -1)}
                            className="bg-white/10 hover:bg-white/20 rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer"
                          >
                            -1s
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTrimNudge("end", 1)}
                            className="bg-white/10 hover:bg-white/20 rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer"
                          >
                            +1s
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* CTAs */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-5 pt-3 border-t border-white/10">
                      <button
                        type="button"
                        onClick={handleDownload}
                        className="flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black transition hover:bg-[#FAF7F0] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download Clip Asset</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopyHook}
                        className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-white/20 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5 text-[#AEBDCA]" />
                        <span>Copy Hook & Hashtags</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
