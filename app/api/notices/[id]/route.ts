import { NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { DEMO_NOW_ISO } from "@/lib/domain";
import { DEMO_DATA_VERSION, getNotice } from "@/lib/notices";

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
  const notice = getNotice(id);

  if (!notice) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "未找到对应的演示通知。" },
      { status: 404 },
    );
  }

  return NextResponse.json(
    {
      data: notice,
      data_version: DEMO_DATA_VERSION,
      server_now: DEMO_NOW_ISO,
      meta: { demo: true, timezone: "Asia/Shanghai" },
    },
    { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } },
  );
}
