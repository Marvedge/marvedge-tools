import "server-only";

import {
  AI_CONFIG_ERROR,
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  getAiConfig,
  type GatewayDeps,
} from "./gateway.server";

export { AI_CONFIG_ERROR, getAiConfig };
/**
 * Server-only AI service for Marvedge Tools.
 *
 * Supported providers:
 * 1. OpenRouter / OpenAI-compatible (via OPENAI_API_KEY, optional OPENAI_BASE_URL / OPENAI_MODEL)
 * 2. Lovable AI Gateway (via LOVABLE_API_KEY)
 *
 * All API keys remain strictly server-side and are never sent to the client.
 */

export const AI_CONFIG_ERROR =
  "AI provider is not configured. Set OPENAI_API_KEY (from OpenRouter) or LOVABLE_API_KEY in .env.local to enable live AI generation.";

export interface TextGenerationOptions {
  tool?: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

/**
 * Compatibility wrapper routing legacy service calls through the unified AI Gateway.
 */
export async function generateText(
  options: TextGenerationOptions,
  deps?: GatewayDeps,
): Promise<string> {
  const { response } = await executeAiText(
    {
      tool: options.tool ?? "youtube-title-generator",
      input: options.userPrompt,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
    },
    deps,
  );
  if (!response.ok) {
    throw new Error(response.error.message);
  }
  return response.data.text;
}

export async function transcribeAudio(
  base64Audio: string,
  mime: string,
  filename = "audio.mp3",
  deps?: GatewayDeps,
): Promise<string> {
  const { response } = await executeAiTranscription(
    {
      audio: base64Audio,
      mime,
      name: filename,
    },
    deps,
  );
  if (!response.ok) {
    throw new Error(response.error.message);
export function getAiConfig() {
  const openaiKey = process.env["OPENAI_API_KEY"];
  const lovableKey = process.env["LOVABLE_API_KEY"];

  if (openaiKey) {
    return {
      provider: "openai" as const,
      apiKey: openaiKey,
      baseUrl: process.env["OPENAI_BASE_URL"] || "https://openrouter.ai/api/v1",
      model: process.env["OPENAI_MODEL"] || "openai/gpt-4o-mini",
    };
  }

  if (lovableKey) {
    return {
      provider: "lovable" as const,
      apiKey: lovableKey,
      baseUrl: "https://ai.gateway.lovable.dev/v1",
      model: "openai/gpt-4o-mini",
    };
  }

  return null;
}

export async function generateText({
  systemPrompt,
  userPrompt,
  temperature = 0.7,
  maxTokens = 2000,
}: TextGenerationOptions): Promise<string> {
  const config = getAiConfig();
  if (!config) {
    throw new Error(AI_CONFIG_ERROR);
  }

  if (config.provider === "openai" || config.provider === "lovable") {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    };

    if (config.provider === "lovable") {
      headers["Lovable-API-Key"] = config.apiKey;
    }

    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature,
        max_tokens: maxTokens,
      }),
    });

    if (!res.ok) {
      let errorMsg = `AI service returned error ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string }; message?: string };
        errorMsg = errJson.error?.message || errJson.message || errorMsg;
      } catch {
        // use fallback status
      }
      throw new Error(errorMsg);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error("AI service returned an empty response.");
    }
    return content;
  }

  throw new Error(AI_CONFIG_ERROR);
}

function getAudioFormat(mime: string, filename: string): string {
  const normalizedMime = mime.toLowerCase();
  if (normalizedMime.includes("wav")) return "wav";
  if (normalizedMime.includes("ogg")) return "ogg";
  if (normalizedMime.includes("flac")) return "flac";
  if (normalizedMime.includes("mp4") || normalizedMime.includes("m4a")) return "m4a";
  if (normalizedMime.includes("webm")) return "webm";
  if (normalizedMime.includes("mpeg") || normalizedMime.includes("mp3")) return "mp3";

  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext && ["mp3", "wav", "ogg", "flac", "m4a", "webm"].includes(ext)) {
    return ext;
  }
  return "mp3";
}

export async function transcribeAudio(
  base64Audio: string,
  mime: string,
  filename = "audio.mp3",
): Promise<string> {
  const config = getAiConfig();
  if (!config) {
    throw new Error(AI_CONFIG_ERROR);
  }

  if (config.provider === "openai" && config.baseUrl.includes("openrouter.ai")) {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env["OPENROUTER_AUDIO_MODEL"] || "google/gemini-2.5-flash",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcribe all spoken speech in this audio accurately. Return only the spoken words verbatim, with no commentary or preambles.",
              },
              {
                type: "input_audio",
                input_audio: {
                  data: base64Audio,
                  format: getAudioFormat(mime, filename),
                },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      let errorMsg = `OpenRouter audio transcription error ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string }; message?: string };
        errorMsg = errJson.error?.message || errJson.message || errorMsg;
      } catch {
        // fallback
      }
      throw new Error(errorMsg);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error("No speech was detected in that file.");
    }
    return content;
  }

  const audioBuffer = Buffer.from(base64Audio, "base64");
  const audioBlob = new Blob([audioBuffer], { type: mime || "audio/mpeg" });

  if (config.provider === "openai" || config.provider === "lovable") {
    const form = new FormData();
    const sttModel = config.provider === "lovable" ? "openai/gpt-transcribe" : "whisper-1";
    form.append("model", sttModel);
    form.append("file", audioBlob, filename);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
    };
    if (config.provider === "lovable") {
      headers["Lovable-API-Key"] = config.apiKey;
    }

    const res = await fetch(`${config.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers,
      body: form,
    });

    if (!res.ok) {
      let errorMsg = `Transcription service returned error ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string }; message?: string };
        errorMsg = errJson.error?.message || errJson.message || errorMsg;
      } catch {
        // use fallback status
      }
      throw new Error(errorMsg);
    }

    const json = (await res.json()) as { text?: string };
    const text = json.text?.trim();
    if (!text) {
      throw new Error("No speech was detected in that file.");
    }
    return text;
  }
  return response.data.text;
}

export async function generateSpeech(
  text: string,
  voice = "Kore",
  format: "wav" | "mp3" = "wav",
  deps?: GatewayDeps,
): Promise<{ audioBase64: string; mimeType: string }> {
  const { response } = await executeAiSpeech(
    { text, voice, format },
    deps,
  );
  if (!response.ok) {
    throw new Error(response.error.message);
  }
  return response.data;
  throw new Error(AI_CONFIG_ERROR);
}
