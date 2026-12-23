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
} from "../types";

export interface GeminiConfig {
  apiKey: string;
  baseUrl: string;
  textModel: string;
  transcriptionModel: string;
  speechModel: string;
  fetchFn?: typeof fetch;
}

const GEMINI_VOICE_MAP: Record<string, string> = {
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

function mapGeminiVoice(voice: string): string {
  return GEMINI_VOICE_MAP[voice.trim().toLowerCase()] || "Kore";
}

function mapGeminiHttpError(res: Response, bodyText: string): AiGatewayError {
  let msg = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    msg = parsed.error?.message || "";
  } catch {
    msg = "";
  }

  if (res.status === 401 || res.status === 403) {
    return new AiGatewayError(
      "misconfigured",
      "Gemini API authentication failed. Check server credentials.",
      { status: 503 },
    );
  }
  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get("retry-after") || "", 10);
    return new AiGatewayError(
      "rate_limited",
      "Gemini API rate limit reached. Please wait a moment and try again.",
      {
        status: 429,
        retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30,
      },
    );
  }
  if (res.status === 413) {
    return new AiGatewayError("payload_too_large", "Media payload exceeds Gemini limits.", {
      status: 413,
    });
  }

  const safeMsg = msg
    ? sanitizeErrorMessage(msg)
    : `Gemini API request failed (${res.status}).`;

  return new AiGatewayError("provider_error", safeMsg, { status: 502 });
}

function mapGeminiFetchException(err: unknown, signal: AbortSignal): AiGatewayError {
  if (err instanceof AiGatewayError) return err;
  if (signal.aborted || (err instanceof Error && err.name === "AbortError")) {
    return new AiGatewayError(
      "timeout",
      "The Gemini AI request timed out before completion.",
      { status: 504, billedUncertain: true, cause: err },
    );
  }
  return new AiGatewayError(
    "provider_error",
    "Unable to reach the Gemini API service.",
    { status: 502, billedUncertain: false, cause: err },
  );
}

export function createGeminiAdapter(cfg: GeminiConfig): AiProviderAdapter {
  const fetchFn = cfg.fetchFn ?? fetch;

  const headers = (): Record<string, string> => ({
    "Content-Type": "application/json",
    "x-goog-api-key": cfg.apiKey,
  });

  return {
    provider: "gemini",
    supports(): boolean {
      return true;
    },

    async generateText(
      req: AdapterTextRequest,
      signal: AbortSignal,
    ): Promise<AdapterTextResponse> {
      const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.textModel)}:generateContent`;
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            system_instruction: { parts: [{ text: req.systemPrompt }] },
            contents: [{ parts: [{ text: req.userPrompt }] }],
            generationConfig: {
              temperature: req.temperature ?? 0.7,
              maxOutputTokens: req.maxTokens ?? 2000,
              ...(req.tool === "video-clips-studio"
                ? { responseMimeType: "application/json" }
                : {}),
            },
          }),
          signal,
        });
      } catch (err) {
        throw mapGeminiFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapGeminiHttpError(res, errBody);
      }

      let json: {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "Gemini API returned a malformed JSON response.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "Gemini API returned an empty response.", {
          status: 502,
          billedUncertain: true,
        });
      }

      const hasUsage =
        typeof json.usageMetadata?.promptTokenCount === "number" &&
        typeof json.usageMetadata?.candidatesTokenCount === "number";

      return {
        text,
        model: cfg.textModel,
        usage: hasUsage
          ? {
              inputTokens: json.usageMetadata!.promptTokenCount,
              outputTokens: json.usageMetadata!.candidatesTokenCount,
              totalTokens:
                json.usageMetadata!.totalTokenCount ??
                (json.usageMetadata!.promptTokenCount! +
                  json.usageMetadata!.candidatesTokenCount!),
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
      const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.transcriptionModel)}:generateContent`;
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: "Transcribe all spoken speech in this audio accurately. Return only the spoken words verbatim, with no commentary or preambles.",
                  },
                  {
                    inlineData: {
                      mimeType: req.mimeType,
                      data: req.base64Audio,
                    },
                  },
                ],
              },
            ],
          }),
          signal,
        });
      } catch (err) {
        throw mapGeminiFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapGeminiHttpError(res, errBody);
      }

      let json: {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "Gemini transcription returned a malformed response.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "No speech was detected in that file.", {
          status: 400,
          billedUncertain: true,
        });
      }

      const hasUsage =
        typeof json.usageMetadata?.promptTokenCount === "number" &&
        typeof json.usageMetadata?.candidatesTokenCount === "number";

      return {
        text,
        model: cfg.transcriptionModel,
        timingSource: "estimated",
        usage: hasUsage
          ? {
              inputTokens: json.usageMetadata!.promptTokenCount,
              outputTokens: json.usageMetadata!.candidatesTokenCount,
              totalTokens: json.usageMetadata!.totalTokenCount,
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
      const url = `${cfg.baseUrl}/interactions`;
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            model: cfg.speechModel,
            input: [
              {
                type: "user_input",
                content: [{ type: "text", text: req.text }],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [{ voice: mapGeminiVoice(req.voice) }],
            },
          }),
          signal,
        });
      } catch (err) {
        throw mapGeminiFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapGeminiHttpError(res, errBody);
      }

      let json: {
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; data?: string; mime_type?: string }>;
        }>;
        usage?: {
          total_input_tokens?: number;
          total_output_tokens?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "Gemini TTS returned a malformed response.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      let audioData: string | undefined;
      let audioMime = "audio/wav";
      for (const step of json.steps ?? []) {
        if (step.type !== "model_output") continue;
        for (const item of step.content ?? []) {
          if (item.type === "audio" && item.data) {
            audioData = item.data;
            if (item.mime_type) audioMime = item.mime_type;
          }
        }
      }

      if (!audioData) {
        throw new AiGatewayError("provider_error", "Gemini TTS returned no audio data.", {
          status: 502,
          billedUncertain: true,
        });
      }

      return {
        audioBase64: audioData,
        mimeType: audioMime,
        model: cfg.speechModel,
        usage: {
          characterCount: req.text.length,
          ...(typeof json.usage?.total_input_tokens === "number"
            ? { inputTokens: json.usage.total_input_tokens }
            : {}),
          usageSource: "provider_reported",
        },
      };
    },

    async analyzeImages(
      req: AdapterVisionRequest,
      signal: AbortSignal,
    ): Promise<AdapterVisionResponse> {
      const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.textModel)}:generateContent`;
      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [{ text: req.userPrompt }];

      const imageNoun = req.tool === "product-description-generator" ? "Product image" : "Screenshot";
      for (const img of req.images) {
        parts.push({
          text: `${imageNoun} ${img.index} of ${req.images.length} (${img.name})${img.note ? ` — Context note: ${img.note}` : ""}:`,
        });
        parts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.base64Data,
          },
        });
      }

      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            system_instruction: { parts: [{ text: req.systemPrompt }] },
            contents: [{ parts }],
            generationConfig: {
              temperature: req.temperature ?? 0.3,
              maxOutputTokens: req.maxTokens ?? 2500,
            },
          }),
          signal,
        });
      } catch (err) {
        throw mapGeminiFetchException(err, signal);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw mapGeminiHttpError(res, errBody);
      }

      let json: {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      try {
        json = (await res.json()) as typeof json;
      } catch (err) {
        throw new AiGatewayError("provider_error", "Gemini vision API returned malformed JSON.", {
          status: 502,
          billedUncertain: true,
          cause: err,
        });
      }

      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        throw new AiGatewayError("provider_error", "Gemini vision API returned an empty response.", {
          status: 502,
          billedUncertain: true,
        });
      }

      const hasUsage =
        typeof json.usageMetadata?.promptTokenCount === "number" &&
        typeof json.usageMetadata?.candidatesTokenCount === "number";

      return {
        text,
        model: cfg.textModel,
        usage: hasUsage
          ? {
              inputTokens: json.usageMetadata!.promptTokenCount,
              outputTokens: json.usageMetadata!.candidatesTokenCount,
              totalTokens:
                json.usageMetadata!.totalTokenCount ??
                json.usageMetadata!.promptTokenCount! +
                  json.usageMetadata!.candidatesTokenCount!,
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
