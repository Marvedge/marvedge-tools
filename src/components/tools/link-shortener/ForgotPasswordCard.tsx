"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { updateLink } from "@/lib/links.functions";
import { ErrorNote, inputCls } from "../ui";
import { formatLinkError } from "./links-ui-helpers";
import {
  MIN_LINK_PASSWORD_LENGTH,
  PasswordInput,
  PasswordStrengthBar,
} from "./PasswordStrengthBar";

export function ForgotPasswordCard({ code }: { code: string }) {
  const [creatorToken, setCreatorToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);
  const [reenable, setReenable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ removed: boolean } | null>(null);

  const hasConfirmInput = confirmPassword.length > 0;
  const passwordsMismatch = !removePassword && hasConfirmInput && newPassword !== confirmPassword;
  const passwordsMatch =
    !removePassword &&
    hasConfirmInput &&
    newPassword.length >= MIN_LINK_PASSWORD_LENGTH &&
    newPassword === confirmPassword;
  const passwordTooShort =
    !removePassword && newPassword.length > 0 && newPassword.length < MIN_LINK_PASSWORD_LENGTH;

  const canSubmit =
    creatorToken.trim().length > 0 &&
    !busy &&
    (removePassword ||
      (newPassword.length >= MIN_LINK_PASSWORD_LENGTH && newPassword === confirmPassword));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const token = creatorToken.trim();
    if (!token) {
      setError("Please paste your Creator Management Key.");
      return;
    }

    if (!removePassword) {
      if (newPassword.length < MIN_LINK_PASSWORD_LENGTH || newPassword.length > 100) {
        setError(`New password must be between ${MIN_LINK_PASSWORD_LENGTH} and 100 characters.`);
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("Passwords do not match. Please re-enter them.");
        return;
      }
    }

    setBusy(true);
    try {
      const res = await updateLink({
        data: {
          code,
          creatorToken: token,
          password: removePassword ? null : newPassword,
          ...(reenable ? { status: "active" as const } : {}),
        },
      });
      if (!res.ok) {
        setError(formatLinkError(res.error));
        return;
      }
      setDone({ removed: removePassword });
    } catch {
      setError("Could not reset password. Please check your details and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="mx-auto w-full max-w-md rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-7 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="font-serif text-2xl font-normal text-[#000000]">
          {done.removed ? "Password Removed" : "Password Updated"}
        </h1>
        <p className="mt-2 text-sm text-[#4A4740]">
          {done.removed
            ? `Password protection has been removed from /go/${code} and failed attempt counters have been reset.`
            : `Your password for /go/${code} has been reset and all failed attempt lockouts have been cleared.`}
        </p>
        <a
          href={`/go/${encodeURIComponent(code)}`}
          className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-[#000000] px-5 py-3 text-sm font-semibold text-[#FFFFFF] transition-colors hover:bg-[#1A1A1A]"
        >
          {done.removed ? "Open Short Link" : "Unlock With New Password"}
        </a>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-lg rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-7 shadow-sm">
      <div className="text-center">
        <span className="text-[11px] font-bold uppercase tracking-widest text-[#537190]">
          Marvedge Short Link
        </span>
        <div className="mx-auto my-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]">
          <KeyRound className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="font-serif text-2xl font-normal text-[#000000]">Forgot Password?</h1>
        <p className="mt-1.5 text-sm text-[#4A4740]">
          If you created <span className="font-mono text-[#000000]">/go/{code}</span>, reset or
          remove its password using your Creator Management Key.
        </p>
      </div>

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="fp-creator-token"
            className="mb-1.5 block text-xs font-semibold text-[#000000]"
          >
            Creator Management Key
          </label>
          <input
            id="fp-creator-token"
            type="text"
            value={creatorToken}
            onChange={(e) => setCreatorToken(e.target.value)}
            placeholder="Paste your 43-character creator key"
            required
            autoComplete="off"
            className={inputCls}
          />
        </div>

        {!removePassword && (
          <>
            <div>
              <label
                htmlFor="fp-new-password"
                className="mb-1.5 block text-xs font-semibold text-[#000000]"
              >
                New Password ({MIN_LINK_PASSWORD_LENGTH}–100 characters)
              </label>
              <PasswordInput
                id="fp-new-password"
                ariaLabel="New password"
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
                maxLength={100}
                placeholder="Enter a new password"
                className={inputCls}
              />
              <PasswordStrengthBar password={newPassword} />
              {passwordTooShort && (
                <p role="alert" className="mt-1 text-xs font-medium text-[#9F2D18]">
                  Password must be at least {MIN_LINK_PASSWORD_LENGTH} characters.
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="fp-confirm-password"
                className="mb-1.5 block text-xs font-semibold text-[#000000]"
              >
                Confirm New Password
              </label>
              <PasswordInput
                id="fp-confirm-password"
                ariaLabel="Confirm new password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
                maxLength={100}
                placeholder="Re-enter the new password"
                className={`${inputCls} ${
                  passwordsMismatch ? "border-[#D95338] focus:border-[#D95338]" : ""
                }`}
              />
              {passwordsMismatch && (
                <p role="alert" className="mt-1.5 text-xs font-medium text-[#9F2D18]">
                  Passwords do not match.
                </p>
              )}
              {passwordsMatch && (
                <p role="status" className="mt-1.5 text-xs font-medium text-emerald-700">
                  Passwords match.
                </p>
              )}
            </div>
          </>
        )}

        <div className="space-y-2 pt-1">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#4A4740]">
            <input
              type="checkbox"
              checked={removePassword}
              onChange={(e) => setRemovePassword(e.target.checked)}
              className="mt-0.5 accent-[#000000]"
            />
            <span>Remove password protection instead</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#4A4740]">
            <input
              type="checkbox"
              checked={reenable}
              onChange={(e) => setReenable(e.target.checked)}
              className="mt-0.5 accent-[#000000]"
            />
            <span>Re-enable this link if it was disabled after too many attempts</span>
          </label>
        </div>

        <ErrorNote msg={error} />

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#000000] px-5 py-3 text-sm font-semibold text-[#FFFFFF] transition-colors hover:bg-[#1A1A1A] disabled:pointer-events-none disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {removePassword ? "Remove Password & Clear Lockout" : "Reset Password & Clear Lockout"}
        </button>
      </form>

      <div className="mt-5 flex items-start gap-2 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-3 text-xs leading-relaxed text-[#4A4740]">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#537190]" aria-hidden="true" />
        <span>
          <strong>Don&apos;t have the Creator Management Key?</strong> Because Marvedge does not
          store emails or user accounts, lost keys cannot be recovered automatically. Ask the
          person who shared this link for the password.
        </span>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <a
          href={`/go/${encodeURIComponent(code)}?view=request`}
          className="inline-flex w-full items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-2.5 text-xs font-semibold text-[#000000] transition-colors hover:bg-[#E8DFCA]"
        >
          Request Password Instead
        </a>
        <a
          href={`/go/${encodeURIComponent(code)}`}
          className="text-center text-xs font-semibold text-[#537190] underline hover:text-[#000000]"
        >
          Back to Password Prompt
        </a>
      </div>

      <footer className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-[#E8DFCA] pt-4 text-[11px] text-[#4A4740]">
        <Link href={`/report?code=${encodeURIComponent(code)}`} className="underline hover:text-[#000000]">
          Report Abuse
        </Link>
        <span aria-hidden="true">·</span>
        <Link href="/abuse-policy" className="underline hover:text-[#000000]">
          Abuse Policy
        </Link>
        <span aria-hidden="true">·</span>
        <Link href="/terms" className="underline hover:text-[#000000]">
          Terms
        </Link>
      </footer>
    </div>
  );
}
