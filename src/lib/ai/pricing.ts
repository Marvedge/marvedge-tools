import type { AiCostAssessment, AiOperation, AiProviderName, AiUsageMetrics } from "./types";

/**
 * Pricing catalog in microdollars (1 USD = 1,000,000 microusd).
 * Kept explicitly transparent: unknown models do NOT pretend to have exact pricing.
 */
interface ModelPricing {
  inputPer1MTokensMicrousd?: number;
  outputPer1MTokensMicrousd?: number;
  audioPerMinuteMicrousd?: number;
  speechPer1MCharsMicrousd?: number;
}

const MODEL_PRICING: Record<string, ModelPricing> = {
  // OpenAI
  "gpt-4o-mini": {
    inputPer1MTokensMicrousd: 150_000, // $0.15 / 1M input tokens
    outputPer1MTokensMicrousd: 600_000, // $0.60 / 1M output tokens
  },
  "gpt-4o": {
    inputPer1MTokensMicrousd: 2_500_000,
    outputPer1MTokensMicrousd: 10_000_000,
  },
  "whisper-1": {
    audioPerMinuteMicrousd: 6_000, // $0.006 / minute
  },
  "tts-1": {
    speechPer1MCharsMicrousd: 15_000_000, // $15 / 1M chars
  },
  "gpt-4o-mini-tts": {
    speechPer1MCharsMicrousd: 12_000_000,
  },
  // Lovable aliases
  "openai/gpt-4o-mini": {
    inputPer1MTokensMicrousd: 150_000,
    outputPer1MTokensMicrousd: 600_000,
  },
  "openai/gpt-transcribe": {
    audioPerMinuteMicrousd: 6_000,
  },
  // Gemini
  "gemini-3.5-flash-lite": {
    inputPer1MTokensMicrousd: 150_000,
    outputPer1MTokensMicrousd: 600_000,
  },
  "gemini-2.5-flash": {
    inputPer1MTokensMicrousd: 150_000,
    outputPer1MTokensMicrousd: 600_000,
  },
  "gemini-3.5-flash-lite": {
    inputPer1MTokensMicrousd: 300_000, // $0.30 / 1M input tokens (text/image/video/audio, Standard Paid Tier)
    outputPer1MTokensMicrousd: 2_500_000, // $2.50 / 1M output tokens (incl. thinking, Standard Paid Tier)
  },
  "gemini-3.8-flash": {
    inputPer1MTokensMicrousd: 150_000,
    outputPer1MTokensMicrousd: 600_000,
  },
  "gemini-3.8-flash-tts": {
    inputPer1MTokensMicrousd: 150_000,
    speechPer1MCharsMicrousd: 10_000_000,
  },
};

const DEFAULT_FALLBACK_RESERVATION_MICROUSD: Record<AiOperation, number> = {
  text: 15_000, // $0.015 conservative pre-call floor
  transcription: 25_000, // $0.025 conservative pre-call floor
  speech: 30_000, // $0.030 conservative pre-call floor
  vision: 35_000, // $0.035 conservative pre-call floor
};

// Conservative budget-protection reserve multipliers when a model has no verified
// pricing entry. Not a vendor billing rate — prevents undercounting large inputs.
const CONSERVATIVE_UNKNOWN_SPEECH_PER_1M_CHARS_MICROUSD = 20_000_000;
const CONSERVATIVE_UNKNOWN_AUDIO_PER_MIN_MICROUSD = 15_000;
const CONSERVATIVE_UNKNOWN_TEXT_IN_PER_1M_MICROUSD = 500_000;
const CONSERVATIVE_UNKNOWN_TEXT_OUT_PER_1M_MICROUSD = 2_000_000;

/**
 * Configured models whose vendor billing rates are not yet verified in repository docs/contracts.
 * Deliberately kept out of `MODEL_PRICING` so billing falls back conservatively to
 * `DEFAULT_FALLBACK_RESERVATION_MICROUSD` + `unknown_pricing` rather than inventing rates.
 */
export const UNRESOLVED_PRICING_MODELS: Readonly<
  Record<string, { provider: AiProviderName; operation: AiOperation; note: string }>
> = {
  "google/gemini-3.1-flash-tts-preview": {
    provider: "lovable",
    operation: "speech",
    note: "Configured Lovable TTS model rate is not verified in project billing specs; billed conservatively under unknown_pricing.",
  },
};

export function getModelPricingStatus(model: string): "known" | "unresolved" | "unknown" {
  if (Object.prototype.hasOwnProperty.call(MODEL_PRICING, model)) {
    return "known";
  }
  if (Object.prototype.hasOwnProperty.call(UNRESOLVED_PRICING_MODELS, model)) {
    return "unresolved";
  }
  return "unknown";
}

export function getDailySpendCapMicrousd(): number {
  const rawUsd = process.env["AI_DAILY_SPEND_CAP_USD"];
  if (!rawUsd) {
    return 5_000_000; // Default $5.00 / day
  }
  const parsed = Number(rawUsd);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 5_000_000;
  }
  return Math.round(parsed * 1_000_000);
}

export function estimateReservationMicrousd(params: {
  operation: AiOperation;
  provider: AiProviderName;
  model: string;
  inputChars?: number;
  maxOutputTokens?: number;
  audioBytesLength?: number;
  imageCount?: number;
}): number {
  if (params.provider === "mock") {
    return 0;
  }

  const pricing = MODEL_PRICING[params.model];
  if (!pricing) {
    if (params.operation === "speech") {
      const chars = Math.max(100, params.inputChars ?? 500);
      const scaled = Math.ceil((chars * CONSERVATIVE_UNKNOWN_SPEECH_PER_1M_CHARS_MICROUSD) / 1_000_000);
      return Math.max(DEFAULT_FALLBACK_RESERVATION_MICROUSD.speech, scaled);
    }
    if (params.operation === "transcription") {
      const estMinutes = Math.max(1 / 6, (params.audioBytesLength ?? 100_000) / (500 * 1024));
      return Math.max(
        DEFAULT_FALLBACK_RESERVATION_MICROUSD.transcription,
        Math.ceil(estMinutes * CONSERVATIVE_UNKNOWN_AUDIO_PER_MIN_MICROUSD),
      );
    }
    if (params.operation === "text" || params.operation === "vision") {
      const estImageTokens =
        params.operation === "vision" ? Math.max(1, params.imageCount ?? 1) * 1000 : 0;
      const estInputTokens =
        Math.max(100, Math.ceil((params.inputChars ?? 500) / 4)) + estImageTokens;
      const estOutputTokens = params.maxOutputTokens ?? 2000;
      const scaled = Math.ceil(
        (estInputTokens * CONSERVATIVE_UNKNOWN_TEXT_IN_PER_1M_MICROUSD +
          estOutputTokens * CONSERVATIVE_UNKNOWN_TEXT_OUT_PER_1M_MICROUSD) /
          1_000_000,
      );
      return Math.max(DEFAULT_FALLBACK_RESERVATION_MICROUSD[params.operation], scaled);
    }
    return DEFAULT_FALLBACK_RESERVATION_MICROUSD[params.operation];
  }

  if (params.operation === "text" || params.operation === "vision") {
    const estImageTokens =
      params.operation === "vision" ? Math.max(1, params.imageCount ?? 1) * 1000 : 0;
    const estInputTokens =
      Math.max(100, Math.ceil((params.inputChars ?? 500) / 4)) + estImageTokens;
    const estOutputTokens = params.maxOutputTokens ?? 2000;
    const inCost = ((pricing.inputPer1MTokensMicrousd ?? 0) * estInputTokens) / 1_000_000;
    const outCost = ((pricing.outputPer1MTokensMicrousd ?? 0) * estOutputTokens) / 1_000_000;
    return Math.max(params.operation === "vision" ? 300 : 100, Math.ceil(inCost + outCost));
  }

  if (params.operation === "transcription") {
    // Estimate ~500 KB ~ 1 minute compressed speech, minimum 10 seconds
    const estMinutes = Math.max(1 / 6, (params.audioBytesLength ?? 100_000) / (500 * 1024));
    if (pricing.audioPerMinuteMicrousd !== undefined) {
      return Math.max(500, Math.ceil(estMinutes * pricing.audioPerMinuteMicrousd));
    }
    if (
      pricing.inputPer1MTokensMicrousd !== undefined &&
      pricing.outputPer1MTokensMicrousd !== undefined
    ) {
      const estAudioTokens = Math.max(250, Math.ceil(estMinutes * 1920)); // ~32 tokens/sec
      const estOutTokens = Math.max(100, Math.ceil(estMinutes * 200));
      const cost =
        (estAudioTokens * pricing.inputPer1MTokensMicrousd +
          estOutTokens * pricing.outputPer1MTokensMicrousd) /
        1_000_000;
      return Math.max(500, Math.ceil(cost));
    }
    return DEFAULT_FALLBACK_RESERVATION_MICROUSD.transcription;
  }

  if (params.operation === "speech") {
    const chars = Math.max(100, params.inputChars ?? 500);
    if (pricing.speechPer1MCharsMicrousd !== undefined) {
      return Math.max(500, Math.ceil((chars * pricing.speechPer1MCharsMicrousd) / 1_000_000));
    }
    return DEFAULT_FALLBACK_RESERVATION_MICROUSD.speech;
  }

  return DEFAULT_FALLBACK_RESERVATION_MICROUSD[params.operation];
}

export function assessCompletedCost(params: {
  operation: AiOperation;
  provider: AiProviderName;
  model: string;
  usage: AiUsageMetrics;
  reservationMicrousd: number;
}): AiCostAssessment {
  if (params.provider === "mock" || params.usage.usageSource === "mock") {
    return {
      estimatedCostMicrousd: 0,
      costStatus: "zero_mock",
      reservationMicrousd: params.reservationMicrousd,
    };
  }

  const pricing = MODEL_PRICING[params.model];
  if (!pricing) {
    // Do NOT report $0 when an unlisted model executes: charge the conservative
    // reservation against the daily spend cap while marking costStatus unknown_pricing.
    const conservativeCost = Math.max(
      1,
      params.reservationMicrousd > 0
        ? params.reservationMicrousd
        : DEFAULT_FALLBACK_RESERVATION_MICROUSD[params.operation],
    );
    return {
      estimatedCostMicrousd: conservativeCost,
      costStatus: "unknown_pricing",
      reservationMicrousd: params.reservationMicrousd,
    };
  }

  if (params.operation === "text" || params.operation === "vision") {
    if (
      params.usage.inputTokens !== undefined &&
      params.usage.outputTokens !== undefined &&
      pricing.inputPer1MTokensMicrousd !== undefined &&
      pricing.outputPer1MTokensMicrousd !== undefined
    ) {
      const cost =
        (params.usage.inputTokens * pricing.inputPer1MTokensMicrousd +
          params.usage.outputTokens * pricing.outputPer1MTokensMicrousd) /
        1_000_000;
      return {
        estimatedCostMicrousd: Math.max(1, Math.ceil(cost)),
        costStatus:
          params.usage.usageSource === "provider_reported"
            ? "actual_usage_priced"
            : "estimated_only",
        reservationMicrousd: params.reservationMicrousd,
      };
    }
    return {
      estimatedCostMicrousd: Math.max(
        1,
        params.reservationMicrousd > 0
          ? params.reservationMicrousd
          : DEFAULT_FALLBACK_RESERVATION_MICROUSD[params.operation],
      ),
      costStatus: "estimated_only",
      reservationMicrousd: params.reservationMicrousd,
    };
  }

  if (params.operation === "transcription") {
    if (
      params.usage.audioSeconds !== undefined &&
      pricing.audioPerMinuteMicrousd !== undefined
    ) {
      const cost = (params.usage.audioSeconds / 60) * pricing.audioPerMinuteMicrousd;
      return {
        estimatedCostMicrousd: Math.max(1, Math.ceil(cost)),
        costStatus:
          params.usage.usageSource === "provider_reported"
            ? "actual_usage_priced"
            : "estimated_only",
        reservationMicrousd: params.reservationMicrousd,
      };
    }
    if (
      params.usage.inputTokens !== undefined &&
      params.usage.outputTokens !== undefined &&
      pricing.inputPer1MTokensMicrousd !== undefined &&
      pricing.outputPer1MTokensMicrousd !== undefined
    ) {
      const cost =
        (params.usage.inputTokens * pricing.inputPer1MTokensMicrousd +
          params.usage.outputTokens * pricing.outputPer1MTokensMicrousd) /
        1_000_000;
      return {
        estimatedCostMicrousd: Math.max(1, Math.ceil(cost)),
        costStatus:
          params.usage.usageSource === "provider_reported"
            ? "actual_usage_priced"
            : "estimated_only",
        reservationMicrousd: params.reservationMicrousd,
      };
    }
    return {
      estimatedCostMicrousd: Math.max(
        1,
        params.reservationMicrousd > 0
          ? params.reservationMicrousd
          : DEFAULT_FALLBACK_RESERVATION_MICROUSD.transcription,
      ),
      costStatus: "estimated_only",
      reservationMicrousd: params.reservationMicrousd,
    };
  }

  if (params.operation === "speech") {
    const chars = params.usage.characterCount ?? 0;
    if (chars > 0 && pricing.speechPer1MCharsMicrousd !== undefined) {
      const cost = (chars * pricing.speechPer1MCharsMicrousd) / 1_000_000;
      return {
        estimatedCostMicrousd: Math.max(1, Math.ceil(cost)),
        costStatus:
          params.usage.usageSource === "provider_reported"
            ? "actual_usage_priced"
            : "estimated_only",
        reservationMicrousd: params.reservationMicrousd,
      };
    }
    return {
      estimatedCostMicrousd: Math.max(
        1,
        params.reservationMicrousd > 0
          ? params.reservationMicrousd
          : DEFAULT_FALLBACK_RESERVATION_MICROUSD.speech,
      ),
      costStatus: "estimated_only",
      reservationMicrousd: params.reservationMicrousd,
    };
  }

  return {
    estimatedCostMicrousd: 0,
    costStatus: "unknown_pricing",
    reservationMicrousd: params.reservationMicrousd,
  };
}
