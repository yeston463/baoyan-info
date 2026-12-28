import { NextRequest, NextResponse } from "next/server";
import { proxyBackendJson } from "@/lib/backend-proxy";
import { DEMO_NOW, DEMO_NOW_ISO } from "@/lib/domain";
import {
  DEMO_DATA_VERSION,
  filterNotices,
  getAllAdmissionYears,
  getAllAnnouncementYears,
  getAllCityOptions,
} from "@/lib/notices";
import type { NoticeSort, NoticeTab } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowedTabs: NoticeTab[] = ["all", "open", "recent", "reference"];
const allowedSorts: NoticeSort[] = ["default", "deadline", "latest"];

function parseListParam(params: URLSearchParams, key: string): string[] {
  const values = params
    .getAll(key)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => v && v !== "全部");
  return Array.from(new Set(values));
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const proxied = await proxyBackendJson(
    `/api/v1/notices${params.toString() ? `?${params.toString()}` : ""}`,
  ).catch(() => null);
  if (proxied) {
    return NextResponse.json(proxied.body, { status: proxied.status });
  }
  const requestedTab = params.get("tab") ?? "all";
  const requestedSort = params.get("sort") ?? "default";
  const tab = allowedTabs.includes(requestedTab as NoticeTab)
    ? (requestedTab as NoticeTab)
    : "all";
  const sort = allowedSorts.includes(requestedSort as NoticeSort)
    ? (requestedSort as NoticeSort)
    : "default";

  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(params.get("pageSize") ?? "20", 10) || 20));
  const includeEnded = params.get("includeEnded") === "1" || params.get("includeEnded") === "true";

  const filtered = filterNotices(
    {
      keyword: params.get("q") ?? "",
      phases: parseListParam(params, "phase"),
      statuses: parseListParam(params, "status"),
      tier: params.get("tier") ?? "全部",
      cities: parseListParam(params, "city"),
      cultivation: parseListParam(params, "cultivation"),
      announcementYear: params.get("announcementYear") ?? "全部",
      admissionYear: params.get("admissionYear") ?? "全部",
      includeEnded,
      tab,
      sort,
    },
    DEMO_NOW,
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const data = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return NextResponse.json(
    {
      data,
      total: filtered.length,
      page: safePage,
      pageSize,
      totalPages,
      data_version: DEMO_DATA_VERSION,
      server_now: DEMO_NOW_ISO,
      last_verified_at: "2027-06-07 10:12",
      facets: {
        cities: getAllCityOptions(),
        announcementYears: getAllAnnouncementYears(),
        admissionYears: getAllAdmissionYears(),
      },
      meta: {
        demo: true,
        timezone: "Asia/Shanghai",
      },
    },
    { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } },
  );
}
