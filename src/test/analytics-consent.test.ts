import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAnalyticsConsent,
  setAnalyticsConsent,
} from "@/lib/analytics-consent";

describe("Analytics consent", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns pending when no preference exists", () => {
    expect(getAnalyticsConsent()).toBe("pending");
  });

  it("stores and retrieves accepted consent", () => {
    setAnalyticsConsent("accepted");

    expect(getAnalyticsConsent()).toBe("accepted");
  });

  it("stores and retrieves rejected consent", () => {
    setAnalyticsConsent("rejected");

    expect(getAnalyticsConsent()).toBe("rejected");
  });

  it("notifies the application when consent changes", () => {
    const listener = vi.fn();

    window.addEventListener("analytics-consent-changed", listener);
    setAnalyticsConsent("accepted");

    expect(listener).toHaveBeenCalledOnce();

    window.removeEventListener("analytics-consent-changed", listener);
  });

  it("returns pending for an invalid stored preference", () => {
    localStorage.setItem("marvedge-analytics-consent", "invalid");

    expect(getAnalyticsConsent()).toBe("pending");
  });
});
