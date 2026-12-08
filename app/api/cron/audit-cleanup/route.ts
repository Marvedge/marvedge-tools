import { runRetentionCleanupService, verifyCronAuth } from "@/lib/links/audit-log.server";

function cronJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function handleCleanup(request: Request): Promise<Response> {
  const auth = verifyCronAuth(request);
  if (!auth.ok) {
    return cronJson({ error: auth.message }, auth.status);
  }
  const result = await runRetentionCleanupService();
  return cronJson(result, 200);
}

export async function GET(request: Request): Promise<Response> {
  return handleCleanup(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleCleanup(request);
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
