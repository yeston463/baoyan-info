import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { isNeonConfigured } from "@/lib/neon";
import { queryAdminSourcesFromNeon } from "@/lib/neon-queries";
import { requireNeonOperator } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  if (isNeonConfigured()) {
    const auth = await requireNeonOperator(request);
    if (!auth.ok) {
      return NextResponse.json(
        { error: { code: auth.code, message: auth.message } },
        { status: auth.status },
      );
    }
    const result = await queryAdminSourcesFromNeon({
      q: params.get("q") ?? "",
      institutionId: params.get("institutionId") ?? "",
      enabled: params.get("enabled") ?? "all",
      page: Number.parseInt(params.get("page") ?? "1", 10) || 1,
      pageSize: Number.parseInt(params.get("pageSize") ?? "30", 10) || 30,
    });
    if (result) {
      return NextResponse.json(result);
    }
  }

  const qs = params.toString();
  const authorization = request.headers.get("authorization");
  const proxied = await proxyBackendJson(
    `/api/v1/admin/sources${qs ? `?${qs}` : ""}`,
    { authorization },
  ).catch(() => null);

  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    {
      error: "BACKEND_OFFLINE",
      message: "当前未连接实时数据库（请配置 Neon DATABASE_URL 或本地 API_BASE_URL）。",
    },
    { status: 503 },
  );
}
