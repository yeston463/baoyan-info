import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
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
      message: "当前未连接实时后端数据库（请配置 API_BASE_URL 并启动 FastAPI）。",
    },
    { status: 503 },
  );
}
