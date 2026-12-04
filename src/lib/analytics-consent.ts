export type AnalyticsConsent = "pending" | "accepted" | "rejected";

const CONSENT_KEY = "marvedge-analytics-consent";

export function getAnalyticsConsent(): AnalyticsConsent {
  if (typeof window === "undefined") return "pending";

  try {
    const value = window.localStorage.getItem(CONSENT_KEY);

    if (value === "accepted" || value === "rejected") {
      return value;
    }

    return "pending";
  } catch {
    return "pending";
  }
}

export function setAnalyticsConsent(
  consent: Exclude<AnalyticsConsent, "pending">,
): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(CONSENT_KEY, consent);
    window.dispatchEvent(new Event("analytics-consent-changed"));
  } catch {
    // Consent storage may be unavailable in restricted browsers.
  }
}
