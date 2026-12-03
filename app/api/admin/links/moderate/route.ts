import { moderateLinkService } from "@/lib/links/admin.server";

export async function POST(request: Request): Promise<Response> {
  return moderateLinkService(request);
}
