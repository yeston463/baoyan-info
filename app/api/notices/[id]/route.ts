import { NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const proxied = await proxyBackendJson(`/api/v1/notices/${encodeURIComponent(id)}`).catch(
    () => null,
  );
  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    { error: "NOT_FOUND", message: "未找到对应的已核验通知。" },
    { status: 404 },
  );
}
