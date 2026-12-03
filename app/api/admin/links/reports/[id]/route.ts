import { getReportDetailService } from "@/lib/links/admin.server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return getReportDetailService(request, id);
}
