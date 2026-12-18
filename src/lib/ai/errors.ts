import type { AiErrorPayload, AiGatewayErrorCode } from "./types";

/**
 * Standard error class for the AI Gateway.
 * Maps cleanly to HTTP status codes and safe client-facing payloads.
 */
export class AiGatewayError extends Error {
  public readonly code: AiGatewayErrorCode;
  public readonly status: number;
  public readonly retryAfter?: number;
  public readonly billedUncertain: boolean;

  constructor(
    code: AiGatewayErrorCode,
    message: string,
    options?: {
      status?: number;
      retryAfter?: number;
      billedUncertain?: boolean;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = "AiGatewayError";
    this.code = code;
    this.status = options?.status ?? defaultStatusForCode(code);
    this.retryAfter = options?.retryAfter;
    this.billedUncertain = options?.billedUncertain ?? false;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function defaultStatusForCode(code: AiGatewayErrorCode): number {
  switch (code) {
    case "validation_error":
    case "unsupported_operation":
      return 400;
    case "bot_blocked":
      return 403;
    case "payload_too_large":
      return 413;
    case "unsupported_media_type":
      return 415;
    case "rate_limited":
      return 429;
    case "budget_exceeded":
      return 429;
    case "provider_error":
      return 502;
    case "misconfigured":
      return 503;
    case "timeout":
      return 504;
  }
}

/**
 * Redacts potential secrets, API keys, Bearer tokens, or query credentials
 * from any string before surfacing or logging.
 */
export function sanitizeErrorMessage(raw: string): string {
  return raw
    .replace(/(postgres(?:ql)?):\/\/[^:\s]+:[^@\s]+@/gi, "$1://[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|lovable_[A-Za-z0-9_-]{8,})\b/g, "[REDACTED]")
    .slice(0, 300);
}

export function toAiErrorPayload(err: unknown, requestId: string): AiErrorPayload {
  if (err instanceof AiGatewayError) {
    return {
      code: err.code,
      message: sanitizeErrorMessage(err.message),
      status: err.status,
      ...(err.retryAfter !== undefined ? { retryAfter: err.retryAfter } : {}),
      requestId,
    };
  }

  return {
    code: "provider_error",
    message: "The AI request could not be completed. Please try again.",
    status: 502,
    requestId,
  };
}
