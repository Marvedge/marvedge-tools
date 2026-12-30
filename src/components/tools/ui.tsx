"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Upload, Download, Copy, Check, CheckCircle2, Loader2, Wand2, Sparkles, HardDrive, ChevronDown } from "lucide-react";
import type { OutputEstimate } from "@/lib/output-estimate";
import { formatEstimatedSize } from "@/lib/output-estimate";

export const SAMPLE_NOTE = "A dummy file so you can see the result before uploading your own.";
export type Sample = { label: string; onPick: () => void; busy?: boolean; note?: string };

export function useScrollToResult<T extends HTMLElement = HTMLDivElement>(
  resultKey: string | number | boolean | null | undefined,
) {
  const ref = useRef<T | null>(null);
  const lastKeyRef = useRef<string | number | boolean | null | undefined>(null);

  useEffect(() => {
    if (!resultKey) {
      lastKeyRef.current = null;
      return;
    }
    if (lastKeyRef.current === resultKey) return;
    lastKeyRef.current = resultKey;

    const el = ref.current;
    if (!el || typeof el.scrollIntoView !== "function") return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    el.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "center",
      inline: "nearest",
    });
  }, [resultKey]);

  return ref;
}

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
  maxBytes = 1024 * 1024 * 1024,
  enableUploadSources = false,
  showUploadButton = false,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (f: File[]) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  sample?: Sample;
  maxBytes?: number;
  enableUploadSources?: boolean;
  showUploadButton?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlProgress, setUrlProgress] = useState<number | null>(null);
  const [urlErr, setUrlErr] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{ duration?: number; failed?: boolean } | null>(null);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const urlAbortRef = useRef<AbortController | null>(null);

  const importFromUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlErr("Please enter a direct file URL.");
      return;
    }
    urlAbortRef.current?.abort();
    const ctrl = new AbortController();
    urlAbortRef.current = ctrl;
    setUrlBusy(true);
    setUrlProgress(0);
    setUrlErr(null);

    try {
      const res = await fetch("/api/import-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed, maxBytes }),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || `Failed to import URL (HTTP ${res.status}).`);
      }

      const contentType = res.headers.get("content-type") || "application/octet-stream";
      const total = Number(res.headers.get("content-length") || "0");
      const disposition = res.headers.get("content-disposition") || "";
      const nameMatch = disposition.match(/filename="([^"]+)"/);
      const filename = nameMatch?.[1] || trimmed.split("/").pop()?.split("?")[0] || "imported-file";

      if (!res.body) {
        const blob = await res.blob();
        onFiles([new File([blob], filename, { type: contentType })]);
        setUrlInput("");
        return;
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        if (received > maxBytes) {
          await reader.cancel();
          throw new Error("Remote file exceeds the maximum allowed file size.");
        }
        if (total > 0) {
          setUrlProgress(Math.min(99, Math.round((received / total) * 100)));
        }
      }

      const blob = new Blob(chunks as BlobPart[], { type: contentType });
      setUrlProgress(100);
      onFiles([new File([blob], filename, { type: contentType })]);
      setUrlInput("");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setUrlErr("URL import cancelled.");
      } else {
        setUrlErr(err instanceof Error ? err.message : "Failed to import URL.");
      }
    } finally {
      setUrlBusy(false);
      setUrlProgress(null);
      urlAbortRef.current = null;
    }
  };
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
      {showUploadButton && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => ref.current?.click()}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#000000] px-5 py-2 text-xs font-semibold text-[#FFFFFF] shadow-sm transition-colors hover:bg-[#222222] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          File Upload
        </button>
      )}
      {enableUploadSources && (
      <div className="relative flex w-full max-w-md flex-col items-center gap-2 pt-1">
        <button
          type="button"
          disabled={disabled || urlBusy}
          onClick={() => setSourceMenuOpen((o) => !o)}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-4 py-1.5 text-xs font-semibold text-[#000000] shadow-xs transition-colors hover:border-[#000000] hover:bg-[#FAF7F0] disabled:opacity-50"
        >
          Choose upload source ▾
        </button>
        {sourceMenuOpen && (
          <div className="w-56 overflow-hidden rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] py-1 text-left shadow-md">
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setCloudNotice(null);
                ref.current?.click();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              From my computer
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(true);
                setCloudNotice(null);
                setUrlErr(null);
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              By URL
            </button>
            <div className="my-1 border-t border-[#D6CCB5]/60" />
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("Google Drive OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 87.3 78" aria-hidden="true">
                <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
                <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
                <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
                <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
                <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
                <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
              </svg>
              From Google Drive
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("Dropbox OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="#0061FF" aria-hidden="true">
                <path d="M6 2 0 6l6 4-6 4 6 4 6-4-6-4 6-4-6-4zm12 0-6 4 6 4-6 4 6 4 6-4-6-4 6-4-6-4zM6 19.5l6 4 6-4-6-4-6 4z" />
              </svg>
              From Dropbox
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("OneDrive OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14.5 9.5a5 5 0 0 0-9.3 1.7A3.8 3.8 0 0 0 5.5 18h13a3.5 3.5 0 0 0 .6-6.9 4.5 4.5 0 0 0-4.6-1.6z" fill="#0078D4" />
                <path d="M10.2 11.2a4.5 4.5 0 0 1 8.3-.1A3.5 3.5 0 0 1 18.5 18H9.8a3.8 3.8 0 0 1 .4-6.8z" fill="#28A8EA" />
              </svg>
              From OneDrive
            </button>
          </div>
        )}
        {cloudNotice && !showUrlBar && (
          <p className="text-xs font-medium text-[#4A4740]">{cloudNotice}</p>
        )}
        {showUrlBar && (
          <div className="flex w-full flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={urlInput}
                disabled={disabled || urlBusy}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setPreviewMeta(null);
                  setUrlErr(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void importFromUrl();
                  }
                }}
                placeholder="Paste a direct file URL (https://...)"
                aria-label="Direct file URL"
                className="min-w-0 flex-1 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3.5 py-1.5 text-xs text-[#000000] placeholder:text-[#4A4740]/70 focus:border-[#000000] focus:outline-none disabled:opacity-60"
              />
              {urlBusy ? (
                <button
                  type="button"
                  onClick={() => urlAbortRef.current?.abort()}
                  className="shrink-0 cursor-pointer rounded-full border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  {urlProgress !== null ? `Cancel (${urlProgress}%)` : "Cancel"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={disabled || !urlInput.trim()}
                  onClick={() => void importFromUrl()}
                  className="shrink-0 cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Import URL
                </button>
              )}
            </div>
            {urlErr && <p className="text-xs font-medium text-red-700">{urlErr}</p>}
          </div>
        )}
        {(() => {
          const trimmed = urlInput.trim();
          if (!/^https?:\/\/.+/i.test(trimmed)) return null;
          const cleanPath = trimmed.split("?")[0].toLowerCase();
          const isVideo = /\.(mp4|mov|webm|m4v)$/.test(cleanPath);
          const isImage = /\.(gif|png|jpe?g|webp|svg|ico|bmp)$/.test(cleanPath);
          if (!isVideo && !isImage) return null;
          const fname = cleanPath.split("/").pop() || "remote-file";
          return (
            <div className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-2.5 text-left">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#000000]">
                <span className="truncate">{fname}</span>
                {previewMeta?.duration ? (
                  <span className="shrink-0 tabular-nums text-[#4A4740]">
                    {previewMeta.duration.toFixed(1)}s
                  </span>
                ) : null}
              </div>
              {!previewMeta?.failed ? (
                isVideo ? (
                  <video
                    src={trimmed}
                    controls
                    preload="metadata"
                    onLoadedMetadata={(e) =>
                      setPreviewMeta({ duration: e.currentTarget.duration })
                    }
                    onError={() => setPreviewMeta({ failed: true })}
                    className="max-h-40 w-full rounded-lg bg-[#000000]"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- Live URL preview
                  <img
                    src={trimmed}
                    alt="URL preview"
                    onError={() => setPreviewMeta({ failed: true })}
                    className="max-h-36 w-full rounded-lg bg-[#FAF7F0] object-contain"
                  />
                )
              ) : (
                <p className="text-[11px] text-[#4A4740]">
                  Inline preview unavailable (CORS or host restriction) — click Import URL to fetch securely.
                </p>
              )}
            </div>
          );
        })()}
      </div>
      )}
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
      <div className="relative flex w-full max-w-md flex-col items-center gap-2 pt-1">
        <button
          type="button"
          disabled={disabled || urlBusy}
          onClick={() => setSourceMenuOpen((o) => !o)}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-4 py-1.5 text-xs font-semibold text-[#000000] shadow-xs transition-colors hover:border-[#000000] hover:bg-[#FAF7F0] disabled:opacity-50"
        >
          Choose upload source ▾
        </button>
        {sourceMenuOpen && (
          <div className="w-56 overflow-hidden rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] py-1 text-left shadow-md">
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setCloudNotice(null);
                ref.current?.click();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              From my computer
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(true);
                setCloudNotice(null);
                setUrlErr(null);
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0 text-[#4A4740]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              By URL
            </button>
            <div className="my-1 border-t border-[#D6CCB5]/60" />
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("Google Drive OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 87.3 78" aria-hidden="true">
                <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
                <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
                <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
                <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
                <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
                <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
              </svg>
              From Google Drive
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("Dropbox OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="#0061FF" aria-hidden="true">
                <path d="M6 2 0 6l6 4-6 4 6 4 6-4-6-4 6-4-6-4zm12 0-6 4 6 4-6 4 6 4 6-4-6-4 6-4-6-4zM6 19.5l6 4 6-4-6-4-6 4z" />
              </svg>
              From Dropbox
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMenuOpen(false);
                setShowUrlBar(false);
                setUrlErr(null);
                setCloudNotice("OneDrive OAuth integration requires provider credentials in environment configuration.");
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#000000] hover:bg-[#FAF7F0]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14.5 9.5a5 5 0 0 0-9.3 1.7A3.8 3.8 0 0 0 5.5 18h13a3.5 3.5 0 0 0 .6-6.9 4.5 4.5 0 0 0-4.6-1.6z" fill="#0078D4" />
                <path d="M10.2 11.2a4.5 4.5 0 0 1 8.3-.1A3.5 3.5 0 0 1 18.5 18H9.8a3.8 3.8 0 0 1 .4-6.8z" fill="#28A8EA" />
              </svg>
              From OneDrive
            </button>
          </div>
        )}
        {cloudNotice && !showUrlBar && (
          <p className="text-xs font-medium text-[#4A4740]">{cloudNotice}</p>
        )}
        {showUrlBar && (
          <div className="flex w-full flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={urlInput}
                disabled={disabled || urlBusy}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setPreviewMeta(null);
                  setUrlErr(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void importFromUrl();
                  }
                }}
                placeholder="Paste a direct file URL (https://...)"
                aria-label="Direct file URL"
                className="min-w-0 flex-1 rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3.5 py-1.5 text-xs text-[#000000] placeholder:text-[#4A4740]/70 focus:border-[#000000] focus:outline-none disabled:opacity-60"
              />
              {urlBusy ? (
                <button
                  type="button"
                  onClick={() => urlAbortRef.current?.abort()}
                  className="shrink-0 cursor-pointer rounded-full border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  {urlProgress !== null ? `Cancel (${urlProgress}%)` : "Cancel"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={disabled || !urlInput.trim()}
                  onClick={() => void importFromUrl()}
                  className="shrink-0 cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Import URL
                </button>
              )}
            </div>
            {urlErr && <p className="text-xs font-medium text-red-700">{urlErr}</p>}
          </div>
        )}
        {(() => {
          const trimmed = urlInput.trim();
          if (!/^https?:\/\/.+/i.test(trimmed)) return null;
          const cleanPath = trimmed.split("?")[0].toLowerCase();
          const isVideo = /\.(mp4|mov|webm|m4v)$/.test(cleanPath);
          const isImage = /\.(gif|png|jpe?g|webp|svg|ico|bmp)$/.test(cleanPath);
          if (!isVideo && !isImage) return null;
          const fname = cleanPath.split("/").pop() || "remote-file";
          return (
            <div className="grid gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-2.5 text-left">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#000000]">
                <span className="truncate">{fname}</span>
                {previewMeta?.duration ? (
                  <span className="shrink-0 tabular-nums text-[#4A4740]">
                    {previewMeta.duration.toFixed(1)}s
                  </span>
                ) : null}
              </div>
              {!previewMeta?.failed ? (
                isVideo ? (
                  <video
                    src={trimmed}
                    controls
                    preload="metadata"
                    onLoadedMetadata={(e) =>
                      setPreviewMeta({ duration: e.currentTarget.duration })
                    }
                    onError={() => setPreviewMeta({ failed: true })}
                    className="max-h-40 w-full rounded-lg bg-[#000000]"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- Live URL preview
                  <img
                    src={trimmed}
                    alt="URL preview"
                    onError={() => setPreviewMeta({ failed: true })}
                    className="max-h-36 w-full rounded-lg bg-[#FAF7F0] object-contain"
                  />
                )
              ) : (
                <p className="text-[11px] text-[#4A4740]">
                  Inline preview unavailable (CORS or host restriction) — click Import URL to fetch securely.
                </p>
              )}
            </div>
          );
        })()}
      </div>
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

export function CopyBtn({
  text,
  size = "default",
  label = "Copy",
}: {
  text: string;
  size?: "default" | "sm" | "xs";
  label?: string;
}) {
  const [ok, setOk] = useState(false);
  const onCopy = () => {
    navigator.clipboard.writeText(text);
    setOk(true);
    setTimeout(() => setOk(false), 1500);
  };

  if (size !== "default") {
    const sizeCls =
      size === "xs"
        ? "gap-1 px-3 py-1.5 text-[11px]"
        : "gap-1.5 px-4 py-2 text-xs";
    const iconCls = size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5";
    return (
      <button
        type="button"
        onClick={onCopy}
        className={`inline-flex shrink-0 cursor-pointer items-center rounded-full border border-[#D6CCB5] bg-[#E8DFCA] font-semibold text-[#000000] transition-colors hover:border-[#C4B9A0] hover:bg-[#F4EDE1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${sizeCls}`}
      >
        {ok ? (
          <Check className={`${iconCls} text-emerald-600`} aria-hidden="true" />
        ) : (
          <Copy className={`${iconCls} text-[#537190]`} aria-hidden="true" />
        )}
        {ok ? "Copied" : label}
      </button>
    );
  }

  return (
    <Btn variant="ghost" onClick={onCopy}>
      {ok ? (
        <Check className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
      {ok ? "Copied" : label}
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

export function SuccessMessage({ message }: { message: string }) {
  const words = message.trim().split(/\s+/);
  const [visibleCount, setVisibleCount] = useState(0);
  const [showCheck, setShowCheck] = useState(false);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (reducedMotion) {
      setVisibleCount(words.length);
      setShowCheck(true);
      return;
    }
    setVisibleCount(0);
    setShowCheck(false);
    let idx = 0;
    const timer = setInterval(() => {
      idx += 1;
      setVisibleCount(idx);
      if (idx >= words.length) {
        clearInterval(timer);
        setTimeout(() => setShowCheck(true), 120);
      }
    }, 85);
    return () => clearInterval(timer);
  }, [message, words.length, reducedMotion]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[2.75rem] items-center justify-between gap-2.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-2 text-xs font-semibold text-[#171717]"
    >
      <p className="min-w-0 flex-1 leading-snug">
        {words.map((word, i) => {
          const shown = i < visibleCount;
          return (
            <span
              key={`${i}-${word}`}
              className={`inline-block mr-1 ${
                reducedMotion ? "" : "transition-all duration-200 ease-out"
              } ${
                shown ? "translate-y-0 scale-100 opacity-100" : "translate-y-1 scale-95 opacity-0"
              }`}
            >
              {word}
            </span>
          );
        })}
      </p>
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          reducedMotion ? "" : "transition-all duration-300 ease-out"
        } ${
          showCheck ? "scale-100 opacity-100" : "scale-75 opacity-0"
        }`}
        aria-hidden="true"
      >
        <svg className="h-4 w-4 text-[#16A34A]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>
    </div>
  );
}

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
        className={`min-w-0 min-h-[2.75em] line-clamp-2 leading-snug text-[#3D3A34] [&_strong]:font-semibold [&_strong]:text-[#000000] ${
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
