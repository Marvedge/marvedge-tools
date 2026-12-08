import { reportAppError } from "@/lib/error-reporting";

window.addEventListener("error", (event: ErrorEvent) => {
  reportAppError(event.error ?? event.message, {
    source: "window_error",
    filename: event.filename || "unknown",
  });
});

window.addEventListener(
  "unhandledrejection",
  (event: PromiseRejectionEvent) => {
    reportAppError(event.reason, {
      source: "unhandled_promise_rejection",
    });
  },
);