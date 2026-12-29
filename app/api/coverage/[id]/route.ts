import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { isNeonConfigured } from "@/lib/neon";
import { queryCoverageDetailFromNeon } from "@/lib/neon-queries";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const params = request.nextUrl.searchParams;
  const q = params.get("q") ?? "";
  const unitType = params.get("unitType") ?? "all";

  if (isNeonConfigured()) {
    const cacheKey = `cov:detail:v3:${id}:${unitType}:${q.trim().toLowerCase()}`;
    const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
    }
    const detail = await queryCoverageDetailFromNeon(id, { q, unitType });
    if (detail === "NOT_FOUND") {
      return NextResponse.json(
        { error: "INSTITUTION_NOT_FOUND", message: "未找到对应的基线高校。" },
        { status: 404 },
      );
    }
    if (detail) {
      const payload = { data: detail };
      await cacheSetJson(cacheKey, payload, 120);
      return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
    }
  }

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
      message: "当前未连接实时数据库，仅展示教育部 112 所校名基线（不展示虚构院系）。",
    },
    { status: 503 },
  );
}
