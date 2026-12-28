"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Menu, Sparkles, Wrench, X } from "lucide-react";
import { getPublicTools, MARVEDGE_URL } from "@/lib/tools";

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#E8DFCA]";

function NavToolList({
  onPick,
  voiceoverEnabled = false,
}: {
  onPick?: () => void;
  voiceoverEnabled?: boolean;
}) {
  const visibleTools = getPublicTools(voiceoverEnabled);
  const utilities = visibleTools.filter((t) => t.category === "Free utility");
  const aiTools = visibleTools.filter((t) => t.category === "AI tool");

  return (
    <div className="grid gap-6 p-5 md:grid-cols-2">
      <div>
        <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#4A4740]">
          <Wrench className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
          <span>Free utilities</span>
        </div>
        <div className="space-y-1">
          {utilities.map((t) => (
            <Link
              key={t.slug}
              href={`/${t.slug}`}
              onClick={onPick}
              className="flex items-center rounded-xl px-3 py-2 text-sm font-medium text-[#000000]/80 transition-colors hover:bg-[#FAF7F0] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
            >
              {t.name}
            </Link>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#4A4740]">
          <Sparkles className="h-3.5 w-3.5 text-[#537190]" aria-hidden="true" />
          <span>AI studio</span>
        </div>
        <div className="space-y-1">
          {aiTools.map((t) => (
            <Link
              key={t.slug}
              href={`/${t.slug}`}
              onClick={onPick}
              className="flex items-center rounded-xl px-3 py-2 text-sm font-medium text-[#000000]/80 transition-colors hover:bg-[#FAF7F0] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
            >
              {t.name}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Navbar({ voiceoverEnabled = false }: { voiceoverEnabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openMenu = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setOpen(true);
  };

  const scheduleClose = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => {
    if (!open && !mobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setMobile(false);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open, mobile]);

  return (
    <header className="sticky top-0 z-40 border-b border-[#D6CCB5] bg-[#E8DFCA]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <Link
          href="/"
          className={`flex items-center gap-2 rounded-lg ${focusRing}`}
          aria-label="Marvedge Tools Home"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Static brand logo */}
          <img
            src="/marvedge-logo.png"
            alt="Marvedge"
            className="h-6 w-auto object-contain"
          />
          <span className="text-sm font-bold tracking-tight text-[#000000]">Marvedge</span>
          <span className="rounded-full bg-[#000000] px-2 py-0.5 text-[11px] font-semibold text-[#FFFFFF]">
            Tools
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex" aria-label="Primary navigation">
          <Link
            href="/"
            className={`rounded-full bg-[#D6CCB5]/55 px-3.5 py-1.5 text-sm font-medium text-[#000000] transition-colors hover:bg-[#D6CCB5]/80 ${focusRing}`}
          >
            Overview
          </Link>
          <div
            ref={dropdownRef}
            className="relative"
            onMouseEnter={openMenu}
            onMouseLeave={scheduleClose}
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-sm font-medium text-[#000000]/80 transition-colors hover:bg-[#FAF7F0] hover:text-[#000000] ${focusRing}`}
            >
              <span>Tools</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            {open && (
              <div className="absolute left-1/2 pt-2 -translate-x-1/2">
                <div className="w-[560px] overflow-hidden rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] shadow-lg transition-all duration-150">
                  <NavToolList onPick={() => setOpen(false)} voiceoverEnabled={voiceoverEnabled} />
                  <div className="flex items-center justify-between border-t border-[#D6CCB5] bg-[#FAF7F0] px-5 py-3 text-xs">
                    <span className="text-[#4A4740]">
                      Free tools run in your browser. AI tools and the Link Shortener use our servers.
                    </span>
                    <a
                      href={MARVEDGE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#000000] hover:underline"
                    >
                      <span>Visit Marvedge Platform</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
          <a
            href={MARVEDGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-sm font-medium text-[#000000]/80 transition-colors hover:bg-[#FAF7F0] hover:text-[#000000] ${focusRing}`}
          >
            <span>Marvedge.com</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={MARVEDGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#000000] px-3 py-1.5 text-xs font-semibold text-[#FFFFFF] transition-colors hover:bg-[#1A1A1A] sm:px-4 sm:py-2 ${focusRing}`}
          >
            <span className="max-[399px]:hidden">Launch Marvedge</span>
            <span className="min-[400px]:hidden">Launch</span>
          </a>
          <button
            type="button"
            aria-label={mobile ? "Close menu" : "Open menu"}
            aria-expanded={mobile}
            onClick={() => setMobile((v) => !v)}
            className={`inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-2 text-[#000000] md:hidden ${focusRing}`}
          >
            {mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobile && (
        <div className="max-h-[80vh] overflow-y-auto border-t border-[#D6CCB5] bg-[#FFFFFF] md:hidden">
          <NavToolList onPick={() => setMobile(false)} voiceoverEnabled={voiceoverEnabled} />
          <div className="border-t border-[#D6CCB5] p-4">
            <a
              href={MARVEDGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#000000] px-4 py-2.5 text-xs font-semibold text-[#FFFFFF]"
            >
              <span>Launch Marvedge</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
