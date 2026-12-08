"use server";

/**
 * Next.js Server Actions for AI Tools.
 *

 * Thin wrapper delegating all AI operations (text, transcription, speech)
 * to the unified server-side AI Gateway (`src/lib/ai/gateway.server.ts`).
 * Provides server actions for:
 * 1. AI YouTube Title & Description Generator (`youtube-title-generator`)
 * 2. AI Content Repurposer (`content-repurposer`)
 * 3. AI Subtitle & Caption Generator (`subtitle-generator`)
 * 4. AI Product Demo Script Generator (`demo-script-generator`)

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
import { z } from "zod";
import { generateText, transcribeAudio, getAiConfig } from "./ai/service.server";
import { AI_PROMPTS } from "./ai/prompts";
import {
  buildDemoScriptUserPrompt,
  demoScriptInputSchema,
  parseDemoScriptOutput,
  type DemoScriptInput,
  type ParsedDemoScript,
} from "./ai/demo-script";
import {
  buildProductDescriptionUserPrompt,
  parseProductDescriptionVariants,
  productDescriptionInputSchema,
  type ProductDescriptionInput,
  type ProductDescriptionVariant,
} from "./ai/product-description";

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const aiToolInputSchema = z.object({
  tool: z.enum([
    "youtube-title-generator",
    "content-repurposer",
    "demo-script-generator",
    "product-description-generator",
  ]),
  input: z
    .string()
    .min(3, "Input must be at least 3 characters")
    .max(40000, "Input exceeds 40,000 characters"),
});

const transcribeInputSchema = z.object({
  audio: z
    .string()
    .min(1, "Audio payload is missing")
    .max(35_000_000, "Audio payload exceeds maximum size limit"),
  mime: z.string().max(100),
  name: z.string().max(200),
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export async function checkAiStatus(): Promise<{ configured: boolean; provider?: string }> {
  const config = getAiConfig();
  if (!config) {
    return { configured: false };
  }
  return { configured: true, provider: config.provider };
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

  data: { tool: string; input: string; images?: string[] };
}): Promise<{ text: string }> {
  const parsed = aiToolInputSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid input parameters.");
  }

  const prompt = AI_PROMPTS[parsed.data.tool];
  if (!prompt) {
    throw new Error(`Unsupported AI tool: ${parsed.data.tool}`);
  }

  const text = await generateText({
    systemPrompt: prompt,
    userPrompt: parsed.data.input,
  });

  return { text };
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

export async function generateDemoScript({
  data,
}: {
  data: DemoScriptInput;
}): Promise<ParsedDemoScript & { raw: string }> {
  const parsed = demoScriptInputSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid demo script input.");
  }

  const systemPrompt = AI_PROMPTS["demo-script-generator"];
  if (!systemPrompt) {
    throw new Error("Demo script prompt is not configured.");
  }

  const userPrompt = buildDemoScriptUserPrompt(parsed.data);
  const raw = await generateText({
    systemPrompt,
    userPrompt,
    temperature: 0.6,
    maxTokens: 2500,
  });

  const sections = parseDemoScriptOutput(raw);
  return { ...sections, raw };
}

export async function runVoiceover(_params: {
  data: { text: string; voice: string };
}): Promise<{ audio: string; type: string }> {
  void _params;
  throw new Error(
    "AI voiceover synthesis requires a server-side voiceover endpoint, which is not configured in this environment.",
  );
}

export async function generateProductDescription({
  data,
}: {
  data: ProductDescriptionInput;
}): Promise<{ variants: ProductDescriptionVariant[]; raw: string }> {
  const parsed = productDescriptionInputSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid product description input.");
  }

  const systemPrompt = AI_PROMPTS["product-description-generator"];
  if (!systemPrompt) {
    throw new Error("Product description prompt is not configured.");
  }

  const userPrompt = buildProductDescriptionUserPrompt(parsed.data);
  const raw = await generateText({
    systemPrompt,
    userPrompt,
    temperature: 0.7,
    maxTokens: 2500,
  });

  const specs = `${parsed.data.tone} Tone • For ${parsed.data.targetAudience || "General Shoppers"} • ${parsed.data.language || "English"} • ${parsed.data.detailLevel.toUpperCase()}`;
  const variants = parseProductDescriptionVariants(raw, specs);
  return { variants, raw };
}
