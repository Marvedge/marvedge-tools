"use client";

import { useState, useEffect } from "react";
import {
  Sparkles,
  Youtube,
  Video,
  FileText,
  Check,
  Copy,
  Download,
  RotateCcw,
  Film,
  Smartphone,
  Tag,
  Loader2,
  Clock,
  Layers,
  AlertCircle,
} from "lucide-react";
import { runAiTool, runTranscribe, checkAiStatus } from "@/lib/ai.functions";
import { loadSample } from "@/lib/samples";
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
} from "./ui";

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Please check your AI configuration.";

// ---------------------------------------------------------------------------
// 1. AI YouTube Title & Description Generator
// ---------------------------------------------------------------------------

type ToneOption = "Curiosity" | "How-to" | "Listicle" | "Bold & punchy" | "Storytelling";
type VideoFormat = "long" | "shorts";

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

export function parseYoutubeOutput(
  raw: string,
): { titles: string[]; description: string } {
  let titles: string[] = [];
  let description = "";

  if (
    raw.includes("---TITLES---") &&
    raw.includes("---DESCRIPTION---")
  ) {
    const [titlesPart = "", ...descriptionParts] =
      raw.split("---DESCRIPTION---");

    titles = titlesPart
      .replace("---TITLES---", "")
      .split("\n")
      .map((line) => line.replace(/^\d+[\.\)]\s*/, "").trim())
      .filter(Boolean)
      .slice(0, 5);

    description = descriptionParts.join("---DESCRIPTION---").trim();
  } else {
    const lines = raw.split("\n");
    const titleLines = lines.filter((line) =>
      /^\s*\d+[\.\)]\s+/.test(line),
    );

    titles = titleLines
      .map((line) => line.replace(/^\s*\d+[\.\)]\s*/, "").trim())
      .filter(Boolean)
      .slice(0, 5);

    if (titleLines.length >= 3) {
      const firstDescriptionLine = lines.findIndex((line) =>
        /^\s*\d+[\.\)]\s+/.test(line),
      );
      let lastTitleLine = firstDescriptionLine;

      for (let i = firstDescriptionLine; i < lines.length; i++) {
        if (/^\s*\d+[\.\)]\s+/.test(lines[i] ?? "")) {
          lastTitleLine = i;
        }
      }

      description = lines
        .slice(lastTitleLine + 1)
        .join("\n")
        .trim();
    }
  }

  return { titles, description };
}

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
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    checkAiStatus()
      .then((res) => setAiConfigured(res.configured))
      .catch(() => setAiConfigured(false));
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  const handleCopyTitle = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedTitleIdx(idx);
    showToast(`Copied Title #${idx + 1}!`);
    setTimeout(() => setCopiedTitleIdx(null), 1800);
  };

  const handleCopyDesc = () => {
    navigator.clipboard.writeText(description);
    setCopiedDesc(true);
    showToast("Copied Description to clipboard!");
    setTimeout(() => setCopiedDesc(false), 1800);
  };

  const loadSampleData = () => {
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
    const trimmed = topic.trim();
    if (!trimmed) {
      setErr("Please enter a video topic or rough notes first.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const input = `Format: ${format === "long" ? "Long Video (16:9)" : "YouTube Shorts (9:16)"}
Target Keyword: ${keyword.trim() || "(infer relevant SEO keywords from topic)"}
Tone: ${tone}
Video Topic & Rough Notes:
${trimmed.slice(0, 1500)}`;

      const res = await runAiTool({ data: { tool: "youtube-title-generator", input } });
      const parsed = parseYoutubeOutput(res.text);

      if (parsed.titles.length !== 5 || !parsed.description.trim()) {
        throw new Error(
          "AI returned incomplete output. Please try generating again.",
        );
      }

      setTitles(parsed.titles);
      setDescription(parsed.description);
      setIsSample(false);
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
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

      {aiConfigured === false && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#7895B2]/30 bg-[#7895B2]/10 p-4 text-xs text-[#1F2937]">
          <AlertCircle className="h-4 w-4 text-[#7895B2] shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Live AI Setup: </span>
            To generate custom results, configure <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">OPENAI_API_KEY</code> (or <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">LOVABLE_API_KEY</code> / <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">GEMINI_API_KEY</code>) in your <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">.env.local</code>. Click &ldquo;Load Example&rdquo; above to preview the formatted output instantly.
          </div>
        </div>
      )}

      {/* 2-Column Responsive Layout */}
      <div className="grid gap-8 lg:grid-cols-12 items-start pt-1">
        {/* Left Column: Input Form */}
        <div className="grid gap-5 lg:col-span-5">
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
            <Btn onClick={handleGenerate} busy={busy} disabled={busy || !topic.trim()}>
              <Sparkles className="h-4 w-4 text-[#7895B2]" />
              <span>{busy ? "Generating High-CTR Assets…" : "Generate Titles & Description"}</span>
            </Btn>
          </div>

          <ErrorNote msg={err} />
        </div>

        {/* Right Column: Output Assets */}
        <div className="grid gap-6 lg:col-span-7">
          {/* Titles Block */}
          <div className="rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-5 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#D6CCB5]/60 mb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#000000] text-white">
                  <Youtube className="h-3 w-3 text-[#7895B2]" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                  5 High-CTR Title Options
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
            <div className="flex items-center justify-between pb-3 border-b border-[#D6CCB5]/60 mb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#000000] text-white">
                  <FileText className="h-3 w-3 text-[#7895B2]" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                  SEO Description & Chapter Outlines
                </span>
              </div>

              <div className="flex items-center gap-2">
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

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export function formatTimestamp(sec: number, separator: "," | "."): string {
  const totalMs = Math.round(sec * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;

  const hh = hours.toString().padStart(2, "0");
  const mm = mins.toString().padStart(2, "0");
  const ss = secs.toString().padStart(2, "0");
  const mmm = ms.toString().padStart(3, "0");

  return `${hh}:${mm}:${ss}${separator}${mmm}`;
}

export function buildCues(text: string, duration: number): SubtitleCue[] {
  const sentences =
    text
      .replace(/\s+/g, " ")
      .match(/[^.!?*,;]+[.!?*,;]*/g)
      ?.flatMap((p) => {
        const words = p.trim().split(" ");
        const chunks = [];
        for (let i = 0; i < words.length; i += 9) {
          chunks.push(words.slice(i, i + 9).join(" "));
        }
        return chunks;
      })
      .filter(Boolean) ?? [];

  if (sentences.length === 0) {
    return [{ start: 0, end: Math.max(duration, 3), text }];
  }

  const totalChars = sentences.reduce((acc, curr) => acc + curr.length, 0) || 1;
  let currentTime = 0;

  return sentences.map((part) => {
    const cueDuration = (part.length / totalChars) * duration;
    const cue = {
      start: currentTime,
      end: currentTime + cueDuration,
      text: part,
    };
    currentTime += cueDuration;
    return cue;
  });
}

export function formatSrt(cues: SubtitleCue[]): string {
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${formatTimestamp(c.start, ",")} --> ${formatTimestamp(c.end, ",")}\n${c.text}\n`,
    )
    .join("\n");
}

export function formatVtt(cues: SubtitleCue[]): string {
  return (
    "WEBVTT\n\n" +
    cues
      .map(
        (c) =>
          `${formatTimestamp(c.start, ".")} --> ${formatTimestamp(c.end, ".")}\n${c.text}\n`,
      )
      .join("\n")
  );
}

export const SAMPLE_SUBTITLES: SubtitleCue[] = [
  { start: 0.0, end: 3.4, text: "Welcome to Marvedge. Today we are demonstrating how fast" },
  { start: 3.4, end: 7.1, text: "raw screen recordings transform into clear, captioned walkthroughs." },
  { start: 7.1, end: 11.0, text: "All files process privately on your machine before final export." },
  { start: 11.0, end: 15.0, text: "Edit timings below and download ready-to-publish SRT captions." },
];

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
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sampling, setSampling] = useState(false);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    checkAiStatus()
      .then((res) => setAiConfigured(res.configured))
      .catch(() => setAiConfigured(false));
  }, []);

  const handlePick = async (f?: File) => {
    if (!f) return;
    setErr(null);
    setCues([]);
    setLastFile(f);

    if (f.size > 24 * 1024 * 1024) {
      setErr("Please use a media file under 24 MB (trim long recordings first).");
      return;
    }

    const objectUrl = URL.createObjectURL(f);
    setUrl(objectUrl);
    setIsVideo(f.type.startsWith("video"));

    const duration = await new Promise<number>((resolve) => {
      const mediaEl = document.createElement(f.type.startsWith("video") ? "video" : "audio");
      mediaEl.onloadedmetadata = () => resolve(mediaEl.duration || 60);
      mediaEl.onerror = () => resolve(60);
      mediaEl.src = objectUrl;
    });

    setBusy(true);
    try {
      const b64 = await fileToBase64(f);
      const { text } = await runTranscribe({
        data: {
          audio: b64,
          mime: f.type || "audio/mpeg",
          name: f.name,
        },
      });

      if (!text.trim()) {
        throw new Error("No speech was detected in that file.");
      }

      setCues(buildCues(text, duration));
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  };

  const loadSampleNarration = async () => {
    setSampling(true);
    setErr(null);
    try {
      const sampleFile = await loadSample("narration");
      setLastFile(sampleFile);
      const objectUrl = URL.createObjectURL(sampleFile);
      setUrl(objectUrl);
      setIsVideo(false);

      if (aiConfigured) {
        await handlePick(sampleFile);
      } else {
        // Safe sample preview when no API key is configured
        setCues(SAMPLE_SUBTITLES);
      }
    } catch (e) {
      setErr(errMsg(e));
    }
    setSampling(false);
  };

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/80 pb-4">
        <div>
          <h2 className="text-base font-bold text-[#000000]">AI Subtitle & Caption Generator</h2>
          <p className="text-xs text-[#4A4740]">
            Transcribe speech from audio or video and export aligned SRT or WebVTT captions.
          </p>
        </div>

        <button
          type="button"
          disabled={sampling || busy}
          onClick={loadSampleNarration}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-white transition-colors disabled:opacity-50"
        >
          {sampling ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7895B2]" /> : <Sparkles className="h-3.5 w-3.5 text-[#537190]" />}
          <span>{sampling ? "Loading Sample…" : "Try Sample Narration"}</span>
        </button>
      </div>

      {aiConfigured === false && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#7895B2]/30 bg-[#7895B2]/10 p-4 text-xs text-[#1F2937]">
          <AlertCircle className="h-4 w-4 text-[#7895B2] shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Speech-to-Text Setup: </span>
            Transcribing custom audio files requires an active speech recognition provider. Set <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">OPENAI_API_KEY</code> (or <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">LOVABLE_API_KEY</code>) in your <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">.env.local</code>. Click &ldquo;Try Sample Narration&rdquo; above to test cue timing adjustments and SRT/VTT exports immediately.
          </div>
        </div>
      )}

      <Dropzone
        accept="audio/*,video/mp4,video/webm,video/quicktime"
        label={busy ? "Transcribing speech... this can take a moment" : "Drop an audio or video file (under 24 MB)"}
        onFiles={([f]) => handlePick(f)}
        sample={{
          label: "Try a sample narration",
          busy: sampling,
          onPick: loadSampleNarration,
          note: "A 15-second narration sample ready for timing adjustment.",
        }}
      />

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
        <div className="grid gap-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#000000]">
              Subtitle Cues ({cues.length}) — edit timing or text in real time:
            </span>
            <span className="text-xs text-[#4A4740]">Start (s) · End (s) · Text</span>
          </div>

          <div className="grid max-h-[440px] gap-2 overflow-y-auto pr-1">
            {cues.map((c, i) => (
              <div key={i} className="grid grid-cols-[80px_80px_1fr] gap-2 items-center">
                <input
                  aria-label={`Cue ${i + 1} start time`}
                  className={`${inputCls} font-mono text-xs tabular-nums text-center`}
                  type="number"
                  step={0.1}
                  value={Number(c.start.toFixed(1))}
                  onChange={(e) =>
                    setCues(
                      cues.map((x, j) => (j === i ? { ...x, start: parseFloat(e.target.value) || 0 } : x)),
                    )
                  }
                />
                <input
                  aria-label={`Cue ${i + 1} end time`}
                  className={`${inputCls} font-mono text-xs tabular-nums text-center`}
                  type="number"
                  step={0.1}
                  value={Number(c.end.toFixed(1))}
                  onChange={(e) =>
                    setCues(
                      cues.map((x, j) => (j === i ? { ...x, end: parseFloat(e.target.value) || 0 } : x)),
                    )
                  }
                />
                <input
                  aria-label={`Cue ${i + 1} text`}
                  className={`${inputCls} text-xs`}
                  value={c.text}
                  onChange={(e) =>
                    setCues(cues.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
                  }
                />
              </div>
            ))}
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#D6CCB5]/80">
            {lastFile && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handlePick(lastFile)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3.5 py-2 text-xs font-semibold text-[#000000] hover:border-[#7895B2] hover:bg-[#FAF7F0] transition disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-[#7895B2]" : ""}`} />
                <span>Re-transcribe</span>
              </button>
            )}

            <DownloadBtn onClick={() => download(new Blob([formatSrt(cues)], { type: "text/plain" }), "subtitles.srt")}>
              Download SRT
            </DownloadBtn>

            <DownloadBtn onClick={() => download(new Blob([formatVtt(cues)], { type: "text/vtt" }), "subtitles.vtt")}>
              Download VTT
            </DownloadBtn>

            <CopyBtn text={formatSrt(cues)} />
          </div>
        </div>
      )}
    </Panel>
  );
}
