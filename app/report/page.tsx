import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ReportAbuseForm } from "@/components/tools/link-shortener/ReportAbuseForm";

export const metadata: Metadata = {
  title: "Report Abuse — Marvedge Link Shortener",
  description: "Report phishing, malware, spam, or abusive short links hosted on Marvedge.",
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<{ code?: string }>;
};

async function ReportContent({ searchParams }: Props) {
  const params = await searchParams;
  const rawCode = typeof params?.code === "string" ? params.code.trim() : "";
  const safeInitialCode = /^[A-Za-z0-9_-]{3,40}$/.test(rawCode) ? rawCode : "";
  return <ReportAbuseForm initialCode={safeInitialCode} />;
}

export default function ReportAbusePage({ searchParams }: Props) {
  return (
    <main className="min-h-screen bg-[#FAF7F0] px-4 py-12 text-[#000000]">
      <div className="mx-auto max-w-lg rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-6 shadow-xs sm:p-8">
        <div className="mb-6">
          <Link
            href="/link-shortener"
            className="text-xs font-medium text-[#537190] underline underline-offset-4 hover:text-[#000000]"
          >
            ← Back to Link Shortener
          </Link>
          <h1 className="mt-3 font-serif text-2xl font-normal text-[#000000]">
            Report an Abusive Short Link
          </h1>
          <p className="mt-1.5 text-sm text-[#4A4740]">
            Help keep Marvedge safe. Reports are reviewed by our moderation team and verified
            reports may trigger automatic link quarantine.
          </p>
        </div>

        <Suspense fallback={null}>
          <ReportContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
