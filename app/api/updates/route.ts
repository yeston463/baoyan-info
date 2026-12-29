import { NextRequest, NextResponse } from "next/server";
import { toBeijingDateKey } from "@/lib/domain";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";
import {
  classifyUpdateDates,
  normalizeTimestampIso,
  sortUpdates,
  type UpdateFilterTab,
  type UpdateSortMode,
} from "@/lib/updates-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TUIMIAN_RE = /推免|推荐免试|接收.*免试|预推免/;
const CAMP_RE = /夏令营|暑期学校|暑期研学|开放日/;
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
  if (!isNeonConfigured()) {
    return NextResponse.json({
      data: [],
      total: 0,
      totalInDb: 0,
      hasRecent: false,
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
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const rawTab = (params.get("tab") ?? "all").trim();
  const tab: UpdateFilterTab = VALID_TABS.has(rawTab as UpdateFilterTab)
    ? (rawTab as UpdateFilterTab)
    : "all";
  const sortMode: UpdateSortMode =
    params.get("sort") === "collected" ? "collected" : "official";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const limit = Math.min(
    200,
    Math.max(1, Number.parseInt(params.get("limit") ?? "120", 10) || 120),
  );
  const todayKey = toBeijingDateKey(new Date());

  const cacheKey = `upd:v2:${todayKey}:${institutionId}:${q}:${tab}:${sortMode}:${page}:${limit}`;
  const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ data: [], total: 0, totalInDb: 0, hasRecent: false });
  }

  // 查询全量公告（先在服务端完整分类、统计、筛选、排序，最后再分页，避免截断误差）
  const rows = (await sql`
    SELECT u.id, u.institution_id, i.canonical_name, i.current_display_name,
           i.moe_211, i.moe_985, i.double_first_class,
           u.source_url, u.title, u.article_url, u.published_at_raw, u.first_seen_at
    FROM source_feed_update u
    JOIN institution i ON i.id = u.institution_id
  `) as Array<Record<string, unknown>>;

  const enriched = rows.map((r) => {
    const firstSeenIso = normalizeTimestampIso(r.first_seen_at as string | Date | null);
    const publishedAtRaw = r.published_at_raw ? String(r.published_at_raw) : null;
    const flags = classifyUpdateDates({ publishedAtRaw, firstSeenAt: firstSeenIso }, todayKey);
    return {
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
      publishedAtRaw,
      publishedDateKey: flags.publishedDateKey,
      firstSeenAt: firstSeenIso,
      lastCheckedAt: firstSeenIso,
      isPublishedToday: flags.isPublishedToday,
      isPublished7d: flags.isPublished7d,
      isCollectedToday: flags.isCollectedToday,
      isHistorical: flags.isHistorical,
      isDateUnknown: flags.isDateUnknown,
    };
  });

  // 按学校与关键词过滤出统计基线范围
  const baseScoped = enriched.filter((r) => {
    if (institutionId && r.institutionId !== institutionId) return false;
    if (q) {
      const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
      if (!q.split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  let publishedToday = 0;
  let published7d = 0;
  let collectedToday = 0;
  let tuimian = 0;
  let camp = 0;
  let unknownDate = 0;
  for (const r of baseScoped) {
    if (r.isPublishedToday) publishedToday += 1;
    if (r.isPublished7d) published7d += 1;
    if (r.isCollectedToday) collectedToday += 1;
    if (TUIMIAN_RE.test(r.title)) tuimian += 1;
    if (CAMP_RE.test(r.title)) camp += 1;
    if (r.isDateUnknown) unknownDate += 1;
  }

  // 按筛选 tab 过滤（先筛选再排序再分页）
  const filtered = baseScoped.filter((r) => {
    if (tab === "publishedToday") return r.isPublishedToday;
    if (tab === "published7d") return r.isPublished7d;
    if (tab === "collectedToday") return r.isCollectedToday;
    if (tab === "tuimian") return TUIMIAN_RE.test(r.title);
    if (tab === "camp") return CAMP_RE.test(r.title);
    if (tab === "unknownDate") return r.isDateUnknown;
    return true;
  });

  const sorted = sortUpdates(filtered, sortMode);
  const start = (page - 1) * limit;
  const pageData = sorted.slice(start, start + limit);

  const payload = {
    data: pageData,
    total: sorted.length,
    totalInDb: enriched.length,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(sorted.length / limit)),
    hasRecent: published7d > 0,
    todayKey,
    sort: sortMode,
    tab,
    counts: {
      all: baseScoped.length,
      publishedToday,
      published7d,
      collectedToday,
      tuimian,
      camp,
      unknownDate,
    },
    meta: {
      live: true,
      scope: `已统计全库 ${enriched.length} 条公开收录公告（北京时间 ${todayKey}）；未收录不代表高校未发布`,
      disclaimer:
        "官网发布日期、本站首次发现与最近检查彼此独立；不补猜缺少年份或模糊日期，不根据历史通知标注正在报名。",
    },
  };
  await cacheSetJson(cacheKey, payload, 120);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
