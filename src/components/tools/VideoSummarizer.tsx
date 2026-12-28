"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlignLeft,
  Briefcase,
  Check,
  CheckCircle2,
  Clapperboard,
  Clock,
  FileText,
  GraduationCap,
  ListChecks,
  Loader2,
  Mic,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { checkAiStatus, runAiTool, runTranscribe } from "@/lib/ai.functions";
import {
  extractAudioInBrowser,
  MAX_BROWSER_EXTRACT_SOURCE_BYTES,
  TARGET_EXTRACTION_SAMPLE_RATE,
} from "@/lib/ai/audio-extract";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import {
  MAX_AUDIO_FILE_BYTES,
  SUBTITLE_FILE_ACCEPT,
  validateClientMediaFile,
} from "@/lib/ai/media";
import type { TranscriptionTimingSource } from "@/lib/ai/types";
import {
  buildChunkMapPromptInput,
  buildReducePromptInput,
  buildSinglePassPromptInput,
  calculateCallBudget,
  extractSourceTimestamps,
  formatTranscriptionToTranscript,
  formatVideoSummaryAsMarkdown,
  normalizeImportedTextContent,
  normalizeTranscriptText,
  parseChunkSummaryOutput,
  parseVideoSummaryOutput,
  splitTranscriptIntoChunks,
  validateTranscriptInput,
  VIDEO_SUMMARIZER_MAX_CHARS,
  VIDEO_SUMMARIZER_MAX_TEXT_FILE_BYTES,
  VIDEO_SUMMARIZER_PRESETS,
  VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS,
  VIDEO_SUMMARIZER_TEXT_FILE_ACCEPT,
  type ChunkSummaryResult,
  type ExtractedTimestamp,
  type TranscriptChunk,
  type VideoSummaryPresetId,
  type VideoSummaryResult,
} from "@/lib/ai/video-summarizer";
import { loadSample } from "@/lib/samples";
import { AiStatusBanner, TurnstileWidget, formatGatewayError, isTurnstileMisconfigured } from "./AiGatewayUi";
import { CopyBtn, DownloadBtn, Dropzone, ErrorNote, Field, Panel, download, inputCls } from "./ui";

type InputTab = "transcript" | "media";

const PRESET_ICONS: Record<VideoSummaryPresetId, React.ComponentType<{ className?: string }>> = {
  default: FileText,
  executive: Briefcase,
  lecture: GraduationCap,
  meeting: ListChecks,
  clips: Clapperboard,
};

export const SAMPLE_TRANSCRIPTS = [
  {
    label: "Product Demo (2 min)",
    category: "SaaS Walkthrough",
    text:
      "00:00 Welcome back. Today I'm showing how a plain product walkthrough becomes an interactive demo.\n00:24 First, upload your recording — the tool runs cleanly from your script or audio file.\n01:02 Next, pick the steps your buyer actually cares about and hide the setup screens.\n01:41 Then put a call to action on the last step so viewers click straight through to pricing.\n02:10 Teams using these demos say sales conversations start with fewer, sharper questions.\n02:48 That's the loop: record once, publish everywhere, and see which step sells.",
  },
  {
    label: "Team Sync Meeting (8 min)",
    category: "Internal Meeting",
    text:
      "00:00 Sarah: Alright everyone, let's kick off the weekly sync. First item — Q4 launch timeline.\n00:45 James: We're on track for November 28th but the payment integration is still pending sign-off from legal.\n01:30 Sarah: James, can you follow up with legal today and get a decision by EOD Thursday?\n02:15 James: Yes, I'll send the request right after this call.\n02:50 Sarah: Perfect. Next up — the influencer campaign. Maya, where are we?\n03:20 Maya: We've confirmed 4 of the 6 creators. The remaining two need a revised brief — I'm sending that today.\n04:00 Sarah: Good. Let's make sure all briefs are out by Wednesday. Maya, please confirm that by EOD.\n04:45 Sarah: Last item — budget. We're 12% over on design. We'll absorb it this quarter but let's flag any further overruns immediately.\n05:30 Sarah: Any blockers? None? Great — same time next week. Thanks everyone.",
  },
  {
    label: "Tech Keynote & Trends",
    category: "Keynote Lecture",
    text:
      "00:00 In today's keynote, we are looking at the next decade of spatial media and multimodal AI systems.\n01:15 Three key architectural shifts are happening simultaneously: edge inference on device, real-time context streaming, and adaptive agent workflows.\n03:40 Why does edge inference matter? Because latency under 50 milliseconds makes speech and video feel conversational rather than turn-based.\n06:20 Next, consider context windows. When an agent can hold the entirety of a code repository or a 4-hour video session, the nature of debugging and video repurposing changes completely.\n09:10 The bottom line: building interfaces that respect user attention and operate reliably will define the next wave of software products.",
  },
] as const;

interface ChunkExecutionState {
  transcriptSnapshot: string;
  preset: VideoSummaryPresetId;
  separateSpeaker: boolean;
  chunks: TranscriptChunk[];
  completedChunks: Array<ChunkSummaryResult | null>;
  allSourceTimestamps: ExtractedTimestamp[];
  failedChunkIndex: number | null;
  failedStage: "map" | "reduce" | null;
}

interface TranscriptionNoticeState {
  filename: string;
  timingSource: TranscriptionTimingSource;
  segmentCount: number;
  hasTimestamps: boolean;
}

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Please check your AI configuration.";

const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.split(",")[1] ?? "");
    };
    reader.onerror = () => reject(new Error("Could not read media file bytes."));
    reader.readAsDataURL(file);
  });

export function VideoSummarizer() {
  const [activeTab, setActiveTab] = useState<InputTab>("transcript");
  const [transcript, setTranscript] = useState("");
  const [preset, setPreset] = useState<VideoSummaryPresetId>("default");
  const [separateSpeaker, setSeparateSpeaker] = useState(false);

  // Text import feedback
  const [importedFileNotice, setImportedFileNotice] = useState<string | null>(null);
  const textImportInputRef = useRef<HTMLInputElement | null>(null);

  // Audio/Video transcription state (reusing Kajal's pipeline)
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [transcribedFileSignature, setTranscribedFileSignature] = useState<string | null>(null);
  const [inspectingMedia, setInspectingMedia] = useState(false);
  const [extractingMedia, setExtractingMedia] = useState(false);
  const [extractAudioFirst, setExtractAudioFirst] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionNotice, setTranscriptionNotice] = useState<TranscriptionNoticeState | null>(null);
  const [samplingMedia, setSamplingMedia] = useState(false);

  // Summarization & chunked map-reduce progress/recovery
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [chunkState, setChunkState] = useState<ChunkExecutionState | null>(null);
  const [summary, setSummary] = useState<VideoSummaryResult | null>(null);
  const [isMockResult, setIsMockResult] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Gateway & Turnstile status
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const reqSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const extractAbortRef = useRef<AbortController | null>(null);
  const mediaUrlRef = useRef<string | null>(null);
  const mediaDropzoneWrapRef = useRef<HTMLDivElement | null>(null);

  const replaceMediaUrl = (nextUrl: string | null) => {
    if (mediaUrlRef.current && mediaUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(mediaUrlRef.current);
    }
    mediaUrlRef.current = nextUrl;
    setMediaUrl(nextUrl);
  };

  useEffect(() => {
    let active = true;
    checkAiStatus()
      .then((status) => {
        if (active) setGatewayStatus(status);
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
      if (mediaUrlRef.current) {
        URL.revokeObjectURL(mediaUrlRef.current);
        mediaUrlRef.current = null;
      }
      extractAbortRef.current?.abort();
    };
  }, []);

  const fileSignature = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

  const resetFileInputs = () => {
    if (textImportInputRef.current) {
      textImportInputRef.current.value = "";
    }
    const mediaInput = mediaDropzoneWrapRef.current?.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement | null;
    if (mediaInput) {
      mediaInput.value = "";
    }
  };

  const resetSummaryOutputs = () => {
    setSummary(null);
    setChunkState(null);
    setProgressText(null);
    setIsMockResult(false);
  };

  const clearMediaState = () => {
    reqSeqRef.current += 1;
    inFlightRef.current = false;
    extractAbortRef.current?.abort();
    extractAbortRef.current = null;
    replaceMediaUrl(null);
    setMediaFile(null);
    setMediaIsVideo(false);
    setTranscribedFileSignature(null);
    setTranscriptionNotice(null);
    setExtractionStatus(null);
    setInspectingMedia(false);
    setExtractingMedia(false);
    setTranscribing(false);
    setSamplingMedia(false);
    const mediaInput = mediaDropzoneWrapRef.current?.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement | null;
    if (mediaInput) {
      mediaInput.value = "";
    }
  };

  const handleClearWorkspace = () => {
    clearMediaState();
    resetFileInputs();
    setTranscript("");
    setImportedFileNotice(null);
    setBusy(false);
    resetSummaryOutputs();
    setErr(null);
  };

  const handleTranscriptChange = (nextValue: string) => {
    setTranscript(nextValue);
    setErr(null);
    if (chunkState && chunkState.transcriptSnapshot !== normalizeTranscriptText(nextValue)) {
      setChunkState(null);
    }
  };

  const handleTextFileImport = async (file?: File) => {
    if (!file) return;
    setErr(null);
    setImportedFileNotice(null);

    if (file.size <= 0) {
      setErr("The imported text file is empty.");
      return;
    }
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    // Check the type first: a dropped video used to get a confusing
    // "Text file exceeds the 1.00 MiB import limit" message (B0037).
    if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
      setErr(
        `"${file.name}" is an audio or video file. Switch to the Audio / Video Upload tab to transcribe it, or import a .txt, .srt, .vtt or .md transcript here.`,
      );
      return;
    }
    if (!["txt", "srt", "vtt", "md"].includes(ext)) {
      setErr("Unsupported text file format. Please import a .txt, .srt, .vtt, or .md file.");
      return;
    }
    if (file.size > VIDEO_SUMMARIZER_MAX_TEXT_FILE_BYTES) {
      setErr(
        `Text file "${file.name}" exceeds the ${formatMb(VIDEO_SUMMARIZER_MAX_TEXT_FILE_BYTES)} import limit.`,
      );
      return;
    }

    const importSeq = ++reqSeqRef.current;
    try {
      const rawText = await file.text();
      if (importSeq !== reqSeqRef.current) return;
      const cleaned = normalizeImportedTextContent(rawText, file.name);
      if (!cleaned) {
        setErr(`No readable text or captions were found in "${file.name}".`);
        return;
      }

      clearMediaState();
      setTranscript(cleaned);
      resetSummaryOutputs();
      const foundTs = extractSourceTimestamps(cleaned);
      setImportedFileNotice(
        foundTs.length > 0
          ? `Imported "${file.name}" (${cleaned.length.toLocaleString("en-US")} chars · ${foundTs.length} timestamps preserved).`
          : `Imported "${file.name}" (${cleaned.length.toLocaleString("en-US")} chars · untimed).`,
      );
    } catch {
      if (importSeq === reqSeqRef.current) {
        setErr(`Could not read "${file.name}". Please paste the transcript text directly.`);
      }
    }
  };

  const cancelExtraction = () => {
    reqSeqRef.current += 1;
    inFlightRef.current = false;
    extractAbortRef.current?.abort();
    extractAbortRef.current = null;
    setExtractingMedia(false);
    setInspectingMedia(false);
    setExtractionStatus("Audio extraction cancelled.");
  };

  /**
   * Reuses Kajal's exact transcription stack (`validateClientMediaFile`, optional `extractAudioInBrowser`,
   * 24 MiB enforcement, and `runTranscribe`) without refactoring or weakening validation.
   */
  const transcribePickedFile = async (
    file: File,
    opts?: { skipExtraction?: boolean; seq?: number },
  ): Promise<string | null> => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErr(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return null;
    }

    const seq = opts?.seq ?? ++reqSeqRef.current;
    inFlightRef.current = true;
    let transcribeAttempted = false;
    setErr(null);
    setExtractionStatus(null);
    setTranscriptionNotice(null);
    setInspectingMedia(true);

    try {
      const headerBuffer = await file.slice(0, 16).arrayBuffer();
      if (seq !== reqSeqRef.current) return null;

      const headerBytes = new Uint8Array(headerBuffer);
      const validation = validateClientMediaFile(file, headerBytes, {
        allowOverMaxBeforeExtraction: extractAudioFirst && !opts?.skipExtraction,
      });

      if (!validation.ok) {
        setInspectingMedia(false);
        setErr(validation.error);
        return null;
      }

      setInspectingMedia(false);

      let fileForUpload: File = file;
      let uploadMime = validation.mimeType;
      const sourceIsVideo = uploadMime.startsWith("video/") || file.type.startsWith("video/");

      if (extractAudioFirst && !opts?.skipExtraction && file.size > MAX_BROWSER_EXTRACT_SOURCE_BYTES) {
        setErr(
          `Source file is ${formatMb(file.size)}, which exceeds the ${formatMb(MAX_BROWSER_EXTRACT_SOURCE_BYTES)} limit for in-browser audio extraction.`,
        );
        return null;
      }

      if (mediaFile !== file || !mediaUrlRef.current) {
        replaceMediaUrl(URL.createObjectURL(file));
      }
      setMediaFile(file);
      setMediaIsVideo(sourceIsVideo);

      if (extractAudioFirst && !opts?.skipExtraction) {
        const abortController = new AbortController();
        extractAbortRef.current = abortController;
        setExtractingMedia(true);
        setExtractionStatus(
          `Extracting mono ${TARGET_EXTRACTION_SAMPLE_RATE / 1000} kHz WAV audio in your browser...`,
        );

        try {
          const extracted = await extractAudioInBrowser(file, { signal: abortController.signal });
          if (seq !== reqSeqRef.current) return null;

          const postHeader = new Uint8Array(await extracted.file.slice(0, 16).arrayBuffer());
          if (seq !== reqSeqRef.current) return null;
          const extractedCheck = validateClientMediaFile(extracted.file, postHeader);
          if (!extractedCheck.ok) {
            setExtractingMedia(false);
            setExtractionStatus(null);
            setErr(extractedCheck.error);
            return null;
          }

          fileForUpload = extracted.file;
          uploadMime = extractedCheck.mimeType;
          setExtractionStatus(
            extracted.reducedSize
              ? `Extracted mono WAV (${formatMb(extracted.originalBytes)} -> ${formatMb(extracted.extractedBytes)}).`
              : `Extracted mono WAV (${formatMb(extracted.extractedBytes)}; original was ${formatMb(extracted.originalBytes)}).`,
          );
        } catch (extractErr) {
          if (seq !== reqSeqRef.current) return null;
          setExtractingMedia(false);
          setExtractionStatus(null);
          if (extractErr instanceof DOMException && extractErr.name === "AbortError") {
            setExtractionStatus("Audio extraction cancelled.");
            return null;
          }
          setErr(errMsg(extractErr));
          return null;
        } finally {
          if (extractAbortRef.current === abortController) {
            extractAbortRef.current = null;
          }
          setExtractingMedia(false);
        }
      }

      if (!uploadMime || fileForUpload.size > MAX_AUDIO_FILE_BYTES) {
        setErr(`Media must be under 24 MiB (${formatMb(MAX_AUDIO_FILE_BYTES)}).`);
        return null;
      }

      setTranscribing(true);
      setProgressText("Transcribing audio/video via AI gateway...");
      const b64 = await fileToBase64(fileForUpload);
      if (seq !== reqSeqRef.current) return null;

      transcribeAttempted = true;
      const res = await runTranscribe({
        data: {
          audio: b64,
          mime: uploadMime,
          name: fileForUpload.name,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (seq !== reqSeqRef.current) return null;

      if (!res.ok) {
        setErr(formatGatewayError(res.error));
        return null;
      }

      if (!res.data.text.trim()) {
        setErr("No speech was detected in that media file.");
        return null;
      }

      const serialized = formatTranscriptionToTranscript({
        text: res.data.text,
        timingSource: res.data.timingSource,
        segments: res.data.segments,
      });

      setTranscript(serialized.transcript);
      setImportedFileNotice(null);
      resetSummaryOutputs();
      setTranscribedFileSignature(fileSignature(file));
      setTranscriptionNotice({
        filename: file.name,
        timingSource: serialized.timingSource,
        segmentCount: serialized.segmentCount,
        hasTimestamps: serialized.hasVerifiedTimestamps,
      });
      setIsMockResult(Boolean(res.meta.isMock));

      return serialized.transcript;
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setErr(errMsg(e));
      }
      return null;
    } finally {
      if (seq === reqSeqRef.current) {
        if (transcribeAttempted && gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        inFlightRef.current = false;
        setInspectingMedia(false);
        setExtractingMedia(false);
        setTranscribing(false);
        setProgressText(null);
      }
    }
  };

  const handlePickMediaFile = async (f?: File, opts?: { skipExtraction?: boolean }) => {
    if (!f) return;
    if (inFlightRef.current || inspectingMedia || extractingMedia || transcribing || busy || samplingMedia) return;
    clearMediaState();
    setTranscript("");
    setImportedFileNotice(null);
    resetSummaryOutputs();
    await transcribePickedFile(f, opts);
  };

  const handleLoadSampleAudio = async () => {
    if (inFlightRef.current || samplingMedia || inspectingMedia || extractingMedia || transcribing || busy) return;
    clearMediaState();
    setTranscript("");
    setImportedFileNotice(null);
    resetSummaryOutputs();
    const seq = ++reqSeqRef.current;
    setSamplingMedia(true);
    setErr(null);
    try {
      const sampleFile = await loadSample("narration");
      if (seq !== reqSeqRef.current) return;
      await transcribePickedFile(sampleFile, { skipExtraction: true, seq });
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setErr(errMsg(e));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setSamplingMedia(false);
      }
    }
  };

  /**
   * Shared summarization engine executed identically for pasted transcripts,
   * imported `.txt/.srt/.vtt/.md` files, and transcribed audio/video recordings.
   */
  const runSharedSummarization = async (
    sourceText: string,
    resumeState?: ChunkExecutionState,
  ) => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      setErr(
        "Bot verification is required by the server, but no public Turnstile site key is configured.",
      );
      return;
    }

    const validated = validateTranscriptInput(sourceText);
    if (!validated.ok) {
      resetSummaryOutputs();
      setErr(validated.error);
      return;
    }

    const seq = ++reqSeqRef.current;
    inFlightRef.current = true;
    setBusy(true);
    setErr(null);

    try {
      // Single-pass path (<= 36,000 chars)
      if (
        !resumeState &&
        validated.text.length <= VIDEO_SUMMARIZER_SINGLE_PASS_MAX_CHARS
      ) {
        setChunkState(null);
        setProgressText("Generating structured summary...");
        const promptInput = buildSinglePassPromptInput({
          transcript: validated.text,
          preset,
          separateSpeaker,
          timestamps: validated.timestamps,
        });

        const res = await runAiTool({
          data: {
            tool: "video-summarizer",
            input: promptInput,
            stage: "single",
            ...(botToken ? { botToken } : {}),
          },
        });
        if (seq !== reqSeqRef.current) return;

        if (!res.ok) {
          setErr(formatGatewayError(res.error));
          return;
        }

        const parsed = parseVideoSummaryOutput(res.data.text, {
          sourceTimestamps: validated.timestamps,
        });
        if (!parsed.ok) {
          setErr(parsed.error);
          return;
        }

        setSummary(parsed.data);
        setIsMockResult(Boolean(res.meta.isMock));
        return;
      }

      // Sequential map-reduce path (> 36,000 chars up to 120,000 chars)
      const activeRun: ChunkExecutionState = resumeState
        ? {
            ...resumeState,
            chunks: resumeState.chunks,
            completedChunks: [...resumeState.completedChunks],
            failedChunkIndex: null,
            failedStage: null,
          }
        : (() => {
            const chunks = splitTranscriptIntoChunks(validated.text);
            return {
              transcriptSnapshot: validated.text,
              preset,
              separateSpeaker,
              chunks,
              completedChunks: Array<ChunkSummaryResult | null>(chunks.length).fill(null),
              allSourceTimestamps: validated.timestamps,
              failedChunkIndex: null,
              failedStage: null,
            };
          })();

      setChunkState(activeRun);

      let anyMock = false;

      // Stage 1: Sequential chunk map calls (resuming cleanly from first incomplete chunk)
      for (let i = 0; i < activeRun.chunks.length; i++) {
        if (activeRun.completedChunks[i]) continue;

        const chunk = activeRun.chunks[i]!;
        const rangeHint =
          chunk.startTimestamp && chunk.endTimestamp
            ? ` (${chunk.startTimestamp}–${chunk.endTimestamp})`
            : "";
        setProgressText(`Summarizing part ${i + 1} of ${activeRun.chunks.length}${rangeHint}...`);

        const chunkPrompt = buildChunkMapPromptInput({
          chunk,
          preset: activeRun.preset,
          separateSpeaker: activeRun.separateSpeaker,
        });

        const res = await runAiTool({
          data: {
            tool: "video-summarizer",
            input: chunkPrompt,
            stage: "chunk",
            ...(botToken ? { botToken } : {}),
          },
        });
        if (seq !== reqSeqRef.current) return;

        if (!res.ok) {
          const failedState: ChunkExecutionState = {
            ...activeRun,
            completedChunks: [...activeRun.completedChunks],
            failedChunkIndex: i,
            failedStage: "map",
          };
          setChunkState(failedState);
          setErr(
            `Part ${i + 1} of ${activeRun.chunks.length} failed: ${formatGatewayError(res.error)} Completed earlier parts have been preserved.`,
          );
          return;
        }

        const parsedChunk = parseChunkSummaryOutput(res.data.text, {
          chunkIndex: i,
          totalChunks: activeRun.chunks.length,
          chunkTimestamps: chunk.timestamps,
        });
        if (!parsedChunk.ok) {
          const failedState: ChunkExecutionState = {
            ...activeRun,
            completedChunks: [...activeRun.completedChunks],
            failedChunkIndex: i,
            failedStage: "map",
          };
          setChunkState(failedState);
          setErr(`${parsedChunk.error} Completed earlier parts have been preserved.`);
          return;
        }

        if (res.meta.isMock) anyMock = true;
        activeRun.completedChunks[i] = parsedChunk.data;
        setChunkState({
          ...activeRun,
          completedChunks: [...activeRun.completedChunks],
        });
      }

      // Stage 2: Consolidate ordered chunk summaries into final structured JSON
      const completed = activeRun.completedChunks.filter(
        (c): c is ChunkSummaryResult => c !== null,
      );
      setProgressText(
        `Consolidating ${completed.length} parts into final summary...`,
      );

      const reducePrompt = buildReducePromptInput({
        chunkSummaries: completed,
        preset: activeRun.preset,
        separateSpeaker: activeRun.separateSpeaker,
        allSourceTimestamps: activeRun.allSourceTimestamps,
      });

      const mergeRes = await runAiTool({
        data: {
          tool: "video-summarizer",
          input: reducePrompt,
          stage: "reduce",
          ...(botToken ? { botToken } : {}),
        },
      });
      if (seq !== reqSeqRef.current) return;

      if (!mergeRes.ok) {
        setChunkState({
          ...activeRun,
          failedChunkIndex: null,
          failedStage: "reduce",
        });
        setErr(
          `Final summary consolidation failed: ${formatGatewayError(mergeRes.error)} All ${completed.length} part summaries are saved—click Retry Consolidation to finish.`,
        );
        return;
      }

      const priorDropped = completed.reduce(
        (sum, c) => sum + c.droppedHallucinatedChapters,
        0,
      );
      const finalParsed = parseVideoSummaryOutput(mergeRes.data.text, {
        sourceTimestamps: activeRun.allSourceTimestamps,
        priorDroppedChapters: priorDropped,
      });

      if (!finalParsed.ok) {
        setChunkState({
          ...activeRun,
          failedChunkIndex: null,
          failedStage: "reduce",
        });
        setErr(`${finalParsed.error} All ${completed.length} part summaries are preserved.`);
        return;
      }

      setChunkState({
        ...activeRun,
        failedChunkIndex: null,
        failedStage: null,
      });
      setSummary(finalParsed.data);
      setIsMockResult(Boolean(mergeRes.meta.isMock || anyMock));
    } catch (e) {
      if (seq === reqSeqRef.current) {
        setErr(errMsg(e));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        if (gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        inFlightRef.current = false;
        setBusy(false);
        setProgressText(null);
      }
    }
  };

  const handleSummarize = async () => {
    if (inFlightRef.current || busy || transcribing || extractingMedia || inspectingMedia) return;

    let textForSummary = transcript;

    // On Media tab: if a picked media file has not yet been transcribed, transcribe it first cleanly
    if (
      activeTab === "media" &&
      mediaFile &&
      transcribedFileSignature !== fileSignature(mediaFile)
    ) {
      const transcribed = await transcribePickedFile(mediaFile);
      if (!transcribed) return;
      textForSummary = transcribed;
    }

    await runSharedSummarization(textForSummary);
  };

  const handleRetryChunkState = async () => {
    if (!chunkState || inFlightRef.current || busy || transcribing) return;
    await runSharedSummarization(chunkState.transcriptSnapshot, chunkState);
  };

  const trimmedLen = transcript.trim().length;
  const detectedTimestamps = extractSourceTimestamps(transcript);
  const hasPendingMediaTranscription =
    activeTab === "media" &&
    Boolean(mediaFile) &&
    transcribedFileSignature !== (mediaFile ? fileSignature(mediaFile) : null);
  const callBudget = calculateCallBudget({
    textLength: trimmedLen,
    includesTranscription: hasPendingMediaTranscription,
  });
  const hasClearableState = Boolean(
    transcript ||
      mediaFile ||
      mediaUrl ||
      summary ||
      chunkState ||
      importedFileNotice ||
      transcriptionNotice ||
      extractionStatus,
  );
  const exceedsMaxChars = trimmedLen > VIDEO_SUMMARIZER_MAX_CHARS;
  const presetLabel = VIDEO_SUMMARIZER_PRESETS.find((p) => p.id === preset)?.label ?? "General Summary";
  const canRetryPartial =
    Boolean(chunkState) &&
    (chunkState?.failedStage === "map" || chunkState?.failedStage === "reduce");
  const isBusyAny = busy || transcribing || extractingMedia || inspectingMedia || samplingMedia;

  const markdownExport = summary ? formatVideoSummaryAsMarkdown(summary, { presetLabel }) : "";

  return (
    <Panel>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/80 pb-4">
        <div>
          <h2 className="text-base font-bold text-[#000000]">AI Video and Media Summarizer</h2>
          <p className="text-xs text-[#4A4740]">
            Paste a transcript, import captions (.txt/.srt/.vtt/.md), or transcribe audio/video into structured takeaways and grounded chapters.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#000000]/80 select-none">
          <span>Separate Speaker</span>
          <button
            type="button"
            role="switch"
            aria-checked={separateSpeaker}
            onClick={() => setSeparateSpeaker(!separateSpeaker)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
              separateSpeaker ? "bg-[#000000]" : "bg-[#D6CCB5]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                separateSpeaker ? "translate-x-[18px]" : "translate-x-0.5"
              }`}
            />
          </button>
        </label>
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

      {/* Primary Workflow Switcher (Transcript first; Media Upload second) */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-1.5">
        <button
          type="button"
          onClick={() => {
            setActiveTab("transcript");
            setErr(null);
          }}
          className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
            activeTab === "transcript"
              ? "bg-[#000000] text-white shadow-sm"
              : "text-[#000000]/75 hover:bg-white/70 hover:text-[#000000]"
          }`}
        >
          <AlignLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Transcript Input</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("media");
            setErr(null);
          }}
          className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
            activeTab === "media"
              ? "bg-[#000000] text-white shadow-sm"
              : "text-[#000000]/75 hover:bg-white/70 hover:text-[#000000]"
          }`}
        >
          <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Audio / Video Upload</span>
        </button>
      </div>

      {/* Transcript Input Tab (Default Primary Workflow) */}
      {activeTab === "transcript" && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusyAny}
                onClick={() => textImportInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1.5 font-semibold text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-white disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
                <span>Import .txt / .srt / .vtt / .md</span>
              </button>
              <input
                ref={textImportInputRef}
                type="file"
                hidden
                accept={VIDEO_SUMMARIZER_TEXT_FILE_ACCEPT}
                aria-label="Import transcript text or subtitle file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  void handleTextFileImport(f);
                  e.target.value = "";
                }}
              />

              {hasClearableState && (
                <button
                  type="button"
                  onClick={handleClearWorkspace}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 font-semibold text-[#000000]/65 hover:text-red-600"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <span
              className={`font-mono text-[11px] font-semibold ${
                exceedsMaxChars ? "text-red-700" : "text-[#4A4740]"
              }`}
            >
              {trimmedLen.toLocaleString("en-US")} / {VIDEO_SUMMARIZER_MAX_CHARS.toLocaleString("en-US")} chars
            </span>
          </div>

          {importedFileNotice && (
            <p className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2 text-xs text-[#4A4740]">
              {importedFileNotice}
            </p>
          )}

          <Field
            label="Paste video transcript (with or without timestamps)"
            hint="Up to 36,000 chars summarize in 1 call; 36,001–120,000 chars run in sequential chunks (max 4 parts + merge). Timestamps are preserved only when present in source text."
          >
            <textarea
              rows={8}
              className={`${inputCls} ${exceedsMaxChars ? "border-red-500" : ""}`}
              placeholder="Paste transcript text here (e.g. 00:00 Welcome back... or raw dialogue)..."
              value={transcript}
              onChange={(e) => handleTranscriptChange(e.target.value)}
            />
          </Field>

          {/* Metadata & Explicit Call Budget Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D6CCB5]/80 bg-[#FAF7F0] px-3.5 py-2 text-[11px] text-[#4A4740]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-medium text-[#000000]">
                <Clock className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
                {detectedTimestamps.length > 0
                  ? `${detectedTimestamps.length} verified timestamps detected (chapters enabled)`
                  : "No timestamps detected (chapters omitted cleanly)"}
              </span>
            </div>

            <span className="font-mono">
              {trimmedLen === 0
                ? "Single pass up to 36,000 chars"
                : exceedsMaxChars
                  ? "Over 120,000-char max — split into smaller files"
                  : callBudget.strategy === "single_pass"
                    ? `Budget: 1 gateway call (limit: 6/min)`
                    : `Budget: ${callBudget.chunkCount} parts + 1 merge = ${callBudget.totalCalls} calls (limit: 6/min)`}
            </span>
          </div>

          {/* Quick Sample Presets (Explicit click only, never auto-injected) */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#4A4740]">
              Sample Transcripts
            </p>
            <div className="flex flex-wrap gap-2">
              {SAMPLE_TRANSCRIPTS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  disabled={isBusyAny}
                  onClick={() => {
                    clearMediaState();
                    setTranscript(s.text);
                    setImportedFileNotice(null);
                    resetSummaryOutputs();
                    setErr(null);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-2 text-xs font-semibold text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-white disabled:opacity-50"
                >
                  <span className="text-[#537190]">●</span>
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Audio / Video Upload Tab (Kajal's Transcription Pipeline) */}
      {activeTab === "media" && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D6CCB5]/80 bg-[#FAF7F0] px-3.5 py-2.5 text-xs">
            <label className="flex cursor-pointer items-start gap-2.5 text-[#000000]">
              <input
                type="checkbox"
                checked={extractAudioFirst}
                disabled={isBusyAny || samplingMedia}
                onChange={(e) => setExtractAudioFirst(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#D6CCB5] accent-[#000000]"
              />
              <span>
                <span className="font-semibold">
                  Extract audio in browser before upload (16 kHz mono WAV)
                </span>
                <span className="block text-[11px] text-[#4A4740]">
                  Optional client-side conversion for video up to 250 MiB; converted WAV must still fit under 24 MiB.
                </span>
              </span>
            </label>

            {extractingMedia && (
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

          <div ref={mediaDropzoneWrapRef}>
            <Dropzone
              accept={SUBTITLE_FILE_ACCEPT}
              disabled={isBusyAny || samplingMedia}
              hint="Drag & drop or click to choose · MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, MOV · max 24 MiB direct (uploaded to our AI gateway)"
              label={
                inspectingMedia
                  ? "Checking media format and size..."
                  : extractingMedia
                    ? "Extracting mono audio in your browser..."
                    : transcribing
                      ? "Transcribing speech... this can take a moment"
                      : "Drop an audio or video file (up to 24 MiB)"
              }
              onFiles={([f]) => void handlePickMediaFile(f)}
              sample={{
                label: "Try sample audio narration",
                busy: samplingMedia,
                onPick: () => void handleLoadSampleAudio(),
                note: "Uploads the 15-second sample clip through Kajal's transcription path.",
              }}
            />
          </div>

          {hasClearableState && (
            <div className="flex justify-end text-xs">
              <button
                type="button"
                onClick={handleClearWorkspace}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 font-semibold text-[#000000]/65 hover:text-red-600"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
          )}

          {extractionStatus && (
            <p className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2 text-xs text-[#4A4740]">
              {extractionStatus}
            </p>
          )}

          {mediaUrl && mediaFile && (
            <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#000000]">{mediaFile.name}</span>
                <span className="rounded-full bg-[#E8DFCA] px-2 py-0.5 text-[11px] font-bold text-[#000000]/75">
                  {formatMb(mediaFile.size)}
                </span>
              </div>
              {mediaIsVideo ? (
                <video
                  src={mediaUrl}
                  controls
                  className="max-h-56 w-full rounded-xl bg-black object-contain"
                />
              ) : (
                <audio src={mediaUrl} controls className="w-full" />
              )}
            </div>
          )}

          {transcriptionNotice && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#000000]">
                  Transcribed: {transcriptionNotice.filename}
                </span>
                {transcriptionNotice.timingSource === "provider" && transcriptionNotice.hasTimestamps ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                    Provider Timestamps ({transcriptionNotice.segmentCount} segments)
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    Untimed Transcript (Chapters omitted unless timestamps added)
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Editable Transcript Immediately After Transcription */}
          {transcript && (
            <Field
              label={`Editable Transcript (${trimmedLen.toLocaleString("en-US")} / ${VIDEO_SUMMARIZER_MAX_CHARS.toLocaleString("en-US")} chars)`}
              hint="Review or edit transcribed words before generating your summary."
            >
              <textarea
                rows={7}
                className={`${inputCls} ${exceedsMaxChars ? "border-red-500" : ""}`}
                value={transcript}
                onChange={(e) => handleTranscriptChange(e.target.value)}
              />
            </Field>
          )}
        </div>
      )}

      {/* Output Preset Selector */}
      <div className="pt-1">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
            Select Output Format
          </span>
          <span className="text-xs text-[#4A4740]">Choose how the AI organizes your summary</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {VIDEO_SUMMARIZER_PRESETS.map((p) => {
            const Icon = PRESET_ICONS[p.id];
            const isSelected = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={isBusyAny}
                onClick={() => setPreset(p.id)}
                aria-pressed={isSelected}
                className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-60 ${
                  isSelected
                    ? "border-[#000000] bg-[#E8DFCA]/60 shadow-xs ring-1 ring-[#000000]"
                    : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2] hover:bg-white"
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                      isSelected ? "bg-[#000000] text-white" : "bg-[#E8DFCA] text-[#000000]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  {isSelected && <Check className="h-4 w-4 text-[#000000]" aria-hidden="true" />}
                </div>
                <span className="text-xs font-bold leading-tight text-[#000000]">{p.label}</span>
                <span className="text-[11px] leading-tight text-[#4A4740]">{p.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary Generate Summary CTA */}
      <div className="grid gap-2 pt-1">
        <button
          type="button"
          onClick={() => void handleSummarize()}
          disabled={isBusyAny || exceedsMaxChars}
          className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-[#000000] px-6 py-4 text-sm font-bold text-white shadow-md transition-all hover:bg-[#1A1A1A] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {transcribing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{progressText || "Transcribing media..."}</span>
            </>
          ) : busy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{progressText || "Summarizing transcript with AI..."}</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
              <span>Generate Summary — {presetLabel}</span>
            </>
          )}
        </button>

        {/* Multi-Chunk Progress Indicator */}
        {chunkState && chunkState.chunks.length > 1 && (
          <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3.5 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#000000]">
                Long-Transcript Map-Reduce Progress ({chunkState.completedChunks.filter(Boolean).length}/
                {chunkState.chunks.length} parts ready)
              </span>
              {canRetryPartial && !busy && (
                <button
                  type="button"
                  onClick={() => void handleRetryChunkState()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#000000] px-3 py-1 font-semibold text-white hover:bg-[#1A1A1A]"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {chunkState.failedStage === "reduce"
                      ? "Retry Final Consolidation"
                      : `Retry Part ${(chunkState.failedChunkIndex ?? 0) + 1} of ${chunkState.chunks.length}`}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
              {chunkState.chunks.map((c, idx) => {
                const done = Boolean(chunkState.completedChunks[idx]);
                const failed = chunkState.failedStage === "map" && chunkState.failedChunkIndex === idx;
                return (
                  <div
                    key={c.index}
                    className={`flex items-center justify-between rounded-xl border px-2.5 py-1.5 ${
                      failed
                        ? "border-red-300 bg-red-50 text-red-800"
                        : done
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : "border-[#D6CCB5] bg-white text-[#4A4740]"
                    }`}
                  >
                    <span className="font-semibold">
                      Part {idx + 1}
                      {c.startTimestamp ? ` · ${c.startTimestamp}` : ""}
                    </span>
                    {done ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    ) : failed ? (
                      <X className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                    ) : (
                      <span className="text-[10px] font-mono">Pending</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <ErrorNote msg={err} />

      {/* Structured Summary Output */}
      {summary && (
        <div
          aria-live="polite"
          className="grid gap-5 rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/70 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#000000] text-white">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-[#000000]">
                Summary Result
              </span>
              <span className="rounded-full bg-[#E8DFCA] px-2.5 py-0.5 text-[11px] font-semibold text-[#000000]/80">
                {presetLabel}
              </span>
              {isMockResult && (
                <span className="rounded-full bg-[#7895B2]/20 px-2 py-0.5 text-[10px] font-bold text-[#1F2937]">
                  Simulated Mock
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusyAny}
                onClick={() => void handleSummarize()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-[#FAF7F0] disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-[#7895B2]" : ""}`} />
                <span>Regenerate</span>
              </button>
              <CopyBtn text={markdownExport} />
              <DownloadBtn
                onClick={() =>
                  download(
                    new Blob([markdownExport], { type: "text/markdown;charset=utf-8" }),
                    "video-summary.md",
                  )
                }
              >
                Save .md
              </DownloadBtn>
            </div>
          </div>

          {/* 1. TL;DR Card */}
          <section className="rounded-2xl border border-[#D6CCB5] bg-white p-4">
            <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#537190]">
              TL;DR
            </h3>
            <p className="text-sm leading-relaxed text-[#000000]">{summary.tldr}</p>
          </section>

          {/* 2. Key Points Card */}
          <section className="rounded-2xl border border-[#D6CCB5] bg-white p-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#537190]">
              Key Points ({summary.keyPoints.length})
            </h3>
            <ul className="grid gap-2 text-sm text-[#000000]">
              {summary.keyPoints.map((point, idx) => (
                <li key={idx} className="flex items-start gap-2.5 leading-relaxed">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#000000]" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 3. Grounded Chapters Card */}
          <section className="rounded-2xl border border-[#D6CCB5] bg-white p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#537190]">
                Chapters {summary.chapters.length > 0 ? `(${summary.chapters.length})` : ""}
              </h3>
              {summary.chapters.length > 0 && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                  Grounded in Source Timestamps
                </span>
              )}
            </div>

            {summary.chapters.length > 0 ? (
              <div className="grid gap-2.5">
                {summary.chapters.map((ch) => (
                  <div
                    key={`${ch.timestamp}-${ch.title}`}
                    className="flex items-start gap-3 rounded-xl border border-[#D6CCB5]/70 bg-[#FAF7F0] p-3"
                  >
                    <span className="shrink-0 rounded-lg bg-[#000000] px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {ch.timestamp}
                    </span>
                    <div className="grid gap-0.5">
                      <span className="text-sm font-semibold text-[#000000]">{ch.title}</span>
                      {ch.summary && (
                        <span className="text-xs leading-relaxed text-[#4A4740]">
                          {ch.summary}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#4A4740]">
                No chapters generated — the source transcript did not contain verified timestamps. Paste timestamps (e.g. <code className="font-mono">00:24</code>) or transcribe audio via OpenAI Whisper <code className="font-mono">verbose_json</code> to generate grounded chapters.
              </p>
            )}
          </section>

          {/* 4. Action Items Card (when present) */}
          {summary.actionItems.length > 0 && (
            <section className="rounded-2xl border border-[#D6CCB5] bg-white p-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#537190]">
                Action Items & Decisions ({summary.actionItems.length})
              </h3>
              <ul className="grid gap-2 text-sm text-[#000000]">
                {summary.actionItems.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 leading-relaxed">
                    <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-[#537190]" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Panel>
  );
}
