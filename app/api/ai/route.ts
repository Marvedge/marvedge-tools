import {
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  executeAiVision,
  getAiGatewayStatus,
} from "@/lib/ai/gateway.server";
import { toAiErrorPayload, AiGatewayError } from "@/lib/ai/errors";
import { isPublicVoiceoverEnabled } from "@/lib/voiceover/config";
import { randomUUID } from "node:crypto";

export const maxDuration = 60;

function jsonHeaders(extra?: Record<string, string>, setCookie?: string): Headers {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(extra ?? {}),
  });
  if (setCookie) {
    h.set("Set-Cookie", setCookie);
  }
  return h;
}

export async function GET(request: Request): Promise<Response> {
  const { status, issuedCookieHeader } = await getAiGatewayStatus({
    req: request,
    issueVisitorCookie: true,
  });

  return new Response(JSON.stringify({ ok: true, status }), {
    status: 200,
    headers: jsonHeaders(undefined, issuedCookieHeader),
  });
}

const DISALLOWED_PUBLIC_TEXT_FIELDS = [
  "systemPrompt",
  "temperature",
  "maxTokens",
] as const;

function jsonErrorResponse(error: AiGatewayError, requestId: string): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: toAiErrorPayload(error, requestId),
    }),
    { status: error.status, headers: jsonHeaders() },
  );
}

export async function POST(request: Request): Promise<Response> {
  const requestId = randomUUID();
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonErrorResponse(
      new AiGatewayError("validation_error", "Invalid JSON request body."),
      requestId,
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonErrorResponse(
      new AiGatewayError("validation_error", "Request body must be a JSON object."),
      requestId,
    );
  }

  const bodyRecord = body as Record<string, unknown>;
  const operation = bodyRecord.operation;
  const deps = { req: request, signal: request.signal };

  let result;
  if (operation === "text") {
    const disallowedFields = DISALLOWED_PUBLIC_TEXT_FIELDS.filter((field) =>
      Object.prototype.hasOwnProperty.call(bodyRecord, field),
    );
    if (disallowedFields.length > 0) {
      return jsonErrorResponse(
        new AiGatewayError(
          "validation_error",
          `Client-supplied text parameters are not allowed: ${disallowedFields.join(", ")}.`,
        ),
        requestId,
      );
    }
    result = await executeAiText(body, deps);
  } else if (operation === "transcription") {
    result = await executeAiTranscription(body, deps);
  } else if (operation === "speech") {
    if (!isPublicVoiceoverEnabled()) {
      return jsonErrorResponse(
        new AiGatewayError(
          "misconfigured",
          "AI speech synthesis is currently disabled pending release approval.",
          { status: 503 },
        ),
        requestId,
      );
    }
    result = await executeAiSpeech(body, deps);
  } else if (operation === "vision") {
    const disallowedFields = DISALLOWED_PUBLIC_TEXT_FIELDS.filter((field) =>
      Object.prototype.hasOwnProperty.call(bodyRecord, field),
    );
    if (disallowedFields.length > 0) {
      return jsonErrorResponse(
        new AiGatewayError(
          "validation_error",
          `Client-supplied vision parameters are not allowed: ${disallowedFields.join(", ")}.`,
        ),
        requestId,
      );
    }
    result = await executeAiVision(body, deps);
  } else {
    return jsonErrorResponse(
      new AiGatewayError(
        "unsupported_operation",
        "Supported operations are: text, transcription, speech, vision.",
      ),
      requestId,
    );
  }

  const extraHeaders: Record<string, string> = {};
  if (!result.response.ok && result.response.error.retryAfter !== undefined) {
    extraHeaders["Retry-After"] = String(result.response.error.retryAfter);
  }

  return new Response(JSON.stringify(result.response), {
    status: result.response.ok ? 200 : result.response.error.status,
    headers: jsonHeaders(extraHeaders, result.issuedCookieHeader),
  });
}
