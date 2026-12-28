import { runAiRetentionCleanupService, type AiRetentionCleanupResult } from "@/lib/ai/retention.server";
import {
  runRetentionCleanupService,
  verifyCronAuth,
  type RetentionCleanupResult,
} from "@/lib/links/audit-log.server";

function cronJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export interface AuditCleanupDeps {
  cronSecret?: string;
  runLinkCleanup?: () => Promise<RetentionCleanupResult>;
  runAiCleanup?: () => Promise<AiRetentionCleanupResult>;
}

/**
 * Executes link + AI retention cleanup crons behind CRON_SECRET auth.
 * Returns HTTP 200 only when both suites complete cleanly; returns HTTP 500
 * with structured non-secret diagnostics whenever any cleanup step fails.
 */
export async function handleAuditCleanup(
  request: Request,
  deps?: AuditCleanupDeps,
): Promise<Response> {
  const auth = verifyCronAuth(request, deps?.cronSecret);
  if (!auth.ok) {
    return cronJson({ error: auth.message }, auth.status);
  }
  const [linkResult, aiRetention] = await Promise.all([
    (deps?.runLinkCleanup ?? runRetentionCleanupService)(),
    (deps?.runAiCleanup ?? runAiRetentionCleanupService)(),
  ]);
  const allOk = Boolean(linkResult?.ok) && Boolean(aiRetention?.ok);
  return cronJson({ ...linkResult, ok: allOk, aiRetention }, allOk ? 200 : 500);
}

export async function GET(request: Request): Promise<Response> {
  return handleAuditCleanup(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleAuditCleanup(request);
}

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
    status: 405,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Allow: "GET, POST",
      "Cache-Control": "no-store",
    },
  });
}

export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
