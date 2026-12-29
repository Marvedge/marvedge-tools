"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import {
  ArrowRight,
  CalendarClock,
  ClipboardPaste,
  ExternalLink,
  Link2,
  Loader2,
  QrCode,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import QRCode from "qrcode";
import { createShortLink } from "@/lib/links.functions";
import { isReservedSlug, validateSlugFormat } from "@/lib/links/reserved";
import { CopyBtn, ErrorNote, Field, Panel, inputCls } from "./ui";
import { formatSafeCreateError } from "./link-shortener/links-ui-helpers";
import { useCreatorLinks } from "./link-shortener/useCreatorLinks";
import { CreatorTokenNotice } from "./link-shortener/CreatorTokenNotice";
import { CreatorLinkManager } from "./link-shortener/CreatorLinkManager";
import { MIN_LINK_PASSWORD_LENGTH, PasswordInput, PasswordStrengthBar } from "./link-shortener/PasswordStrengthBar";

const EXPIRY = [
  { label: "1 hour", h: 1 },
  { label: "24 hours", h: 24 },
  { label: "7 days", h: 168 },
  { label: "30 days", h: 720 },
  { label: "Custom date", h: -1 },
];

type Opt = "custom" | "password" | "expiry" | "qr";
const OPTS: { id: Opt; label: string; Icon: typeof Link2 }[] = [
  { id: "custom", label: "Custom Link", Icon: Link2 },
  { id: "password", label: "Password Protection", Icon: ShieldCheck },
  { id: "expiry", label: "Set Expiration", Icon: CalendarClock },
  { id: "qr", label: "Generate QR Code", Icon: QrCode },
];

function validateClientUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Please enter a destination URL.";
  if (trimmed.length > 2048) return "Destination URL is too long (maximum 2,048 characters).";
  if (/[\s\x00-\x1F\x7F]/.test(trimmed)) {
    return "Please enter a valid URL starting with http:// or https://.";
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Please enter a valid URL starting with http:// or https://.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Only http:// and https:// URLs are allowed.";
  }
  if (!parsed.hostname || (!parsed.hostname.includes(".") && !parsed.hostname.startsWith("["))) {
    return "Please enter a valid URL with a domain name (e.g. https://mysite.com).";
  }
  return null;
}

function getMinDatetimeLocal(): string {
  const d = new Date(Date.now() + 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LinkShortener() {
  const [url, setUrl] = useState("");
  const [on, setOn] = useState<Record<Opt, boolean>>({
    custom: false,
    password: false,
    expiry: false,
    qr: false,
  });
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [exp, setExp] = useState(2); // Default preset: 7 days when expiration is enabled
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<{ link: string; target: string; note: string } | null>(null);
  const [qr, setQr] = useState("");
  const [latestNotice, setLatestNotice] = useState<{ token: string; code: string } | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  const { links, addLink, removeLink, updateStoredLink } = useCreatorLinks();

  useEffect(() => {
    if (!out || !on.qr) return;
    let cancelled = false;
    QRCode.toDataURL(out.link, {
      width: 320,
      margin: 1,
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((dataUrl) => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQr("");
      });
    return () => {
      cancelled = true;
    };
  }, [out, on.qr]);

  const displayedQr = out && on.qr ? qr : "";

  const resetForNext = () => {
    setUrl("");
    setCode("");
    setPw("");
    setCustom("");
    setErr(null);
    setOut(null);
    setQr("");
    setLatestNotice(null);
    setOn({ custom: false, password: false, expiry: false, qr: false });
    requestAnimationFrame(() => urlInputRef.current?.focus());
  };

  const paste = async () => {
    try {
      setUrl((await navigator.clipboard.readText()).trim());
    } catch {
      setErr("Your browser blocked pasting — press Ctrl+V in the box instead.");
    }
  };

  const go = async () => {
    setErr(null);
    setOut(null);
    setLatestNotice(null);

    const trimmedUrl = url.trim();
    const urlError = validateClientUrl(trimmedUrl);
    if (urlError) {
      return setErr(urlError);
    }

    const trimmedCode = on.custom ? code.trim() : "";
    if (on.custom && trimmedCode) {
      if (!validateSlugFormat(trimmedCode)) {
        return setErr("Custom name must be 3–40 letters, numbers, hyphens (-), or underscores (_).");
      }
      if (isReservedSlug(trimmedCode)) {
        return setErr("That custom name is reserved by the system. Choose a different one.");
      }
    }

    let expiresAt: string | undefined;
    if (on.expiry) {
      const h = EXPIRY[exp]?.h ?? 0;
      if (h > 0) expiresAt = new Date(Date.now() + h * 3600e3).toISOString();
      else {
        if (!custom) return setErr("Pick an expiry date.");
        const d = new Date(custom);
        if (Number.isNaN(d.getTime()) || d <= new Date()) {
          return setErr("The expiry must be in the future.");
        }
        expiresAt = d.toISOString();
      }
    }
    const password = on.password && pw ? pw : undefined;
    if (on.password && password) {
      if (password.length < MIN_LINK_PASSWORD_LENGTH) {
        return setErr(`Password must be at least ${MIN_LINK_PASSWORD_LENGTH} characters.`);
      }
      if (password.length > 100) {
        return setErr("Password must be 100 characters or fewer.");
      }
    }
    setBusy(true);
    try {
      const r = await createShortLink({
        data: {
          url: trimmedUrl,
          code: trimmedCode || undefined,
          password,
          expiresAt,
        },
      });
      if (!r.ok) {
        return setErr(formatSafeCreateError(r.error, r.retryAfter));
      }
      const formattedExpiry = expiresAt
        ? `Expires ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(expiresAt))}`
        : "Never expires";
      setOut({
        link: `${window.location.origin}/go/${r.code}`,
        target: url.trim(),
        note: [password && "Password protected", formattedExpiry].filter(Boolean).join(" · "),
      });
      if (r.creatorToken) {
        addLink({
          code: r.code,
          creatorToken: r.creatorToken,
          url: url.trim(),
          createdAt: new Date().toISOString(),
        });
        setLatestNotice({ token: r.creatorToken, code: r.code });
      }
    } catch (e) {
      setErr(formatSafeCreateError(e instanceof Error ? e.message : "server_error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <div className="flex min-w-0 flex-col gap-3 md:flex-row">
        <div className="flex w-full min-w-0 flex-1 items-center gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-1.5 pl-3 transition-colors focus-within:border-[#000000] focus-within:bg-[#FFFFFF] focus-within:ring-2 focus-within:ring-[#7895B2]/40 sm:p-2 sm:pl-4">
          <input
            ref={urlInputRef}
            type="url"
            aria-label="Destination URL"
            className="w-full min-w-0 flex-1 bg-transparent py-2 text-sm text-[#000000] placeholder:text-[#4A4740]/60 focus:outline-none"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && url && go()}
            placeholder="Paste your URL here… (e.g. https://mysite.com/very-long-link)"
          />
          <button
            type="button"
            onClick={paste}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-2 text-xs font-semibold text-[#000000] transition-colors hover:bg-[#E8DFCA]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
            Paste
          </button>
        </div>
        <button
          type="button"
          onClick={go}
          disabled={!url || busy}
          className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#000000] px-5 py-3.5 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-[background-color,transform] duration-150 hover:bg-[#1A1A1A] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 sm:px-7 md:w-auto"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
          {busy ? "Shortening…" : "Shorten Now"}
        </button>
      </div>

      <p className="text-xs text-[#4A4740]">
        By shortening a link, you agree to our{" "}
        <Link href="/terms" className="underline hover:text-[#000000]">
          Terms of Service
        </Link>{" "}
        and{" "}
        <Link href="/abuse-policy" className="underline hover:text-[#000000]">
          Abuse Policy
        </Link>
        .
      </p>

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
        {OPTS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={on[id]}
            onClick={() => setOn((s) => ({ ...s, [id]: !s[id] }))}
            className={`flex cursor-pointer flex-col items-center gap-2.5 rounded-2xl border p-3.5 text-center text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] sm:p-5 sm:text-sm ${
              on[id]
                ? "border-[#000000] bg-[#E8DFCA]/55 text-[#000000]"
                : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
            }`}
          >
            <span
              className={`grid h-10 w-10 place-items-center rounded-xl transition-colors ${
                on[id] ? "bg-[#000000] text-[#FFFFFF]" : "border border-[#D6CCB5] bg-[#FFFFFF] text-[#000000]"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            {label}
          </button>
        ))}
      </div>

      {(on.custom || on.password || on.expiry) && (
        <div className="grid items-start gap-4 rounded-2xl border border-[#D6CCB5]/80 bg-[#FAF7F0] p-4 md:grid-cols-3">
          {on.custom && (
            <Field label="Custom name">
              <div className="flex items-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-2.5 text-sm text-[#4A4740] transition-colors focus-within:border-[#000000] focus-within:ring-2 focus-within:ring-[#7895B2]/40">
                <span className="select-none font-mono text-xs text-[#4A4740]">/go/</span>
                <input
                  aria-label="Custom short code"
                  minLength={3}
                  maxLength={40}
                  className="min-w-0 flex-1 bg-transparent pl-1 text-sm text-[#000000] placeholder:text-[#4A4740]/50 focus:outline-none"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40))}
                  placeholder="summer-sale"
                />
              </div>
            </Field>
          )}
          {on.password && (
            <Field label="Password">
              <PasswordInput
                value={pw}
                onChange={setPw}
                autoComplete="new-password"
                maxLength={100}
                className={inputCls.replace("bg-[#FAF7F0]", "bg-[#FFFFFF]")}
              />
              <PasswordStrengthBar password={pw} />
            </Field>
          )}
          {on.expiry && (
            <Field label="Expires after">
              <select
                className={inputCls.replace("bg-[#FAF7F0]", "bg-[#FFFFFF]")}
                value={exp}
                onChange={(e) => setExp(+e.target.value)}
              >
                {EXPIRY.map((x, i) => (
                  <option key={x.label} value={i}>
                    {x.label}
                  </option>
                ))}
              </select>
              {EXPIRY[exp]?.h === -1 && (
                <input
                  type="datetime-local"
                  aria-label="Custom expiry date and time"
                  min={getMinDatetimeLocal()}
                  className={`mt-2 ${inputCls.replace("bg-[#FAF7F0]", "bg-[#FFFFFF]")}`}
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                />
              )}
            </Field>
          )}
        </div>
      )}

      <ErrorNote msg={err} />

      {out && (
        <div
          aria-live="polite"
          className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-5 text-[#000000] shadow-xs"
        >
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-[#537190]">
                  Short link ready
                </p>
                <span className="text-xs font-medium tabular-nums text-[#4A4740]">
                  {out.note}
                </span>
              </div>

              <div className="flex min-w-0 items-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-4 py-3 shadow-inner">
                <a
                  href={out.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 break-all font-mono text-base font-semibold tracking-tight text-[#000000] underline decoration-[#D6CCB5] underline-offset-4 hover:decoration-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] sm:text-lg"
                >
                  {out.link}
                </a>
              </div>

              <p className="truncate text-xs text-[#4A4740]" title={out.target}>
                Redirects to:{" "}
                <span className="font-mono text-[#000000]">{out.target}</span>
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <CopyBtn text={out.link} size="sm" />
                <a
                  href={out.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#000000] transition-colors hover:bg-[#E8DFCA]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
                  Open Link
                </a>
                <button
                  type="button"
                  onClick={resetForNext}
                  aria-label="Shorten next URL"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#000000] px-5 py-2 text-xs font-semibold text-[#FFFFFF] shadow-sm transition-[background-color,transform] duration-150 hover:bg-[#1A1A1A] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] focus-visible:ring-offset-2 sm:ml-auto"
                >
                  Next
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            {displayedQr && (
              <a
                href={displayedQr}
                download="qr-code.png"
                title="Download QR code"
                className="shrink-0 self-center rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-3 text-center transition-colors hover:border-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] sm:self-start"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={displayedQr} alt={`QR code for ${out.link}`} width={112} height={112} className="h-28 w-28 rounded-lg" />
                <span className="mt-1.5 block text-[11px] font-semibold text-[#4A4740]">
                  Download PNG
                </span>
              </a>
            )}
          </div>
        </div>
      )}

      {latestNotice && out && (
        <CreatorTokenNotice
          token={latestNotice.token}
          code={latestNotice.code}
          onDismiss={() => setLatestNotice(null)}
        />
      )}

      <CreatorLinkManager
        links={links}
        onRemove={removeLink}
        onAddManual={addLink}
        onUpdateStored={updateStoredLink}
      />

      <div className="mt-6 flex flex-col gap-2 border-t border-[#D6CCB5]/70 pt-4 text-xs text-[#4A4740] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <span>Short links are subject to automated safety and abuse checks.</span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link href="/report" className="underline hover:text-[#000000]">
            Report Abuse
          </Link>
          <Link href="/abuse-policy" className="underline hover:text-[#000000]">
            Abuse Policy
          </Link>
          <Link href="/terms" className="underline hover:text-[#000000]">
            Terms
          </Link>
        </div>
      </div>
    </Panel>
  );
}
