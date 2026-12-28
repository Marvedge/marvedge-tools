"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, Sparkles, Trash2, Volume2 } from "lucide-react";
import {
  SCRIPT_MAX_CHARACTER_LIMIT,
  VOICEOVER_STUDIO_CONFIG,
} from "@/lib/voiceover/config";
import type {
  CanonicalToneId,
  CanonicalVoiceId,
  VoiceoverGenerateErrorDetail,
  VoiceoverGenerateResponse,
  VoiceoverGenerateSuccessResponse,
} from "@/lib/voiceover/types";
import {
  applyPlaybackRateToAudioElement,
  buildClientGeneratePayload,
  computeScriptMetrics,
  createObjectUrlTracker,
  formatDurationMmSs,
  validateAndDecodeBase64Audio,
} from "@/lib/voiceover/utils";
import {
  Btn,
  DownloadBtn,
  ErrorNote,
  Field,
  Panel,
  download,
  inputCls,
} from "./ui";

const VOICES = VOICEOVER_STUDIO_CONFIG.voiceCatalogue.voices;
const TONES = VOICEOVER_STUDIO_CONFIG.tonePresets.presets;
const PLAYBACK_RATES = VOICEOVER_STUDIO_CONFIG.speakingSpeed.playbackSpeed.options;

export function VoiceoverGenerator() {
  const [scriptText, setScriptText] = useState<string>(
    VOICEOVER_STUDIO_CONFIG.scriptEditor.sampleScript
  );
  const [selectedVoiceId, setSelectedVoiceId] = useState<CanonicalVoiceId>(
    VOICES[0]?.id ?? "Clara"
  );
  const [selectedToneId, setSelectedToneId] = useState<CanonicalToneId>(
    VOICEOVER_STUDIO_CONFIG.tonePresets.defaultToneId
  );
  const [playbackRate, setPlaybackRate] = useState<number>(
    VOICEOVER_STUDIO_CONFIG.speakingSpeed.playbackSpeed.defaultRate
  );

  const [busy, setBusy] = useState<boolean>(false);
  const [errorDetail, setErrorDetail] =
    useState<VoiceoverGenerateErrorDetail | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [lastSuccess, setLastSuccess] =
    useState<VoiceoverGenerateSuccessResponse | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlTrackerRef = useRef(createObjectUrlTracker());
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);

  const metrics = computeScriptMetrics(scriptText);
  const isOverLimit = metrics.characterCount > SCRIPT_MAX_CHARACTER_LIMIT;
  const canGenerate = !metrics.isEmpty && !isOverLimit && !busy;

  useEffect(() => {
    mountedRef.current = true;
    const tracker = urlTrackerRef.current;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      tracker.revokeCurrent();
    };
  }, []);

  useEffect(() => {
    applyPlaybackRateToAudioElement(
      audioRef.current,
      playbackRate,
      Boolean(audioUrl)
    );
  }, [playbackRate, audioUrl]);

  async function handleGenerate() {
    if (!canGenerate) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setErrorDetail(null);

    try {
      const payload = buildClientGeneratePayload({
        text: scriptText,
        voiceId: selectedVoiceId,
        tone: selectedToneId,
      });

      const response = await fetch(VOICEOVER_STUDIO_CONFIG.gateway.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: payload.text,
          voiceId: payload.voiceId,
          tone: payload.tone,
        }),
        signal: controller.signal,
      });

      if (controller.signal.aborted || !mountedRef.current) {
        return;
      }

      const rawBody = await response.text();
      if (controller.signal.aborted || !mountedRef.current) {
        return;
      }

      let data: VoiceoverGenerateResponse | null = null;
      try {
        const parsed: unknown = JSON.parse(rawBody);
        if (typeof parsed === "object" && parsed !== null && "ok" in parsed) {
          data = parsed as VoiceoverGenerateResponse;
        }
      } catch {
        data = null;
      }

      if (!data) {
        setErrorDetail({
          code: response.status === 504 ? "GATEWAY_TIMEOUT" : "GATEWAY_ERROR",
          message: !response.ok
            ? `Voiceover service returned an unexpected gateway error (HTTP ${response.status}). Please retry.`
            : "Received a malformed response from the voiceover gateway. Please retry.",
          retryable: true,
        });
        return;
      }

      if (!data.ok) {
        setErrorDetail(data.error);
        return;
      }

      const decoded = validateAndDecodeBase64Audio(data.audio);
      if (!decoded.ok) {
        setErrorDetail({
          code: "INVALID_BASE64_AUDIO",
          message: decoded.reason,
          retryable: true,
        });
        return;
      }

      if (controller.signal.aborted || !mountedRef.current) {
        return;
      }

      const wavBytes = new Uint8Array(decoded.bytes.byteLength);
      wavBytes.set(decoded.bytes);
      const nextBlob = new Blob([wavBytes], { type: "audio/wav" });
      const nextUrl = urlTrackerRef.current.replaceWithBlob(nextBlob);

      setAudioBlob(nextBlob);
      setAudioUrl(nextUrl);
      setLastSuccess(data);
    } catch (err) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      setErrorDetail({
        code: "GATEWAY_ERROR",
        message:
          "Unable to reach /api/voiceover/generate right now. Please check your connection and retry.",
        retryable: true,
      });
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  function handleDownload() {
    if (!audioBlob) return;
    const generatedVoiceLabel = (
      lastSuccess?.receipt.appliedParameters.voiceName ??
      lastSuccess?.receipt.appliedParameters.voiceId ??
      selectedVoiceId
    ).toLowerCase();
    download(audioBlob, `voiceover-${generatedVoiceLabel}.wav`);
  }

  return (
    <Panel>
      {/* 1. Script Input */}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[#000000]">
            Narration script (plain text)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setScriptText(VOICEOVER_STUDIO_CONFIG.scriptEditor.sampleScript);
                setErrorDetail(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1 text-xs font-semibold text-[#000000] transition-colors hover:border-[#7895B2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
              Sample script
            </button>
            <button
              type="button"
              disabled={busy || metrics.characterCount === 0}
              onClick={() => {
                setScriptText("");
                setErrorDetail(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#4A4740] transition-colors hover:border-[#000000] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          </div>
        </div>

        <Field
          label="Script"
          hint="Plain text only (no HTML or SSML). Scripts over 500 characters (up to 1,000 total) are automatically split on word boundaries and stitched into one continuous WAV."
        >
          <textarea
            id="voiceover-script-input"
            aria-label="Narration script"
            rows={6}
            value={scriptText}
            onChange={(e) => {
              setScriptText(e.target.value);
              if (errorDetail) setErrorDetail(null);
            }}
            placeholder={VOICEOVER_STUDIO_CONFIG.scriptEditor.placeholder}
            className={`${inputCls} resize-y leading-relaxed`}
          />
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A4740]">
          <span
            className={`font-mono font-semibold ${
              isOverLimit ? "text-[#9F2D18]" : "text-[#000000]"
            }`}
          >
            {metrics.characterCount.toLocaleString()} /{" "}
            {SCRIPT_MAX_CHARACTER_LIMIT.toLocaleString()} characters
          </span>
          <span className="font-mono">
            {metrics.wordCount.toLocaleString()} words · {metrics.takeCount}{" "}
            {metrics.takeCount === 1 ? "take" : "takes"} (~
            {formatDurationMmSs(metrics.estimatedDurationSeconds)} est.)
          </span>
        </div>
      </div>

      {/* 2. Six Verified Voices */}
      <fieldset className="grid gap-2.5">
        <legend className="text-sm font-semibold text-[#000000]">
          Voice ({VOICES.length})
        </legend>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {VOICES.map((voice) => {
            const active = selectedVoiceId === voice.id;
            return (
              <button
                key={voice.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedVoiceId(voice.id)}
                className={`cursor-pointer rounded-2xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
                  active
                    ? "border-[#000000] bg-[#FAF7F0] shadow-xs"
                    : "border-[#D6CCB5] bg-[#FFFFFF] hover:border-[#7895B2]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#000000]">
                    {voice.name}
                  </span>
                  <span className="rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#537190]">
                    {voice.tagline}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#4A4740]">
                  {voice.description}
                </p>
                <p className="mt-1.5 font-mono text-[11px] text-[#537190]">
                  {voice.characteristics}
                </p>
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* 3. Delivery Direction / Tone */}
      <fieldset className="grid gap-2.5">
        <legend className="text-sm font-semibold text-[#000000]">
          Delivery tone
        </legend>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {TONES.map((tone) => {
            const active = selectedToneId === tone.id;
            return (
              <button
                key={tone.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedToneId(tone.id)}
                className={`cursor-pointer rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
                  active
                    ? "border-[#000000] bg-[#FAF7F0]"
                    : "border-[#D6CCB5] bg-[#FFFFFF] hover:border-[#7895B2]"
                }`}
              >
                <span className="block text-xs font-bold text-[#000000]">
                  {tone.label}
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-[#4A4740]">
                  {tone.description}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* 4. Action Row */}
      <div className="flex flex-wrap items-center gap-3">
        <Btn onClick={handleGenerate} disabled={!canGenerate} busy={busy}>
          <Volume2 className="h-4 w-4" aria-hidden="true" />
          {busy ? "Generating voiceover…" : "Generate voiceover"}
        </Btn>

        {errorDetail?.retryable && !busy && (
          <Btn variant="ghost" onClick={handleGenerate}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Retry
          </Btn>
        )}
      </div>

      {/* 5. Structured Error Alert */}
      <ErrorNote
        msg={
          errorDetail
            ? `${errorDetail.message}${
                errorDetail.retryAfterSeconds
                  ? ` (Retry after ${errorDetail.retryAfterSeconds}s)`
                  : ""
              }`
            : isOverLimit
              ? `Script exceeds the ${SCRIPT_MAX_CHARACTER_LIMIT.toLocaleString()}-character limit.`
              : null
        }
      />

      {/* 6. Functional Inline Audio Player & Download */}
      {audioUrl && lastSuccess && (
        <div
          role="region"
          aria-label="Generated voiceover output"
          className="grid gap-4 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-[#000000]">
                Generated WAV Audio ({lastSuccess.receipt.appliedParameters.voiceName} ·{" "}
                {lastSuccess.receipt.appliedParameters.tone})
              </p>
              <p className="text-xs text-[#4A4740]">
                {lastSuccess.sampleRate.toLocaleString()} Hz · {lastSuccess.bitDepth}-bit
                mono WAV · {lastSuccess.takeCount}{" "}
                {lastSuccess.takeCount === 1 ? "take" : "takes"} ·{" "}
                {lastSuccess.receipt.durationSeconds}s
                {lastSuccess.providerId
                  ? ` · Engine: ${
                      lastSuccess.providerId === "gemini"
                        ? "gemini (Google Gemini Speech API)"
                        : lastSuccess.providerId
                    }`
                  : ""}
              </p>
            </div>
            <DownloadBtn onClick={handleDownload}>Download .wav</DownloadBtn>
          </div>

          <audio
            ref={audioRef}
            src={audioUrl}
            controls
            className="w-full"
            onLoadedMetadata={() => {
              applyPlaybackRateToAudioElement(
                audioRef.current,
                playbackRate,
                true
              );
            }}
            onError={() => {
              if (mountedRef.current) {
                setErrorDetail({
                  code: "GATEWAY_ERROR",
                  message:
                    "Browser audio playback was blocked or could not preview the WAV stream (this can occur if Content-Security-Policy restricts blob: media URLs). You can still download the .wav file above.",
                  retryable: false,
                });
              }
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D6CCB5]/80 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-[#4A4740]">
                Playback speed (client preview only):
              </span>
              {PLAYBACK_RATES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  aria-pressed={playbackRate === rate}
                  onClick={() => setPlaybackRate(rate)}
                  className={`cursor-pointer rounded-full border px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                    playbackRate === rate
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FFFFFF] text-[#000000] hover:border-[#7895B2]"
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[#4A4740]">
              {lastSuccess.aiGeneratedDisclosure}
            </span>
          </div>
        </div>
      )}

      {/* 7. Release Stage & Third-Party Dataset Attribution */}
      <aside
        aria-label="Voiceover release stage and third-party attribution"
        className="grid gap-1.5 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 text-xs leading-relaxed text-[#4A4740]"
      >
        <p className="font-semibold text-[#000000]">
          INTERNAL / STAGING ONLY — Pending final legal approval
        </p>
        <p>
          Manual human listening QA for voice quality and clarity is recorded for{" "}
          <strong>Mason</strong>, <strong>Grant</strong>, and <strong>Natalie</strong>; upstream
          MODEL_CARD metadata still marks explicit speaker gender as{" "}
          <span className="font-mono text-[#000000]">Awaiting human confirmation</span>.
        </p>
        <p>
          <strong>Natalie (en_US-kathleen-medium) Third-Party Attribution:</strong> Derived from
          the{" "}
          <a
            href="https://www.openslr.org/109/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#537190] underline hover:text-[#000000]"
          >
            Hi-Fi Multi-Speaker English TTS Dataset (Reader 92 — Cori Samuel)
          </a>
          , NVIDIA Corporation (
          <span className="font-mono text-[11px]">https://www.openslr.org/109/</span>). Citation:
          Evelina Bakhturina, Vitaly Lavrukhin, Boris Ginsburg, and Yang Zhang,{" "}
          <em>&ldquo;Hi-Fi Multi-Speaker English TTS Dataset&rdquo;</em>, Interspeech 2021 (
          <a
            href="https://arxiv.org/abs/2104.01497"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#537190] underline hover:text-[#000000]"
          >
            https://arxiv.org/abs/2104.01497
          </a>
          ). License:{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#537190] underline hover:text-[#000000]"
          >
            Creative Commons Attribution 4.0 International (CC BY 4.0)
          </a>
          .
        </p>
      </aside>
    </Panel>
  );
}
