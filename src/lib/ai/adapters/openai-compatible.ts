import "server-only";

import { AiGatewayError, sanitizeErrorMessage } from "../errors";
import type {
  AdapterSpeechRequest,
  AdapterSpeechResponse,
  AdapterTextRequest,
  AdapterTextResponse,
  AdapterTranscriptionRequest,
  AdapterTranscriptionResponse,
  AdapterVisionRequest,
  AdapterVisionResponse,
  AiProviderAdapter,
  TranscriptionSegment,
} from "../types";

export interface OpenAiCompatibleConfig {
  provider: "openai" | "lovable";
  apiKey: string;
  baseUrl: string;
  textModel: string;
  transcriptionModel: string;
  speechModel: string;
  fetchFn?: typeof fetch;
}

const OPENAI_VOICE_MAP: Record<string, string> = {
  kore: "nova",
  puck: "echo",
  charon: "onyx",
  fenrir: "onyx",
  aoede: "shimmer",
  zephyr: "alloy",
  alloy: "alloy",
  echo: "echo",
  fable: "fable",
  onyx: "onyx",
  nova: "nova",
  shimmer: "shimmer",
};

const LOVABLE_GEMINI_VOICE_MAP: Record<string, string> = {
  alloy: "Zephyr",
  echo: "Puck",
  fable: "Charon",
  onyx: "Fenrir",
  nova: "Kore",
  shimmer: "Aoede",
  kore: "Kore",
  puck: "Puck",
  charon: "Charon",
  fenrir: "Fenrir",
  aoede: "Aoede",
  zephyr: "Zephyr",
};

function mapVoiceForOpenAiCompatible(voice: string, provider: "openai" | "lovable"): string {
  const key = voice.trim().toLowerCase();
  if (provider === "lovable") {
    return LOVABLE_GEMINI_VOICE_MAP[key] || "Kore";
  }
  return OPENAI_VOICE_MAP[key] || "alloy";
}

function mapHttpError(res: Response, bodyText: string, provider: "openai" | "lovable"): AiGatewayError {
  let upstreamMsg = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string }; message?: string };
    upstreamMsg = parsed.error?.message || parsed.message || "";
  } catch {
    upstreamMsg = "";
  }

  if (res.status === 401 || res.status === 403) {
    return new AiGatewayError(
      "misconfigured",
      "AI provider authentication failed. Check server credentials.",
      { status: 503 },
    );
  }
  if (res.status === 402) {
    return new AiGatewayError(
      "budget_exceeded",
      "Upstream AI provider credits are exhausted.",
      { status: 429 },
    );
  }
  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get("retry-after") || "", 10);
    return new AiGatewayError(
      "rate_limited",
      "AI provider rate limit reached. Please wait a moment and try again.",
      {
        status: 429,
        retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30,
      },
    );
  }
  if (res.status === 413) {
    return new AiGatewayError("payload_too_large", "Request payload exceeds provider limits.", {
      status: 413,
    });
  }

  const safeMsg = upstreamMsg
    ? sanitizeErrorMessage(upstreamMsg)
    : `${provider === "lovable" ? "Lovable Gateway" : "OpenAI"} request failed (${res.status}).`;

  return new AiGatewayError("provider_error", safeMsg, { status: 502 });
}

function mapFetchException(err: unknown, signal: AbortSignal): AiGatewayError {
  if (err instanceof AiGatewayError) return err;
  if (signal.aborted || (err instanceof Error && err.name === "AbortError")) {
    return new AiGatewayError(
      "timeout",
      "The AI request timed out before completion. Please try again.",
      { status: 504, billedUncertain: true, cause: err },
    );
  }
  return new AiGatewayError(
    "provider_error",
    "Unable to reach the AI provider service.",
    { status: 502, billedUncertain: false, cause: err },
  );
}

export function createOpenAiCompatibleAdapter(
  cfg: OpenAiCompatibleConfig,
): AiProviderAdapter {
  const fetchFn = cfg.fetchFn ?? fetch;

  const baseHeaders = (): Record<string, string> => {
    const h: Record<string, string> = {
      Authorization: `Bearer ${cfg.apiKey}`,
    };
    if (cfg.provider === "lovable") {
      h["Lovable-API-Key"] = cfg.apiKey;
      h["X-Lovable-AIG-SDK"] = "marvedge-gateway";
    }
    return h;
  };

  return {
    provider: cfg.provider,
    supports(): boolean {
      return true;
    },

    async generateText(
      req: AdapterTextRequest,
      signal: AbortSignal,
    ): Promise<AdapterTextResponse> {
      let res: Response;
      try {
        res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            ...baseHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: cfg.textModel,
            messages: [
              { role: "system", content: req.systemPrompt },
              { role: "user", content: req.userPrompt },
            ],
            temperature: req.temperature ?? 0.7,
            max_tokens: req.maxTokens ?? 2000,
          }),
          signal,
        });
      } catch (err) {
        throw mapFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapHttpError(res, errBody, cfg.provider);
      }

      let json: {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "AI provider returned a malformed JSON response.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.choices?.[0]?.message?.content?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "AI provider returned an empty response.", {
          status: 502,
          billedUncertain: true,
        });
      }

      const hasReportedUsage =
        typeof json.usage?.prompt_tokens === "number" &&
        typeof json.usage?.completion_tokens === "number";

      return {
        text,
        model: json.model || cfg.textModel,
        usage: hasReportedUsage
          ? {
              inputTokens: json.usage!.prompt_tokens,
              outputTokens: json.usage!.completion_tokens,
              totalTokens:
                json.usage!.total_tokens ??
                (json.usage!.prompt_tokens! + json.usage!.completion_tokens!),
              usageSource: "provider_reported",
            }
          : {
              inputTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
              outputTokens: Math.ceil(text.length / 4),
              usageSource: "estimated",
            },
      };
    },

    async transcribeAudio(
      req: AdapterTranscriptionRequest,
      signal: AbortSignal,
    ): Promise<AdapterTranscriptionResponse> {
      const form = new FormData();
      form.append("model", cfg.transcriptionModel);
      const copy = new Uint8Array(req.audioBytes.byteLength);
      copy.set(req.audioBytes);
      form.append(
        "file",
        new Blob([copy], { type: req.mimeType }),
        req.filename,
      );
      if (cfg.provider === "openai") {
        form.append("response_format", "verbose_json");
      }

      let res: Response;
      try {
        res = await fetchFn(`${cfg.baseUrl}/audio/transcriptions`, {
          method: "POST",
          headers: baseHeaders(),
          body: form,
          signal,
        });
      } catch (err) {
        throw mapFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapHttpError(res, errBody, cfg.provider);
      }

      let json: {
        text?: string;
        duration?: number;
        segments?: Array<{
          start?: number;
          end?: number;
          text?: string;
          speaker?: string;
        }>;
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "Transcription provider returned a malformed response.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.text?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "No speech was detected in that file.", {
          status: 400,
          billedUncertain: true,
        });
      }

      const segments: TranscriptionSegment[] = Array.isArray(json.segments)
        ? json.segments
            .filter(
              (s): s is { start: number; end: number; text: string; speaker?: string } =>
                Boolean(s) &&
                typeof s.text === "string" &&
                s.text.trim().length > 0 &&
                typeof s.start === "number" &&
                Number.isFinite(s.start) &&
                typeof s.end === "number" &&
                Number.isFinite(s.end) &&
                s.end > Math.max(0, s.start),
            )
            .map((s) => ({
              start: Math.max(0, s.start),
              end: s.end,
              text: s.text.trim(),
              ...(typeof s.speaker === "string" && s.speaker.trim()
                ? { speaker: s.speaker.trim() }
                : {}),
            }))
        : [];

      const reportedDuration =
        typeof json.duration === "number" && json.duration > 0 ? json.duration : undefined;

      return {
        text,
        model: cfg.transcriptionModel,
        timingSource: segments.length > 0 ? "provider" : "estimated",
        ...(segments.length > 0 ? { segments } : {}),
        usage: reportedDuration !== undefined
          ? {
              audioSeconds: reportedDuration,
              usageSource: "provider_reported",
            }
          : {
              audioSeconds: Math.max(1, Math.round(req.audioBytes.byteLength / 16_000)),
              usageSource: "estimated",
            },
      };
    },

    async generateSpeech(
      req: AdapterSpeechRequest,
      signal: AbortSignal,
    ): Promise<AdapterSpeechResponse> {
      let res: Response;

      if (cfg.provider === "lovable") {
        try {
          res = await fetchFn(`${cfg.baseUrl}/audio/speech`, {
            method: "POST",
            headers: {
              ...baseHeaders(),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: cfg.speechModel,
              contents: [{ role: "user", parts: [{ text: req.text }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: mapVoiceForOpenAiCompatible(req.voice, "lovable"),
                    },
                  },
                },
              },
            }),
            signal,
          });
        } catch (err) {
          throw mapFetchException(err, signal);
        }
      } else {
        try {
          res = await fetchFn(`${cfg.baseUrl}/audio/speech`, {
            method: "POST",
            headers: {
              ...baseHeaders(),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: cfg.speechModel,
              input: req.text,
              voice: mapVoiceForOpenAiCompatible(req.voice, "openai"),
              response_format: req.format,
            }),
            signal,
          });
        } catch (err) {
          throw mapFetchException(err, signal);
        }
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapHttpError(res, errBody, cfg.provider);
      }

      let buf: Buffer;
      try {
        buf = Buffer.from(await res.arrayBuffer());
      } catch (err) {
        throw new AiGatewayError("provider_error", "Failed to read audio stream from provider.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }
      if (buf.byteLength === 0) {
        throw new AiGatewayError("provider_error", "Speech provider returned empty audio.", {
          status: 502,
          billedUncertain: true,
        });
      }

      const contentType =
        res.headers.get("content-type") ||
        (req.format === "mp3" ? "audio/mpeg" : "audio/wav");

      return {
        audioBase64: buf.toString("base64"),
        mimeType: contentType,
        model: cfg.speechModel,
        usage: {
          characterCount: req.text.length,
          usageSource: "provider_reported",
        },
      };
    },

    async analyzeImages(
      req: AdapterVisionRequest,
      signal: AbortSignal,
    ): Promise<AdapterVisionResponse> {
      const userParts: Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string; detail: "high" } }
      > = [{ type: "text", text: req.userPrompt }];

      for (const img of req.images) {
        userParts.push({
          type: "text",
          text: `Screenshot ${img.index} of ${req.images.length} (${img.name})${img.note ? ` — Context note: ${img.note}` : ""}:`,
        });
        userParts.push({
          type: "image_url",
          image_url: {
            url: `data:${img.mimeType};base64,${img.base64Data}`,
            detail: "high",
          },
        });
      }

      let res: Response;
      try {
        res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            ...baseHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: cfg.textModel,
            messages: [
              { role: "system", content: req.systemPrompt },
              { role: "user", content: userParts },
            ],
            temperature: req.temperature ?? 0.3,
            max_tokens: req.maxTokens ?? 2500,
          }),
          signal,
        });
      } catch (err) {
        throw mapFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapHttpError(res, errBody, cfg.provider);
      }

      let json: {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "AI vision provider returned malformed JSON.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.choices?.[0]?.message?.content?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "AI vision provider returned an empty response.", {
          status: 502,
          billedUncertain: true,
        });
      }

      const hasReportedUsage =
        typeof json.usage?.prompt_tokens === "number" &&
        typeof json.usage?.completion_tokens === "number";

      return {
        text,
        model: json.model || cfg.textModel,
        usage: hasReportedUsage
          ? {
              inputTokens: json.usage!.prompt_tokens,
              outputTokens: json.usage!.completion_tokens,
              totalTokens:
                json.usage!.total_tokens ??
                json.usage!.prompt_tokens! + json.usage!.completion_tokens!,
              usageSource: "provider_reported",
            }
          : {
              inputTokens:
                Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4) +
                req.images.length * 1000,
              outputTokens: Math.ceil(text.length / 4),
              usageSource: "estimated",
            },
      };
    },
  };
}
