import "server-only";

import {
  DEFAULT_VOICEOVER_PROVIDER,
  MAX_GENERATED_AUDIO_BYTES,
  VOICEOVER_STUDIO_CONFIG,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_SAMPLE_RATE_HZ,
} from "./config";
import type {
  GatewayImplementationStatus,
  GatewaySimulationMode,
  ScriptTakeChunk,
  TonePresetOption,
  VoiceoverGenerateErrorDetail,
  VoiceoverGenerateReceipt,
  VoiceoverGenerateResponse,
  VoiceoverProviderId,
  VoiceoverStudioConfig,
  VoiceProfile,
} from "./types";
import {
  buildClientGeneratePayload,
  computeDeterministicChecksum,
  computeScriptMetrics,
  countScriptCharacters,
  encodeBytesToBase64,
  inspectPlainTextScript,
  splitScriptIntoTakes,
  stitchAudioChunksToWav,
  synthesizeDeterministicMockPcmTake,
  validateAndDecodeBase64Audio,
  wrapPcmInWavContainer,
} from "./utils";

export { buildClientGeneratePayload };

export const MAX_VOICEOVER_REQUEST_BODY_BYTES = 65_536; // 64 KB raw HTTP body safety limit

export interface ValidatedVoiceoverRequest {
  text: string;
  script: string;
  takes: ScriptTakeChunk[];
  voice: VoiceProfile;
  tone: TonePresetOption;
  localeCode: string;
  accent: string | null;
  synthesisSpeed: number | null;
  outputFormat: "wav";
  simulationMode: GatewaySimulationMode;
}

export type ValidationResult =
  | {
      ok: true;
      data: ValidatedVoiceoverRequest;
    }
  | {
      ok: false;
      httpStatus: number;
      error: VoiceoverGenerateErrorDetail;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getAvailableGatewayVoices(
  config: VoiceoverStudioConfig = VOICEOVER_STUDIO_CONFIG
): VoiceProfile[] {
  if (
    config.voiceCatalogue.isConfigured &&
    config.voiceCatalogue.voices.length > 0
  ) {
    return config.voiceCatalogue.voices;
  }
  return config.voiceCatalogue.mockGatewayVoices;
}

/**
 * Checks whether a server-side Gemini API key is configured in the environment.
 * Note: Only checks server-side variables (`GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY`).
 * Client-side `NEXT_PUBLIC_*` keys are never used or accepted.
 */
export function getServerGeminiCredentialsStatus(): {
  hasServerApiKey: boolean;
  implementationStatus: GatewayImplementationStatus;
} {
  const rawKey =
    (typeof process !== "undefined" &&
      (process.env["GEMINI_API_KEY"] ||
        process.env["GOOGLE_GENERATIVE_AI_API_KEY"])) ||
    "";
  const hasServerApiKey = rawKey.trim().length > 0;
  return {
    hasServerApiKey,
    implementationStatus: "Mock implementation",
  };
}

export function validateVoiceoverGeneratePayload(
  payload: unknown,
  config: VoiceoverStudioConfig = VOICEOVER_STUDIO_CONFIG
): ValidationResult {
  if (!isRecord(payload)) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "INVALID_REQUEST",
        message: "Request body must be a JSON object.",
        retryable: false,
      },
    };
  }

  // Support both proposed contract `{ text, voiceId, tone }` and `{ script, voiceId, toneId }`
  const rawTextCandidate =
    payload.text !== undefined ? payload.text : payload.script;

  if (typeof rawTextCandidate !== "string") {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "EMPTY_SCRIPT",
        message: "A plain-text narration script (text) is required.",
        field: "text",
        retryable: false,
      },
    };
  }

  if (rawTextCandidate.length > config.scriptEditor.serverPayloadSafetyLimit) {
    return {
      ok: false,
      httpStatus: 413,
      error: {
        code: "PAYLOAD_SAFETY_LIMIT_EXCEEDED",
        message: `Script length (${rawTextCandidate.length.toLocaleString()} characters) exceeds the server payload safety boundary of ${config.scriptEditor.serverPayloadSafetyLimit.toLocaleString()} characters.`,
        field: "text",
        retryable: false,
      },
    };
  }

  const trimmedText = rawTextCandidate.trim();
  if (
    trimmedText.length === 0 ||
    trimmedText.length < config.scriptEditor.minCharacterLength
  ) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "EMPTY_SCRIPT",
        message:
          "Narration script cannot be empty or whitespace-only. Enter at least one character.",
        field: "text",
        retryable: false,
      },
    };
  }

  // Reject SSML or HTML markup cleanly (Plain text only; no SSML support)
  const plainTextInspection = inspectPlainTextScript(rawTextCandidate);
  if (plainTextInspection.hasSsml) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "SSML_INPUT_REJECTED",
        message:
          "SSML markup tags are not supported. Provide plain text narration only.",
        field: "text",
        retryable: false,
      },
    };
  }

  if (plainTextInspection.hasHtml) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "HTML_INPUT_REJECTED",
        message:
          "HTML tags are not permitted in the narration script. Provide plain text only.",
        field: "text",
        retryable: false,
      },
    };
  }

  const scriptCharacterCount = countScriptCharacters(rawTextCandidate);
  if (
    config.scriptEditor.maxCharacterLimit !== null &&
    scriptCharacterCount > config.scriptEditor.maxCharacterLimit
  ) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "SCRIPT_TOO_LONG",
        message: `Script length (${scriptCharacterCount.toLocaleString()} characters) exceeds the maximum limit of ${config.scriptEditor.maxCharacterLimit.toLocaleString()} characters.`,
        field: "text",
        retryable: false,
      },
    };
  }

  // Split into ~500-character takes along word boundaries
  let takes: ScriptTakeChunk[];
  try {
    takes = splitScriptIntoTakes(
      rawTextCandidate,
      config.scriptEditor.takeTargetCharacterLength
    );
  } catch (chunkErr) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "INVALID_REQUEST",
        message:
          chunkErr instanceof Error
            ? chunkErr.message
            : "Unable to split script into word-boundary takes.",
        field: "text",
        retryable: false,
      },
    };
  }

  if (takes.length === 0) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "EMPTY_SCRIPT",
        message: "Narration script produced zero synthesis takes.",
        field: "text",
        retryable: false,
      },
    };
  }

  // Validate voiceId against the 6 verified Marvedge voice IDs
  const rawVoiceId = payload.voiceId;
  if (typeof rawVoiceId !== "string" || rawVoiceId.trim().length === 0) {
    return {
      ok: false,
      httpStatus: 400,
      error: {
        code: "MISSING_VOICE_ID",
        message: "A valid voice profile identifier (voiceId) is required.",
        field: "voiceId",
        retryable: false,
      },
    };
  }

  const availableVoices = getAvailableGatewayVoices(config);
  const matchedVoice = availableVoices.find(
    (voice) =>
      voice.id === rawVoiceId.trim() ||
      voice.canonicalProviderVoiceId === rawVoiceId.trim()
  );

  if (!matchedVoice) {
    return {
      ok: false,
      httpStatus: 422,
      error: {
        code: "UNSUPPORTED_VOICE",
        message: `Voice "${rawVoiceId}" is not in the supported voice catalogue (${availableVoices
          .map((v) => v.id)
          .join(", ")}).`,
        field: "voiceId",
        retryable: false,
      },
    };
  }

  // Reject localeCode / accent overrides (English-first MVP, no accent filters)
  if (
    payload.localeCode !== undefined &&
    payload.localeCode !== null &&
    payload.localeCode !== ""
  ) {
    if (typeof payload.localeCode !== "string") {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: "Locale code parameter must be a string when provided.",
          field: "localeCode",
          retryable: false,
        },
      };
    }

    if (!config.languageAccent.isConfigured) {
      return {
        ok: false,
        httpStatus: 422,
        error: {
          code: "UNSUPPORTED_ACCENT",
          message:
            "Locale and regional accent filters are not supported in the English-first MVP.",
          field: "localeCode",
          retryable: false,
        },
      };
    }
  }

  if (
    payload.accent !== undefined &&
    payload.accent !== null &&
    payload.accent !== ""
  ) {
    if (typeof payload.accent !== "string") {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: "Accent parameter must be a string when provided.",
          field: "accent",
          retryable: false,
        },
      };
    }

    return {
      ok: false,
      httpStatus: 422,
      error: {
        code: "UNSUPPORTED_ACCENT",
        message:
          "Regional accent filters are not supported in the English-first MVP.",
        field: "accent",
        retryable: false,
      },
    };
  }

  // Validate tone (`tone` or `toneId`) against the 4 canonical tones: Natural, Energetic, Calm, Dramatic
  const rawToneCandidate =
    payload.tone !== undefined ? payload.tone : payload.toneId;

  let matchedTone: TonePresetOption | undefined =
    config.tonePresets.presets.find(
      (preset) => preset.id === config.tonePresets.defaultToneId
    ) ?? config.tonePresets.presets[0];

  if (
    rawToneCandidate !== undefined &&
    rawToneCandidate !== null &&
    rawToneCandidate !== ""
  ) {
    if (typeof rawToneCandidate !== "string") {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: "Tone parameter must be a string when provided.",
          field: "tone",
          retryable: false,
        },
      };
    }

    if (
      !config.tonePresets.isConfigured ||
      !config.tonePresets.supportsSynthesisInjection
    ) {
      return {
        ok: false,
        httpStatus: 422,
        error: {
          code: "UNSUPPORTED_TONE",
          message: "Tone presets are not enabled in the current configuration.",
          field: "tone",
          retryable: false,
        },
      };
    }

    const normalizedTone = rawToneCandidate.trim().toLowerCase();
    matchedTone = config.tonePresets.presets.find(
      (preset) =>
        (preset.id.toLowerCase() === normalizedTone ||
          preset.label.toLowerCase() === normalizedTone) &&
        preset.mapsToProviderParameter
    );

    if (!matchedTone) {
      return {
        ok: false,
        httpStatus: 422,
        error: {
          code: "UNSUPPORTED_TONE",
          message: `Tone "${rawToneCandidate}" is not supported. Supported tones: ${config.tonePresets.presets
            .map((p) => p.id)
            .join(", ")}.`,
          field: "tone",
          retryable: false,
        },
      };
    }
  }

  if (!matchedTone) {
    return {
      ok: false,
      httpStatus: 422,
      error: {
        code: "UNSUPPORTED_TONE",
        message: "No valid tone preset could be resolved.",
        field: "tone",
        retryable: false,
      },
    };
  }

  // Reject synthesisSpeed: Playback speed is a client-side playback control ONLY
  if (
    payload.synthesisSpeed !== undefined &&
    payload.synthesisSpeed !== null
  ) {
    if (
      typeof payload.synthesisSpeed !== "number" ||
      !Number.isFinite(payload.synthesisSpeed)
    ) {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: "Synthesis speed must be a finite number when provided.",
          field: "synthesisSpeed",
          retryable: false,
        },
      };
    }

    return {
      ok: false,
      httpStatus: 422,
      error: {
        code: "UNSUPPORTED_SYNTHESIS_SPEED",
        message:
          "Playback speed is a client-side audio player control only and cannot be sent as a synthesis parameter.",
        field: "synthesisSpeed",
        retryable: false,
      },
    };
  }

  // Validate outputFormat: WAV only for MVP (reject mp3 or other formats)
  if (
    payload.outputFormat !== undefined &&
    payload.outputFormat !== null &&
    payload.outputFormat !== ""
  ) {
    if (typeof payload.outputFormat !== "string") {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: "Output format must be a string when provided.",
          field: "outputFormat",
          retryable: false,
        },
      };
    }

    const normalizedFormat = payload.outputFormat.trim().toLowerCase();
    if (normalizedFormat !== "wav") {
      return {
        ok: false,
        httpStatus: 422,
        error: {
          code: "UNSUPPORTED_OUTPUT_FORMAT",
          message: `Output format "${payload.outputFormat}" is not supported. WAV (24,000 Hz 16-bit mono PCM) is the only supported format for the MVP.`,
          field: "outputFormat",
          retryable: false,
        },
      };
    }
  }

  const rawSimulationMode = payload.simulationMode;
  let simulationMode: GatewaySimulationMode = "success";
  if (rawSimulationMode !== undefined && rawSimulationMode !== null) {
    const allowedModes: GatewaySimulationMode[] = [
      "success",
      "gateway_error",
      "timeout",
      "rate_limit",
      "malformed_response",
      "oversized_response",
      "partial_take_failure",
    ];
    if (
      typeof rawSimulationMode !== "string" ||
      !allowedModes.includes(rawSimulationMode as GatewaySimulationMode)
    ) {
      return {
        ok: false,
        httpStatus: 400,
        error: {
          code: "INVALID_REQUEST",
          message: `simulationMode must be one of: ${allowedModes
            .map((m) => `"${m}"`)
            .join(", ")}.`,
          field: "simulationMode",
          retryable: false,
        },
      };
    }
    simulationMode = rawSimulationMode as GatewaySimulationMode;
  }

  return {
    ok: true,
    data: {
      text: rawTextCandidate,
      script: rawTextCandidate,
      takes,
      voice: matchedVoice,
      tone: matchedTone,
      localeCode: matchedVoice.localeCode,
      accent: null,
      synthesisSpeed: null,
      outputFormat: "wav",
      simulationMode,
    },
  };
}

export interface ProviderChunkPayload {
  audio: unknown;
  mimeType?: unknown;
  sampleRate?: unknown;
  channels?: unknown;
  bitDepth?: unknown;
}

export type ProviderTakeSynthesisResult =
  | {
      ok: true;
      chunk: ProviderChunkPayload;
    }
  | {
      ok: false;
      httpStatus: number;
      error: VoiceoverGenerateErrorDetail;
    };

export interface GatewayAdapterExecutionResult {
  httpStatus: number;
  body: VoiceoverGenerateResponse;
}

export interface VoiceoverGatewayAdapter {
  readonly adapterId: string;
  readonly providerId?: VoiceoverProviderId;
  execute(
    validatedRequest: ValidatedVoiceoverRequest,
    execOptions?: { signal?: AbortSignal }
  ): Promise<GatewayAdapterExecutionResult>;
}

/**
 * Validates a raw provider response chunk (`{ audio: string; mimeType: string; sampleRate: number }`)
 * before decoding and stitching.
 */
export function validateProviderTakeResponse(
  rawResponse: unknown,
  takeIndex: number,
  totalTakes: number,
  maxAudioBytes: number = MAX_GENERATED_AUDIO_BYTES
):
  | {
      ok: true;
      decodedBytes: Uint8Array;
      mimeType: string;
      sampleRate: number;
      channels?: number;
      bitDepth?: number;
    }
  | {
      ok: false;
      httpStatus: number;
      error: VoiceoverGenerateErrorDetail;
    } {
  if (!isRecord(rawResponse)) {
    return {
      ok: false,
      httpStatus: 502,
      error: {
        code: "MALFORMED_PROVIDER_RESPONSE",
        message: `Provider returned a non-object payload for take ${takeIndex + 1} of ${totalTakes}.`,
        retryable: true,
        failedTakeIndex: takeIndex,
        totalTakes,
      },
    };
  }

  if (
    typeof rawResponse.mimeType !== "string" ||
    rawResponse.mimeType.trim().length === 0
  ) {
    return {
      ok: false,
      httpStatus: 502,
      error: {
        code: "MALFORMED_PROVIDER_RESPONSE",
        message: `Provider response for take ${takeIndex + 1} is missing a valid mimeType string.`,
        retryable: true,
        failedTakeIndex: takeIndex,
        totalTakes,
      },
    };
  }

  if (
    typeof rawResponse.sampleRate !== "number" ||
    !Number.isFinite(rawResponse.sampleRate)
  ) {
    return {
      ok: false,
      httpStatus: 502,
      error: {
        code: "MALFORMED_PROVIDER_RESPONSE",
        message: `Provider response for take ${takeIndex + 1} is missing a valid numeric sampleRate.`,
        retryable: true,
        failedTakeIndex: takeIndex,
        totalTakes,
      },
    };
  }

  if (rawResponse.sampleRate !== WAV_SAMPLE_RATE_HZ) {
    return {
      ok: false,
      httpStatus: 502,
      error: {
        code: "INVALID_AUDIO_FORMAT",
        message: `Provider returned unsupported sampleRate (${rawResponse.sampleRate} Hz) for take ${takeIndex + 1}; expected ${WAV_SAMPLE_RATE_HZ} Hz.`,
        retryable: false,
        failedTakeIndex: takeIndex,
        totalTakes,
      },
    };
  }

  const decoded = validateAndDecodeBase64Audio(
    rawResponse.audio,
    maxAudioBytes
  );
  if (!decoded.ok) {
    const isOversized = decoded.reason.includes("exceeds");
    return {
      ok: false,
      httpStatus: isOversized ? 413 : 502,
      error: {
        code: isOversized
          ? "AUDIO_SIZE_LIMIT_EXCEEDED"
          : "INVALID_BASE64_AUDIO",
        message: `Take ${takeIndex + 1} of ${totalTakes}: ${decoded.reason}`,
        retryable: false,
        failedTakeIndex: takeIndex,
        totalTakes,
      },
    };
  }

  return {
    ok: true,
    decodedBytes: decoded.bytes,
    mimeType: rawResponse.mimeType,
    sampleRate: rawResponse.sampleRate,
    channels:
      typeof rawResponse.channels === "number"
        ? rawResponse.channels
        : undefined,
    bitDepth:
      typeof rawResponse.bitDepth === "number"
        ? rawResponse.bitDepth
        : undefined,
  };
}

export class MockVoiceoverGatewayAdapter implements VoiceoverGatewayAdapter {
  public readonly adapterId = "marvedge-mock-ai-gateway-v2";
  public readonly providerId = "mock" as const;
  private readonly fixedTimestampIso?: string;
  private readonly maxGeneratedAudioBytes: number;
  private readonly customTakeSynthesizer?: (params: {
    take: ScriptTakeChunk;
    validatedRequest: ValidatedVoiceoverRequest;
  }) => Promise<ProviderTakeSynthesisResult>;

  constructor(options?: {
    fixedTimestampIso?: string;
    maxGeneratedAudioBytes?: number;
    customTakeSynthesizer?: (params: {
      take: ScriptTakeChunk;
      validatedRequest: ValidatedVoiceoverRequest;
    }) => Promise<ProviderTakeSynthesisResult>;
  }) {
    this.fixedTimestampIso = options?.fixedTimestampIso;
    this.maxGeneratedAudioBytes =
      options?.maxGeneratedAudioBytes ?? MAX_GENERATED_AUDIO_BYTES;
    this.customTakeSynthesizer = options?.customTakeSynthesizer;
  }

  private async synthesizeSingleTake(
    take: ScriptTakeChunk,
    validatedRequest: ValidatedVoiceoverRequest
  ): Promise<ProviderTakeSynthesisResult> {
    if (this.customTakeSynthesizer) {
      return this.customTakeSynthesizer({ take, validatedRequest });
    }

    const mode = validatedRequest.simulationMode;

    if (mode === "gateway_error") {
      return {
        ok: false,
        httpStatus: 502,
        error: {
          code: "GATEWAY_ERROR",
          message:
            "Upstream speech synthesis provider returned an error (HTTP 502). Please retry your request.",
          retryable: true,
          failedTakeIndex: take.takeIndex,
          totalTakes: take.totalTakes,
        },
      };
    }

    if (mode === "timeout") {
      return {
        ok: false,
        httpStatus: 504,
        error: {
          code: "GATEWAY_TIMEOUT",
          message:
            "Upstream speech synthesis provider timed out before completing audio generation (HTTP 504).",
          retryable: true,
          failedTakeIndex: take.takeIndex,
          totalTakes: take.totalTakes,
        },
      };
    }

    if (mode === "rate_limit") {
      return {
        ok: false,
        httpStatus: 429,
        error: {
          code: "RATE_LIMITED",
          message:
            "Speech synthesis rate limit reached (HTTP 429). Wait a moment before generating another take.",
          retryable: true,
          failedTakeIndex: take.takeIndex,
          totalTakes: take.totalTakes,
        },
      };
    }

    if (mode === "malformed_response") {
      return {
        ok: true,
        chunk: {
          audio: "!!!not_valid_base64_audio_payload!!!",
          mimeType: "audio/pcm",
          sampleRate: WAV_SAMPLE_RATE_HZ,
        },
      };
    }

    if (mode === "oversized_response") {
      // Simulate an oversized chunk exceeding the safety threshold
      const oversizedBytes = new Uint8Array(this.maxGeneratedAudioBytes + 2048);
      return {
        ok: true,
        chunk: {
          audio: encodeBytesToBase64(oversizedBytes),
          mimeType: "audio/pcm",
          sampleRate: WAV_SAMPLE_RATE_HZ,
        },
      };
    }

    if (mode === "partial_take_failure" && take.takeIndex > 0) {
      return {
        ok: false,
        httpStatus: 502,
        error: {
          code: "PARTIAL_TAKE_FAILURE",
          message: `Multi-take synthesis aborted: take ${take.takeIndex + 1} of ${take.totalTakes} failed on the upstream provider. Partial audio was discarded to avoid returning incomplete narration.`,
          retryable: true,
          failedTakeIndex: take.takeIndex,
          totalTakes: take.totalTakes,
        },
      };
    }

    // Generate deterministic 24,000 Hz 16-bit mono PCM audio for this take
    const rawPcm = synthesizeDeterministicMockPcmTake({
      text: `${validatedRequest.tone.deliveryInstruction}: ${take.text}`,
      voiceId: validatedRequest.voice.canonicalProviderVoiceId,
      tone: validatedRequest.tone.id,
      takeIndex: take.takeIndex,
    });

    // Wrap each take in its own valid WAV container so multi-take stitching
    // exercises and verifies WAV header validation & stripping on every chunk
    const takeWav = wrapPcmInWavContainer(rawPcm, {
      sampleRate: WAV_SAMPLE_RATE_HZ,
      channels: WAV_CHANNELS,
      bitDepth: WAV_BIT_DEPTH,
    });

    return {
      ok: true,
      chunk: {
        audio: encodeBytesToBase64(takeWav),
        mimeType: "audio/wav",
        sampleRate: WAV_SAMPLE_RATE_HZ,
      },
    };
  }

  async execute(
    validatedRequest: ValidatedVoiceoverRequest
  ): Promise<GatewayAdapterExecutionResult> {
    const validatedChunks: Array<{
      bytes: Uint8Array;
      mimeType: string;
      sampleRate: number;
      channels?: number;
      bitDepth?: number;
    }> = [];

    const totalTakes = validatedRequest.takes.length;

    for (let i = 0; i < totalTakes; i += 1) {
      const take = validatedRequest.takes[i]!;
      const takeResult = await this.synthesizeSingleTake(
        take,
        validatedRequest
      );

      if (!takeResult.ok) {
        // If a later take fails after earlier takes succeeded, never return incomplete audio
        const errorDetail: VoiceoverGenerateErrorDetail =
          i > 0 && takeResult.error.code !== "PARTIAL_TAKE_FAILURE"
            ? {
                code: "PARTIAL_TAKE_FAILURE",
                message: `Take ${i + 1} of ${totalTakes} failed (${takeResult.error.message}). Partial audio from earlier takes was discarded.`,
                retryable: takeResult.error.retryable,
                failedTakeIndex: i,
                totalTakes,
              }
            : takeResult.error;

        return {
          httpStatus: takeResult.httpStatus,
          body: {
            ok: false,
            error: errorDetail,
          },
        };
      }

      const chunkValidation = validateProviderTakeResponse(
        takeResult.chunk,
        i,
        totalTakes,
        this.maxGeneratedAudioBytes
      );

      if (!chunkValidation.ok) {
        return {
          httpStatus: chunkValidation.httpStatus,
          body: {
            ok: false,
            error: chunkValidation.error,
          },
        };
      }

      validatedChunks.push({
        bytes: chunkValidation.decodedBytes,
        mimeType: chunkValidation.mimeType,
        sampleRate: chunkValidation.sampleRate,
        channels: chunkValidation.channels,
        bitDepth: chunkValidation.bitDepth,
      });
    }

    const stitched = stitchAudioChunksToWav(
      validatedChunks,
      this.maxGeneratedAudioBytes
    );

    if (!stitched.ok) {
      const isOversized = stitched.reason.includes("exceeds");
      return {
        httpStatus: isOversized ? 413 : 502,
        body: {
          ok: false,
          error: {
            code: isOversized
              ? "AUDIO_SIZE_LIMIT_EXCEEDED"
              : "INVALID_AUDIO_FORMAT",
            message: stitched.reason,
            retryable: false,
            failedTakeIndex: stitched.failedTakeIndex,
            totalTakes,
          },
        },
      };
    }

    const finalBase64Wav = encodeBytesToBase64(stitched.wavBytes);
    const audioDataUrl = `data:audio/wav;base64,${finalBase64Wav}`;

    const scriptMetrics = computeScriptMetrics(validatedRequest.script);
    const scriptChecksum = computeDeterministicChecksum(
      `${validatedRequest.voice.canonicalProviderVoiceId}::${validatedRequest.tone.id}::${validatedRequest.script.trim()}`
    );
    const requestId = `mock-req-${scriptChecksum.replace("fnv1a-", "")}-${scriptMetrics.characterCount}`;

    const bytesPerSecond =
      WAV_SAMPLE_RATE_HZ * WAV_CHANNELS * (WAV_BIT_DEPTH / 8);

    const takesReceipt = validatedRequest.takes.map((take, idx) => {
      const pcmByteLength = stitched.takePcmByteLengths[idx] ?? 0;
      return {
        takeIndex: take.takeIndex,
        characterCount: take.characterCount,
        pcmByteLength,
        durationSeconds: Number((pcmByteLength / bytesPerSecond).toFixed(2)),
      };
    });

    const receipt: VoiceoverGenerateReceipt = {
      requestId,
      processedAtIso:
        this.fixedTimestampIso ?? "2026-11-30T00:00:00.000Z",
      gatewayMode: "mock_gateway",
      implementationStatus: "Mock implementation",
      providerStatus: "mock_adapter_active",
      isMockResponse: true,
      synthesisPerformed: true,
      aiGeneratedDisclosure:
        VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
      audioUrl: audioDataUrl,
      audioMimeType: "audio/wav",
      sampleRate: WAV_SAMPLE_RATE_HZ,
      channels: WAV_CHANNELS,
      bitDepth: WAV_BIT_DEPTH,
      pcmByteLength: stitched.pcmByteLength,
      wavByteLength: stitched.wavBytes.byteLength,
      durationSeconds: stitched.durationSeconds,
      takeCount: totalTakes,
      takes: takesReceipt,
      scriptChecksum,
      scriptMetrics,
      appliedParameters: {
        voiceId: validatedRequest.voice.id,
        voiceName: validatedRequest.voice.name,
        canonicalProviderVoiceId:
          validatedRequest.voice.canonicalProviderVoiceId,
        localeCode: validatedRequest.localeCode,
        isMockContractProfile: validatedRequest.voice.isMockContractProfile,
        tone: validatedRequest.tone.id,
        toneId: validatedRequest.tone.id,
        deliveryInstruction: validatedRequest.tone.deliveryInstruction,
        synthesisSpeed: null,
        outputFormat: "wav",
      },
      notice: `Mock implementation active: Synthesized and stitched ${totalTakes} ${
        totalTakes === 1 ? "take" : "takes"
      } into a verified 24,000 Hz, 16-bit, mono WAV container (${stitched.wavBytes.byteLength.toLocaleString()} bytes) using the agreed gateway contract.`,
    };

    return {
      httpStatus: 200,
      body: {
        ok: true,
        audio: finalBase64Wav,
        mimeType: "audio/wav",
        sampleRate: WAV_SAMPLE_RATE_HZ,
        channels: WAV_CHANNELS,
        bitDepth: WAV_BIT_DEPTH,
        takeCount: totalTakes,
        isMockResponse: true,
        implementationStatus: "Mock implementation",
        aiGeneratedDisclosure:
          VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
        receipt,
      },
    };
  }
}

export class PlannedProviderGatewayAdapter implements VoiceoverGatewayAdapter {
  public readonly adapterId: string;
  public readonly providerId: VoiceoverProviderId;

  constructor(providerId: "kokoro" | "gemini") {
    this.providerId = providerId;
    this.adapterId = `marvedge-${providerId}-tts-planned`;
  }

  async execute(): Promise<GatewayAdapterExecutionResult> {
    return {
      httpStatus: 503,
      body: {
        ok: false,
        error: {
          code: "PROVIDER_UNAVAILABLE",
          message: `TTS provider "${this.providerId}" is reserved in the provider abstraction but not yet enabled. Use VOICEOVER_PROVIDER=piper (default).`,
          retryable: false,
        },
      },
    };
  }
}

export function resolveConfiguredVoiceoverProviderId(): VoiceoverProviderId {
  const raw = process.env["VOICEOVER_PROVIDER"]?.trim().toLowerCase();
  if (raw === "mock" || raw === "piper" || raw === "kokoro" || raw === "gemini") {
    return raw;
  }
  return DEFAULT_VOICEOVER_PROVIDER;
}

export async function processVoiceoverGenerateRequest(
  rawPayload: unknown,
  options?: {
    config?: VoiceoverStudioConfig;
    adapter?: VoiceoverGatewayAdapter;
    signal?: AbortSignal;
  }
): Promise<GatewayAdapterExecutionResult> {
  const config = options?.config ?? VOICEOVER_STUDIO_CONFIG;
  const validation = validateVoiceoverGeneratePayload(rawPayload, config);

  if (validation.ok === false) {
    return {
      httpStatus: validation.httpStatus,
      body: {
        ok: false,
        error: validation.error,
      },
    };
  }

  const adapter = options?.adapter ?? (await resolveDefaultAdapter());
  try {
    return await adapter.execute(validation.data, { signal: options?.signal });
  } catch {
    // Never leak internal stack traces or secrets
    return {
      httpStatus: 502,
      body: {
        ok: false,
        error: {
          code: "GATEWAY_ERROR",
          message:
            "An unexpected error occurred while processing the speech generation request.",
          retryable: true,
        },
      },
    };
  }
}

async function resolveDefaultAdapter(): Promise<VoiceoverGatewayAdapter> {
  const providerId = resolveConfiguredVoiceoverProviderId();
  if (providerId === "mock") {
    return new MockVoiceoverGatewayAdapter();
  }
  if (providerId === "gemini") {
    const { GeminiVoiceoverGatewayAdapter } = await import(
      "./providers/gemini.server"
    );
    return new GeminiVoiceoverGatewayAdapter();
  }
  if (providerId === "kokoro") {
    return new PlannedProviderGatewayAdapter(providerId);
  }
  const { PiperVoiceoverGatewayAdapter } = await import(
    "./providers/piper.server"
  );
  return new PiperVoiceoverGatewayAdapter();
}
