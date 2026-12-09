import {
  getAiCostDashboardData,
  type RecentEventFilter,
} from "@/lib/ai/dashboard.server";
import { getPrismaClient } from "@/lib/db/prisma.server";
import {
  jsonResponse,
  requireAdminAuth,
  type AdminAuthDeps,
} from "@/lib/links/admin-auth.server";
import { rateLimit } from "@/lib/links/ratelimit.server";

export interface AiCostRouteDeps extends AdminAuthDeps {
  now?: Date;
}

export async function handleAiCostsGet(
  request: Request,
  deps?: AiCostRouteDeps,
): Promise<Response> {
  const effectiveAuthDeps: AdminAuthDeps | undefined =
    deps?.rateLimitFn || deps?.db
      ? deps
      : {
          ...deps,
          rateLimitFn: async (key, windowSeconds, limit, opts) => {
            let db: unknown = opts?.db;
            if (!db && process.env["DATABASE_URL"]?.trim()) {
              try {
                db = getPrismaClient();
              } catch {
                return { allowed: false, remaining: 0, retryAfter: windowSeconds };
              }
            }
            return rateLimit(key, windowSeconds, limit, {
              ...opts,
              failClosed: true,
              db,
            });
          },
        };

  const auth = await requireAdminAuth(request, effectiveAuthDeps);
  if (!auth.ok) {
    return auth.response;
  }

  const url = new URL(request.url);
  const day = url.searchParams.get("day") ?? undefined;
  const pageRaw = url.searchParams.get("page");
  const pageSizeRaw = url.searchParams.get("pageSize");
  const filterRaw = url.searchParams.get("filter");

  const page = pageRaw ? Number.parseInt(pageRaw, 10) : 1;
  const pageSize = pageSizeRaw ? Number.parseInt(pageSizeRaw, 10) : 20;
  const filter: RecentEventFilter =
    filterRaw === "timeouts" || filterRaw === "provider_errors"
      ? filterRaw
      : "all_failures";

  const result = await getAiCostDashboardData({
    day,
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    filter,
    now: deps?.now,
    db: deps?.db,
  });

  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error }, result.status);
  }

  return jsonResponse({ ok: true, dashboard: result.data }, 200);
}

export async function GET(request: Request): Promise<Response> {
  return handleAiCostsGet(request);
}
