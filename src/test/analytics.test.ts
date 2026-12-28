import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureAnalytics,
  trackQrEvent,
} from "@/lib/analytics";
import { setAnalyticsConsent } from "@/lib/analytics-consent";

describe("QR analytics", () => {
  beforeEach(() => {
    localStorage.clear();
    configureAnalytics(null);
  });

  it("does not send events when consent is pending", () => {
    const adapter = vi.fn();
    configureAnalytics(adapter);

    trackQrEvent("qr_downloaded", { format: "png" });

    expect(adapter).not.toHaveBeenCalled();
  });

  it("does not send events when consent is rejected", () => {
    const adapter = vi.fn();
    configureAnalytics(adapter);
    setAnalyticsConsent("rejected");

    trackQrEvent("qr_downloaded", { format: "png" });

    expect(adapter).not.toHaveBeenCalled();
  });

  it("sends events when consent is accepted", () => {
    const adapter = vi.fn();
    configureAnalytics(adapter);
    setAnalyticsConsent("accepted");

    trackQrEvent("qr_downloaded", { format: "png" });

    expect(adapter).toHaveBeenCalledWith(
      "qr_downloaded",
      { format: "png" },
    );
  });

  it("does nothing when no analytics adapter is configured", () => {
    setAnalyticsConsent("accepted");

    expect(() => {
      trackQrEvent("qr_type_selected", { type: "url" });
    }).not.toThrow();
  });

  it("does not interrupt the application if the adapter fails", () => {
    configureAnalytics(() => {
      throw new Error("Analytics service unavailable");
    });
    setAnalyticsConsent("accepted");

    expect(() => {
      trackQrEvent("qr_downloaded", { format: "svg" });
    }).not.toThrow();
  });
});
