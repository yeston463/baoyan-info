import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { isNeonConfigured } from "@/lib/neon";
import { queryShadowCandidatesFromNeon } from "@/lib/neon-queries";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const q = params.get("q") ?? "";
  const limit = Number.parseInt(params.get("limit") ?? "30", 10) || 30;

  if (isNeonConfigured()) {
    const cacheKey = `shadow:v1:${limit}:${q.trim().toLowerCase()}`;
    const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
    }
    const result = await queryShadowCandidatesFromNeon(q, limit);
    if (result) {
      await cacheSetJson(cacheKey, result, 60);
      return NextResponse.json(result, { headers: { "X-Cache": "MISS" } });
    }
  }

  const qs = params.toString();
  const proxied = await proxyBackendJson(
    `/api/v1/shadow-candidates${qs ? `?${qs}` : ""}`,
  ).catch(() => null);

  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    { data: [], total: 0, meta: { shadowOnly: true, live: false } },
    { status: 503 },
  );
}
