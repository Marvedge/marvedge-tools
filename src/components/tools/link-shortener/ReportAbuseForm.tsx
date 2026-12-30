"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { extractShortCode } from "@/lib/links/reserved";

interface ReportAbuseFormProps {
  initialCode?: string;
}

const REASONS = [
  { value: "phishing", label: "Phishing / credential harvesting" },
  { value: "malware", label: "Malware / malicious download" },
  { value: "scam", label: "Scam / fraud" },
  { value: "spam", label: "Spam / unsolicited promotion" },
  { value: "csam", label: "Child sexual abuse material (CSAM)" },
  { value: "illegal", label: "Illegal content" },
  { value: "other", label: "Other policy violation" },
] as const;

export function ReportAbuseForm({ initialCode = "" }: ReportAbuseFormProps) {
  const [target, setTarget] = useState(initialCode);
  const [reason, setReason] = useState<string>("phishing");
  const [details, setDetails] = useState("");
  const [contact, setContact] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmittedMessage(null);

    const trimmedTarget = target.trim();
    if (!trimmedTarget) {
      setError("Please enter a short link URL or code.");
      return;
    }

    if (!extractShortCode(trimmedTarget)) {
      setError(
        "Please enter a valid short link URL (e.g. https://marvedge.com/go/abc123) or short code (3–40 letters, numbers, - or _).",
      );
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/links/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: trimmedTarget,
          reason,
          details: details.trim() || undefined,
          contact: contact.trim() || undefined,
          website,
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; message?: string; error?: string }
        | null;

      if (res.status === 429) {
        setError("Too many reports submitted recently. Please wait before trying again.");
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(
          data?.error === "invalid_target" && data.message
            ? data.message
            : "Could not submit report. Please check your inputs and try again.",
        );
        return;
      }

      setSubmittedMessage(
        data.message || "Thank you. If this link exists, your report has been queued for review.",
      );
      setDetails("");
    } catch {
      setError("Network error while submitting report. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {/* Honeypot field hidden from assistive tech and keyboard users */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="report-website">Website</label>
        <input
          id="report-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="report-target" className="block text-sm font-medium text-[#000000]">
          Short link URL or code <span className="text-[#9F2D18]">*</span>
        </label>
        <input
          id="report-target"
          name="target"
          type="text"
          required
          maxLength={2048}
          placeholder="https://marvedge.com/go/abc123 or abc123"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] outline-none focus:border-[#000000] focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#7895B2]/40"
        />
      </div>

      <div>
        <label htmlFor="report-reason" className="block text-sm font-medium text-[#000000]">
          Reason <span className="text-[#9F2D18]">*</span>
        </label>
        <select
          id="report-reason"
          name="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] outline-none focus:border-[#000000] focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#7895B2]/40"
        >
          {REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="report-details" className="block text-sm font-medium text-[#000000]">
          Additional details (optional)
        </label>
        <textarea
          id="report-details"
          name="details"
          rows={3}
          maxLength={1000}
          placeholder="Describe why this link is abusive (max 1000 characters)"
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] outline-none focus:border-[#000000] focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#7895B2]/40"
        />
      </div>

      <div>
        <label htmlFor="report-contact" className="block text-sm font-medium text-[#000000]">
          Contact email (optional)
        </label>
        <input
          id="report-contact"
          name="contact"
          type="email"
          maxLength={254}
          placeholder="you@example.com"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] outline-none focus:border-[#000000] focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#7895B2]/40"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[#9F2D18]/30 bg-[#9F2D18]/10 p-3 text-sm text-[#9F2D18]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {submittedMessage && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl border border-emerald-600/30 bg-emerald-50 p-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{submittedMessage}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#000000] px-4 py-3 text-sm font-semibold text-[#FFFFFF] transition-colors hover:bg-[#1A1A1A] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
      >
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Submitting Report…</span>
          </>
        ) : (
          <>
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>Submit Abuse Report</span>
          </>
        )}
      </button>

      <p className="text-center text-xs text-[#4A4740]">
        Read our{" "}
        <Link href="/abuse-policy" className="underline hover:text-[#000000]">
          Abuse Policy
        </Link>{" "}
        and{" "}
        <Link href="/terms" className="underline hover:text-[#000000]">
          Terms of Service
        </Link>
        .
      </p>
    </form>
  );
}
