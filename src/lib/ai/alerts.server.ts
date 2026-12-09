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

export function resetSpendAlertDedupeForTests(): void {
  defaultSpendAlertDeduper.clear();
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
