import type { Metadata } from "next";
import Link from "next/link";

const SITE_URL = (process.env["PUBLIC_SITE_URL"] || "https://marvedge.com").replace(/\/+$/, "");
const ABUSE_EMAIL = process.env["ABUSE_CONTACT_EMAIL"] || "abuse@marvedge.com";
const LEGAL_EMAIL = process.env["LEGAL_CONTACT_EMAIL"] || "legal@marvedge.com";

export const metadata: Metadata = {
  title: "Acceptable Use & Abuse Policy — Marvedge Link Shortener",
  description:
    "Acceptable use rules, prohibited content, takedown timelines, repeat-offender policy, and appeal process for Marvedge short links.",
  alternates: {
    canonical: `${SITE_URL}/abuse-policy`,
  },
};

export default function AbusePolicyPage() {
  return (
    <main className="min-h-screen bg-[#FAF7F0] px-4 py-12 text-[#000000]">
      <article className="mx-auto max-w-3xl rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-6 shadow-xs sm:p-10">
        <div className="mb-6 border-b border-[#D6CCB5] pb-5">
          <Link
            href="/link-shortener"
            className="text-xs font-medium text-[#537190] underline underline-offset-4 hover:text-[#000000]"
          >
            ← Back to Link Shortener
          </Link>
          <h1 className="mt-3 font-serif text-3xl font-normal text-[#000000]">
            Acceptable Use &amp; Abuse Policy
          </h1>
          <p className="mt-1 text-xs text-[#4A4740]">Last updated: November 30, 2026</p>
        </div>

        <div className="space-y-6 text-sm leading-relaxed text-[#2D2B27]">
          <section id="prohibited-content">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              1. Prohibited Content &amp; Uses
            </h2>
            <p className="mt-2">The following uses are strictly prohibited on Marvedge:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Phishing, credential harvesting, or brand impersonation.</li>
              <li>Malware, ransomware, exploit kits, or malicious payload distribution.</li>
              <li>Unsolicited bulk messaging (spam) or fraudulent/scam campaigns.</li>
              <li>CSAM or any content that violates applicable law.</li>
              <li>Deceptive redirects, homograph lookalike abuse, or harassment/doxxing.</li>
              <li>Copyright/trademark infringement or circumvention of domain/URL blocklists.</li>
            </ul>
            <p className="mt-2">
              <strong>Password-protected links are not exempt</strong> from this policy and will be
              blocked or removed if reported or matched against threat feeds.
            </p>
          </section>

          <section id="scanning-and-retention">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              2. Scanning, Logging &amp; Data Retention
            </h2>
            <p className="mt-2">
              We validate destination URLs against SSRF/scheme rules and threat blocklists at both
              link creation and redirect resolution. Security events use salted/HMAC-hashed IP
              identifiers (never raw IPs) and redact URL query strings and fragments. Resolved abuse
              reports and feed-sync records are retained for 90 days before automated cleanup.
            </p>
          </section>

          <section id="reporting-takedown">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              3. Reporting Abuse &amp; Response Expectations
            </h2>
            <p className="mt-2">
              Anyone can report a suspicious link via our{" "}
              <Link href="/report" className="text-[#537190] underline">
                Report Abuse page
              </Link>{" "}
              or by emailing{" "}
              <a href={`mailto:${ABUSE_EMAIL}`} className="text-[#537190] underline">
                {ABUSE_EMAIL}
              </a>
              . Verified reports reaching our abuse threshold automatically quarantine the link
              behind an interstitial warning pending human review. We target initial triage within
              24–48 hours, with urgent malware and CSAM reports prioritized immediately. Marvedge
              may disable or block links without prior notice.
            </p>
          </section>

          <section id="repeat-offenders">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              4. Repeat-Offender &amp; Domain-Wide Blocking
            </h2>
            <p className="mt-2">
              Domains associated with confirmed or repeated abuse are added to our permanent domain
              blocklist, which blocks new link creation and retroactively disables all existing
              active links pointing to that domain.
            </p>
          </section>

          <section id="appeals">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              5. Counter-Notice &amp; Appeal Process
            </h2>
            <p className="mt-2">
              If you believe a link or domain was blocked in error, email{" "}
              <a href={`mailto:${ABUSE_EMAIL}`} className="text-[#537190] underline">
                {ABUSE_EMAIL}
              </a>{" "}
              with the short code, destination domain, and explanation. For formal legal or IP
              counter-notices, contact{" "}
              <a href={`mailto:${LEGAL_EMAIL}`} className="text-[#537190] underline">
                {LEGAL_EMAIL}
              </a>
              .
            </p>
          </section>

          <section id="related">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              6. Related Policies
            </h2>
            <p className="mt-2">
              See also our{" "}
              <Link href="/terms" className="text-[#537190] underline">
                Terms of Service
              </Link>
              .
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
