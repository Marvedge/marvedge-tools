/**
 * HTTP redirect route for /go/[code]
 * DESIGN.md §8 & T-00040 — Real HTTP redirects, password unlock with attempt counter,
 * request-password & forgot-password recovery flows, pending-review interstitial,
 * strict per-request nonce CSP, no-referrer, and CRLF-safe Location headers.
 */

import { resolveShortLinkService, handleGoPostService } from "@/lib/links/service.server";
import { LIMITS } from "@/lib/links/ratelimit.server";
import {
  buildGoHtmlCsp,
  generateCspNonce,
  getCommonSecurityHeaders,
} from "@/lib/links/security-headers";

const REDIRECT_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
};

function buildGoHtmlHeaders(nonce: string, extra?: Record<string, string>): HeadersInit {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy": buildGoHtmlCsp(nonce, process.env.NODE_ENV === "production"),
    ...getCommonSecurityHeaders({ referrerPolicy: "no-referrer" }),
    ...(extra ?? {}),
  };
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatWaitDuration(seconds: number): string {
  const safe = Math.max(1, Math.round(seconds));
  if (safe < 60) return `${safe} second${safe === 1 ? "" : "s"}`;
  const mins = Math.ceil(safe / 60);
  return `${mins} minute${mins === 1 ? "" : "s"}`;
}

function baseStyles(): string {
  return `
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#E8DFCA;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.25rem;color:#000}
    .card{background:#fff;border:1px solid #D6CCB5;border-radius:20px;padding:2rem;max-width:440px;width:100%;box-shadow:0 4px 20px rgba(0,0,0,.06)}
    .card-lg{max-width:480px}
    .center{text-align:center}
    .brand{display:inline-flex;align-items:center;gap:.4rem;font-size:.7rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#537190;margin-bottom:1.1rem}
    .icon-wrap{width:3.25rem;height:3.25rem;border-radius:14px;background:#FAF7F0;border:1px solid #D6CCB5;display:flex;align-items:center;justify-content:center;font-size:1.5rem;margin:0 auto 1rem}
    .icon-warn{background:#fef3c7;border-color:#fbbf24}
    .icon-err{background:#fee2e2;border-color:#fca5a5}
    .icon-ok{background:#d1fae5;border-color:#6ee7b7}
    h1{font-size:1.25rem;font-weight:700;letter-spacing:-.02em;margin-bottom:.45rem;color:#000;text-align:center}
    p.sub{font-size:.875rem;line-height:1.45;color:#4A4740;margin-bottom:1.25rem;text-align:center}
    .sub-left{text-align:left}
    .err{background:#fef2f2;border:1px solid #fecaca;color:#9F2D18;border-radius:10px;padding:.65rem .85rem;font-size:.82rem;line-height:1.4;margin-bottom:1rem}
    .ok-box{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:10px;padding:.75rem .9rem;font-size:.84rem;line-height:1.45;margin-bottom:1rem}
    .info-box{background:#FAF7F0;border:1px solid #D6CCB5;color:#4A4740;border-radius:10px;padding:.75rem .9rem;font-size:.8rem;line-height:1.45;margin-bottom:1rem}
    .review-banner{background:#fef3c7;border:1px solid #fbbf24;border-radius:10px;padding:.75rem .9rem;margin-bottom:1rem;font-size:.82rem;line-height:1.4;color:#78350f}
    .attempt-meta{margin-bottom:1rem;background:#FAF7F0;border:1px solid #D6CCB5;border-radius:10px;padding:.6rem .8rem}
    .attempt-row{display:flex;justify-content:space-between;align-items:center;font-size:.75rem;color:#4A4740;margin-bottom:.4rem}
    .attempt-row strong{color:#000;font-variant-numeric:tabular-nums}
    .attempt-row strong.danger{color:#9F2D18}
    .bars{display:grid;grid-template-columns:repeat(3,1fr);gap:.35rem}
    .bar{height:5px;border-radius:999px;background:#E8DFCA}
    .bar-used{background:#D95338}
    .bar-left{background:#537190}
    label{display:block;font-size:.78rem;font-weight:600;color:#000;margin-bottom:.35rem}
    input[type="password"],input[type="text"],input[type="email"],textarea{width:100%;border:1px solid #D6CCB5;border-radius:10px;padding:.65rem .9rem;font-size:.9rem;font-family:inherit;background:#FAF7F0;color:#000;margin-bottom:.9rem;outline:none;transition:border-color .15s,background-color .15s,box-shadow .15s}
    textarea{resize:vertical;min-height:4.75rem;font-size:.82rem;line-height:1.4}
    textarea.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.78rem}
    input:focus,textarea:focus{border-color:#000;background:#fff;box-shadow:0 0 0 2px rgba(120,149,178,.4)}
    .check-row{display:flex;align-items:flex-start;gap:.5rem;margin-bottom:.75rem;font-size:.8rem;color:#4A4740;cursor:pointer}
    .check-row input{margin-top:.15rem;accent-color:#000}
    .btn{display:inline-flex;align-items:center;justify-content:center;width:100%;background:#000;color:#fff;border:none;border-radius:12px;padding:.8rem 1rem;font-size:.9rem;font-weight:600;cursor:pointer;text-decoration:none;transition:background-color .15s}
    .btn:hover{background:#1A1A1A}
    .btn-secondary{background:#FAF7F0;color:#000;border:1px solid #D6CCB5;margin-top:.6rem}
    .btn-secondary:hover{background:#E8DFCA}
    .recovery-grid{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.9rem}
    .recovery-link{display:inline-flex;align-items:center;justify-content:center;padding:.5rem .65rem;border:1px solid #D6CCB5;border-radius:10px;background:#FAF7F0;color:#000;font-size:.78rem;font-weight:600;text-decoration:none;text-align:center}
    .recovery-link:hover{border-color:#7895B2;background:#fff}
    .divider{border:none;border-top:1px solid #E8DFCA;margin:1.1rem 0}
    .dest{background:#FAF7F0;border:1px solid #D6CCB5;border-radius:10px;padding:.6rem .85rem;font-size:.8rem;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;color:#000;margin-bottom:1rem}
    .actions{display:flex;gap:.5rem;justify-content:flex-end}
    .inline-form{display:inline}
    .btn-back{background:#fff;color:#4A4740;border:1px solid #D6CCB5;border-radius:10px;padding:.65rem 1.15rem;font-size:.85rem;font-weight:600;cursor:pointer;text-decoration:none}
    .btn-continue{background:#000;color:#fff;border:none;border-radius:10px;padding:.65rem 1.15rem;font-size:.85rem;font-weight:600;cursor:pointer}
    .btn-continue:hover{background:#1A1A1A}
    .links{margin-top:1.25rem;padding-top:.9rem;border-top:1px solid #E8DFCA;text-align:center;font-size:.74rem;color:#4A4740}
    .links a{color:#537190;text-decoration:underline}
    .section-title{font-size:.82rem;font-weight:700;color:#000;margin-bottom:.35rem}
    .hint{font-size:.74rem;color:#4A4740;margin-top:-.55rem;margin-bottom:.9rem;line-height:1.35}
    .back-link{display:block;text-align:center;margin-top:.85rem;font-size:.8rem;font-weight:600;color:#537190;text-decoration:underline}
  `;
}

function renderShell(title: string, nonce: string, body: string, large = false): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(title)} — Marvedge Short Link</title>
  <meta name="robots" content="noindex,nofollow">
  <style nonce="${escHtml(nonce)}">${baseStyles()}</style>
</head>
<body>
  <main class="card${large ? " card-lg" : ""}">
    <div class="center"><span class="brand">Marvedge Short Link</span></div>
    ${body}
  </main>
</body>
</html>`;
}

function footerLinks(code?: string): string {
  const reportHref = code ? `/report?code=${encodeURIComponent(code)}` : "/report";
  return `<p class="links">
      <a href="${reportHref}">Report Abuse</a>
      &nbsp;·&nbsp;
      <a href="/abuse-policy">Abuse Policy</a>
      &nbsp;·&nbsp;
      <a href="/terms">Terms</a>
    </p>`;
}

/** Password unlock form HTML with attempt counter limit, Request Password & Forgot Password options */
function passwordForm(
  code: string,
  nonce: string,
  opts?: {
    error?: string;
    isPendingReview?: boolean;
    attemptsRemaining?: number;
    maxAttempts?: number;
  },
): string {
  const maxAttempts = opts?.maxAttempts ?? LIMITS.password.limit;
  const remaining =
    typeof opts?.attemptsRemaining === "number"
      ? Math.max(0, Math.min(maxAttempts, opts.attemptsRemaining))
      : undefined;
  const used = remaining !== undefined ? maxAttempts - remaining : 0;

  const errorHtml = opts?.error ? `<p role="alert" class="err">${escHtml(opts.error)}</p>` : "";
  const reviewBanner = opts?.isPendingReview
    ? `<div role="alert" class="review-banner">
        <strong>Under Community Review:</strong> This link has been flagged for moderation review.
        Enter the correct password to continue.
      </div>`
    : "";

  const bars = Array.from({ length: maxAttempts }, (_, idx) => {
    const cls = idx < used ? "bar bar-used" : "bar bar-left";
    return `<span class="${cls}"></span>`;
  }).join("");

  const attemptLabel =
    remaining === undefined
      ? `<strong>${maxAttempts} attempts</strong> allowed per 15 min`
      : remaining === 0
        ? `<strong class="danger">0 of ${maxAttempts} attempts left</strong>`
        : `<strong${remaining === 1 ? ' class="danger"' : ""}>${remaining} of ${maxAttempts} attempt${remaining === 1 ? "" : "s"} left</strong>`;

  const encodedCode = encodeURIComponent(code);

  const body = `
    <div class="icon-wrap" aria-hidden="true">🔒</div>
    <h1>Password Required</h1>
    <p class="sub">This short link is password protected. Enter the password to continue.</p>
    ${reviewBanner}
    ${errorHtml}
    <div class="attempt-meta" aria-live="polite">
      <div class="attempt-row">
        <span>Password attempt limit</span>
        ${attemptLabel}
      </div>
      <div class="bars" aria-hidden="true">${bars}</div>
    </div>
    <form method="POST" action="/go/${escHtml(code)}">
      <input type="hidden" name="action" value="unlock">
      <label for="pw-input">Password</label>
      <input id="pw-input" type="password" name="password" placeholder="Enter password" required autofocus autocomplete="current-password">
      <button type="submit" class="btn">Unlock &amp; Continue</button>
    </form>
    <div class="recovery-grid">
      <a href="/go/${encodedCode}?view=request" class="recovery-link">Request Password</a>
      <a href="/forgot-password/${encodedCode}" class="recovery-link">Forgot Password?</a>
    </div>
    ${footerLinks(code)}`;

  return renderShell("Password Required", nonce, body);
}

/** Request Password options page (in-app creator notice + copyable message template) */
function requestPasswordPage(
  code: string,
  nonce: string,
  requestUrl: string,
  opts?: { sent?: boolean; error?: string },
): string {
  const encodedCode = encodeURIComponent(code);
  let shareOrigin = "";
  try {
    shareOrigin = new URL(requestUrl).origin;
  } catch {
    shareOrigin = "";
  }
  const shortLinkDisplay = shareOrigin ? `${shareOrigin}/go/${code}` : `/go/${code}`;
  const templateMsg = `Hi! Could you please share the password for this Marvedge short link?\n${shortLinkDisplay}`;

  const statusHtml = opts?.sent
    ? `<div role="status" class="ok-box">
        <strong>Request sent!</strong> We logged your access request for the link creator&apos;s
        management dashboard. For faster access, you can also send the message below directly to
        the person who shared this link.
      </div>`
    : opts?.error
      ? `<p role="alert" class="err">${escHtml(opts.error)}</p>`
      : "";

  const formHtml = opts?.sent
    ? ""
    : `<p class="section-title">Option 1: Notify the link creator</p>
       <p class="hint">Share your email address so the link creator can send you the password directly from their management dashboard.</p>
       <form method="POST" action="/go/${escHtml(code)}">
         <input type="hidden" name="action" value="request_password">
         <label for="req-email">Your Email Address</label>
         <input id="req-email" type="email" name="requesterEmail" maxlength="254" placeholder="you@example.com" required autocomplete="email">
         <label for="req-note">Optional note (e.g., your name or reason)</label>
         <textarea id="req-note" name="note" maxlength="200" placeholder="Hi, this is Alex — can I get access to the deck?"></textarea>
         <button type="submit" class="btn">Send Password Request</button>
       </form>
       <hr class="divider">`;

  const body = `
    <div class="icon-wrap" aria-hidden="true">🔑</div>
    <h1>Request Password</h1>
    <p class="sub">Need access to <strong>/go/${escHtml(code)}</strong>? Choose how to ask the link creator.</p>
    ${statusHtml}
    ${formHtml}
    <p class="section-title">${opts?.sent ? "Send a direct message" : "Option 2: Message the sender directly"}</p>
    <p class="hint">Copy this message and paste it into email, Slack, or chat with whoever shared this link.</p>
    <textarea class="mono" readonly aria-label="Copyable password request message">${escHtml(templateMsg)}</textarea>
    <a href="/go/${encodedCode}" class="btn btn-secondary">Back to Password Prompt</a>
    <a href="/forgot-password/${encodedCode}" class="back-link">Are you the link creator? Forgot Password</a>
    ${footerLinks(code)}`;

  return renderShell("Request Password", nonce, body, true);
}

/** Forgot Password / Creator Key Recovery flow */
function forgotPasswordPage(
  code: string,
  nonce: string,
  opts?: { error?: string; success?: boolean; removed?: boolean },
): string {
  const encodedCode = encodeURIComponent(code);

  if (opts?.success) {
    const body = `
      <div class="icon-wrap icon-ok" aria-hidden="true">✅</div>
      <h1>${opts.removed ? "Password Removed" : "Password Updated"}</h1>
      <p class="sub">
        ${
          opts.removed
            ? `Password protection has been removed from <strong>/go/${escHtml(code)}</strong> and failed attempt counters have been reset.`
            : `Your password for <strong>/go/${escHtml(code)}</strong> has been reset and all failed attempt lockouts have been cleared.`
        }
      </p>
      <a href="/go/${encodedCode}" class="btn">${opts.removed ? "Open Short Link" : "Unlock With New Password"}</a>
      ${footerLinks(code)}`;
    return renderShell(opts.removed ? "Password Removed" : "Password Updated", nonce, body);
  }

  const errorHtml = opts?.error ? `<p role="alert" class="err">${escHtml(opts.error)}</p>` : "";

  const body = `
    <div class="icon-wrap" aria-hidden="true">🛠️</div>
    <h1>Forgot Password?</h1>
    <p class="sub">If you created this link, reset or remove its password using your Creator Management Key.</p>
    ${errorHtml}
    <form method="POST" action="/go/${escHtml(code)}">
      <input type="hidden" name="action" value="reset_password">
      <label for="creator-token">Creator Management Key</label>
      <input id="creator-token" type="text" name="creatorToken" placeholder="Paste your 43-character creator key" required autocomplete="off">
      <label for="new-password">New Password (8–100 characters)</label>
      <input id="new-password" type="password" name="newPassword" minlength="8" maxlength="100" placeholder="Enter a new password" autocomplete="new-password">
      <label for="confirm-password">Confirm New Password</label>
      <input id="confirm-password" type="password" name="confirmPassword" minlength="8" maxlength="100" placeholder="Re-enter the new password" autocomplete="new-password">
      <label class="check-row">
        <input type="checkbox" name="removePassword" value="1">
        <span>Remove password protection instead (leave new password blank)</span>
      </label>
      <label class="check-row">
        <input type="checkbox" name="reenable" value="1">
        <span>Re-enable this link if it was disabled after too many attempts</span>
      </label>
      <button type="submit" class="btn">Reset Password &amp; Clear Lockout</button>
    </form>
    <div class="info-box" role="note">
      <strong>Don&apos;t have the Creator Management Key?</strong> Because Marvedge does not store
      emails or user accounts, lost keys cannot be recovered automatically. Ask the person who
      shared this link for the password.
    </div>
    <a href="/go/${encodedCode}?view=request" class="btn btn-secondary">Request Password Instead</a>
    <a href="/go/${encodedCode}" class="back-link">Back to Password Prompt</a>
    ${footerLinks(code)}`;

  return renderShell("Forgot Password", nonce, body, true);
}

/** Pending-review interstitial HTML */
function pendingReviewPage(code: string, url: string, nonce: string): string {
  const body = `
    <div class="icon-wrap icon-warn" aria-hidden="true">⚠️</div>
    <h1>This Link Is Under Review</h1>
    <div class="review-banner">
      <strong>Community-Flagged Content:</strong> This short link has been reported and is awaiting
      moderation review. Proceed only if you trust the destination.
    </div>
    <p class="sub sub-left">Destination:</p>
    <div class="dest">${escHtml(url)}</div>
    <div class="actions">
      <a href="/" class="btn-back">Go Back</a>
      <form method="POST" action="/go/${escHtml(code)}" class="inline-form">
        <input type="hidden" name="action" value="continue">
        <button type="submit" class="btn-continue">Continue to Destination</button>
      </form>
    </div>
    ${footerLinks(code)}`;

  return renderShell("Link Under Review", nonce, body, true);
}

/** Neutral error page (410 / 404 / 429 / 503) — never leaks target URL or reflected input */
function errorPage(
  title: string,
  message: string,
  nonce: string,
  opts?: { icon?: string; iconTone?: "warn" | "err"; code?: string; showRecovery?: boolean },
): string {
  const iconToneClass =
    opts?.iconTone === "warn" ? " icon-warn" : opts?.iconTone === "err" ? " icon-err" : "";
  const recoveryHtml =
    opts?.showRecovery && opts.code
      ? `<div class="recovery-grid">
          <a href="/go/${encodeURIComponent(opts.code)}?view=request" class="recovery-link">Request Password</a>
          <a href="/forgot-password/${encodeURIComponent(opts.code)}" class="recovery-link">Forgot Password?</a>
        </div>`
      : "";

  const body = `
    <div class="center">
      <div class="icon-wrap${iconToneClass}" aria-hidden="true">${opts?.icon ?? "🔗"}</div>
      <h1>${escHtml(title)}</h1>
      <p class="sub">${escHtml(message)}</p>
      <a href="/" class="btn">Back to Marvedge Tools</a>
      ${recoveryHtml}
    </div>
    ${footerLinks(opts?.code)}`;

  return renderShell(title, nonce, body);
}

function mapResetErrorMessage(errorCode: string | null): string {
  switch (errorCode) {
    case "missing_token":
      return "Please paste your Creator Management Key.";
    case "invalid_password":
      return "New password must be between 8 and 100 characters.";
    case "password_mismatch":
      return "Passwords do not match. Please re-enter them.";
    case "unauthorized":
      return "Invalid Creator Management Key. Check the key saved when this link was created.";
    case "not_found":
      return "This short link could not be found.";
    case "forbidden_status_transition":
      return "Links blocked or under moderation review cannot be modified by creators.";
    case "rate_limited":
      return "Too many reset requests. Please wait a moment and try again.";
    default:
      return "Could not reset password. Please check your details and try again.";
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await params;
  const nonce = generateCspNonce();
  const url = new URL(request.url);
  const view = url.searchParams.get("view");

  if (view === "request") {
    return new Response(requestPasswordPage(code, nonce, request.url), {
      status: 200,
      headers: buildGoHtmlHeaders(nonce),
    });
  }

  if (view === "forgot") {
    return new Response(forgotPasswordPage(code, nonce), {
      status: 200,
      headers: buildGoHtmlHeaders(nonce),
    });
  }

  const responseHeaders = new Headers();

  let result;
  try {
    result = await resolveShortLinkService(
      { code },
      {
        req: request,
        responseHeaders,
        setResponseStatus: () => {},
      },
    );
  } catch (err) {
    console.error("[go:GET] resolveShortLinkService failed:", err instanceof Error ? err.message : "unknown");
    return new Response(
      errorPage(
        "Service Temporarily Unavailable",
        "We're having trouble reaching the link service right now. Please try again later.",
        nonce,
        { icon: "⏳", iconTone: "warn" },
      ),
      {
        status: 503,
        headers: buildGoHtmlHeaders(nonce, { "Retry-After": "60" }),
      },
    );
  }

  const setCookie = responseHeaders.get("Set-Cookie");
  const cookieHeader: Record<string, string> = setCookie ? { "Set-Cookie": setCookie } : {};

  switch (result.status) {
    case "ok": {
      if (/[\r\n\x00-\x1F\x7F]/.test(result.url)) {
        return new Response(
          errorPage(
            "Link Removed",
            "This link has been removed due to a violation of our content policies.",
            nonce,
            { icon: "🚫", iconTone: "err" },
          ),
          { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
        );
      }
      return new Response(null, {
        status: 302,
        headers: {
          Location: result.url,
          ...REDIRECT_HEADERS,
          ...cookieHeader,
        },
      });
    }

    case "password":
      return new Response(passwordForm(code, nonce), {
        status: 200,
        headers: buildGoHtmlHeaders(nonce, cookieHeader),
      });

    case "password_pending_review":
      return new Response(passwordForm(code, nonce, { isPendingReview: true }), {
        status: 200,
        headers: buildGoHtmlHeaders(nonce, cookieHeader),
      });

    case "pending_review":
      return new Response(pendingReviewPage(code, result.url, nonce), {
        status: 200,
        headers: buildGoHtmlHeaders(nonce, cookieHeader),
      });

    case "rate_limited":
      return new Response(
        errorPage(
          "Too Many Attempts",
          `You have reached the password attempt limit. Please wait ${formatWaitDuration(result.retryAfter)} before trying again.`,
          nonce,
          { icon: "⏱️", iconTone: "warn", code, showRecovery: true },
        ),
        {
          status: 429,
          headers: buildGoHtmlHeaders(nonce, {
            "Retry-After": String(result.retryAfter),
            ...cookieHeader,
          }),
        },
      );

    case "expired":
      return new Response(
        errorPage("Link Expired", "This short link has expired and is no longer active.", nonce, {
          icon: "⌛",
          iconTone: "warn",
        }),
        { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );

    case "disabled":
      return new Response(
        errorPage(
          "Link Unavailable",
          "This link has been disabled by its creator or after too many failed password attempts.",
          nonce,
          { icon: "🔒", iconTone: "err", code, showRecovery: true },
        ),
        { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );

    case "blocked":
      return new Response(
        errorPage(
          "Link Removed",
          "This link has been removed due to a violation of our content policies.",
          nonce,
          { icon: "🚫", iconTone: "err" },
        ),
        { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );

    case "missing":
    default:
      return new Response(
        errorPage("Link Not Found", "This short link does not exist or may have been removed.", nonce),
        { status: 404, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await params;
  let response: Response;
  try {
    response = await handleGoPostService(request, code);
  } catch (err) {
    console.error("[go:POST] handleGoPostService failed:", err instanceof Error ? err.message : "unknown");
    const nonce = generateCspNonce();
    return new Response(
      errorPage(
        "Service Temporarily Unavailable",
        "We're having trouble reaching the link service right now. Please try again later.",
        nonce,
        { icon: "⏳", iconTone: "warn" },
      ),
      {
        status: 503,
        headers: buildGoHtmlHeaders(nonce, { "Retry-After": "60" }),
      },
    );
  }

  const goAction = response.headers.get("X-Go-Action");

  if (goAction === "request_password_sent") {
    const nonce = generateCspNonce();
    return new Response(requestPasswordPage(code, nonce, request.url, { sent: true }), {
      status: 200,
      headers: buildGoHtmlHeaders(nonce),
    });
  }

  if (goAction === "request_password_error") {
    const nonce = generateCspNonce();
    const retryAfter = response.headers.get("Retry-After");
    const errCode = response.headers.get("X-Go-Error");
    const message =
      errCode === "invalid_email"
        ? "Please enter a valid email address so the link creator can send you the password."
        : response.status === 429
          ? `Too many password requests sent. Please wait ${formatWaitDuration(Number(retryAfter || 3600))} before trying again.`
          : "Could not send your password request right now. Please use the copyable message below instead.";
    return new Response(requestPasswordPage(code, nonce, request.url, { error: message }), {
      status: response.status,
      headers: buildGoHtmlHeaders(nonce, retryAfter ? { "Retry-After": retryAfter } : undefined),
    });
  }

  if (goAction === "reset_password_ok") {
    const nonce = generateCspNonce();
    const removed = response.headers.get("X-Go-Removed") === "1";
    return new Response(forgotPasswordPage(code, nonce, { success: true, removed }), {
      status: 200,
      headers: buildGoHtmlHeaders(nonce),
    });
  }

  if (goAction === "reset_password_error") {
    const nonce = generateCspNonce();
    const errCode = response.headers.get("X-Go-Error");
    return new Response(
      forgotPasswordPage(code, nonce, { error: mapResetErrorMessage(errCode) }),
      {
        status: response.status,
        headers: buildGoHtmlHeaders(nonce),
      },
    );
  }

  if (response.status === 401) {
    const nonce = generateCspNonce();
    const remainingRaw = response.headers.get("X-Attempts-Remaining");
    const limitRaw = response.headers.get("X-Attempts-Limit");
    const attemptsRemaining = remainingRaw !== null ? Number(remainingRaw) : undefined;
    const maxAttempts = limitRaw !== null ? Number(limitRaw) : LIMITS.password.limit;

    let errorMessage = "Incorrect password. Please check your password and try again.";
    if (attemptsRemaining !== undefined && Number.isFinite(attemptsRemaining)) {
      if (attemptsRemaining <= 0) {
        errorMessage =
          "Incorrect password. No attempts remaining — your next wrong attempt will temporarily lock this link for 15 minutes.";
      } else {
        errorMessage = `Incorrect password. You have ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining before temporary lockout.`;
      }
    }

    return new Response(
      passwordForm(code, nonce, {
        error: errorMessage,
        attemptsRemaining:
          attemptsRemaining !== undefined && Number.isFinite(attemptsRemaining)
            ? attemptsRemaining
            : undefined,
        maxAttempts: Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : LIMITS.password.limit,
      }),
      {
        status: 401,
        headers: buildGoHtmlHeaders(nonce),
      },
    );
  }

  if (response.status === 429) {
    const nonce = generateCspNonce();
    const retryAfter = response.headers.get("Retry-After");
    const waitText = retryAfter ? formatWaitDuration(Number(retryAfter)) : "15 minutes";
    return new Response(
      errorPage(
        "Too Many Attempts",
        `You have made too many wrong password attempts. Please wait ${waitText} before trying again.`,
        nonce,
        { icon: "⏱️", iconTone: "warn", code, showRecovery: true },
      ),
      {
        status: 429,
        headers: buildGoHtmlHeaders(nonce, retryAfter ? { "Retry-After": retryAfter } : undefined),
      },
    );
  }

  if (response.status === 410) {
    const nonce = generateCspNonce();
    return new Response(
      errorPage(
        "Link Unavailable",
        "This link has been disabled after too many failed attempts or by its creator.",
        nonce,
        { icon: "🔒", iconTone: "err", code, showRecovery: true },
      ),
      {
        status: 410,
        headers: buildGoHtmlHeaders(nonce),
      },
    );
  }

  return response;
}
