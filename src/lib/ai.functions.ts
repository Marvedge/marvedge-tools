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
 * 5. AI Product Description Generator (`product-description-generator`)
 *
 * Returns structured AiGatewayResult envelopes so errors (rate limits,
 * bot checks, budget exhaustion, timeouts, validation) are surfaced cleanly
 * in production without Next.js generic error redaction.
 */

import { randomUUID } from "node:crypto";
import { AiGatewayError, toAiErrorPayload } from "./ai/errors";
import {
  AI_VISITOR_COOKIE_NAME,
  parseIssuedVisitorCookieHeader,
  verifyVisitorCookieValue,
} from "./ai/identity.server";
import {
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  getAiGatewayStatus,
  type GatewayStatus,
} from "./ai/gateway.server";
import type { AiGatewayResult, AiTranscriptionResult } from "./ai/types";
import { generateText } from "./ai/service.server";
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

async function persistIssuedVisitorCookie(
  issuedCookieHeader?: string,
): Promise<void> {
  const parsed = parseIssuedVisitorCookieHeader(issuedCookieHeader);
  if (!parsed) return;

  try {
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const existing = cookieStore.get?.(AI_VISITOR_COOKIE_NAME)?.value;
    if (
      existing &&
      (existing === parsed.value || verifyVisitorCookieValue(existing) !== null)
    ) {
      return;
    }
    cookieStore.set?.(parsed.name, parsed.value, parsed.options);
  } catch {
    // Ignore outside Next.js Server Action / request context (e.g., unit tests)
  }
}

export async function checkAiStatus(): Promise<GatewayStatus> {
  const { status, issuedCookieHeader } = await getAiGatewayStatus({
    issueVisitorCookie: true,
  });
  await persistIssuedVisitorCookie(issuedCookieHeader);
  return status;
}

const TUNABLE_SERVER_ACTION_TOOLS = new Set(["video-summarizer"]);

function serverActionValidationError(message: string): AiGatewayResult<never> {
  return {
    ok: false,
    error: toAiErrorPayload(
      new AiGatewayError("validation_error", message),
      randomUUID(),
    ),
  };
}

export async function runAiTool(payload: {
  data: {
    tool: string;
    input: string;
    temperature?: number;
    maxTokens?: number;
    botToken?: string;
    honeypot?: string;
  };
}): Promise<AiGatewayResult<{ text: string }>> {
  const rawData = payload?.data as unknown;
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return serverActionValidationError("Invalid AI tool request payload.");
  }

  const record = rawData as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, "systemPrompt")) {
    return serverActionValidationError(
      "Client-supplied systemPrompt is not allowed.",
    );
  }

  const tool = typeof record.tool === "string" ? record.tool.trim() : "";
  const allowTuning = TUNABLE_SERVER_ACTION_TOOLS.has(tool);
  if (!allowTuning) {
    const disallowed = (["temperature", "maxTokens"] as const).filter((field) =>
      Object.prototype.hasOwnProperty.call(record, field),
    );
    if (disallowed.length > 0) {
      return serverActionValidationError(
        `Client-supplied text parameters are not allowed: ${disallowed.join(", ")}.`,
      );
    }
  }

  const sanitizedData = {
    tool: record.tool,
    input: record.input,
    ...(record.botToken !== undefined ? { botToken: record.botToken } : {}),
    ...(record.honeypot !== undefined ? { honeypot: record.honeypot } : {}),
    ...(allowTuning && record.temperature !== undefined
      ? { temperature: record.temperature }
      : {}),
    ...(allowTuning && record.maxTokens !== undefined
      ? { maxTokens: record.maxTokens }
      : {}),
  };

  const { response, issuedCookieHeader } = await executeAiText(sanitizedData);
  await persistIssuedVisitorCookie(issuedCookieHeader);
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
}): Promise<AiGatewayResult<AiTranscriptionResult>> {
  const { response, issuedCookieHeader } = await executeAiTranscription(data);
  await persistIssuedVisitorCookie(issuedCookieHeader);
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
  const { response, issuedCookieHeader } = await executeAiSpeech(data);
  await persistIssuedVisitorCookie(issuedCookieHeader);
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
    tool: "demo-script-generator",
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
    tool: "product-description-generator",
    systemPrompt,
    userPrompt,
    temperature: 0.7,
    maxTokens: 2500,
  });

  const specs = `${parsed.data.tone} Tone • For ${parsed.data.targetAudience || "General Shoppers"} • ${parsed.data.language || "English"} • ${parsed.data.detailLevel.toUpperCase()}`;
  const variants = parseProductDescriptionVariants(raw, specs);
  return { variants, raw };
}
