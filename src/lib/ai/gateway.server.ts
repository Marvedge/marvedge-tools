import "server-only";

import { randomUUID } from "node:crypto";
import { createGeminiAdapter } from "./adapters/gemini";
import { createMockAiAdapter, MOCK_MODEL_ID } from "./adapters/mock";
import { createOpenAiCompatibleAdapter } from "./adapters/openai-compatible";
import {
  checkAndEmitSpendAlertsPersistent,
  type SpendAlertDeduper,
  type SpendAlertEvent,
} from "./alerts.server";
import { getBotProtectionConfig, verifyBotProtection } from "./bot-protection.server";
import { AiGatewayError, sanitizeErrorMessage, toAiErrorPayload } from "./errors";
import {
  isProductionStrictSecurity,
  resolveAiRequestIdentity,
  type AiRequestIdentity,
} from "./identity.server";
import {
  assessCompletedCost,
  estimateReservationMicrousd,
  getDailySpendCapMicrousd,
} from "./pricing";
import { AI_PROMPTS } from "./prompts";
import {
  getAiRateLimits,
  resolveAccountingStore,
  type AiAccountingStore,
} from "./store.server";
import { isPublicVoiceoverEnabled } from "../voiceover/config";
import type {
  AiCostAssessment,
  AiGatewayResult,
  AiOperation,
  AiOutcome,
  AiProviderAdapter,
  AiProviderName,
  AiTranscriptionResult,
  AiUsageMetrics,
  TranscriptionSegment,
  TranscriptionTimingSource,
} from "./types";
import {
  validateSpeechRequest,
  validateTextRequest,
  validateTranscriptionRequest,
  validateVisionRequest,
} from "./validation";

export const AI_CONFIG_ERROR =
  "AI provider is not configured. Set OPENAI_API_KEY (or LOVABLE_API_KEY / GEMINI_API_KEY) in .env.local, or enable AI_MOCK_MODE=true for local preview.";

export interface AiProviderConfig {
  provider: AiProviderName;
  apiKey: string;
  baseUrl: string;
  model: string;
  transcriptionModel: string;
  speechModel: string;
}

export function getAiConfig(): AiProviderConfig | null {
  const forcedProvider = process.env["AI_PROVIDER"]?.toLowerCase().trim();
  const openaiKey = process.env["OPENAI_API_KEY"]?.trim();
  const lovableKey = process.env["LOVABLE_API_KEY"]?.trim();
  const geminiKey =
    process.env["GEMINI_API_KEY"]?.trim() ||
    process.env["GOOGLE_GENERATIVE_AI_API_KEY"]?.trim();

  const buildOpenAi = (): AiProviderConfig | null =>
    openaiKey
      ? {
          provider: "openai",
          apiKey: openaiKey,
          baseUrl: process.env["OPENAI_BASE_URL"]?.trim() || "https://api.openai.com/v1",
          model: process.env["OPENAI_MODEL"]?.trim() || "gpt-4o-mini",
          transcriptionModel: process.env["OPENAI_STT_MODEL"]?.trim() || "whisper-1",
          speechModel: process.env["OPENAI_TTS_MODEL"]?.trim() || "gpt-4o-mini-tts",
        }
      : null;

  const buildLovable = (): AiProviderConfig | null =>
    lovableKey
      ? {
          provider: "lovable",
          apiKey: lovableKey,
          baseUrl: "https://ai.gateway.lovable.dev/v1",
          model: "openai/gpt-4o-mini",
          transcriptionModel: "openai/gpt-transcribe",
          speechModel: "google/gemini-3.1-flash-tts-preview",
        }
      : null;

  const buildGemini = (): AiProviderConfig | null =>
    geminiKey
      ? {
          provider: "gemini",
          apiKey: geminiKey,
          baseUrl: "https://generativelanguage.googleapis.com/v1beta",
          model: process.env["GEMINI_MODEL"]?.trim() || "gemini-3.5-flash-lite",
          transcriptionModel:
            process.env["GEMINI_STT_MODEL"]?.trim() ||
            process.env["GEMINI_MODEL"]?.trim() ||
            "gemini-3.5-flash-lite",
          speechModel: process.env["GEMINI_TTS_MODEL"]?.trim() || "gemini-3.8-flash-tts",
        }
      : null;

  if (forcedProvider === "openai") return buildOpenAi();
  if (forcedProvider === "lovable") return buildLovable();
  if (forcedProvider === "gemini") return buildGemini();

  return buildOpenAi() ?? buildLovable() ?? buildGemini();
}

export function isPreviewModeEnabled(): boolean {
  return process.env["AI_PREVIEW_MODE"] === "true";
}

export function isMockModeRequested(): boolean {
  return (
    process.env["AI_GATEWAY_MODE"]?.toLowerCase() === "mock" ||
    process.env["AI_MOCK_MODE"] === "true"
  );
}

export function getOperationTimeoutMs(operation: AiOperation): number {
  const envName =
    operation === "text"
      ? "AI_TIMEOUT_TEXT_MS"
      : operation === "transcription"
        ? "AI_TIMEOUT_TRANSCRIPTION_MS"
        : operation === "vision"
          ? "AI_TIMEOUT_VISION_MS"
          : "AI_TIMEOUT_SPEECH_MS";

  const fallback =
    operation === "transcription" || operation === "vision" ? 50_000 : 30_000;
  const raw = process.env[envName];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 500 && parsed <= 300_000 ? parsed : fallback;
}

export interface GatewayDeps {
  req?: Request;
  store?: AiAccountingStore;
  db?: unknown;
  adapter?: AiProviderAdapter;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  now?: () => Date;
  identity?: AiRequestIdentity;
  bypassBotCheckForInternalCaller?: boolean;
  /** Server-only opt-in for trusted helpers (`service.server.ts`); never sourced from request input. */
  allowSystemPromptOverride?: boolean;
  alertDeduper?: SpendAlertDeduper;
  onSpendAlert?: (event: SpendAlertEvent) => void;
}

export interface GatewayStatus {
  configured: boolean;
  mode: "live" | "mock" | "unconfigured";
  provider: AiProviderName | null;
  previewMode: boolean;
  botProtectionRequired: boolean;
  turnstileSiteKey?: string;
  botProtectionMisconfigured?: boolean;
  limits: {
    maxTextChars: number;
    maxAudioBytes: number;
    maxSpeechChars: number;
    dailySpendCapUsd: number;
  };
}

export async function getAiGatewayStatus(deps?: {
  req?: Request;
  issueVisitorCookie?: boolean;
}): Promise<{ status: GatewayStatus; issuedCookieHeader?: string }> {
  const mockRequested = isMockModeRequested();
  const previewMode = isPreviewModeEnabled();
  const botCfg = getBotProtectionConfig();
  const dailyCapUsd = getDailySpendCapMicrousd() / 1_000_000;

  let issuedCookieHeader: string | undefined;
  try {
    const id = await resolveAiRequestIdentity({
      req: deps?.req,
      issueIfMissing: deps?.issueVisitorCookie ?? true,
    });
    issuedCookieHeader = id.issuedCookieHeader;
  } catch {
    // Status check should never crash if signing salt is unset in unconfigured setup
  }

  if (mockRequested && (process.env["NODE_ENV"] !== "production" || previewMode)) {
    return {
      issuedCookieHeader,
      status: {
        configured: true,
        mode: "mock",
        provider: "mock",
        previewMode,
        botProtectionRequired: botCfg.required,
        turnstileSiteKey: botCfg.turnstileSiteKey,
        botProtectionMisconfigured: botCfg.misconfigured,
        limits: {
          maxTextChars: 40_000,
          maxAudioBytes: 24 * 1024 * 1024,
          maxSpeechChars: 4_000,
          dailySpendCapUsd: dailyCapUsd,
        },
      },
    };
  }

  const liveCfg = getAiConfig();
  return {
    issuedCookieHeader,
    status: {
      configured: Boolean(liveCfg),
      mode: liveCfg ? "live" : "unconfigured",
      provider: liveCfg?.provider ?? null,
      previewMode,
      botProtectionRequired: botCfg.required,
      turnstileSiteKey: botCfg.turnstileSiteKey,
      botProtectionMisconfigured: botCfg.misconfigured,
      limits: {
        maxTextChars: 40_000,
        maxAudioBytes: 24 * 1024 * 1024,
        maxSpeechChars: 4_000,
        dailySpendCapUsd: dailyCapUsd,
      },
    },
  };
}

function resolveAdapter(deps?: GatewayDeps): {
  adapter: AiProviderAdapter;
  model: string;
  isMock: boolean;
} {
  if (deps?.adapter) {
    return {
      adapter: deps.adapter,
      model: deps.adapter.provider === "mock" ? MOCK_MODEL_ID : "custom-adapter",
      isMock: deps.adapter.provider === "mock",
    };
  }

  const mockRequested = isMockModeRequested();
  const previewMode = isPreviewModeEnabled();

  if (mockRequested) {
    if (process.env["NODE_ENV"] === "production" && !previewMode) {
      throw new AiGatewayError(
        "misconfigured",
        "Mock mode cannot be enabled in production without AI_PREVIEW_MODE=true.",
      );
    }
    return {
      adapter: createMockAiAdapter(),
      model: MOCK_MODEL_ID,
      isMock: true,
    };
  }

  const cfg = getAiConfig();
  if (!cfg) {
    throw new AiGatewayError("misconfigured", AI_CONFIG_ERROR);
  }

  if (cfg.provider === "openai" || cfg.provider === "lovable") {
    return {
      adapter: createOpenAiCompatibleAdapter({
        provider: cfg.provider,
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
        textModel: cfg.model,
        transcriptionModel: cfg.transcriptionModel,
        speechModel: cfg.speechModel,
        fetchFn: deps?.fetchFn,
      }),
      model: cfg.model,
      isMock: false,
    };
  }

  if (cfg.provider === "gemini") {
    return {
      adapter: createGeminiAdapter({
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
        textModel: cfg.model,
        transcriptionModel: cfg.transcriptionModel,
        speechModel: cfg.speechModel,
        fetchFn: deps?.fetchFn,
      }),
      model: cfg.model,
      isMock: false,
    };
  }

  throw new AiGatewayError("misconfigured", AI_CONFIG_ERROR);
}

function getModelForOperation(
  adapter: AiProviderAdapter,
  operation: AiOperation,
): string {
  if (adapter.provider === "mock") return MOCK_MODEL_ID;
  const cfg = getAiConfig();
  if (!cfg) return "unknown";
  if (operation === "text" || operation === "vision") return cfg.model;
  if (operation === "transcription") return cfg.transcriptionModel;
  return cfg.speechModel;
}

function utcDayString(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function settleReservationSafely(params: {
  store: AiAccountingStore;
  requestId: string;
  day: string;
  reservedMicrousd: number;
  actualMicrousd: number;
  incrementRequests: boolean;
}): Promise<boolean> {
  // Attempt settlement up to 2 times (initial + 1 bounded retry).
  // Both SQL (ai_budget_settlements PK) and InMemoryStore enforce strict idempotency on requestId.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await params.store.settleBudget(
        params.requestId,
        params.day,
        params.reservedMicrousd,
        params.actualMicrousd,
        params.incrementRequests,
      );
      if (res.ok) {
        return true;
      }
    } catch {
      // Fall through to retry / safe alert logging
    }
  }

  console.error(
    JSON.stringify({
      event: "ai_budget_settlement_failed",
      request_id: params.requestId,
      day: params.day,
      reserved_microusd: params.reservedMicrousd,
      actual_microusd: params.actualMicrousd,
    }),
  );
  return false;
}

async function runWithGatewayPipeline<TInput, TResult>(params: {
  operation: AiOperation;
  tool: string;
  rawInput: unknown;
  deps?: GatewayDeps;
  validate: (raw: unknown) => TInput;
  extractBotFields: (input: TInput) => { botToken?: string; honeypot?: string };
  estimateReserve: (input: TInput, provider: AiProviderName, model: string) => number;
  invokeAdapter: (
    adapter: AiProviderAdapter,
    input: TInput,
    signal: AbortSignal,
  ) => Promise<{ result: TResult; model: string; usage: AiUsageMetrics; isMock?: boolean }>;
}): Promise<{
  response: AiGatewayResult<TResult>;
  issuedCookieHeader?: string;
}> {
  const requestId = randomUUID();
  const startMs = Date.now();
  const now = params.deps?.now ? params.deps.now() : new Date();
  const day = utcDayString(now);

  let providerName: AiProviderName = "openai";
  let modelName = "unknown";
  let isMock = false;
  let identity: AiRequestIdentity | undefined = params.deps?.identity;
  let store: AiAccountingStore | undefined;
  let reservedMicrousd = 0;
  let dailyCapMicrousd = getDailySpendCapMicrousd();
  let lastKnownSpentMicrousd = 0;
  let lastKnownReservedMicrousd = 0;
  let budgetSettled = false;

  const evaluateSpendAlertsSafely = async (opts: {
    budgetExceeded?: boolean;
    fallbackSpentMicrousd: number;
    fallbackReservedMicrousd: number;
  }) => {
    try {
      const snapshot = store?.getBudgetSnapshot ? await store.getBudgetSnapshot(day) : null;
      const spentMicrousd = snapshot ? snapshot.spentMicrousd : opts.fallbackSpentMicrousd;
      const reservedMicrousdVal = snapshot ? snapshot.reservedMicrousd : opts.fallbackReservedMicrousd;
      await checkAndEmitSpendAlertsPersistent({
        day,
        spentMicrousd,
        reservedMicrousd: reservedMicrousdVal,
        capMicrousd: dailyCapMicrousd,
        budgetExceeded: opts.budgetExceeded,
        now,
        deduper: params.deps?.alertDeduper,
        claimOnce: store?.claimSpendAlertOnce
          ? (key) => store!.claimSpendAlertOnce!(key)
          : undefined,
        acquireWebhookDelivery: store?.acquireAlertWebhookDelivery
          ? (key, maxAttempts) => store!.acquireAlertWebhookDelivery!(key, maxAttempts)
          : undefined,
        markWebhookDelivered: store?.markAlertWebhookDelivered
          ? (key) => store!.markAlertWebhookDelivered!(key)
          : undefined,
        webhookTimeoutMs: 1_500,
        webhookMaxAttemptsPerCall: 1,
        onAlert: params.deps?.onSpendAlert,
        fetchFn: params.deps?.fetchFn,
      });
    } catch {
      // Spend alert emission must never break primary AI execution or error handling
    }
  };

  const safeLog = async (logParams: {
    outcome: AiOutcome;
    usage: AiUsageMetrics;
    cost: AiCostAssessment;
    errorCode?: AiGatewayError["code"];
  }) => {
    const durationMs = Math.max(0, Date.now() - startMs);
    const record = {
      requestId,
      timestamp: new Date().toISOString(),
      operation: params.operation,
      tool: params.tool,
      provider: providerName,
      model: modelName,
      outcome: logParams.outcome,
      usageSource: logParams.usage.usageSource,
      inputTokens: logParams.usage.inputTokens,
      outputTokens: logParams.usage.outputTokens,
      audioSeconds: logParams.usage.audioSeconds,
      characterCount: logParams.usage.characterCount,
      estimatedCostMicrousd: logParams.cost.estimatedCostMicrousd,
      costStatus: logParams.cost.costStatus,
      durationMs,
      visitorHash: identity?.visitorHash ?? null,
      ipHash: identity?.ipHash ?? null,
      isMock,
      errorCode: logParams.errorCode,
    };

    if (store) {
      await store.logUsage(record);
    } else {
      // Emit operational console log even before store resolution (never throw)
      console.info(
        JSON.stringify({
          event: "ai_gateway_request",
          request_id: record.requestId,
          timestamp: record.timestamp,
          operation: record.operation,
          tool: record.tool,
          provider: record.provider,
          model: record.model,
          outcome: record.outcome,
          usage_source: record.usageSource,
          estimated_cost_microusd: record.estimatedCostMicrousd,
          cost_status: record.costStatus,
          duration_ms: record.durationMs,
          is_mock: record.isMock,
          error_code: record.errorCode ?? null,
        }),
      );
    }
  };

  try {
    // 1. Resolve adapter & mode (blocks unsafe mock mode in strict production)
    const resolvedAdapter = resolveAdapter(params.deps);
    providerName = resolvedAdapter.adapter.provider;
    isMock = resolvedAdapter.isMock;
    modelName = getModelForOperation(resolvedAdapter.adapter, params.operation);

    if (!resolvedAdapter.adapter.supports(params.operation)) {
      throw new AiGatewayError(
        "unsupported_operation",
        `Provider ${providerName} does not support ${params.operation}.`,
      );
    }

    // 2. Validate payload structure, sizes, and binary media magic bytes
    const validated = params.validate(params.rawInput);

    // 3. Resolve visitor & trusted IP identity
    if (!identity) {
      identity = await resolveAiRequestIdentity({
        req: params.deps?.req,
        issueIfMissing: true,
      });
    }

    // 4. Bot & origin protection
    if (!params.deps?.bypassBotCheckForInternalCaller) {
      const botFields = params.extractBotFields(validated);
      await verifyBotProtection({
        identity,
        botToken: botFields.botToken,
        honeypot: botFields.honeypot,
        fetchFn: params.deps?.fetchFn,
        isMockMode: isMock,
      });
    }

    // 5. Resolve accounting & rate-limit store (fail-closed in production)
    store = resolveAccountingStore({
      store: params.deps?.store,
      db: params.deps?.db,
      isMockMode: isMock,
    });

    // 6. Enforce per-visitor and per-IP rate limits
    const limits = getAiRateLimits();
    const enforceStoreRateLimit = async (
      bucketPrefix: string,
      key: string,
      windowSeconds: number,
      limit: number,
      deniedMessage: (retryAfter: number) => string,
    ) => {
      let rl;
      try {
        rl = await store!.checkRateLimit(key, windowSeconds, limit);
      } catch (err) {
        if (err instanceof AiGatewayError) throw err;

        const diagnostic = err as { name?: string; code?: string; message?: string };
        console.error(
          JSON.stringify({
            event: "ai_rate_limit_storage_error",
            operation: params.operation,
            tool: params.tool,
            bucket_prefix: bucketPrefix,
            error_name: diagnostic?.name ?? "UnknownError",
            error_code: diagnostic?.code ?? null,
            error_message: sanitizeErrorMessage(
              diagnostic?.message ?? "No error message",
            ),
          }),
        );

        throw new AiGatewayError(
          "misconfigured",
          "Rate-limit service temporarily unavailable. Please try again.",
          { status: 503, cause: err },
        );
      }

      if (!rl.allowed) {
        throw new AiGatewayError("rate_limited", deniedMessage(rl.retryAfter), {
          retryAfter: rl.retryAfter,
        });
      }
    };

    if (identity.visitorHash) {
      await enforceStoreRateLimit(
        "ai_vis_min",
        `ai_vis_min:${identity.visitorHash}`,
        limits.visitorMinute.windowSeconds,
        limits.visitorMinute.limit,
        (retryAfter) =>
          `Too many AI requests from your session. Try again in ${retryAfter}s.`,
      );

      await enforceStoreRateLimit(
        "ai_vis_hr",
        `ai_vis_hr:${identity.visitorHash}`,
        limits.visitorHour.windowSeconds,
        limits.visitorHour.limit,
        (retryAfter) =>
          `Hourly visitor AI limit reached. Try again in ${retryAfter}s.`,
      );
    }

    if (identity.ipHash) {
      if (!identity.hadValidVisitorCookie) {
        await enforceStoreRateLimit(
          "ai_cookieless_ip",
          `ai_cookieless_ip:${identity.ipHash}`,
          limits.cookielessIpMinute.windowSeconds,
          limits.cookielessIpMinute.limit,
          (retryAfter) =>
            `Too many unverified requests from this network. Try again in ${retryAfter}s.`,
        );
      }

      await enforceStoreRateLimit(
        "ai_ip_min",
        `ai_ip_min:${identity.ipHash}`,
        limits.ipMinute.windowSeconds,
        limits.ipMinute.limit,
        (retryAfter) =>
          `Network rate limit exceeded. Try again in ${retryAfter}s.`,
      );

      await enforceStoreRateLimit(
        "ai_ip_hr",
        `ai_ip_hr:${identity.ipHash}`,
        limits.ipHour.windowSeconds,
        limits.ipHour.limit,
        (retryAfter) =>
          `Hourly network AI limit reached. Try again in ${retryAfter}s.`,
      );
    } else if (!identity.hadValidVisitorCookie) {
      if (isProductionStrictSecurity()) {
        throw new AiGatewayError(
          "rate_limited",
          "Unable to verify request rate limit identity.",
          { status: 403, retryAfter: 60 },
        );
      }
      await enforceStoreRateLimit(
        "ai_unidentified_fallback",
        "ai_unidentified_fallback",
        limits.cookielessIpMinute.windowSeconds,
        limits.cookielessIpMinute.limit,
        (retryAfter) =>
          `Too many unverified requests. Try again in ${retryAfter}s.`,
      );
    }

    // 7. Atomic daily spend cap pre-call reservation
    dailyCapMicrousd = getDailySpendCapMicrousd();
    const rawReserve = params.estimateReserve(validated, providerName, modelName);
    const candidateReserve = isMock ? 0 : Math.max(1, rawReserve);

    if (!isMock) {
      const reservation = await store.reserveBudget(day, candidateReserve, dailyCapMicrousd);
      lastKnownSpentMicrousd = reservation.spentMicrousd;
      lastKnownReservedMicrousd = reservation.reservedMicrousd;
      if (!reservation.allowed) {
        await evaluateSpendAlertsSafely({
          budgetExceeded: true,
          fallbackSpentMicrousd: reservation.spentMicrousd,
          fallbackReservedMicrousd: reservation.reservedMicrousd,
        });
        throw new AiGatewayError(
          "budget_exceeded",
          "Daily AI usage budget has been reached. Please try again tomorrow.",
          { status: 429 },
        );
      }
      reservedMicrousd = candidateReserve;
      await evaluateSpendAlertsSafely({
        fallbackSpentMicrousd: reservation.spentMicrousd,
        fallbackReservedMicrousd: reservation.reservedMicrousd,
      });
    }

    // 8. Execute provider adapter with strict timeout & cancellation
    const timeoutMs = getOperationTimeoutMs(params.operation);
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    params.deps?.signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let adapterOut: {
      result: TResult;
      model: string;
      usage: AiUsageMetrics;
      isMock?: boolean;
    };

    try {
      adapterOut = await params.invokeAdapter(
        resolvedAdapter.adapter,
        validated,
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
      params.deps?.signal?.removeEventListener("abort", onExternalAbort);
    }

    modelName = adapterOut.model || modelName;
    const finalIsMock = Boolean(adapterOut.isMock ?? isMock);
    isMock = finalIsMock;

    // 9. Assess cost & atomically settle budget reservation (mark settled ONLY after success)
    const cost = assessCompletedCost({
      operation: params.operation,
      provider: providerName,
      model: modelName,
      usage: adapterOut.usage,
      reservationMicrousd: reservedMicrousd,
    });

    if (reservedMicrousd > 0) {
      budgetSettled = await settleReservationSafely({
        store,
        requestId,
        day,
        reservedMicrousd,
        actualMicrousd: cost.estimatedCostMicrousd,
        incrementRequests: true,
      });
      if (budgetSettled) {
        await evaluateSpendAlertsSafely({
          fallbackSpentMicrousd: lastKnownSpentMicrousd + cost.estimatedCostMicrousd,
          fallbackReservedMicrousd: Math.max(0, lastKnownReservedMicrousd - reservedMicrousd),
        });
      }
    }

    await safeLog({
      outcome: finalIsMock ? "mock" : "success",
      usage: adapterOut.usage,
      cost,
    });

    return {
      issuedCookieHeader: identity.issuedCookieHeader,
      response: {
        ok: true,
        data: adapterOut.result,
        meta: {
          requestId,
          provider: providerName,
          model: modelName,
          operation: params.operation,
          isMock: finalIsMock,
          usage: adapterOut.usage,
          cost,
        },
      },
    };
  } catch (err) {
    const gwErr =
      err instanceof AiGatewayError
        ? err
        : new AiGatewayError(
            "provider_error",
            "The AI request could not be completed. Please try again.",
            { cause: err },
          );

    // Release or conservatively settle any outstanding budget reservation safely (never throws)
    if (store && reservedMicrousd > 0 && !budgetSettled) {
      const settleAmount = gwErr.billedUncertain ? reservedMicrousd : 0;
      budgetSettled = await settleReservationSafely({
        store,
        requestId,
        day,
        reservedMicrousd,
        actualMicrousd: settleAmount,
        incrementRequests: gwErr.billedUncertain,
      });
      if (gwErr.billedUncertain) {
        await evaluateSpendAlertsSafely({
          fallbackSpentMicrousd: budgetSettled
            ? lastKnownSpentMicrousd + settleAmount
            : lastKnownSpentMicrousd,
          fallbackReservedMicrousd: budgetSettled
            ? Math.max(0, lastKnownReservedMicrousd - reservedMicrousd)
            : lastKnownReservedMicrousd,
        });
      }
    }

    const outcome: AiOutcome =
      gwErr.code === "validation_error" ||
      gwErr.code === "payload_too_large" ||
      gwErr.code === "unsupported_media_type" ||
      gwErr.code === "unsupported_operation"
        ? "validation_error"
        : gwErr.code === "rate_limited"
          ? "rate_limited"
          : gwErr.code === "bot_blocked"
            ? "bot_blocked"
            : gwErr.code === "budget_exceeded"
              ? "budget_exceeded"
              : gwErr.code === "timeout"
                ? "timeout"
                : gwErr.code === "misconfigured"
                  ? "misconfigured"
                  : "provider_error";

    const settledCostMicrousd = gwErr.billedUncertain ? reservedMicrousd : 0;
    await safeLog({
      outcome,
      usage: { usageSource: "unavailable" },
      cost: {
        estimatedCostMicrousd: settledCostMicrousd,
        costStatus: gwErr.billedUncertain ? "estimated_only" : "zero_not_executed",
        reservationMicrousd: reservedMicrousd,
      },
      errorCode: gwErr.code,
    });

    return {
      issuedCookieHeader: identity?.issuedCookieHeader,
      response: {
        ok: false,
        error: toAiErrorPayload(gwErr, requestId),
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Public Gateway Entry Points (Single Server Layer for All AI Calls)
// ---------------------------------------------------------------------------

export async function executeAiText(
  rawInput: unknown,
  deps?: GatewayDeps,
): Promise<{ response: AiGatewayResult<{ text: string }>; issuedCookieHeader?: string }> {
  const toolHint =
    typeof rawInput === "object" && rawInput !== null && "tool" in rawInput
      ? String((rawInput as { tool?: unknown }).tool ?? "unknown")
      : "unknown";

  const resolveSystemPrompt = (tool: string, candidate?: string): string | undefined =>
    deps?.allowSystemPromptOverride && candidate ? candidate : AI_PROMPTS[tool];

  return runWithGatewayPipeline({
    operation: "text",
    tool: toolHint,
    rawInput,
    deps,
    validate: validateTextRequest,
    extractBotFields: (v) => ({ botToken: v.botToken, honeypot: v.honeypot }),
    estimateReserve: (v, provider, model) =>
      estimateReservationMicrousd({
        operation: "text",
        provider,
        model,
        inputChars: v.input.length + (resolveSystemPrompt(v.tool, v.systemPrompt)?.length ?? 800),
        maxOutputTokens: v.maxTokens ?? 2000,
      }),
    invokeAdapter: async (adapter, v, signal) => {
      const systemPrompt = resolveSystemPrompt(v.tool, v.systemPrompt);
      if (!systemPrompt) {
        throw new AiGatewayError("unsupported_operation", `Unsupported AI tool: ${v.tool}`);
      }
      const res = await adapter.generateText(
        {
          tool: v.tool,
          systemPrompt,
          userPrompt: v.input,
          temperature: v.temperature,
          maxTokens: v.maxTokens,
        },
        signal,
      );
      return {
        result: { text: res.text },
        model: res.model,
        usage: res.usage,
        isMock: res.isMock,
      };
    },
  });
}

function normalizeTranscriptionSegments(
  segments: TranscriptionSegment[] | undefined,
): TranscriptionSegment[] | undefined {
  if (!Array.isArray(segments) || segments.length === 0) {
    return undefined;
  }
  const normalized = segments
    .filter(
      (s) =>
        Boolean(s) &&
        typeof s.text === "string" &&
        s.text.trim().length > 0 &&
        Number.isFinite(s.start) &&
        Number.isFinite(s.end) &&
        s.end > Math.max(0, s.start),
    )
    .map((s) => ({
      start: Math.max(0, s.start),
      end: s.end,
      text: s.text.trim(),
      ...(s.speaker?.trim() ? { speaker: s.speaker.trim() } : {}),
    }));
  return normalized.length > 0 ? normalized : undefined;
}

export async function executeAiTranscription(
  rawInput: unknown,
  deps?: GatewayDeps,
): Promise<{ response: AiGatewayResult<AiTranscriptionResult>; issuedCookieHeader?: string }> {
  return runWithGatewayPipeline({
    operation: "transcription",
    tool: "subtitle-generator",
    rawInput,
    deps,
    validate: validateTranscriptionRequest,
    extractBotFields: (v) => ({ botToken: v.botToken, honeypot: v.honeypot }),
    estimateReserve: (v, provider, model) =>
      estimateReservationMicrousd({
        operation: "transcription",
        provider,
        model,
        audioBytesLength: v.audioBytes.byteLength,
      }),
    invokeAdapter: async (adapter, v, signal) => {
      const res = await adapter.transcribeAudio(
        {
          audioBytes: v.audioBytes,
          base64Audio: v.base64Audio,
          mimeType: v.mimeType,
          filename: v.filename,
        },
        signal,
      );
      const segments = normalizeTranscriptionSegments(res.segments);
      const timingSource: TranscriptionTimingSource =
        segments && res.timingSource === "provider" ? "provider" : "estimated";
      return {
        result: {
          text: res.text,
          timingSource,
          ...(segments ? { segments } : {}),
        },
        model: res.model,
        usage: res.usage,
        isMock: res.isMock,
      };
    },
  });
}

export async function executeAiSpeech(
  rawInput: unknown,
  deps?: GatewayDeps,
): Promise<{
  response: AiGatewayResult<{ audioBase64: string; mimeType: string }>;
  issuedCookieHeader?: string;
}> {
  if (!isPublicVoiceoverEnabled()) {
    return {
      response: {
        ok: false,
        error: toAiErrorPayload(
          new AiGatewayError(
            "misconfigured",
            "AI speech synthesis is currently disabled pending release approval.",
            { status: 503 },
          ),
          randomUUID(),
        ),
      },
    };
  }
  return runWithGatewayPipeline({
    operation: "speech",
    tool: "voiceover-generator",
    rawInput,
    deps,
    validate: validateSpeechRequest,
    extractBotFields: (v) => ({ botToken: v.botToken, honeypot: v.honeypot }),
    estimateReserve: (v, provider, model) =>
      estimateReservationMicrousd({
        operation: "speech",
        provider,
        model,
        inputChars: v.text.length,
      }),
    invokeAdapter: async (adapter, v, signal) => {
      const res = await adapter.generateSpeech(
        {
          text: v.text,
          voice: v.voice,
          format: v.format,
        },
        signal,
      );
      return {
        result: { audioBase64: res.audioBase64, mimeType: res.mimeType },
        model: res.model,
        usage: res.usage,
        isMock: res.isMock,
      };
    },
  });
}

export async function executeAiVision(
  rawInput: unknown,
  deps?: GatewayDeps,
): Promise<{ response: AiGatewayResult<{ text: string }>; issuedCookieHeader?: string }> {
  const toolHint =
    typeof rawInput === "object" && rawInput !== null && "tool" in rawInput
      ? String((rawInput as { tool?: unknown }).tool ?? "screenshot-to-guide")
      : "screenshot-to-guide";

  return runWithGatewayPipeline({
    operation: "vision",
    tool: toolHint,
    rawInput,
    deps,
    validate: validateVisionRequest,
    extractBotFields: (v) => ({ botToken: v.botToken, honeypot: v.honeypot }),
    estimateReserve: (v, provider, model) =>
      estimateReservationMicrousd({
        operation: "vision",
        provider,
        model,
        inputChars: (v.goal.length || 40) + (AI_PROMPTS[v.tool]?.length ?? 1200),
        maxOutputTokens: v.maxTokens ?? 2500,
        imageCount: v.images.length,
      }),
    invokeAdapter: async (adapter, v, signal) => {
      if (!adapter.analyzeImages) {
        throw new AiGatewayError(
          "unsupported_operation",
          `Provider ${adapter.provider} does not support vision analysis.`,
        );
      }
      const systemPrompt = AI_PROMPTS[v.tool];
      if (!systemPrompt) {
        throw new AiGatewayError("unsupported_operation", `Unsupported vision tool: ${v.tool}`);
      }

      const userPrompt =
        v.tool === "product-description-generator"
          ? v.goal
          : [
              `Output Format: ${v.format}`,
              `Guide Goal: ${v.goal || "Follow the ordered workflow shown in the screenshots"}`,
              `Total Screenshots: ${v.images.length}`,
              "Ordered Screenshot Manifest:",
              v.images
                .map(
                  (img) =>
                    `- Screenshot ${img.index}: ${img.name}${img.note ? ` (User note: ${img.note})` : ""}`,
                )
                .join("\n"),
            ].join("\n");

      const res = await adapter.analyzeImages(
        {
          tool: v.tool,
          systemPrompt,
          userPrompt,
          images: v.images,
          temperature: v.temperature,
          maxTokens: v.maxTokens,
        },
        signal,
      );
      return {
        result: { text: res.text },
        model: res.model,
        usage: res.usage,
        isMock: res.isMock,
      };
    },
  });
}
