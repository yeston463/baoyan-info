import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const proxied = await proxyBackendJson(
    `/api/v1/notices${params.toString() ? `?${params.toString()}` : ""}`,
  ).catch(() => null);
  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    {
      data: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      data_version: 0,
      server_now: new Date().toISOString(),
      facets: {
        cities: [],
        announcementYears: [],
        admissionYears: [],
      },
      meta: {
        demo: false,
        timezone: "Asia/Shanghai",
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
