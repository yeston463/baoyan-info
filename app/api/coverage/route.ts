import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  OBSERVED_SAMPLES,
} from "@/lib/institutions";

const allowedTiers = [
  "all",
  "985",
  "only211",
  "multiCampus",
  "renamed",
  "manualReview",
  "withTuimian",
] as const;
type TierParam = (typeof allowedTiers)[number];

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const proxied = await proxyBackendJson(
    `/api/v1/coverage${params.toString() ? `?${params.toString()}` : ""}`,
  ).catch(() => null);
  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }
  const rawTier = params.get("tier") ?? "all";
  const tier: TierParam = allowedTiers.includes(rawTier as TierParam)
    ? (rawTier as TierParam)
    : "all";
  const province = params.get("province") ?? "全部";
  const keyword = params.get("q") ?? "";

  const baseTier =
    tier === "manualReview" || tier === "withTuimian" ? "all" : tier;
  const data =
    tier === "withTuimian"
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
