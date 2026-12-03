import { runBlocklistSyncService, verifyCronAuth } from "@/lib/links/blocklist-sync.server";

function cronJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function handleSync(request: Request): Promise<Response> {
  const auth = verifyCronAuth(request);
  if (!auth.ok) {
    return cronJson({ error: auth.message }, auth.status);
  }

  const results = await runBlocklistSyncService();
  const hasFailure = results.some((r) => r.status === "failed");
  return cronJson({ ok: !hasFailure, results }, hasFailure ? 207 : 200);
}

export async function GET(request: Request): Promise<Response> {
  return handleSync(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleSync(request);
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
