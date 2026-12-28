/**
 * Shared TypeScript contracts for the Marvedge AI Gateway.
 */

export type AiOperation = "text" | "transcription" | "speech" | "vision";

export type TranscriptionTimingSource = "provider" | "estimated";

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface AiTranscriptionResult {
  text: string;
  timingSource: TranscriptionTimingSource;
  segments?: TranscriptionSegment[];
}

export type AiProviderName = "openai" | "lovable" | "gemini" | "mock";

export type AiOutcome =
  | "success"
  | "validation_error"
  | "rate_limited"
  | "bot_blocked"
  | "budget_exceeded"
  | "provider_error"
  | "timeout"
  | "misconfigured"
  | "mock";

export type AiUsageSource =
  | "provider_reported"
  | "estimated"
  | "unavailable"
  | "mock";

export type AiCostStatus =
  | "actual_usage_priced"
  | "estimated_only"
  | "unknown_pricing"
  | "zero_mock"
  | "zero_not_executed";

export type AiGatewayErrorCode =
  | "validation_error"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "bot_blocked"
  | "budget_exceeded"
  | "provider_error"
  | "timeout"
  | "misconfigured"
  | "unsupported_operation";

export interface AiErrorPayload {
  code: AiGatewayErrorCode;
  message: string;
  status: number;
  retryAfter?: number;
  requestId: string;
}

export interface AiSuccessMeta {
  requestId: string;
  provider: AiProviderName;
  model: string;
  operation: AiOperation;
  isMock: boolean;
  usage: AiUsageMetrics;
  cost: AiCostAssessment;
}

export type AiGatewayResult<T> =
  | { ok: true; data: T; meta: AiSuccessMeta }
  | { ok: false; error: AiErrorPayload };

export interface AiUsageMetrics {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  audioSeconds?: number;
  characterCount?: number;
  usageSource: AiUsageSource;
}

export interface AiCostAssessment {
  estimatedCostMicrousd: number;
  costStatus: AiCostStatus;
  reservationMicrousd: number;
}

// ---------------------------------------------------------------------------
// Provider Adapter Contracts
// ---------------------------------------------------------------------------

export interface AdapterTextRequest {
  tool: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface AdapterTextResponse {
  text: string;
  model: string;
  usage: AiUsageMetrics;
  isMock?: boolean;
}

export interface AdapterTranscriptionRequest {
  audioBytes: Uint8Array;
  base64Audio: string;
  mimeType: string;
  filename: string;
}

export interface AdapterTranscriptionResponse {
  text: string;
  model: string;
  usage: AiUsageMetrics;
  timingSource?: TranscriptionTimingSource;
  segments?: TranscriptionSegment[];
  isMock?: boolean;
}

export interface AdapterSpeechRequest {
  text: string;
  voice: string;
  format: "wav" | "mp3";
}

export interface AdapterSpeechResponse {
  audioBase64: string;
  mimeType: string;
  model: string;
  usage: AiUsageMetrics;
  isMock?: boolean;
}

export type SupportedVisionMimeType = "image/png" | "image/jpeg" | "image/webp";

export interface VisionImageInput {
  index: number;
  name: string;
  mimeType: SupportedVisionMimeType;
  base64Data: string;
  byteLength: number;
  note?: string;
}

export interface AdapterVisionRequest {
  tool: string;
  systemPrompt: string;
  userPrompt: string;
  images: VisionImageInput[];
  temperature?: number;
  maxTokens?: number;
}

export interface AdapterVisionResponse {
  text: string;
  model: string;
  usage: AiUsageMetrics;
  isMock?: boolean;
}

export interface AiProviderAdapter {
  readonly provider: AiProviderName;
  supports(operation: AiOperation): boolean;
  generateText(req: AdapterTextRequest, signal: AbortSignal): Promise<AdapterTextResponse>;
  transcribeAudio(
    req: AdapterTranscriptionRequest,
    signal: AbortSignal,
  ): Promise<AdapterTranscriptionResponse>;
  generateSpeech(req: AdapterSpeechRequest, signal: AbortSignal): Promise<AdapterSpeechResponse>;
  analyzeImages?(req: AdapterVisionRequest, signal: AbortSignal): Promise<AdapterVisionResponse>;
}

// ---------------------------------------------------------------------------
// Usage & Budget Store Contracts
// ---------------------------------------------------------------------------

export interface BudgetReservation {
  allowed: boolean;
  remainingMicrousd: number;
  spentMicrousd: number;
  reservedMicrousd: number;
}

export interface AiUsageLogRecord {
  requestId: string;
  timestamp: string;
  operation: AiOperation;
  tool: string;
  provider: AiProviderName;
  model: string;
  outcome: AiOutcome;
  usageSource: AiUsageSource;
  inputTokens?: number;
  outputTokens?: number;
  audioSeconds?: number;
  characterCount?: number;
  estimatedCostMicrousd: number;
  costStatus: AiCostStatus;
  durationMs: number;
  visitorHash?: string | null;
  ipHash?: string | null;
  isMock: boolean;
  errorCode?: AiGatewayErrorCode;
}
