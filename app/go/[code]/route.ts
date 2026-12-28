/**
 * HTTP redirect route for /go/[code]
 * DESIGN.md §8 & T-00040 — Real HTTP redirects, password unlock, pending-review interstitial,
 * strict per-request nonce CSP, no-referrer, and CRLF-safe Location headers.
 */

import { resolveShortLinkService, handleGoPostService } from "@/lib/links/service.server";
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

/** Password unlock form HTML (zero inline style attributes; nonce-protected <style>) */
function passwordForm(
  code: string,
  nonce: string,
  error?: string,
  isPendingReview = false,
): string {
  const errorHtml = error ? `<p role="alert" class="err">${escHtml(error)}</p>` : "";
  const reviewBanner = isPendingReview
    ? `<div role="alert" class="review-banner">
        <strong>⚠ Under Community Review:</strong> This link has been flagged for moderation review.
        Enter the correct password to continue.
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Password Required — Marvedge Short Link</title>
  <meta name="robots" content="noindex,nofollow">
  <style nonce="${escHtml(nonce)}">
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,sans-serif;background:#FAF7F0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
    .card{background:#fff;border:1px solid #D6CCB5;border-radius:16px;padding:2rem;max-width:400px;width:100%;box-shadow:0 1px 4px rgba(0,0,0,.08)}
    h1{font-size:1.1rem;font-weight:600;margin-bottom:.5rem;color:#000}
    p.sub{font-size:.85rem;color:#4A4740;margin-bottom:1.25rem}
    .err{color:#9F2D18;font-size:.85rem;margin-bottom:1rem}
    .review-banner{background:#fef3c7;border:1px solid #fbbf24;border-radius:8px;padding:.75rem 1rem;margin-bottom:1rem;font-size:.85rem;color:#78350f}
    input{width:100%;border:1px solid #D6CCB5;border-radius:8px;padding:.6rem .9rem;font-size:.9rem;background:#FAF7F0;margin-bottom:1rem;outline:none}
    input:focus{border-color:#000;background:#fff;box-shadow:0 0 0 2px rgba(120,149,178,.4)}
    button{width:100%;background:#000;color:#fff;border:none;border-radius:10px;padding:.75rem 1rem;font-size:.9rem;font-weight:600;cursor:pointer}
    button:hover{background:#1A1A1A}
    .shield{font-size:2rem;margin-bottom:1rem;text-align:center}
    .links{margin-top:1rem;text-align:center;font-size:.75rem;color:#4A4740}
    .links a{color:#537190;text-decoration:underline}
  </style>
</head>
<body>
  <div class="card">
    <div class="shield">🔒</div>
    <h1>Password Required</h1>
    <p class="sub">This short link is password protected. Enter the password to continue.</p>
    ${reviewBanner}
    ${errorHtml}
    <form method="POST" action="/go/${escHtml(code)}">
      <input type="hidden" name="action" value="unlock">
      <input type="password" name="password" placeholder="Enter password" required autofocus autocomplete="current-password">
      <button type="submit">Unlock &amp; Continue</button>
    </form>
    <p class="links">
      <a href="/report?code=${encodeURIComponent(code)}">Report Abuse</a>
      &nbsp;·&nbsp;
      <a href="/abuse-policy">Abuse Policy</a>
      &nbsp;·&nbsp;
      <a href="/terms">Terms</a>
    </p>
  </div>
</body>
</html>`;
}

/** Pending-review interstitial HTML */
function pendingReviewPage(code: string, url: string, nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Link Under Review — Marvedge Short Link</title>
  <meta name="robots" content="noindex,nofollow">
  <style nonce="${escHtml(nonce)}">
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,sans-serif;background:#FAF7F0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
    .card{background:#fff;border:1px solid #D6CCB5;border-radius:16px;padding:2rem;max-width:460px;width:100%;box-shadow:0 1px 4px rgba(0,0,0,.08)}
    h1{font-size:1.1rem;font-weight:600;margin-bottom:.5rem;color:#000}
    .banner{background:#fef3c7;border:1px solid #fbbf24;border-radius:8px;padding:.75rem 1rem;margin:1rem 0;font-size:.85rem;color:#78350f}
    .dest{background:#FAF7F0;border:1px solid #D6CCB5;border-radius:8px;padding:.5rem .8rem;font-size:.8rem;font-family:monospace;word-break:break-all;color:#000;margin-bottom:1rem}
    p.sub{font-size:.85rem;color:#4A4740;margin-bottom:1.25rem}
    .actions{display:flex;gap:.5rem;justify-content:flex-end}
    .inline-form{display:inline}
    .btn-back{background:#fff;color:#4A4740;border:1px solid #D6CCB5;border-radius:10px;padding:.6rem 1.2rem;font-size:.85rem;font-weight:600;cursor:pointer;text-decoration:none}
    .btn-continue{background:#000;color:#fff;border:none;border-radius:10px;padding:.6rem 1.2rem;font-size:.85rem;font-weight:600;cursor:pointer}
    .btn-continue:hover{background:#1A1A1A}
    .icon{font-size:2rem;text-align:center;margin-bottom:1rem}
    .links{margin-top:1rem;text-align:center;font-size:.75rem;color:#4A4740}
    .links a{color:#537190;text-decoration:underline}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">⚠️</div>
    <h1>This Link Is Under Review</h1>
    <div class="banner">
      <strong>Community-Flagged Content:</strong> This short link has been reported and is awaiting
      moderation review. Proceed only if you trust the destination.
    </div>
    <p class="sub">Destination:</p>
    <div class="dest">${escHtml(url)}</div>
    <div class="actions">
      <a href="/" class="btn-back">Go Back</a>
      <form method="POST" action="/go/${escHtml(code)}" class="inline-form">
        <input type="hidden" name="action" value="continue">
        <button type="submit" class="btn-continue">Continue to Destination</button>
      </form>
    </div>
    <p class="links">
      <a href="/report?code=${encodeURIComponent(code)}">Report Abuse</a>
      &nbsp;·&nbsp;
      <a href="/abuse-policy">Abuse Policy</a>
      &nbsp;·&nbsp;
      <a href="/terms">Terms</a>
    </p>
  </div>
</body>
</html>`;
}

/** Neutral error page (410 / 404 / 429) — never leaks target URL or reflected input */
function errorPage(title: string, message: string, nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(title)} — Marvedge Short Link</title>
  <meta name="robots" content="noindex,nofollow">
  <style nonce="${escHtml(nonce)}">
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,sans-serif;background:#FAF7F0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
    .card{background:#fff;border:1px solid #D6CCB5;border-radius:16px;padding:2rem;max-width:400px;width:100%;box-shadow:0 1px 4px rgba(0,0,0,.08);text-align:center}
    h1{font-size:1.1rem;font-weight:600;margin-bottom:.5rem;color:#000}
    p{font-size:.85rem;color:#4A4740;margin-bottom:1.25rem}
    a{color:#537190;font-weight:600;text-decoration:underline}
    .icon{font-size:2.5rem;margin-bottom:1rem}
    .links{margin-top:1rem;font-size:.75rem;color:#4A4740}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🔗</div>
    <h1>${escHtml(title)}</h1>
    <p>${escHtml(message)}</p>
    <a href="/">Back to Marvedge Tools</a>
    <p class="links">
      <a href="/report">Report Abuse</a>
      &nbsp;·&nbsp;
      <a href="/abuse-policy">Abuse Policy</a>
      &nbsp;·&nbsp;
      <a href="/terms">Terms</a>
    </p>
  </div>
</body>
</html>`;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await params;
  const nonce = generateCspNonce();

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
      return new Response(passwordForm(code, nonce, undefined, true), {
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
          "You have made too many wrong password attempts. Please try again later.",
          nonce,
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
        errorPage("Link Expired", "This short link has expired and is no longer active.", nonce),
        { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );

    case "disabled":
      return new Response(
        errorPage("Link Unavailable", "This link has been disabled by its creator.", nonce),
        { status: 410, headers: buildGoHtmlHeaders(nonce, cookieHeader) },
      );

    case "blocked":
      return new Response(
        errorPage(
          "Link Removed",
          "This link has been removed due to a violation of our content policies.",
          nonce,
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
      ),
      {
        status: 503,
        headers: buildGoHtmlHeaders(nonce, { "Retry-After": "60" }),
      },
    );
  }

  if (response.status === 401) {
    const nonce = generateCspNonce();
    return new Response(
      passwordForm(code, nonce, "Incorrect password. Please check your password and try again."),
      {
        status: 401,
        headers: buildGoHtmlHeaders(nonce),
      },
    );
  }

  if (response.status === 429) {
    const nonce = generateCspNonce();
    const retryAfter = response.headers.get("Retry-After");
    return new Response(
      errorPage(
        "Too Many Attempts",
        "You have made too many wrong password attempts. Please try again later.",
        nonce,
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
      ),
      {
        status: 410,
        headers: buildGoHtmlHeaders(nonce),
      },
    );
  }

  return response;
}
