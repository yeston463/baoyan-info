import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { isNeonConfigured } from "@/lib/neon";
import { queryDirectorySearchFromNeon } from "@/lib/neon-queries";
import { checkRateLimit } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:dir:${ip}`, 60, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "请求过于频繁，请稍后再试。" },
      { status: 429 },
    );
  }

  const params = request.nextUrl.searchParams;
  const q = params.get("q") ?? "";
  const limit = Number.parseInt(params.get("limit") ?? "12", 10) || 12;

  if (isNeonConfigured()) {
    const result = await queryDirectorySearchFromNeon(q, limit);
    if (result) {
      return NextResponse.json(result);
    }
  }

  const qs = params.toString();
  const proxied = await proxyBackendJson(
    `/api/v1/directory/search${qs ? `?${qs}` : ""}`,
  ).catch(() => null);

  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  return NextResponse.json(
    { data: [], total: 0, meta: { live: false } },
    { status: 503 },
  );
}
