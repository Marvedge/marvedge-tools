"use client";

import { useEffect, useState } from "react";
import {
  getAnalyticsConsent,
  setAnalyticsConsent,
  type AnalyticsConsent as Consent,
} from "@/lib/analytics-consent";

export function AnalyticsConsent() {
  const [consent, setConsent] = useState<Consent | null>(null);

  useEffect(() => {
    setConsent(getAnalyticsConsent());
  }, []);

  const handleChoice = (choice: "accepted" | "rejected") => {
    setAnalyticsConsent(choice);
    setConsent(choice);
  };

  if (consent !== "pending") return null;

  return (
    <aside
      aria-label="Analytics consent notice"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-3xl rounded-2xl border border-[#D6CCB5] bg-white p-5 shadow-2xl sm:bottom-6 sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-xl">
          <h2 className="text-sm font-semibold text-black">
            Your privacy matters
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#4A4740]">
            Optional QR usage analytics are not currently connected, so no analytics
            events are being transmitted. If enabled in the future, we will collect
            only basic usage events, such as downloads and print actions, with your
            permission. QR content and personal information will not be collected.
            You can reject optional analytics and continue using the tools.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleChoice("rejected")}
            className="rounded-full border border-[#D6CCB5] px-4 py-2 text-xs font-medium text-black transition-colors hover:bg-[#FAF7F0]"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => handleChoice("accepted")}
            className="rounded-full bg-black px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#333333]"
          >
            Accept
          </button>
        </div>
      </div>
    </aside>
  );
}
