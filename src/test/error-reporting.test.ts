import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportAppError } from "@/lib/error-reporting";

describe("Application error reporting", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports Error objects with their message", () => {
    reportAppError(new Error("Component failed"), {
      source: "app_error_boundary",
    });

    expect(console.error).toHaveBeenCalledWith(
      "[Application error]",
      expect.objectContaining({
        message: "Component failed",
        source: "app_error_boundary",
        route: window.location.pathname,
      }),
    );
  });

  it("reports string errors", () => {
    reportAppError("Request failed");

    expect(console.error).toHaveBeenCalledWith(
      "[Application error]",
      expect.objectContaining({
        message: "Request failed",
      }),
    );
  });

  it("handles unknown thrown values safely", () => {
    reportAppError({ code: "UNKNOWN" });

    expect(console.error).toHaveBeenCalledWith(
      "[Application error]",
      expect.objectContaining({
        message: "An unknown application error occurred.",
      }),
    );
  });

  it("does not throw if the reporting mechanism fails", () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw new Error("Console unavailable");
    });

    expect(() => reportAppError(new Error("Application failed"))).not.toThrow();
  });
});