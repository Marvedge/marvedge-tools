import {
  executeAiSpeech,
  executeAiText,
  executeAiTranscription,
  executeAiVision,
  getAiGatewayStatus,
} from "@/lib/ai/gateway.server";
import { toAiErrorPayload, AiGatewayError } from "@/lib/ai/errors";
import { randomUUID } from "node:crypto";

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

export async function POST(request: Request): Promise<Response> {
  const requestId = randomUUID();
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return new Response(
      JSON.stringify({
        ok: false,
        error: toAiErrorPayload(
          new AiGatewayError("validation_error", "Invalid JSON request body."),
          requestId,
        ),
      }),
      { status: 400, headers: jsonHeaders() },
    );
  }

  if (!body || typeof body !== "object") {
    return new Response(
      JSON.stringify({
        ok: false,
        error: toAiErrorPayload(
          new AiGatewayError("validation_error", "Request body must be a JSON object."),
          requestId,
        ),
      }),
      { status: 400, headers: jsonHeaders() },
    );
  }

  const operation = (body as { operation?: unknown }).operation;
  const deps = { req: request, signal: request.signal };

  let result;
  if (operation === "text") {
    result = await executeAiText(body, deps);
  } else if (operation === "transcription") {
    result = await executeAiTranscription(body, deps);
  } else if (operation === "speech") {
    result = await executeAiSpeech(body, deps);
  } else if (operation === "vision") {
    result = await executeAiVision(body, deps);
  } else {
    return new Response(
      JSON.stringify({
        ok: false,
        error: toAiErrorPayload(
          new AiGatewayError(
            "unsupported_operation",
            "Supported operations are: text, transcription, speech, vision.",
          ),
          requestId,
        ),
      }),
      { status: 400, headers: jsonHeaders() },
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
