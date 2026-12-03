import "server-only";

/**
 * Server-only AI service for Marvedge Tools.
 *
 * Supported providers:
 * 1. OpenAI (via OPENAI_API_KEY or custom OPENAI_BASE_URL)
 * 2. Lovable AI Gateway (via LOVABLE_API_KEY)
 * 3. Google Gemini (via GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY)
 *
 * All API keys remain strictly server-side and are never sent to the client.
 */

export const AI_CONFIG_ERROR =
  "AI provider is not configured. Set OPENAI_API_KEY (or LOVABLE_API_KEY / GEMINI_API_KEY) in .env.local to enable live AI generation.";

export interface TextGenerationOptions {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export function getAiConfig() {
  const openaiKey = process.env["OPENAI_API_KEY"];
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const geminiKey = process.env["GEMINI_API_KEY"] || process.env["GOOGLE_GENERATIVE_AI_API_KEY"];

  if (openaiKey) {
    return {
      provider: "openai" as const,
      apiKey: openaiKey,
      baseUrl: process.env["OPENAI_BASE_URL"] || "https://api.openai.com/v1",
      model: process.env["OPENAI_MODEL"] || "gpt-4o-mini",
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

  if (geminiKey) {
    return {
      provider: "gemini" as const,
      apiKey: geminiKey,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: process.env["GEMINI_MODEL"] || "gemini-3.8-flash",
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

  if (config.provider === "gemini") {
    const url = `${config.baseUrl}/models/${config.model}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
        },
      }),
    });

    if (!res.ok) {
      let errorMsg = `Gemini API returned error ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        errorMsg = errJson.error?.message || errorMsg;
      } catch {
        // use fallback status
      }
      throw new Error(errorMsg);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!content) {
      throw new Error("Gemini API returned an empty response.");
    }
    return content;
  }

  throw new Error(AI_CONFIG_ERROR);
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

  if (config.provider === "gemini") {
    const url = `${config.baseUrl}/models/${config.model}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: "Transcribe all spoken speech in this audio accurately. Return only the spoken words verbatim, with no commentary or preambles.",
              },
              {
                inlineData: {
                  mimeType: mime || "audio/mp3",
                  data: base64Audio,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      let errorMsg = `Gemini audio transcription error ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        errorMsg = errJson.error?.message || errorMsg;
      } catch {
        // fallback
      }
      throw new Error(errorMsg);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!content) {
      throw new Error("No speech was detected in that file.");
    }
    return content;
  }

  throw new Error(AI_CONFIG_ERROR);
}
