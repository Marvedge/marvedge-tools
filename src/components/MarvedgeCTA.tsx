"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  Play,
  Sparkles,
  ShieldCheck,
  ArrowUp,
  Lock,
  CheckCircle2,
  Globe,
  Wrench,
  Sparkle,
  X,
} from "lucide-react";
import { getPublicTools, MARVEDGE_URL } from "@/lib/tools";

export function MarvedgeCTA({ context }: { context?: string }) {
  return (
    <section className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
      <div className="relative overflow-hidden rounded-[2rem] bg-[#000000] p-8 text-[#FFFFFF] shadow-2xl sm:p-14 lg:p-16">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #FFFFFF 1px, transparent 1px), linear-gradient(to bottom, #FFFFFF 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
        />

        <div className="relative z-10 grid gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1 text-xs font-medium text-[#AEBDCA]">
              <Sparkles className="h-3.5 w-3.5 text-[#7895B2]" />
              <span>Marvedge platform</span>
            </div>

            <h2 className="mt-4 font-serif text-3xl font-normal leading-[1.12] tracking-tight text-[#FFFFFF] sm:text-5xl">
              Turn screen recordings into interactive product demos.
            </h2>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#AEBDCA] sm:text-lg">
              {context ?? "Single-purpose utilities solve quick tasks."} Marvedge turns raw screen
              recordings into interactive, click-through product demos with auto-zoom and
              voiceovers in 30 languages.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3.5">
              <a
                href={MARVEDGE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full bg-[#FFFFFF] px-5 py-3 text-sm font-semibold text-[#000000] shadow-md transition-all duration-200 hover:bg-[#E8DFCA] active:scale-[0.98]"
              >
                <span>Try Marvedge free</span>
                <ArrowUpRight className="h-4 w-4" />
              </a>

              <a
                href={MARVEDGE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-transparent px-5 py-3 text-sm font-medium text-[#FFFFFF] transition-colors hover:border-white/40 hover:bg-white/5 active:scale-[0.98]"
              >
                <Play className="h-3.5 w-3.5 fill-current text-[#7895B2]" />
                <span>Watch demo</span>
              </a>
            </div>
          </div>

          <div className="relative rounded-2xl border border-white/10 bg-[#111111] p-5 shadow-inner">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-1.5">
                <div className="h-2.5 w-2.5 rounded-full bg-[#D95338]" />
                <div className="h-2.5 w-2.5 rounded-full bg-[#7895B2]" />
                <div className="h-2.5 w-2.5 rounded-full bg-white/20" />
              </div>
              <span className="font-mono text-[11px] text-white/50">Engine preview</span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-xl bg-white/5 p-3 text-xs">
                <span className="text-white/80">Auto-Reframe Subject Lock</span>
                <span className="rounded-md bg-[#7895B2]/20 px-2 py-0.5 font-mono text-[11px] text-[#7895B2]">
                  Active · 9:16
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-white/5 p-3 text-xs">
                <span className="text-white/80">Synthetic Voice Generation</span>
                <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px] text-[#AEBDCA]">
                  Studio Model · 0.2s latency
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-white/5 p-3 text-xs">
                <span className="text-white/80">Interactive Hotspot Telemetry</span>
                <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white/90">
                  Click-to-Advance
                </span>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-dashed border-[#7895B2]/40 bg-[#7895B2]/5 p-3 text-center text-xs text-[#7895B2]">
              Interactive canvas ready · Zero install required
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function SiteFooter({ voiceoverEnabled = false }: { voiceoverEnabled?: boolean }) {
  const [legalModal, setLegalModal] = useState<"privacy" | "terms" | "security" | null>(null);

  const visibleTools = getPublicTools(voiceoverEnabled);
  const freeUtilities = visibleTools.filter((t) => t.category === "Free utility");
  const aiTools = visibleTools.filter((t) => t.category === "AI tool");

  const scrollToTop = () => {
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  return (
    <>
      <footer className="border-t border-[#D6CCB5] bg-[#E8DFCA] pt-16 pb-12 text-[#000000]">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-12 lg:gap-8">
            <div className="lg:col-span-4 flex flex-col justify-between">
              <div>
                <Link
                  href="/"
                  className="inline-block transition-transform duration-200 hover:scale-105"
                >
                  <img
                    src="/marvedge-logo.png"
                    alt="Marvedge Tools"
                    className="h-9 w-auto object-contain"
                  />
                </Link>

                <p className="mt-4 max-w-sm text-sm leading-relaxed text-[#000000]/75">
                  {visibleTools.length} focused media and AI utilities built for creators and product teams. Fast,
                  private, and free.
                </p>

                <div className="mt-5 flex flex-wrap gap-2">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1 text-[11px] font-semibold text-black shadow-xs">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                    <span>Free tools run in your browser</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1 text-[11px] font-semibold text-black shadow-xs">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#7895B2]" />
                    <span>No upload for free tools</span>
                  </div>
                </div>
              </div>

              <div className="mt-7 border-t border-[#D6CCB5]/60 pt-5">
                <div className="text-xs font-semibold text-black/50">Flagship platform</div>
                <a
                  href={MARVEDGE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-2 rounded-xl bg-[#000000] px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#7895B2] active:scale-95"
                >
                  <span>Explore Marvedge.com</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-black">
                <Wrench className="h-3.5 w-3.5 text-[#7895B2]" aria-hidden="true" />
                <span>Free utilities</span>
              </div>
              <ul className="mt-3.5 space-y-2 text-xs">
                {freeUtilities.map((t) => (
                  <li key={t.slug}>
                    <Link
                      href={`/${t.slug}`}
                      className="text-black/70 transition-colors hover:text-black hover:underline"
                    >
                      {t.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-black">
                <Sparkle className="h-3.5 w-3.5 text-[#7895B2]" aria-hidden="true" />
                <span>AI studio</span>
              </div>
              <ul className="mt-3.5 space-y-2 text-xs">
                {aiTools.map((t) => (
                  <li key={t.slug}>
                    <Link
                      href={`/${t.slug}`}
                      className="text-black/70 transition-colors hover:text-black hover:underline"
                    >
                      {t.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-black">
                <Globe className="h-3.5 w-3.5 text-[#7895B2]" aria-hidden="true" />
                <span>Platform</span>
              </div>
              <ul className="mt-3.5 space-y-2 text-xs text-black/70">
                <li>
                  <a
                    href={MARVEDGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-black hover:underline"
                  >
                    <span>Interactive Demos</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <a
                    href={MARVEDGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-black hover:underline"
                  >
                    <span>Auto-Reframe 9:16</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <a
                    href={MARVEDGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-black hover:underline"
                  >
                    <span>Multilingual Voice</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <span className="text-black/50">WebCodecs Hardware Sync</span>
                </li>
                <li>
                  <span className="text-black/50">Web Workers</span>
                </li>
                <li>
                  <span className="text-black/50">In-Browser Canvas API</span>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-black">
                <Lock className="h-3.5 w-3.5 text-[#7895B2]" aria-hidden="true" />
                <span>Legal</span>
              </div>
              <ul className="mt-4 space-y-2.5 text-xs">
                <li>
                  <button
                    type="button"
                    onClick={() => setLegalModal("privacy")}
                    className="cursor-pointer text-left text-black/70 transition-colors hover:text-black hover:underline"
                  >
                    Privacy Policy
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setLegalModal("terms")}
                    className="cursor-pointer text-left text-black/70 transition-colors hover:text-black hover:underline"
                  >
                    Terms of Service
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setLegalModal("security")}
                    className="cursor-pointer text-left text-black/70 transition-colors hover:text-black hover:underline"
                  >
                    Security Architecture
                  </button>
                </li>
                <li>
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-200/80 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                    Zero Tracking Cookies
                  </span>
                </li>
                <li className="pt-2">
                  <a
                    href="mailto:support@marvedge.com"
                    className="text-xs text-black/70 hover:text-black hover:underline"
                  >
                    Contact Support
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-14 flex flex-col items-center justify-between gap-4 border-t border-[#D6CCB5] pt-8 font-mono text-xs text-black/60 sm:flex-row">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="font-semibold text-black">{visibleTools.length} Tools Operational</span>
              <span className="text-black/30">·</span>
              <span>Client-Side Browser Sandbox</span>
            </div>

            <button
              type="button"
              onClick={scrollToTop}
              className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-white px-3 py-1.5 font-sans text-xs font-semibold text-black shadow-xs transition-all duration-200 hover:border-[#000000] hover:bg-[#000000] hover:text-white active:scale-95"
            >
              <span>Back to top</span>
              <ArrowUp className="h-3.5 w-3.5 transition-transform duration-200 group-hover:-translate-y-0.5" />
            </button>
          </div>

          <div className="mt-6 flex flex-col items-center justify-between gap-4 border-t border-[#D6CCB5]/40 pt-6 text-xs text-black/50 md:flex-row">
            <p>© 2026 Marvedge Inc. All rights reserved.</p>
            <p className="text-center font-mono text-[11px] md:text-right">
              Free tools process media in your browser. AI tools and the Link Shortener use our
              servers.
            </p>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setLegalModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="relative max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-6 text-black shadow-2xl sm:p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              aria-label="Close modal"
              className="absolute top-4 right-4 cursor-pointer rounded-full p-2 text-[#4A4740] transition-colors hover:bg-[#FAF7F0] hover:text-black"
            >
              <X className="h-4 w-4" />
            </button>

            {legalModal === "privacy" && (
              <>
                <h3 className="font-serif text-2xl font-normal text-black">
                  Privacy Policy &amp; Zero-Storage Guarantee
                </h3>
                <p className="mt-1 font-mono text-xs text-black/60">
                  Last updated: 2026 · Client-Side Confidentiality
                </p>
                <div className="mt-4 space-y-4 text-xs leading-relaxed text-black/80">
                  <div className="rounded-xl border border-[#E8DFCA] bg-[#FAF7F0] p-4">
                    <h4 className="text-sm font-bold text-black">Core Privacy Guarantee</h4>
                    <p className="mt-1">
                      Your video, image, audio, and PDF files never leave your device. Browser
                      utilities operate exclusively through Canvas, WebCodecs, and Web Workers
                      inside your local browser sandbox.
                    </p>
                  </div>
                  <div>
                    <h4 className="font-bold text-black">1. Zero Media Uploads</h4>
                    <p className="mt-1">
                      When you convert, resize, compress, or reframe media, processing occurs on
                      your device. No binary media file data is transmitted to Marvedge servers.
                    </p>
                  </div>
                  <div>
                    <h4 className="font-bold text-black">2. Zero Tracking Cookies</h4>
                    <p className="mt-1">
                      Marvedge Tools does not deploy tracking beacons or third-party advertising
                      cookies.
                    </p>
                  </div>
                </div>
              </>
            )}

            {legalModal === "terms" && (
              <>
                <h3 className="font-serif text-2xl font-normal text-black">Terms of Service</h3>
                <p className="mt-1 font-mono text-xs text-black/60">
                  Fair, Transparent Usage Guidelines
                </p>
                <div className="mt-4 space-y-4 text-xs leading-relaxed text-black/80">
                  <div className="rounded-xl border border-[#E8DFCA] bg-[#FAF7F0] p-4">
                    <h4 className="text-sm font-bold text-black">Ownership &amp; Rights</h4>
                    <p className="mt-1">
                      You retain 100% intellectual property, copyright, and commercial rights over
                      all files and media produced with Marvedge Tools.
                    </p>
                  </div>
                  <div>
                    <h4 className="font-bold text-black">1. Permitted Use</h4>
                    <p className="mt-1">
                      Marvedge Tools are provided for personal and commercial creative work.
                    </p>
                  </div>
                </div>
              </>
            )}

            {legalModal === "security" && (
              <>
                <h3 className="font-serif text-2xl font-normal text-black">
                  Security Architecture
                </h3>
                <p className="mt-1 font-mono text-xs text-black/60">
                  Local Sandboxing &amp; Resource Isolation
                </p>
                <div className="mt-4 space-y-4 text-xs leading-relaxed text-black/80">
                  <div className="rounded-xl border border-[#E8DFCA] bg-[#FAF7F0] p-4">
                    <h4 className="text-sm font-bold text-black">Browser Sandbox Isolation</h4>
                    <p className="mt-1">
                      Media operations execute inside standard browser worker and canvas contexts.
                      Object URLs and stream tracks are released when processing finishes or
                      cancels.
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
