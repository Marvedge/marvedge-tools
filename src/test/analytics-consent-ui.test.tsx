import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnalyticsConsent } from "@/components/AnalyticsConsent";

describe("Analytics consent UI", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("shows the notice for a new visitor", async () => {
    await act(async () => {
      root.render(<AnalyticsConsent />);
    });

    expect(container.textContent).toContain("Your privacy matters");
    expect(container.textContent).toContain("Accept");
    expect(container.textContent).toContain("Reject");
  });

  it("saves accepted consent and hides the notice", async () => {
    await act(async () => {
      root.render(<AnalyticsConsent />);
    });

    const button = Array.from(container.querySelectorAll("button"))
      .find((item) => item.textContent === "Accept");

    expect(button).toBeDefined();

    await act(async () => {
      button!.click();
    });

    expect(localStorage.getItem("marvedge-analytics-consent")).toBe("accepted");
    expect(container.textContent).not.toContain("Your privacy matters");
  });

  it("saves rejected consent and hides the notice", async () => {
    await act(async () => {
      root.render(<AnalyticsConsent />);
    });

    const button = Array.from(container.querySelectorAll("button"))
      .find((item) => item.textContent === "Reject");

    expect(button).toBeDefined();

    await act(async () => {
      button!.click();
    });

    expect(localStorage.getItem("marvedge-analytics-consent")).toBe("rejected");
    expect(container.textContent).not.toContain("Your privacy matters");
  });

  it("does not show the notice when consent was already saved", async () => {
    localStorage.setItem("marvedge-analytics-consent", "accepted");

    await act(async () => {
      root.render(<AnalyticsConsent />);
    });

    expect(container.textContent).not.toContain("Your privacy matters");
  });
});
