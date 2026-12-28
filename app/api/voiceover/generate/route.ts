import {
  MAX_VOICEOVER_REQUEST_BODY_BYTES,
  processVoiceoverGenerateRequest,
  resolveConfiguredVoiceoverProviderId,
} from "@/lib/voiceover/gateway";
import { isPublicVoiceoverEnabled } from "@/lib/voiceover/config";
import {
  acquireVoiceoverConcurrencySlot,
  checkVoiceoverRateLimit,
} from "@/lib/voiceover/ratelimit.server";

export const maxDuration = 60;

function buildResponseHeaders(params: {
  providerId: string;
  isMock: boolean;
  rateLimitBackend?: string;
  rateLimitRemaining?: number;
  retryAfterSeconds?: number;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Marvedge-TTS-Provider": params.providerId,
    "X-Marvedge-Gateway-Mode": params.isMock
      ? "mock_gateway"
      : "provider_gateway",
    "X-Marvedge-Implementation-Status": params.isMock
      ? "Mock implementation"
      : "Provider-integrated",
  };

  if (params.rateLimitBackend) {
    headers["X-Marvedge-RateLimit-Backend"] = params.rateLimitBackend;
  }
  if (params.rateLimitRemaining !== undefined) {
    headers["X-RateLimit-Remaining"] = String(params.rateLimitRemaining);
  }
  if (params.retryAfterSeconds && params.retryAfterSeconds > 0) {
    headers["Retry-After"] = String(params.retryAfterSeconds);
  }

  return headers;
}

export async function POST(request: Request): Promise<Response> {
  const activeProvider = resolveConfiguredVoiceoverProviderId();
  const isMockProvider = activeProvider === "mock";

  if (!isPublicVoiceoverEnabled()) {
    return Response.json(
      {
        ok: false,
        error: {
          code: "FEATURE_DISABLED",
          message:
            "AI Voiceover Generator is currently disabled pending release approval.",
          retryable: false,
        },
      },
      {
        status: 503,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
        }),
      }
    );
  }

  // 1. Enforce raw HTTP request body size limit before reading full body
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_VOICEOVER_REQUEST_BODY_BYTES
    ) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "PAYLOAD_SAFETY_LIMIT_EXCEEDED",
            message: `Request body size (${contentLength.toLocaleString()} bytes) exceeds the ${MAX_VOICEOVER_REQUEST_BODY_BYTES.toLocaleString()}-byte server safety boundary.`,
            field: "text",
            retryable: false,
          },
        },
        {
          status: 413,
          headers: buildResponseHeaders({
            providerId: activeProvider,
            isMock: isMockProvider,
          }),
        }
      );
    }
  }

  let rawBodyText: string;
  try {
    rawBodyText = await request.text();
  } catch {
    return Response.json(
      {
        ok: false,
        error: {
          code: "INVALID_JSON",
          message: "Unable to read request body stream.",
          retryable: false,
        },
      },
      {
        status: 400,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
        }),
      }
    );
  }

  const rawBodyBytes = new TextEncoder().encode(rawBodyText).byteLength;
  if (rawBodyBytes > MAX_VOICEOVER_REQUEST_BODY_BYTES) {
    return Response.json(
      {
        ok: false,
        error: {
          code: "PAYLOAD_SAFETY_LIMIT_EXCEEDED",
          message: `Request body size (${rawBodyBytes.toLocaleString()} bytes) exceeds the ${MAX_VOICEOVER_REQUEST_BODY_BYTES.toLocaleString()}-byte server safety boundary.`,
          field: "text",
          retryable: false,
        },
      },
      {
        status: 413,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
        }),
      }
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBodyText);
  } catch {
    return Response.json(
      {
        ok: false,
        error: {
          code: "INVALID_JSON",
          message:
            "Malformed JSON request body. Send a valid JSON payload matching VoiceoverGenerateRequest ({ text, voiceId, tone }).",
          retryable: false,
        },
      },
      {
        status: 400,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
        }),
      }
    );
  }

  // 2. Enforce server-side per-client rate limits (fail closed with 503 if rate-limit backend or trusted client identity is unavailable)
  const rateLimitDecision = await checkVoiceoverRateLimit(request);
  if (!rateLimitDecision.allowed) {
    const isInfraFailure = rateLimitDecision.httpStatus === 503;
    return Response.json(
      {
        ok: false,
        error: {
          code:
            rateLimitDecision.errorCode ??
            (isInfraFailure ? "SERVICE_UNAVAILABLE" : "RATE_LIMITED"),
          message:
            rateLimitDecision.reason ??
            (isInfraFailure
              ? "Voiceover rate-limit service is temporarily unavailable. Please retry shortly."
              : "Too many voiceover generation requests. Please wait before retrying."),
          retryable: true,
          retryAfterSeconds: rateLimitDecision.retryAfterSeconds,
        },
      },
      {
        status: rateLimitDecision.httpStatus,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
          rateLimitBackend: rateLimitDecision.backend,
          rateLimitRemaining: isInfraFailure ? undefined : 0,
          retryAfterSeconds: rateLimitDecision.retryAfterSeconds,
        }),
      }
    );
  }

  // 3. Enforce per-process CPU concurrency guard with guaranteed cleanup
  const concurrencySlot = acquireVoiceoverConcurrencySlot();
  if (!concurrencySlot.acquired) {
    return Response.json(
      {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message:
            "Voiceover synthesis engine is currently busy with concurrent jobs. Please retry in a few seconds.",
          retryable: true,
          retryAfterSeconds: concurrencySlot.retryAfterSeconds,
        },
      },
      {
        status: 429,
        headers: buildResponseHeaders({
          providerId: activeProvider,
          isMock: isMockProvider,
          rateLimitBackend: rateLimitDecision.backend,
          rateLimitRemaining: rateLimitDecision.remaining,
          retryAfterSeconds: concurrencySlot.retryAfterSeconds,
        }),
      }
    );
  }

  try {
    const result = await processVoiceoverGenerateRequest(parsedBody, {
      signal: request.signal,
    });

    const responseIsMock =
      result.body.ok ? result.body.isMockResponse : isMockProvider;
    const responseProvider =
      result.body.ok && result.body.providerId
        ? result.body.providerId
        : activeProvider;

    return Response.json(result.body, {
      status: result.httpStatus,
      headers: buildResponseHeaders({
        providerId: responseProvider,
        isMock: responseIsMock,
        rateLimitBackend: rateLimitDecision.backend,
        rateLimitRemaining: rateLimitDecision.remaining,
        retryAfterSeconds:
          !result.body.ok ? result.body.error.retryAfterSeconds : undefined,
      }),
    });
  } finally {
    concurrencySlot.release();
  }
}
