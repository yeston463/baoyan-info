import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  OBSERVED_SAMPLES,
} from "@/lib/institutions";
import { isNeonConfigured } from "@/lib/neon";
import { queryCoverageFromNeon } from "@/lib/neon-queries";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowedTiers = [
  "all",
  "985",
  "only211",
  "doubleFirstClass",
  "non211",
  "added2025",
  "withTuimian",
  "schoolPortalOnly",
  "noTuimian",
  "multiCampus",
  "renamed",
  "manualReview",
] as const;
type TierParam = (typeof allowedTiers)[number];

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const rawTier = params.get("tier") ?? "all";
  const tier: TierParam = allowedTiers.includes(rawTier as TierParam)
    ? (rawTier as TierParam)
    : "all";
  const province = params.get("province") ?? "全部";
  const keyword = params.get("q") ?? "";

  // 1) Serverless 生产模式：直连 Neon pooled + Upstash REST 缓存（无常驻连接）
  if (isNeonConfigured()) {
    const cacheKey = `cov:v3:${tier}:${province}:${keyword.trim().toLowerCase()}`;
    const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return NextResponse.json(cached, {
        headers: { "X-Cache": "HIT", "Cache-Control": "public, max-age=60" },
      });
    }
    const result = await queryCoverageFromNeon({ q: keyword, tier, province });
    if (result) {
      await cacheSetJson(cacheKey, result, 120);
      return NextResponse.json(result, {
        headers: { "X-Cache": "MISS", "Cache-Control": "public, max-age=60" },
      });
    }
  }

  // 2) 本地 Docker Compose 开发模式：若配置了 API_BASE_URL 则代理 FastAPI
  const proxied = await proxyBackendJson(
    `/api/v1/coverage${params.toString() ? `?${params.toString()}` : ""}`,
  ).catch(() => null);
  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }

  // 3) 离线降级：静态 112 基线（不虚构院系或 100%）
  const baseTier =
    tier === "manualReview" ||
    tier === "withTuimian" ||
    tier === "doubleFirstClass" ||
    tier === "non211" ||
    tier === "added2025" ||
    tier === "schoolPortalOnly" ||
    tier === "noTuimian"
      ? "all"
      : tier;
  const data =
    tier === "withTuimian" || tier === "non211" || tier === "added2025"
      ? []
      : filterInstitutions({ keyword, tier: baseTier, province });

  return NextResponse.json(
    {
      data,
      total: data.length,
      stats: BASELINE_STATS,
      provinces: getProvinceOptions(),
      observedSamples: OBSERVED_SAMPLES,
      meta: {
        live: false,
        baselineSources: [
          "https://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html",
          "https://www.moe.gov.cn/srcsite/A22/s7065/200612/t20061206_128833.html",
        ],
        coverageDenominatorPending: true,
      },
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
