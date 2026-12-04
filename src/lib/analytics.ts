import { getAnalyticsConsent } from "./analytics-consent";

export type QrAnalyticsEvent =
  | "qr_type_selected"
  | "qr_mode_selected"
  | "qr_downloaded"
  | "qr_print_requested"
  | "qr_generation_failed";

type QrAnalyticsProperties = {
  qr_type_selected: {
    type: "url" | "text" | "wifi" | "email" | "phone" | "vcard";
  };
  qr_mode_selected: {
    mode: "design" | "print" | "collage";
  };
  qr_downloaded: {
    format: "png" | "svg";
  };
  qr_print_requested: {
    mode: "design" | "print" | "collage";
  };
  qr_generation_failed: {
    reason: "invalid_input" | "generation_error";
  };
};

type AnalyticsAdapter = (
  event: QrAnalyticsEvent,
  properties: Record<string, string>,
) => void;

let analyticsAdapter: AnalyticsAdapter | null = null;

export function configureAnalytics(
  adapter: AnalyticsAdapter | null,
): void {
  analyticsAdapter = adapter;
}

export function trackQrEvent<E extends QrAnalyticsEvent>(
  event: E,
  properties: QrAnalyticsProperties[E],
): void {
  if (getAnalyticsConsent() !== "accepted") return;
  if (!analyticsAdapter) return;

  try {
    analyticsAdapter(event, properties as Record<string, string>);
  } catch {
    // Analytics failures must never interrupt QR functionality.
  }
}
