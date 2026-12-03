import { getClientIp, hashIp } from "@/lib/links/ip.server";
import { getOrCreateRequestId, logSecurityEvent } from "@/lib/links/audit-log.server";
import { rateLimit } from "@/lib/links/ratelimit.server";

const MAX_CSP_REPORT_BYTES = 8 * 1024; // 8 KiB

function cspJson(body: unknown, status = 204): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      ...(status === 204 ? {} : { "Content-Type": "application/json; charset=utf-8" }),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  const cl = request.headers.get("content-length");
  if (cl && parseInt(cl, 10) > MAX_CSP_REPORT_BYTES) {
    return cspJson({ ok: false, error: "payload_too_large" }, 413);
  }

  const ip = getClientIp(request);
  const ipHash = ip ? hashIp(ip) : "anonymous";
  const rl = await rateLimit(`csp_report:${ipHash}`, 60, 30, { failClosed: false });
  if (!rl.allowed) {
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(rl.retryAfter), "Cache-Control": "no-store" },
    });
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return cspJson({ ok: false }, 400);
  }

  if (Buffer.byteLength(raw, "utf8") > MAX_CSP_REPORT_BYTES) {
    return cspJson({ ok: false, error: "payload_too_large" }, 413);
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const report = (parsed["csp-report"] ?? parsed["body"] ?? parsed) as Record<string, unknown>;
    logSecurityEvent(
      "warn",
      "security.csp_violation",
      {
        violated_directive: report["violated-directive"] ?? report["effectiveDirective"],
        blocked_uri: report["blocked-uri"] ?? report["blockedURL"],
        document_uri: report["document-uri"] ?? report["documentURL"],
      },
      getOrCreateRequestId(request),
    );
  } catch {
    // Ignore malformed report JSON
  }

  return cspJson(null, 204);
}

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
    status: 405,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Allow: "POST",
      "Cache-Control": "no-store",
    },
  });
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
