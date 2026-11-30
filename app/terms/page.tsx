import type { Metadata } from "next";
import Link from "next/link";

const SITE_URL = (process.env["PUBLIC_SITE_URL"] || "https://marvedge.com").replace(/\/+$/, "");
const LEGAL_EMAIL = process.env["LEGAL_CONTACT_EMAIL"] || "legal@marvedge.com";
const ABUSE_EMAIL = process.env["ABUSE_CONTACT_EMAIL"] || "abuse@marvedge.com";

export const metadata: Metadata = {
  title: "Terms of Service — Marvedge Link Shortener",
  description:
    "Terms of Service governing the use of the Marvedge Link Shortener, creator tokens, moderation, and liability.",
  alternates: {
    canonical: `${SITE_URL}/terms`,
  },
};

export default function TermsPage() {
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
            Terms of Service — Link Shortener
          </h1>
          <p className="mt-1 text-xs text-[#4A4740]">Last updated: November 30, 2026</p>
        </div>

        <div className="space-y-6 text-sm leading-relaxed text-[#2D2B27]">
          <section id="acceptance">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              1. Acceptance of Terms
            </h2>
            <p className="mt-2">
              By creating, managing, or accessing shortened links on Marvedge (&ldquo;Service&rdquo;),
              you agree to these Terms of Service and our{" "}
              <Link href="/abuse-policy" className="text-[#537190] underline">
                Acceptable Use &amp; Abuse Policy
              </Link>
              . If you do not agree, do not use the Service.
            </p>
          </section>

          <section id="prohibited-use">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              2. Prohibited Uses &amp; Password-Protected Links
            </h2>
            <p className="mt-2">
              You may not use the Service to shorten or distribute links to phishing pages, malware,
              spam, scams, CSAM, illegal content, harassment, intellectual property infringement,
              deceptive redirects, or to circumvent domain/URL blocklists.{" "}
              <strong>
                Password-protected links are not exempt from these Terms or our Abuse Policy
              </strong>{" "}
              and remain subject to automated safety checks, reporting, and takedown.
            </p>
          </section>

          <section id="creator-tokens">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              3. Creator Management Tokens
            </h2>
            <p className="mt-2">
              Because Marvedge does not require user accounts, each created link issues a one-time
              creator management token stored locally in your browser. You are solely responsible for
              safeguarding your creator token. Lost tokens cannot be recovered by Marvedge.
            </p>
          </section>

          <section id="scanning-logging">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              4. Safety Scanning, Logging &amp; Retention
            </h2>
            <p className="mt-2">
              Destination URLs are validated at creation and re-checked at redirect time against
              internal and licensed threat blocklists. We record hashed IP identifiers (never raw
              IPs), link metadata, and immutable security audit events for abuse prevention. Aged
              report and sync-run records are purged per our 90-day retention schedule.
            </p>
          </section>

          <section id="moderation">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              5. Right to Disable or Remove Links
            </h2>
            <p className="mt-2">
              Marvedge reserves the right to flag, disable, or permanently block any short link or
              destination domain at any time without prior notice if we believe it violates these
              Terms, poses a security risk, or receives verified abuse reports.
            </p>
          </section>

          <section id="appeals">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              6. Reporting &amp; Counter-Notice / Appeals
            </h2>
            <p className="mt-2">
              To report abuse, use our{" "}
              <Link href="/report" className="text-[#537190] underline">
                Abuse Report Form
              </Link>{" "}
              or email{" "}
              <a href={`mailto:${ABUSE_EMAIL}`} className="text-[#537190] underline">
                {ABUSE_EMAIL}
              </a>
              . If your link was disabled in error, you may submit an appeal or counter-notice to{" "}
              <a href={`mailto:${ABUSE_EMAIL}`} className="text-[#537190] underline">
                {ABUSE_EMAIL}
              </a>{" "}
              including the short code and supporting details.
            </p>
          </section>

          <section id="law-enforcement">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              7. Law Enforcement &amp; Legal Inquiries
            </h2>
            <p className="mt-2">
              Valid legal process or law-enforcement requests may be directed to{" "}
              <a href={`mailto:${LEGAL_EMAIL}`} className="text-[#537190] underline">
                {LEGAL_EMAIL}
              </a>
              . Note that Marvedge stores minimal data and does not retain raw user IP addresses or
              plaintext passwords.
            </p>
          </section>

          <section id="liability">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              8. Disclaimer &amp; Limitation of Liability
            </h2>
            <p className="mt-2">
              The Service is provided &ldquo;as is&rdquo; without warranties of any kind. To the
              maximum extent permitted by law, Marvedge is not liable for third-party destinations,
              link unavailability, or indirect or consequential damages arising from use of the
              Service.
            </p>
          </section>

          <section id="changes">
            <h2 className="font-serif text-xl font-normal text-[#000000]">
              9. Changes to These Terms
            </h2>
            <p className="mt-2">
              We may update these Terms from time to time. Continued use of the Service after
              changes are posted constitutes acceptance of the revised Terms.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
