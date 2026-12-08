"use server";

/**
 * Next.js Server Actions for AI Tools.
 *
 * Thin wrapper delegating all AI operations (text, transcription, speech)
 * to the unified server-side AI Gateway (`src/lib/ai/gateway.server.ts`).
 *
 * Returns structured AiGatewayResult envelopes so errors (rate limits,
 * bot checks, budget exhaustion, timeouts, validation) are surfaced cleanly
 * in production without Next.js generic error redaction.
 */

import {
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  getAiGatewayStatus,
  type GatewayStatus,
} from "./ai/gateway.server";
import type { AiGatewayResult } from "./ai/types";

export async function checkAiStatus(): Promise<GatewayStatus> {
  const { status } = await getAiGatewayStatus({ issueVisitorCookie: true });
  return status;
}

export async function runAiTool({
  data,
}: {
  data: {
    tool: string;
    input: string;
    botToken?: string;
    honeypot?: string;
  };
}): Promise<AiGatewayResult<{ text: string }>> {
  const { response } = await executeAiText(data);
  return response;
}

export async function runTranscribe({
  data,
}: {
  data: {
    audio: string;
    mime: string;
    name: string;
    botToken?: string;
    honeypot?: string;
  };
}): Promise<AiGatewayResult<{ text: string }>> {
  const { response } = await executeAiTranscription(data);
  return response;
}

export async function runSpeech({
  data,
}: {
  data: {
    text: string;
    voice?: string;
    format?: "wav" | "mp3";
    botToken?: string;
    honeypot?: string;
  };
}): Promise<AiGatewayResult<{ audioBase64: string; mimeType: string }>> {
  const { response } = await executeAiSpeech(data);
  return response;
}
