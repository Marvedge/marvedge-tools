"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Upload, Download, Copy, Check, CheckCircle2, Loader2, Wand2, Sparkles, HardDrive, ChevronDown } from "lucide-react";
import type { OutputEstimate } from "@/lib/output-estimate";
import { formatEstimatedSize } from "@/lib/output-estimate";

export const SAMPLE_NOTE = "A dummy file so you can see the result before uploading your own.";
export type Sample = { label: string; onPick: () => void; busy?: boolean; note?: string };

export const fmtBytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(2)} MB`;

export function download(blob: Blob | string, name: string) {
  const url = typeof blob === "string" ? blob : URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  if (typeof blob !== "string") setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function Dropzone({
  accept,
  multiple,
  onFiles,
  label,
  hint,
  disabled,
  sample,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (f: File[]) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  sample?: Sample;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) {
          onFiles(Array.from(e.dataTransfer.files));
        }
      }}
      className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-7 text-center transition-colors sm:p-9 ${
        over
          ? "border-[#000000] bg-[#E8DFCA]/55"
          : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2]"
      }`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => ref.current?.click()}
        className="flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl py-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#000000] text-[#FFFFFF] shadow-sm">
          <Upload className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="text-base font-semibold text-[#000000]">{label}</span>
        <span className="text-sm text-[#4A4740]">
          {hint ?? "Drag & drop or click to choose · processed on your device"}
        </span>
      </button>
      {sample && (
        <div className="flex flex-col items-center gap-1.5 pt-1">
          <button
            type="button"
            disabled={sample.busy || disabled}
            onClick={() => sample.onPick()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#000000] shadow-xs transition-colors hover:border-[#000000]/40 hover:bg-[#E8DFCA]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-60"
          >
            {sample.busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Wand2 className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
            )}
            {sample.busy ? "Loading sample…" : sample.label}
          </button>
          <p className="text-xs text-[#4A4740]">{sample.note ?? SAMPLE_NOTE}</p>
        </div>
      )}
      <input
        ref={ref}
        type="file"
        hidden
        disabled={disabled}
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-semibold text-[#000000]">{label}</span>
      {children}
      {hint && <span className="text-xs text-[#4A4740]">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] placeholder:text-[#4A4740]/60 transition-colors hover:border-[#AEBDCA] focus-visible:border-[#000000] focus-visible:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]/40";
export const rangeCls =
  "w-full cursor-pointer rounded accent-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]";

export function Btn({
  children,
  onClick,
  disabled,
  busy,
  variant = "primary",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  variant?: "primary" | "ghost";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className={`${variant === "primary" ? "btn-primary" : "btn-ghost"} cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-50`}
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function DownloadBtn({
  onClick,
  children = "Download",
  disabled = false,
}: {
  onClick: () => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Btn onClick={onClick} disabled={disabled}>
      <Download className="h-4 w-4" aria-hidden="true" />
      {children}
    </Btn>
  );
}

export function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <Btn
      variant="ghost"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setOk(true);
        setTimeout(() => setOk(false), 1500);
      }}
    >
      {ok ? (
        <Check className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
      {ok ? "Copied" : "Copy"}
    </Btn>
  );
}

export function SuccessNote({ msg }: { msg: string }) {
  return (
    <p
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 rounded-xl border border-emerald-700/20 bg-emerald-50/80 px-3.5 py-2 text-xs font-semibold text-emerald-900"
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
      <span>{msg}</span>
    </p>
  );
}

export function CancelNote({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-xs font-medium text-[#2E2C27]"
    >
      {msg}
    </p>
  );
}

export function ErrorNote({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <p
      role="alert"
      aria-live="polite"
      className="rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-sm font-medium text-[#9F2D18]"
    >
      {msg}
    </p>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-4 shadow-[0_18px_40px_-28px_rgba(0,0,0,0.18)] sm:p-6 md:p-8">
      {children}
    </div>
  );
}

export interface ProTipItem {
  heading?: string;
  body: ReactNode;
}

const PRO_TIP_INTERVAL_MS = 5500;

export function ProTip({
  heading,
  children,
  tips,
  intervalMs = PRO_TIP_INTERVAL_MS,
}: {
  heading?: string;
  children?: ReactNode;
  tips?: readonly ProTipItem[];
  intervalMs?: number;
}) {
  const items: readonly ProTipItem[] =
    tips && tips.length > 0
      ? tips
      : [{ heading, body: children ?? null }];

  const [index, setIndex] = useState(0);
  const [fading, setFading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const lastScrollTsRef = useRef(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const stepTip = (delta: 1 | -1) => {
    if (items.length <= 1) return;
    setIndex((prev) => (prev + delta + items.length) % items.length);
  };

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    if (items.length <= 1 || paused) return;
    let fadeTimer: ReturnType<typeof setTimeout> | null = null;
    const timer = setInterval(() => {
      if (prefersReducedMotion) {
        setIndex((prev) => (prev + 1) % items.length);
      } else {
        setFading(true);
        fadeTimer = setTimeout(() => {
          setIndex((prev) => (prev + 1) % items.length);
          setFading(false);
        }, 150);
      }
    }, intervalMs);

    return () => {
      clearInterval(timer);
      if (fadeTimer) clearTimeout(fadeTimer);
      setFading(false);
    };
  }, [items.length, paused, prefersReducedMotion, intervalMs]);

  const safeIndex = index % items.length;
  const active = items[safeIndex] ?? items[0];

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Pro tips"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      onWheel={(e) => {
        if (items.length <= 1) return;
        e.preventDefault();
        const now = Date.now();
        if (now - lastScrollTsRef.current < 260) return;
        lastScrollTsRef.current = now;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta > 0) stepTip(1);
        else if (delta < 0) stepTip(-1);
      }}
      onTouchStart={(e) => {
        setPaused(true);
        const t = e.touches[0];
        if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const t = e.changedTouches[0];
        if (start && t && items.length > 1) {
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.abs(dx) > 28 || Math.abs(dy) > 28) {
            const primary = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
            stepTip(primary < 0 ? 1 : -1);
          }
        }
        setPaused(false);
      }}
      onKeyDown={(e) => {
        if (items.length <= 1) return;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          stepTip(1);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          e.preventDefault();
          stepTip(-1);
        }
      }}
      className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-2 text-xs text-[#2E2C27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#000000] px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase text-[#FFFFFF]">
          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
          PRO TIP
        </span>
        {items.length > 1 && (
          <div
            className="flex shrink-0 items-center gap-1"
            aria-label={`Tip ${safeIndex + 1} of ${items.length}`}
          >
            {items.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Show tip ${i + 1}`}
                aria-pressed={i === safeIndex}
                onClick={() => setIndex(i)}
                className={`h-1.5 cursor-pointer rounded-full transition-all focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7895B2] ${
                  i === safeIndex
                    ? "w-3 bg-[#000000]"
                    : "w-1.5 bg-[#D6CCB5] hover:bg-[#8E836B]"
                }`}
              />
            ))}
          </div>
        )}
      </div>
      <p
        className={`min-w-0 leading-snug text-[#3D3A34] [&_strong]:font-semibold [&_strong]:text-[#000000] ${
          prefersReducedMotion ? "" : "transition-opacity duration-200"
        } ${fading ? "opacity-0" : "opacity-100"}`}
      >
        {active.heading ? <strong>{active.heading}: </strong> : null}
        {active.body}
      </p>
    </div>
  );
}

export function EstimatedOutputSize({
  estimate,
  actualBytes,
  formatLabel = "Estimated GIF File Size",
}: {
  estimate: OutputEstimate;
  actualBytes?: number | null;
  formatLabel?: "Estimated GIF File Size" | "Estimated Video File Size";
}) {
  const [expanded, setExpanded] = useState(false);
  const hasActual = typeof actualBytes === "number" && Number.isFinite(actualBytes) && actualBytes > 0;

  return (
    <div
      aria-live="polite"
      className="grid gap-1 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#000000]">
          <HardDrive className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
          {hasActual ? "Actual Download Size" : "Estimated Download Size"}
        </span>
        <span className="text-sm font-bold tabular-nums text-[#000000]">
          {hasActual
            ? fmtBytes(actualBytes)
            : estimate.available && estimate.estimatedBytes !== null
              ? `${Math.max(1, Math.round(estimate.estimatedBytes / (1024 * 1024)))} MB`
              : "Unavailable"}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4A4740]">
        <span>
          {hasActual
            ? "Actual size of the generated file ready to download."
            : estimate.available
              ? "Approximate size of the output file you will download. Actual size may vary."
              : estimate.reason ?? "Waiting for source metadata."}
        </span>
        {!hasActual && estimate.available && estimate.detail && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-[#4A4740] underline decoration-[#D6CCB5] underline-offset-2 hover:text-[#000000]"
          >
            Details
            <ChevronDown
              className={`h-3 w-3 transition-transform ${expanded ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        )}
      </div>
      {!hasActual && expanded && estimate.available && estimate.detail && (
        <p className="border-t border-[#E5DED0] pt-1 text-[11px] tabular-nums text-[#4A4740]">
          {estimate.detail} ({formatLabel}, separate from Processing Memory Limit).
        </p>
      )}
    </div>
  );
}

export const loadImage = (file: Blob) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("Could not read that image."));
    img.src = URL.createObjectURL(file);
  });

export const canvasBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Export failed"))), type, q),
  );

export const extFor = (mime: string) =>
  ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[mime] ?? "img";
export const baseName = (n: string) => n.replace(/\.[^.]+$/, "");
