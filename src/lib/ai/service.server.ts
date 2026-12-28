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
  const tool = typeof options.tool === "string" ? options.tool.trim() : "";
  if (!tool) {
    throw new Error("AI tool identifier is required.");
  }

  const { response } = await executeAiText(
    {
      tool,
      input: options.userPrompt,
      ...(options.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
      temperature: options.temperature,
      maxTokens: options.maxTokens,
    },
    {
      ...deps,
      allowSystemPromptOverride:
        deps?.allowSystemPromptOverride ?? options.systemPrompt !== undefined,
    },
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
}
