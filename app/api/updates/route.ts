import { NextRequest, NextResponse } from "next/server";
import { loadCollegeLookup } from "@/lib/college-attribution";
import { normalizeSearchText } from "@/lib/directory-search";
import { toBeijingDateKey } from "@/lib/domain";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";
import { loadSearchableSchools } from "@/lib/school-search-server";
import { normalizeTimestampIso, type UpdateFilterTab, type UpdateSortMode } from "@/lib/updates-date";
import {
  CONFIGURED_MONITOR_SCHOOL_COUNT,
  queryUpdatesCollection,
  type UpdateRecordInput,
} from "@/lib/updates-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_TABS = new Set<UpdateFilterTab>([
  "all",
  "followed",
  "unread",
  "publishedToday",
  "published7d",
  "collectedToday",
  "tuimian",
  "camp",
  "unknownDate",
]);

export async function GET(request: NextRequest) {
  const todayKey = toBeijingDateKey(new Date());

  if (!isNeonConfigured()) {
    return NextResponse.json({
      data: [],
      total: 0,
      totalInDb: 0,
      collegeAttributedCount: 0,
      page: 1,
      limit: 30,
      totalPages: 1,
      hasMore: false,
      hasRecent: false,
      availableYears: [],
      monitoredSchoolsInDb: 0,
      configuredTargetCount: CONFIGURED_MONITOR_SCHOOL_COUNT,
      latestSeenAt: null,
      ambiguousMatches: [],
      remainderTokens: [],
      counts: {
        all: 0,
        publishedToday: 0,
        published7d: 0,
        collectedToday: 0,
        tuimian: 0,
        camp: 0,
        unknownDate: 0,
      },
      meta: { live: false, scope: "当前未连接数据库" },
    });
  }

  const params = request.nextUrl.searchParams;
  const institutionId = (params.get("institutionId") ?? "").trim();
  const institutionIdsRaw = (params.get("institutionIds") ?? "").trim();
  const institutionIds = institutionIdsRaw
    ? Array.from(
        new Set(
          institutionIdsRaw
            .split(",")
            .map((s) => s.trim())
            .filter((s) => /^\d{3}$/.test(s)),
        ),
      ).slice(0, 200)
    : undefined;
  const followTargetsRaw = (params.get("followTargets") ?? "").trim();
  const followTargets = followTargetsRaw
    ? Array.from(
        new Set(
          followTargetsRaw
            .split(",")
            .map((s) => s.trim())
            .filter((s) => /^\d{3}:(\*|u:.+|n:.+)$/.test(s)),
        ),
      ).slice(0, 300)
    : undefined;
  const includeSchoolLevel = params.get("includeSchoolLevel") !== "0";

  const q = normalizeSearchText(params.get("q") ?? "");
  const rawTab = (params.get("tab") ?? "all").trim();
  const tab: UpdateFilterTab = VALID_TABS.has(rawTab as UpdateFilterTab)
    ? (rawTab as UpdateFilterTab)
    : "all";
  const rawType = (params.get("type") ?? "all").trim();
  const type = rawType === "tuimian" || rawType === "camp" ? rawType : "all";
  const year = (params.get("year") ?? "all").trim();
  const sortMode: UpdateSortMode =
    params.get("sort") === "collected" ? "collected" : "official";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const limit = Math.min(
    200,
    Math.max(1, Number.parseInt(params.get("limit") ?? "30", 10) || 30),
  );

  const idsSig = institutionIds ? [...institutionIds].sort().join(",") : "";
  const tgtSig = followTargets ? [...followTargets].sort().join(",") : "";
  const cacheKey = `upd:v6:${todayKey}:${institutionId}:${idsSig}:${tgtSig}:${includeSchoolLevel ? 1 : 0}:${q}:${tab}:${type}:${year}:${sortMode}:${page}:${limit}`;
  const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({
      data: [],
      total: 0,
      totalInDb: 0,
      collegeAttributedCount: 0,
      page: 1,
      limit,
      totalPages: 1,
      hasMore: false,
      hasRecent: false,
    });
  }

  const rows = (await sql`
    SELECT u.id, u.institution_id, i.canonical_name, i.current_display_name,
           i.moe_211, i.moe_985, i.double_first_class,
           u.source_url, u.title, u.article_url, u.published_at_raw, u.first_seen_at
    FROM source_feed_update u
    JOIN institution i ON i.id = u.institution_id
  `) as Array<Record<string, unknown>>;

  const mapped: UpdateRecordInput[] = rows.map((r) => ({
    id: String(r.id),
    institutionId: String(r.institution_id),
    schoolName: r.current_display_name
      ? String(r.current_display_name)
      : String(r.canonical_name),
    moe211: Boolean(r.moe_211),
    moe985: Boolean(r.moe_985),
    doubleFirstClass: Boolean(r.double_first_class),
    sourceUrl: String(r.source_url),
    title: String(r.title),
    articleUrl: String(r.article_url),
    publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
    firstSeenAt: normalizeTimestampIso(r.first_seen_at as string | Date | null),
  }));

  const result = queryUpdatesCollection(mapped, {
    todayKey,
    institutionId,
    institutionIds,
    followTargets,
    includeSchoolLevel,
    collegeLookup: loadCollegeLookup(),
    searchSchools: loadSearchableSchools(),
    q,
    tab,
    type,
    year,
    sort: sortMode,
    page,
    limit,
  });

  const payload = {
    ...result,
    meta: {
      live: true,
      scope: `全库共 ${result.totalInDb} 条公开收录公告（配置监测 ${result.configuredTargetCount} 所 · 当前有公告 ${result.monitoredSchoolsInDb} 所 · 可靠识别学院 ${result.collegeAttributedCount} 条）；未收录不代表高校未发布`,
      disclaimer:
        "官网发布日期、本站首次发现与最近检查彼此独立；仅在二级学院独立域名或标题唯一命中全称时标注学院归属，其余保持校级公告。",
    },
  };
  await cacheSetJson(cacheKey, payload, 120);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
