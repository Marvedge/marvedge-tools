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
import {
  AI_VISITOR_COOKIE_NAME,
  parseIssuedVisitorCookieHeader,
  verifyVisitorCookieValue,
} from "./ai/identity.server";
import {
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  executeAiVision,
  getAiGatewayStatus,
  type GatewayStatus,
} from "./ai/gateway.server";
import { AiGatewayError, toAiErrorPayload } from "./ai/errors";
import type { AiGatewayResult, AiTranscriptionResult } from "./ai/types";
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
import {
  buildVideoClipsPromptInput,
  parseVideoClipUrl,
  parseVideoClipsAiOutput,
  type ClipItem,
  type VideoClipSourceMetadata,
} from "./ai/video-clips";
import { fetchVideoClipSourceMetadata } from "./ai/video-clips.server";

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
const DISALLOWED_PUBLIC_TEXT_FIELDS = [
  "systemPrompt",
  "temperature",
  "maxTokens",
] as const;

const VIDEO_SUMMARIZER_STAGE_PRESETS = {
  single: { temperature: 0.2, maxTokens: 2500 },
  chunk: { temperature: 0.2, maxTokens: 1600 },
  reduce: { temperature: 0.2, maxTokens: 2800 },
} as const;

export type VideoSummarizerStage = keyof typeof VIDEO_SUMMARIZER_STAGE_PRESETS;

export async function checkAiStatus(): Promise<GatewayStatus> {
  const { status, issuedCookieHeader } = await getAiGatewayStatus({
    issueVisitorCookie: true,
  });
  await persistIssuedVisitorCookie(issuedCookieHeader);
  return status;
}

function serverActionValidationError(
  message: string,
  requestId = randomUUID(),
): AiGatewayResult<never> {
  return {
    ok: false,
    error: toAiErrorPayload(
      new AiGatewayError("validation_error", message),
      requestId,
    ),
  };
}

export async function runAiTool(payload: {
  data: {
    tool: string;
    input: string;
    stage?: VideoSummarizerStage;
    botToken?: string;
    honeypot?: string;
  };
}): Promise<AiGatewayResult<{ text: string }>> {
  const requestId = randomUUID();
  const rawData = payload?.data as unknown;
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return serverActionValidationError("AI tool payload must be a JSON object.", requestId);
  }

  const rawRecord = rawData as Record<string, unknown>;
  const disallowedFields = DISALLOWED_PUBLIC_TEXT_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(rawRecord, field),
  );
  if (disallowedFields.length > 0) {
    return serverActionValidationError(
      `Client-supplied text parameters are not allowed: ${disallowedFields.join(", ")}.`,
      requestId,
    );
  }

  let stagePreset: { temperature: number; maxTokens: number } | undefined;
  if (Object.prototype.hasOwnProperty.call(rawRecord, "stage") && rawRecord.stage !== undefined) {
    if (
      rawRecord.tool !== "video-summarizer" ||
      typeof rawRecord.stage !== "string" ||
      !Object.prototype.hasOwnProperty.call(VIDEO_SUMMARIZER_STAGE_PRESETS, rawRecord.stage)
    ) {
      return serverActionValidationError("Invalid AI tool stage preset.", requestId);
    }
    stagePreset = VIDEO_SUMMARIZER_STAGE_PRESETS[rawRecord.stage as VideoSummarizerStage];
  }

  const sanitizedInput = {
    tool: rawRecord.tool,
    input: rawRecord.input,
    ...(rawRecord.botToken !== undefined ? { botToken: rawRecord.botToken } : {}),
    ...(rawRecord.honeypot !== undefined ? { honeypot: rawRecord.honeypot } : {}),
    ...(stagePreset ?? {}),
  };

  
const { response, issuedCookieHeader } = await executeAiText(sanitizedInput);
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

export async function runDemoScriptTool({
  data,
}: {
  data: DemoScriptInput & { botToken?: string; honeypot?: string };
}): Promise<AiGatewayResult<ParsedDemoScript & { raw: string }>> {
  const parsed = demoScriptInputSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      error: toAiErrorPayload(
        new AiGatewayError(
          "validation_error",
          parsed.error.issues[0]?.message || "Invalid demo script input.",
        ),
        randomUUID(),
      ),
    };
  }

  const userPrompt = buildDemoScriptUserPrompt(parsed.data);
  const { response, issuedCookieHeader } = await executeAiText({
    tool: "demo-script-generator",
    input: userPrompt,
    temperature: 0.6,
    maxTokens: 2500,
    ...(typeof data?.botToken === "string" && data.botToken ? { botToken: data.botToken } : {}),
    ...(typeof data?.honeypot === "string" && data.honeypot ? { honeypot: data.honeypot } : {}),
  });
  await persistIssuedVisitorCookie(issuedCookieHeader);

  if (!response.ok) {
    return response;
  }

  try {
    const sections = parseDemoScriptOutput(response.data.text);
    return {
      ok: true,
      data: { ...sections, raw: response.data.text },
      meta: response.meta,
    };
  } catch (err) {
    return {
      ok: false,
      error: toAiErrorPayload(
        new AiGatewayError(
          "provider_error",
          err instanceof Error ? err.message : "Failed to parse demo script output.",
        ),
        response.meta.requestId,
      ),
    };
  }
}

export async function generateDemoScript({
  data,
}: {
  data: DemoScriptInput & { botToken?: string; honeypot?: string };
}): Promise<ParsedDemoScript & { raw: string }> {
  const res = await runDemoScriptTool({ data });
  if (!res.ok) {
    throw new Error(res.error.message);
  }
  return res.data;
}

export async function runVoiceover(_params: {
  data: { text: string; voice: string };
}): Promise<{ audio: string; type: string }> {
  void _params;
  throw new Error(
    "AI voiceover synthesis requires a server-side voiceover endpoint, which is not configured in this environment.",
  );
}

export async function runProductDescriptionTool({
  data,
}: {
  data: ProductDescriptionInput & { botToken?: string; honeypot?: string };
}): Promise<AiGatewayResult<{ variants: ProductDescriptionVariant[]; raw: string }>> {
  const parsed = productDescriptionInputSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      error: toAiErrorPayload(
        new AiGatewayError(
          "validation_error",
          parsed.error.issues[0]?.message || "Invalid product description input.",
        ),
        randomUUID(),
      ),
    };
  }

  const userPrompt = buildProductDescriptionUserPrompt(parsed.data);
  const { response, issuedCookieHeader } = parsed.data.image
    ? await executeAiVision({
        tool: "product-description-generator",
        goal: userPrompt,
        images: [
          {
            data: parsed.data.image.data,
            mime: parsed.data.image.mime,
            name: parsed.data.image.name || "product-image.png",
          },
        ],
        temperature: 0.7,
        maxTokens: 2500,
        ...(typeof data?.botToken === "string" && data.botToken ? { botToken: data.botToken } : {}),
        ...(typeof data?.honeypot === "string" && data.honeypot ? { honeypot: data.honeypot } : {}),
      })
    : await executeAiText({
        tool: "product-description-generator",
        input: userPrompt,
        temperature: 0.7,
        maxTokens: 2500,
        ...(typeof data?.botToken === "string" && data.botToken ? { botToken: data.botToken } : {}),
        ...(typeof data?.honeypot === "string" && data.honeypot ? { honeypot: data.honeypot } : {}),
      });
  await persistIssuedVisitorCookie(issuedCookieHeader);

  if (!response.ok) {
    return response;
  }

  try {
    const specs = `${parsed.data.tone} Tone • For ${parsed.data.targetAudience || "General Shoppers"} • ${parsed.data.language || "English"} • ${parsed.data.detailLevel.toUpperCase()}`;
    const variants = parseProductDescriptionVariants(response.data.text, specs);
    return {
      ok: true,
      data: { variants, raw: response.data.text },
      meta: response.meta,
    };
  } catch (err) {
    return {
      ok: false,
      error: toAiErrorPayload(
        new AiGatewayError(
          "provider_error",
          err instanceof Error ? err.message : "Failed to parse product description output.",
        ),
        response.meta.requestId,
      ),
    };
  }
}

export async function generateProductDescription({
  data,
}: {
  data: ProductDescriptionInput & { botToken?: string; honeypot?: string };
}): Promise<{ variants: ProductDescriptionVariant[]; raw: string }> {
  const res = await runProductDescriptionTool({ data });
  if (!res.ok) {
    throw new Error(res.error.message);
  }
  return res.data;
}

export type SafeAiActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export async function generateDemoScriptSafe({
  data,
}: {
  data: DemoScriptInput;
}): Promise<SafeAiActionResult<ParsedDemoScript & { raw: string }>> {
  try {
    const result = await generateDemoScript({ data });
    return { ok: true, data: result };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to generate demo script. Please try again.",
    };
  }
}

export async function generateProductDescriptionSafe({
  data,
}: {
  data: ProductDescriptionInput;
}): Promise<SafeAiActionResult<{ variants: ProductDescriptionVariant[]; raw: string }>> {
  try {
    const result = await generateProductDescription({ data });
    return { ok: true, data: result };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to generate product description. Please check your AI configuration.",
    };
  }
}

export async function runVideoClipsScan({
  data,
}: {
  data: {
    url?: string;
    uploadedVideo?: {
      title: string;
      durationSec: number;
      transcript?: string;
    };
    botToken?: string;
    honeypot?: string;
  };
}): Promise<
  AiGatewayResult<{
    source: VideoClipSourceMetadata;
    clips: ClipItem[];
  }>
> {
  const requestId = randomUUID();
  const rawData = data as unknown;
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return serverActionValidationError("Video scan payload must be a JSON object.", requestId);
  }

  const rawRecord = rawData as Record<string, unknown>;
  const disallowedFields = DISALLOWED_PUBLIC_TEXT_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(rawRecord, field),
  );
  if (disallowedFields.length > 0) {
    return serverActionValidationError(
      `Client-supplied text parameters are not allowed: ${disallowedFields.join(", ")}.`,
      requestId,
    );
  }

  let source: VideoClipSourceMetadata;

  if (data.uploadedVideo) {
    const cleanTitle =
      typeof data.uploadedVideo.title === "string" && data.uploadedVideo.title.trim()
        ? data.uploadedVideo.title.trim().slice(0, 200)
        : "Uploaded Video";
    const dur = Number(data.uploadedVideo.durationSec);
    if (!Number.isFinite(dur) || dur <= 0) {
      return serverActionValidationError(
        "Uploaded video duration could not be determined. Try another MP4, WebM, or MOV file.",
        requestId,
      );
    }
    const transcript =
      typeof data.uploadedVideo.transcript === "string" && data.uploadedVideo.transcript.trim()
        ? data.uploadedVideo.transcript.trim().slice(0, 28_000)
        : undefined;

    source = {
      platform: "upload",
      videoId: cleanTitle,
      canonicalUrl: "",
      title: cleanTitle,
      durationSec: Math.max(5, Math.round(dur)),
      transcript,
      hasTranscript: Boolean(transcript),
      isShort: false,
    };
  } else {
    const parsedUrl = parseVideoClipUrl(typeof data.url === "string" ? data.url : "");
    if (!parsedUrl.ok) {
      return serverActionValidationError(parsedUrl.error, requestId);
    }

    try {
      source = await fetchVideoClipSourceMetadata(parsedUrl);
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return {
          ok: false,
          error: toAiErrorPayload(err, requestId),
        };
      }
      return {
        ok: false,
        error: toAiErrorPayload(
          new AiGatewayError(
            "provider_error",
            "Unable to fetch metadata for the submitted video URL. Please try again.",
          ),
          requestId,
        ),
      };
    }
  }

  const promptInput = buildVideoClipsPromptInput(source);
  const { response, issuedCookieHeader } = await executeAiText({
    tool: "video-clips-studio",
    input: promptInput,
    temperature: 0.3,
    maxTokens: 2000,
    ...(typeof data.botToken === "string" && data.botToken ? { botToken: data.botToken } : {}),
    ...(typeof data.honeypot === "string" && data.honeypot ? { honeypot: data.honeypot } : {}),
  });
  await persistIssuedVisitorCookie(issuedCookieHeader);

  if (!response.ok) {
    return response;
  }

  const parsedClips = parseVideoClipsAiOutput(response.data.text, source.durationSec);
  if (!parsedClips.ok) {
    return {
      ok: false,
      error: toAiErrorPayload(
        new AiGatewayError("provider_error", parsedClips.error),
        response.meta.requestId,
      ),
    };
  }

  return {
    ok: true,
    data: {
      source,
      clips: parsedClips.clips,
    },
    meta: response.meta,
  };
}
