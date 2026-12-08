import "server-only";

import type { UrlReputationProvider } from "./blocklist";

export interface ReputationProviderConfig {
  enabled?: boolean;
  apiKey?: string;
  timeoutMs?: number;
  failClosed?: boolean;
  failureThreshold?: number;
  cooldownMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Optional external URL reputation provider (Google Safe Browsing v4 Lookup API).
 * Gated behind ENABLE_URL_REPUTATION_CHECK=true and SAFE_BROWSING_API_KEY.
 * Includes request timeout, circuit breaker, and configurable fail-open/closed policy.
 * Sends only the target URL — never internal tokens, cookies, or user IPs.
 */
export function createSafeBrowsingProvider(
  config?: ReputationProviderConfig,
): UrlReputationProvider {
  const enabled = config?.enabled ?? process.env["ENABLE_URL_REPUTATION_CHECK"] === "true";
  const apiKey = config?.apiKey ?? process.env["SAFE_BROWSING_API_KEY"];
  const timeoutMs = config?.timeoutMs ?? 1500;
  const failClosed = config?.failClosed ?? process.env["REPUTATION_FAIL_CLOSED"] === "true";
  const failureThreshold = config?.failureThreshold ?? 3;
  const cooldownMs = config?.cooldownMs ?? 60_000;
  const fetchFn = config?.fetchFn ?? fetch;

  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;

  return {
    async check(url: string): Promise<{ safe: boolean; reason?: string }> {
      if (!enabled || !apiKey) {
        return { safe: true };
      }

      const now = Date.now();
      if (now < circuitOpenUntil) {
        return failClosed
          ? { safe: false, reason: "reputation_circuit_open" }
          : { safe: true };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const endpoint = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`;
        const res = await fetchFn(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            client: { clientId: "marvedge-links", clientVersion: "1.0.0" },
            threatInfo: {
              threatTypes: [
                "MALWARE",
                "SOCIAL_ENGINEERING",
                "UNWANTED_SOFTWARE",
                "POTENTIALLY_HARMFUL_APPLICATION",
              ],
              platformTypes: ["ANY_PLATFORM"],
              threatEntryTypes: ["URL"],
              threatEntries: [{ url }],
            },
          }),
        });

        if (!res.ok) {
          throw new Error(`Reputation HTTP ${res.status}`);
        }

        const data = (await res.json()) as { matches?: Array<{ threatType?: string }> };
        consecutiveFailures = 0;

        if (Array.isArray(data.matches) && data.matches.length > 0) {
          const threat = data.matches[0]?.threatType ?? "unsafe_url";
          return { safe: false, reason: `safe_browsing:${threat.toLowerCase()}` };
        }

        return { safe: true };
      } catch {
        consecutiveFailures += 1;
        if (consecutiveFailures >= failureThreshold) {
          circuitOpenUntil = Date.now() + cooldownMs;
        }
        return failClosed
          ? { safe: false, reason: "reputation_unavailable" }
          : { safe: true };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
