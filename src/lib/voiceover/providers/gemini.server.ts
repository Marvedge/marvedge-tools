import "server-only";

import {
  normalizeAudioToCanonicalPcm,
  parseGenericPcmWavBuffer,
} from "../audio-normalizer";
import {
  VOICEOVER_STUDIO_CONFIG,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_SAMPLE_RATE_HZ,
} from "../config";
import type {
  CanonicalVoiceId,
  VoiceoverGenerateReceipt,
} from "../types";
import type {
  GatewayAdapterExecutionResult,
  ValidatedVoiceoverRequest,
  VoiceoverGatewayAdapter,
} from "../gateway";
import {
  computeDeterministicChecksum,
  computeScriptMetrics,
  encodeBytesToBase64,
  stitchAudioChunksToWav,
  validateAndDecodeBase64Audio,
  wrapPcmInWavContainer,
} from "../utils";

export const GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
export const DEFAULT_GEMINI_TAKE_TIMEOUT_MS = 25_000;
export const DEFAULT_GEMINI_REQUEST_TIMEOUT_MS = 55_000;

export type GeminiPrebuiltVoiceName =
  | "Kore"
  | "Puck"
  | "Charon"
  | "Aoede"
  | "Fenrir"
  | "Leda";

export const GEMINI_VOICE_NAME_MAP: Record<
  CanonicalVoiceId | GeminiPrebuiltVoiceName,
  GeminiPrebuiltVoiceName
> = {
  Clara: "Kore",
  Mason: "Puck",
  Graham: "Charon",
  Hannah: "Aoede",
  Grant: "Fenrir",
  Natalie: "Leda",
  Kore: "Kore",
  Puck: "Puck",
  Charon: "Charon",
  Aoede: "Aoede",
  Fenrir: "Fenrir",
  Leda: "Leda",
};

export function resolveGeminiVoiceName(voiceId: string): GeminiPrebuiltVoiceName {
  const mapped =
    GEMINI_VOICE_NAME_MAP[
      voiceId as CanonicalVoiceId | GeminiPrebuiltVoiceName
    ];
  if (!mapped) {
    throw new Error(`Unsupported Gemini TTS voice ID: ${voiceId}`);
  }
  return mapped;
}

export function resolveGeminiTtsModel(): string {
  const raw = process.env["GEMINI_TTS_MODEL"]?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_GEMINI_TTS_MODEL;
}

export function resolveGeminiApiKey(): string | null {
  const primary = process.env["GEMINI_API_KEY"]?.trim();
  if (primary) return primary;
  const fallback = process.env["GOOGLE_GENERATIVE_AI_API_KEY"]?.trim();
  return fallback || null;
}

function parseGeminiAudioMimeType(mimeType: string):
  | { ok: true; isWav: true }
  | { ok: true; isWav: false; sampleRate: number; channels: number }
  | { ok: false; reason: string } {
  const lower = mimeType.toLowerCase().trim();
  if (!lower) {
    return { ok: false, reason: "Missing audio MIME type in Gemini response." };
  }
  if (
    lower.startsWith("audio/wav") ||
    lower.startsWith("audio/x-wav") ||
    lower.startsWith("audio/wave")
  ) {
    return { ok: true, isWav: true };
  }
  if (lower.startsWith("audio/l16") || lower.startsWith("audio/pcm")) {
    const rateMatch = lower.match(/(?:rate|samplerate)=(\d+)/);
    if (!rateMatch) {
      return {
        ok: false,
        reason: `Raw PCM MIME type "${mimeType}" is missing explicit sample rate metadata (rate=...).`,
      };
    }
    const sampleRate = Number.parseInt(rateMatch[1]!, 10);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      return {
        ok: false,
        reason: `Invalid sample rate in Gemini PCM MIME type "${mimeType}".`,
      };
    }
    const chanMatch = lower.match(/channels=(\d+)/);
    const channels = chanMatch ? Number.parseInt(chanMatch[1]!, 10) : WAV_CHANNELS;
    if (!Number.isFinite(channels) || channels <= 0) {
      return {
        ok: false,
        reason: `Invalid channel count in Gemini PCM MIME type "${mimeType}".`,
      };
    }
    return { ok: true, isWav: false, sampleRate, channels };
  }
  return {
    ok: false,
    reason: `Unsupported Gemini audio MIME type "${mimeType}".`,
  };
}

export class GeminiVoiceoverGatewayAdapter implements VoiceoverGatewayAdapter {
  public readonly adapterId = "marvedge-gemini-tts";
  public readonly providerId = "gemini" as const;

  private readonly apiKeyOverride?: string;
  private readonly modelOverride?: string;
  private readonly takeTimeoutMs: number;
  private readonly requestTimeoutMs: number;

  constructor(options?: {
    apiKey?: string;
    model?: string;
    takeTimeoutMs?: number;
    requestTimeoutMs?: number;
  }) {
    this.apiKeyOverride = options?.apiKey;
    this.modelOverride = options?.model;
    this.takeTimeoutMs =
      options?.takeTimeoutMs ?? DEFAULT_GEMINI_TAKE_TIMEOUT_MS;
    this.requestTimeoutMs =
      options?.requestTimeoutMs ?? DEFAULT_GEMINI_REQUEST_TIMEOUT_MS;
  }

  async execute(
    validatedRequest: ValidatedVoiceoverRequest,
    options?: { signal?: AbortSignal }
  ): Promise<GatewayAdapterExecutionResult> {
    const apiKey = this.apiKeyOverride ?? resolveGeminiApiKey();
    if (!apiKey) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          error: {
            code: "PROVIDER_UNAVAILABLE",
            message:
              "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your environment before using Gemini speech generation.",
            retryable: false,
          },
        },
      };
    }

    const model = this.modelOverride ?? resolveGeminiTtsModel();
    const geminiVoiceName = resolveGeminiVoiceName(validatedRequest.voice.id);
    const totalTakes = validatedRequest.takes.length;
    const takeWavChunks: Array<{ bytes: Uint8Array; mimeType: string }> = [];
    let observedSourceSampleRate: number = WAV_SAMPLE_RATE_HZ;
    const requestDeadline = Date.now() + this.requestTimeoutMs;

    for (const take of validatedRequest.takes) {
      if (options?.signal?.aborted) {
        return {
          httpStatus: 499,
          body: {
            ok: false,
            error: {
              code: "GATEWAY_TIMEOUT",
              message: "Voiceover generation was cancelled.",
              retryable: true,
            },
          },
        };
      }

      const remainingMs = requestDeadline - Date.now();
      if (remainingMs <= 0) {
        return {
          httpStatus: 504,
          body: {
            ok: false,
            error: {
              code: "GATEWAY_TIMEOUT",
              message:
                "Gemini speech generation exceeded the server request deadline.",
              retryable: true,
            },
          },
        };
      }

      const timeoutMs = Math.min(this.takeTimeoutMs, remainingMs);
      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      options?.signal?.addEventListener("abort", onParentAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const endpoint = `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`;
        const instructedText = `${validatedRequest.tone.deliveryInstruction}: ${take.text}`;

        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: instructedText }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: geminiVoiceName,
                  },
                },
              },
            },
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            return {
              httpStatus: 502,
              body: {
                ok: false,
                error: {
                  code: "GATEWAY_ERROR",
                  message:
                    "Gemini API key is invalid or lacks permission for speech generation.",
                  retryable: false,
                },
              },
            };
          }
          if (response.status === 429) {
            const retryAfterRaw = response.headers.get("retry-after");
            const retryAfter = retryAfterRaw
              ? Number.parseInt(retryAfterRaw, 10)
              : undefined;
            return {
              httpStatus: 429,
              body: {
                ok: false,
                error: {
                  code: "RATE_LIMITED",
                  message:
                    "Gemini speech API rate limit reached. Please retry shortly.",
                  retryable: true,
                  ...(retryAfter && Number.isFinite(retryAfter)
                    ? { retryAfterSeconds: retryAfter }
                    : {}),
                },
              },
            };
          }
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message: `Gemini speech API returned HTTP ${response.status}.`,
                retryable: response.status >= 500,
              },
            },
          };
        }

        let json: {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                inlineData?: { mimeType?: string; data?: string };
              }>;
            };
          }>;
        };
        try {
          json = (await response.json()) as typeof json;
        } catch {
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message: "Gemini speech API returned malformed JSON.",
                retryable: true,
              },
            },
          };
        }

        const parts = json.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find(
          (p) =>
            typeof p?.inlineData?.data === "string" &&
            p.inlineData.data.trim().length > 0
        );
        const inlineData = audioPart?.inlineData;
        if (!inlineData?.data || !inlineData.mimeType) {
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message:
                  "Gemini speech API returned no valid audio part with MIME type.",
                retryable: true,
              },
            },
          };
        }

        const mimeParsed = parseGeminiAudioMimeType(inlineData.mimeType);
        if (!mimeParsed.ok) {
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message: mimeParsed.reason,
                retryable: true,
              },
            },
          };
        }

        const decoded = validateAndDecodeBase64Audio(inlineData.data);
        if (!decoded.ok) {
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message: `Gemini returned invalid base64 audio: ${decoded.reason}`,
                retryable: true,
              },
            },
          };
        }

        let sourceSampleRate: number;
        let sourceChannels: number;
        if (mimeParsed.isWav) {
          const wavMeta = parseGenericPcmWavBuffer(decoded.bytes);
          if (!wavMeta.ok) {
            return {
              httpStatus: 502,
              body: {
                ok: false,
                error: {
                  code: "GATEWAY_ERROR",
                  message: `Gemini returned malformed WAV audio: ${wavMeta.reason}`,
                  retryable: true,
                },
              },
            };
          }
          sourceSampleRate = wavMeta.wav.sampleRate;
          sourceChannels = wavMeta.wav.channels;
        } else {
          if (
            decoded.bytes.byteLength === 0 ||
            decoded.bytes.byteLength % 2 !== 0
          ) {
            return {
              httpStatus: 502,
              body: {
                ok: false,
                error: {
                  code: "GATEWAY_ERROR",
                  message:
                    "Gemini returned empty or truncated 16-bit PCM audio.",
                  retryable: true,
                },
              },
            };
          }
          sourceSampleRate = mimeParsed.sampleRate;
          sourceChannels = mimeParsed.channels;
        }
        observedSourceSampleRate = sourceSampleRate;

        const normalized = normalizeAudioToCanonicalPcm({
          bytes: decoded.bytes,
          mimeType: inlineData.mimeType,
          sampleRate: sourceSampleRate,
          channels: sourceChannels,
          bitDepth: WAV_BIT_DEPTH,
        });
        if (!normalized.ok) {
          return {
            httpStatus: 502,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_ERROR",
                message: `Failed to normalize Gemini audio: ${normalized.reason}`,
                retryable: true,
              },
            },
          };
        }

        const canonicalTakeWav = wrapPcmInWavContainer(normalized.pcmData);
        takeWavChunks.push({ bytes: canonicalTakeWav, mimeType: "audio/wav" });
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return {
            httpStatus: 504,
            body: {
              ok: false,
              error: {
                code: "GATEWAY_TIMEOUT",
                message: `Gemini speech synthesis timed out on take ${take.takeIndex + 1} of ${totalTakes}.`,
                retryable: true,
              },
            },
          };
        }
        return {
          httpStatus: 502,
          body: {
            ok: false,
            error: {
              code: "GATEWAY_ERROR",
              message:
                "Unable to reach Gemini speech API. Please retry.",
              retryable: true,
            },
          },
        };
      } finally {
        clearTimeout(timer);
        options?.signal?.removeEventListener("abort", onParentAbort);
      }
    }

    const stitched = stitchAudioChunksToWav(takeWavChunks);
    if (!stitched.ok) {
      return {
        httpStatus: 502,
        body: {
          ok: false,
          error: {
            code: "GATEWAY_ERROR",
            message: stitched.reason,
            retryable: true,
          },
        },
      };
    }
    const finalBase64Wav = encodeBytesToBase64(stitched.wavBytes);
    const scriptMetrics = computeScriptMetrics(validatedRequest.script);
    const scriptChecksum = computeDeterministicChecksum(
      `${geminiVoiceName}::${validatedRequest.tone.id}::${validatedRequest.script.trim()}`
    );
    const bytesPerSecond =
      WAV_SAMPLE_RATE_HZ * WAV_CHANNELS * (WAV_BIT_DEPTH / 8);

    const receipt: VoiceoverGenerateReceipt = {
      requestId: `gemini-req-${scriptChecksum.replace("fnv1a-", "")}-${scriptMetrics.characterCount}`,
      processedAtIso: new Date().toISOString(),
      gatewayMode: "provider_gateway",
      implementationStatus: "Provider-integrated",
      providerId: "gemini",
      providerModelId: model,
      sourceSampleRate: observedSourceSampleRate,
      providerStatus: "gemini_provider_active",
      isMockResponse: false,
      synthesisPerformed: true,
      aiGeneratedDisclosure:
        VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
      audioUrl: null,
      audioMimeType: "audio/wav",
      sampleRate: WAV_SAMPLE_RATE_HZ,
      channels: WAV_CHANNELS,
      bitDepth: WAV_BIT_DEPTH,
      pcmByteLength: stitched.pcmByteLength,
      wavByteLength: stitched.wavBytes.byteLength,
      durationSeconds: stitched.durationSeconds,
      takeCount: totalTakes,
      takes: validatedRequest.takes.map((take, idx) => {
        const pcmByteLength = stitched.takePcmByteLengths[idx] ?? 0;
        return {
          takeIndex: take.takeIndex,
          characterCount: take.characterCount,
          pcmByteLength,
          durationSeconds: Number((pcmByteLength / bytesPerSecond).toFixed(2)),
        };
      }),
      scriptChecksum,
      scriptMetrics,
      appliedParameters: {
        voiceId: validatedRequest.voice.id,
        voiceName: validatedRequest.voice.name,
        canonicalProviderVoiceId: validatedRequest.voice.canonicalProviderVoiceId,
        localeCode: validatedRequest.localeCode,
        isMockContractProfile: false,
        tone: validatedRequest.tone.id,
        toneId: validatedRequest.tone.id,
        deliveryInstruction: validatedRequest.tone.deliveryInstruction,
        synthesisSpeed: null,
        outputFormat: "wav",
      },
      notice: `Synthesized ${totalTakes} ${totalTakes === 1 ? "take" : "takes"} via Gemini TTS (${model}, voice ${geminiVoiceName}) and normalized to 24,000 Hz 16-bit mono WAV.`,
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
        providerId: "gemini",
        isMockResponse: false,
        implementationStatus: "Provider-integrated",
        aiGeneratedDisclosure:
          VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
        receipt,
      },
    };
  }
}
