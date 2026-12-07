type ErrorReportContext = Record<string, string>;

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;

  return "An unknown application error occurred.";
}

export function reportAppError(
  error: unknown,
  context: ErrorReportContext = {},
): void {
  try {
    console.error("[Application error]", {
      message: describeError(error),
      route:
        typeof window !== "undefined"
          ? window.location.pathname
          : "server",
      ...context,
    });
  } catch {
    // Error reporting must never interrupt application functionality.
  }
}