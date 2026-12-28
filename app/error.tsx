"use client";

import { useEffect } from "react";
import { reportAppError } from "@/lib/error-reporting";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportAppError(error, {
      source: "app_error_boundary",
      digest: error.digest ?? "unavailable",
      route: window.location.pathname,
    });
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <h2 className="text-2xl font-semibold">Something went wrong</h2>

      <p className="max-w-md text-sm text-gray-600">
        An unexpected error occurred. Please try again.
      </p>

      <button
        type="button"
        onClick={() => reset()}
        className="rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white"
      >
        Try again
      </button>
    </main>
  );
}