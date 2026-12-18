import "server-only";

export type SpendAlertSeverity = "ok" | "warning" | "critical";

export type SpendAlertReason =
  | "threshold_approaching"
  | "cap_reached"
  | "budget_exceeded";

export interface SpendAlertEvent {
  event: "ai_spend_alert";
  severity: "warning" | "critical";
  day: string;
  thresholdPct: number;
  utilizationPct: number;
  spentMicrousd: number;
  reservedMicrousd: number;
  committedMicrousd: number;
  capMicrousd: number;
  spentUsd: string;
  capUsd: string;
  reason: SpendAlertReason;
  timestamp: string;
}

export interface SpendAlertStatus {
  level: SpendAlertSeverity;
  day: string;
  warningThresholdsPct: number[];
  triggeredThresholdsPct: number[];
  utilizationPct: number;
  spentMicrousd: number;
  reservedMicrousd: number;
  committedMicrousd: number;
  remainingMicrousd: number;
  capMicrousd: number;
  message: string;
  evaluatedAtUtc: string;
}

export interface SpendAlertDeduper {
  has(key: string): boolean;
  mark(key: string): boolean;
  clear(): void;
}

export const DEFAULT_WARNING_THRESHOLD_PCT = 80;

export function microusdToUsdNumber(microusd: number): number {
  if (!Number.isFinite(microusd)) return 0;
  return microusd / 1_000_000;
}

export function formatMicrousdToUsd(microusd: number): string {
  const usd = microusdToUsdNumber(microusd);
  if (Math.abs(usd) > 0 && Math.abs(usd) < 0.01) {
    return `$${usd.toFixed(4)}`;
  }
  return `$${usd.toFixed(2)}`;
}

/**
 * Parses `AI_SPEND_ALERT_WARNING_PCT` (supports a single percentage like `80`
 * or comma-separated percentages like `50,80`). Valid values are 1..99.
 */
export function getSpendAlertWarningThresholdsPct(): number[] {
  const raw = process.env["AI_SPEND_ALERT_WARNING_PCT"]?.trim();
  if (!raw) {
    return [DEFAULT_WARNING_THRESHOLD_PCT];
  }

  const parsed = raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 99)
    .map((n) => Math.round(n * 100) / 100);

  if (parsed.length === 0) {
    return [DEFAULT_WARNING_THRESHOLD_PCT];
  }

  return Array.from(new Set(parsed)).sort((a, b) => a - b);
}

export function evaluateSpendAlertStatus(params: {
  day: string;
  spentMicrousd: number;
  reservedMicrousd: number;
  capMicrousd: number;
  warningThresholdsPct?: number[];
  budgetExceeded?: boolean;
  now?: Date;
}): SpendAlertStatus {
  const spentMicrousd = Math.max(0, Math.round(params.spentMicrousd));
  const reservedMicrousd = Math.max(0, Math.round(params.reservedMicrousd));
  const capMicrousd = Math.max(0, Math.round(params.capMicrousd));
  const committedMicrousd = spentMicrousd + reservedMicrousd;
  const remainingMicrousd = Math.max(0, capMicrousd - committedMicrousd);

  const warningThresholdsPct =
    params.warningThresholdsPct && params.warningThresholdsPct.length > 0
      ? [...params.warningThresholdsPct].sort((a, b) => a - b)
      : getSpendAlertWarningThresholdsPct();

  const rawPct =
    capMicrousd > 0
      ? (committedMicrousd / capMicrousd) * 100
      : committedMicrousd > 0
        ? 100
        : 0;
  const utilizationPct = Math.round(rawPct * 100) / 100;

  const triggeredThresholdsPct =
    capMicrousd > 0
      ? warningThresholdsPct.filter((t) => committedMicrousd * 100 >= capMicrousd * t)
      : [];
  const isCritical =
    Boolean(params.budgetExceeded) ||
    (capMicrousd === 0 ? committedMicrousd > 0 : committedMicrousd >= capMicrousd);

  const level: SpendAlertSeverity = isCritical
    ? "critical"
    : triggeredThresholdsPct.length > 0
      ? "warning"
      : "ok";

  const committedStr = formatMicrousdToUsd(committedMicrousd);
  const capStr = formatMicrousdToUsd(capMicrousd);
  let message: string;
  if (level === "critical") {
    message = params.budgetExceeded
      ? `Critical: Daily AI spend cap (${capStr}) reached; new live requests are rejected.`
      : `Critical: Committed AI spend (${committedStr}) reached 100% of the ${capStr} daily cap.`;
  } else if (level === "warning") {
    const highest = triggeredThresholdsPct[triggeredThresholdsPct.length - 1]!;
    message = `Warning: Committed AI spend (${committedStr}) reached ${utilizationPct.toFixed(1)}% of daily cap (${capStr}, >= ${highest}% threshold).`;
  } else {
    message = `Healthy: Committed AI spend (${committedStr}) is at ${utilizationPct.toFixed(1)}% of the ${capStr} daily cap.`;
  }

  return {
    level,
    day: params.day,
    warningThresholdsPct,
    triggeredThresholdsPct,
    utilizationPct,
    spentMicrousd,
    reservedMicrousd,
    committedMicrousd,
    remainingMicrousd,
    capMicrousd,
    message,
    evaluatedAtUtc: (params.now ?? new Date()).toISOString(),
  };
}

export function createSpendAlertDeduper(maxEntries = 256): SpendAlertDeduper {
  const seen = new Set<string>();
  return {
    has(key: string): boolean {
      return seen.has(key);
    },
    mark(key: string): boolean {
      if (seen.has(key)) return false;
      if (seen.size >= maxEntries) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      seen.add(key);
      return true;
    },
    clear(): void {
      seen.clear();
    },
  };
}

const defaultSpendAlertDeduper = createSpendAlertDeduper();
const deduperFallbackWebhookClaims = new WeakMap<SpendAlertDeduper, Set<string>>();

function claimDeduperWebhookFallback(deduper: SpendAlertDeduper, key: string): boolean {
  let seen = deduperFallbackWebhookClaims.get(deduper);
  if (!seen) {
    seen = new Set<string>();
    deduperFallbackWebhookClaims.set(deduper, seen);
  }
  if (seen.has(key)) return false;
  if (seen.size >= 256) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  seen.add(key);
  return true;
}

export function resetSpendAlertDedupeForTests(): void {
  defaultSpendAlertDeduper.clear();
  deduperFallbackWebhookClaims.delete(defaultSpendAlertDeduper);
}

/**
 * Evaluates daily spend alert thresholds using the single accounting ledger
 * and emits privacy-safe structured alerts deduplicated per UTC day and threshold.
 */
export function checkAndEmitSpendAlerts(params: {
  day: string;
  spentMicrousd: number;
  reservedMicrousd: number;
  capMicrousd: number;
  warningThresholdsPct?: number[];
  budgetExceeded?: boolean;
  now?: Date;
  deduper?: SpendAlertDeduper;
  onAlert?: (event: SpendAlertEvent) => void;
}): { status: SpendAlertStatus; emitted: SpendAlertEvent[] } {
  const status = evaluateSpendAlertStatus(params);
  const deduper = params.deduper ?? defaultSpendAlertDeduper;
  const timestamp = status.evaluatedAtUtc;
  const emitted: SpendAlertEvent[] = [];
  const spentUsd = formatMicrousdToUsd(status.spentMicrousd);
  const capUsd = formatMicrousdToUsd(status.capMicrousd);

  for (const thresholdPct of status.triggeredThresholdsPct) {
    const dedupeKey = `${status.day}:warning:${thresholdPct}`;
    if (deduper.mark(dedupeKey)) {
      const alertEvent: SpendAlertEvent = {
        event: "ai_spend_alert",
        severity: "warning",
        day: status.day,
        thresholdPct,
        utilizationPct: status.utilizationPct,
        spentMicrousd: status.spentMicrousd,
        reservedMicrousd: status.reservedMicrousd,
        committedMicrousd: status.committedMicrousd,
        capMicrousd: status.capMicrousd,
        spentUsd,
        capUsd,
        reason: "threshold_approaching",
        timestamp,
      };
      emitted.push(alertEvent);
      console.warn(JSON.stringify(alertEvent));
      params.onAlert?.(alertEvent);
    }
  }

  if (status.level === "critical") {
    const reason: SpendAlertReason = params.budgetExceeded ? "budget_exceeded" : "cap_reached";
    const criticalKey = `${status.day}:critical:${reason}`;
    if (deduper.mark(criticalKey)) {
      const criticalEvent: SpendAlertEvent = {
        event: "ai_spend_alert",
        severity: "critical",
        day: status.day,
        thresholdPct: 100,
        utilizationPct: status.utilizationPct,
        spentMicrousd: status.spentMicrousd,
        reservedMicrousd: status.reservedMicrousd,
        committedMicrousd: status.committedMicrousd,
        capMicrousd: status.capMicrousd,
        spentUsd,
        capUsd,
        reason,
        timestamp,
      };
      emitted.push(criticalEvent);
      console.error(JSON.stringify(criticalEvent));
      params.onAlert?.(criticalEvent);
    }
  }

  return { status, emitted };
}

export function resolveSpendAlertWebhookUrl(
  rawUrl = process.env["AI_SPEND_ALERT_WEBHOOK_URL"],
): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isLocalHttp =
      parsed.protocol === "http:" &&
      (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]");
    if (parsed.protocol === "https:" || isLocalHttp) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatWebhookSummaryText(event: SpendAlertEvent): string {
  const sev = event.severity.toUpperCase();
  return `[Marvedge AI] ${sev} (${event.day}): committed spend ${formatMicrousdToUsd(
    event.committedMicrousd,
  )} (${event.utilizationPct.toFixed(1)}% of ${event.capUsd} daily cap, reason=${event.reason}).`;
}

export async function dispatchSpendAlertWebhook(
  alertEvent: SpendAlertEvent,
  opts?: {
    webhookUrl?: string | null;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    maxAttempts?: number;
  },
): Promise<{ sent: boolean; skipped?: boolean; status?: number }> {
  const targetUrl =
    opts && "webhookUrl" in opts
      ? resolveSpendAlertWebhookUrl(opts.webhookUrl ?? undefined)
      : resolveSpendAlertWebhookUrl();

  if (!targetUrl) {
    return { sent: false, skipped: true };
  }

  const fetchImpl = opts?.fetchFn ?? fetch;
  const timeoutMs = Math.max(250, Math.min(5_000, opts?.timeoutMs ?? 2_500));
  const maxAttempts = Math.max(1, Math.min(3, Math.trunc(opts?.maxAttempts ?? 2)));
  const payload = JSON.stringify({
    ...alertEvent,
    text: formatWebhookSummaryText(alertEvent),
  });

  let lastStatus: number | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal: controller.signal,
      });
      lastStatus = res.status;
      if (res.ok) {
        return { sent: true, status: res.status };
      }
      if (res.status < 500) {
        break;
      }
    } catch {
      lastStatus = undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  // Never log targetUrl (webhook URLs commonly carry bearer secrets in paths/queries)
  console.error(
    JSON.stringify({
      event: "ai_spend_alert_webhook_error",
      severity: alertEvent.severity,
      reason: alertEvent.reason,
      day: alertEvent.day,
      status: lastStatus ?? null,
    }),
  );
  return { sent: false, status: lastStatus };
}

/**
 * Persistent daily-deduplicated spend alert dispatcher combining process-local
 * deduplication with an atomic store claim (e.g. PostgreSQL UTC-day key) and
 * best-effort privacy-safe webhook delivery.
 */
export async function checkAndEmitSpendAlertsPersistent(params: {
  day: string;
  spentMicrousd: number;
  reservedMicrousd: number;
  capMicrousd: number;
  warningThresholdsPct?: number[];
  budgetExceeded?: boolean;
  now?: Date;
  deduper?: SpendAlertDeduper;
  claimOnce?: (dedupeKey: string) => Promise<boolean>;
  acquireWebhookDelivery?: (dedupeKey: string, maxAttempts?: number) => Promise<boolean>;
  markWebhookDelivered?: (dedupeKey: string) => Promise<void>;
  maxWebhookAttempts?: number;
  webhookTimeoutMs?: number;
  webhookMaxAttemptsPerCall?: number;
  onAlert?: (event: SpendAlertEvent) => void;
  webhookUrl?: string | null;
  fetchFn?: typeof fetch;
}): Promise<{ status: SpendAlertStatus; emitted: SpendAlertEvent[]; webhookDispatched: number }> {
  const status = evaluateSpendAlertStatus(params);
  const deduper = params.deduper ?? defaultSpendAlertDeduper;
  const timestamp = status.evaluatedAtUtc;
  const emitted: SpendAlertEvent[] = [];
  const spentUsd = formatMicrousdToUsd(status.spentMicrousd);
  const capUsd = formatMicrousdToUsd(status.capMicrousd);
  const targetWebhookUrl =
    "webhookUrl" in params
      ? resolveSpendAlertWebhookUrl(params.webhookUrl ?? undefined)
      : resolveSpendAlertWebhookUrl();
  const maxWebhookAttempts = Math.max(1, Math.min(10, Math.trunc(params.maxWebhookAttempts ?? 3)));
  let webhookDispatched = 0;

  const tryClaimLog = async (dedupeKey: string): Promise<boolean> => {
    if (!deduper.mark(dedupeKey)) {
      return false;
    }
    if (!params.claimOnce) {
      return true;
    }
    try {
      return await params.claimOnce(dedupeKey);
    } catch {
      return true;
    }
  };

  const tryAcquireWebhook = async (
    dedupeKey: string,
    logClaimed: boolean,
  ): Promise<boolean> => {
    if (!targetWebhookUrl) return false;
    if (params.acquireWebhookDelivery) {
      try {
        return await params.acquireWebhookDelivery(dedupeKey, maxWebhookAttempts);
      } catch {
        // Bounded fallback when persistent delivery store is unavailable: at most one attempt per isolate
        return claimDeduperWebhookFallback(deduper, dedupeKey) && logClaimed;
      }
    }
    return logClaimed;
  };

  const processAlert = async (alertEvent: SpendAlertEvent, dedupeKey: string, isCritical: boolean) => {
    const logClaimed = await tryClaimLog(dedupeKey);
    if (logClaimed) {
      emitted.push(alertEvent);
      if (isCritical) {
        console.error(JSON.stringify(alertEvent));
      } else {
        console.warn(JSON.stringify(alertEvent));
      }
      try {
        params.onAlert?.(alertEvent);
      } catch {
        // Alert callback failure must never suppress webhook delivery or AI response
      }
    }

    const shouldSendWebhook = await tryAcquireWebhook(dedupeKey, logClaimed);
    if (!shouldSendWebhook) {
      return;
    }

    const webhookRes = await dispatchSpendAlertWebhook(alertEvent, {
      webhookUrl: targetWebhookUrl,
      fetchFn: params.fetchFn,
      timeoutMs: params.webhookTimeoutMs ?? 1_500,
      maxAttempts: params.webhookMaxAttemptsPerCall ?? 1,
    });
    if (webhookRes.sent) {
      webhookDispatched += 1;
      try {
        await params.markWebhookDelivered?.(dedupeKey);
      } catch {
        // Non-fatal
      }
    }
  };

  for (const thresholdPct of status.triggeredThresholdsPct) {
    const dedupeKey = `${status.day}:warning:${thresholdPct}`;
    await processAlert(
      {
        event: "ai_spend_alert",
        severity: "warning",
        day: status.day,
        thresholdPct,
        utilizationPct: status.utilizationPct,
        spentMicrousd: status.spentMicrousd,
        reservedMicrousd: status.reservedMicrousd,
        committedMicrousd: status.committedMicrousd,
        capMicrousd: status.capMicrousd,
        spentUsd,
        capUsd,
        reason: "threshold_approaching",
        timestamp,
      },
      dedupeKey,
      false,
    );
  }

  if (status.level === "critical") {
    const reason: SpendAlertReason = params.budgetExceeded ? "budget_exceeded" : "cap_reached";
    const criticalKey = `${status.day}:critical:${reason}`;
    await processAlert(
      {
        event: "ai_spend_alert",
        severity: "critical",
        day: status.day,
        thresholdPct: 100,
        utilizationPct: status.utilizationPct,
        spentMicrousd: status.spentMicrousd,
        reservedMicrousd: status.reservedMicrousd,
        committedMicrousd: status.committedMicrousd,
        capMicrousd: status.capMicrousd,
        spentUsd,
        capUsd,
        reason,
        timestamp,
      },
      criticalKey,
      true,
    );
  }

  return { status, emitted, webhookDispatched };
}
