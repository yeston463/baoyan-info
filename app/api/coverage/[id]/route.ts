import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const params = request.nextUrl.searchParams;
  const qs = params.toString();
  const proxied = await proxyBackendJson(
    `/api/v1/coverage/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`,
  ).catch(() => null);

  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    {
      error: "BACKEND_OFFLINE",
      message: "当前未连接实时后端数据库，仅展示教育部 112 所校名基线（不展示虚构院系）。",
    },
    { status: 503 },
  );
}
