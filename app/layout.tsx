import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { Instrument_Serif, Inter } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { SiteFooter } from "@/components/MarvedgeCTA";
import { AnalyticsConsent } from "@/components/AnalyticsConsent";
import { getSiteMetadata } from "@/lib/tools";
import { isPublicVoiceoverEnabled } from "@/lib/voiceover/config";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
});

export function generateMetadata(): Metadata {
  return getSiteMetadata(isPublicVoiceoverEnabled());
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Opt into per-request dynamic SSR so Next.js reads x-nonce from proxy.ts and stamps framework scripts
  await headers();
  const voiceoverEnabled = isPublicVoiceoverEnabled();
  return (
    <html
      lang="en"
      className={`${inter.variable} ${instrumentSerif.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-full focus:bg-[#000000] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#FFFFFF] focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[#7895B2]"
        >
          Skip to content
        </a>
        <Navbar voiceoverEnabled={voiceoverEnabled} />
        <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
        <SiteFooter voiceoverEnabled={voiceoverEnabled} />
        <AnalyticsConsent />
      </body>
    </html>
  );
}
