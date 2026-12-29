import {
  classifyUpdateDates,
  sortUpdates,
  type UpdateFilterTab,
  type UpdateSortMode,
} from "./updates-date";

export const CONFIGURED_MONITOR_SCHOOL_COUNT = 100;

export const TUIMIAN_RE = /推免|推荐免试|接收.*免试|预推免/;
export const CAMP_RE = /夏令营|暑期学校|暑期研学|开放日/;

export type UpdateRecordInput = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe211: boolean;
  moe985: boolean;
  doubleFirstClass: boolean;
  sourceUrl: string;
  title: string;
  articleUrl: string;
  publishedAtRaw: string | null;
  firstSeenAt: string;
  lastCheckedAt?: string;
};

export type EnrichedUpdateRecord = UpdateRecordInput & {
  publishedDateKey: string | null;
  collectedDateKey: string | null;
  lastCheckedAt: string;
  noticeYear: string;
  isPublishedToday: boolean;
  isPublished7d: boolean;
  isCollectedToday: boolean;
  isHistorical: boolean;
  isDateUnknown: boolean;
};

export type UpdatesQueryParams = {
  todayKey: string;
  institutionId?: string;
  institutionIds?: string[];
  q?: string;
  tab?: UpdateFilterTab;
  type?: "all" | "tuimian" | "camp";
  year?: string;
  sort?: UpdateSortMode;
  page?: number;
  limit?: number;
};

export function extractUpdateYear(publishedDateKey: string | null, raw: string | null): string {
  if (publishedDateKey && /^\d{4}-/.test(publishedDateKey)) {
    return publishedDateKey.slice(0, 4);
  }
  const m = (raw ?? "").match(/(20\d{2})/);
  return m ? m[1] : "unknown";
}

/**
 * 全库服务端筛选、排序与分页（解决 200 条截断问题）。
 * 支持关键词、单校/多校（我的关注）、类型、年份与时间维度组合筛选，
 * 同时分离全库总量 `totalInDb` 与当前筛选总量 `total`。
 */
export function queryUpdatesCollection(
  rows: UpdateRecordInput[],
  params: UpdatesQueryParams,
) {
  const todayKey = params.todayKey;
  const institutionId = (params.institutionId ?? "").trim();
  const instIdSet =
    params.institutionIds && params.institutionIds.length > 0
      ? new Set(params.institutionIds.map((x) => x.trim()).filter(Boolean))
      : null;
  const qTokens = (params.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tab = params.tab ?? "all";
  const typeFilter = params.type ?? "all";
  const yearFilter = (params.year ?? "all").trim();
  const sortMode: UpdateSortMode = params.sort === "collected" ? "collected" : "official";
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 30));

  let latestSeenAt: string | null = null;
  const monitoredSchools = new Set<string>();
  const yearSet = new Set<string>();

  const enriched: EnrichedUpdateRecord[] = rows.map((r) => {
    monitoredSchools.add(r.institutionId);
    if (!latestSeenAt || r.firstSeenAt > latestSeenAt) latestSeenAt = r.firstSeenAt;
    const flags = classifyUpdateDates(
      { publishedAtRaw: r.publishedAtRaw, firstSeenAt: r.firstSeenAt },
      todayKey,
    );
    const noticeYear = extractUpdateYear(flags.publishedDateKey, r.publishedAtRaw);
    if (noticeYear !== "unknown") yearSet.add(noticeYear);
    return {
      ...r,
      publishedDateKey: flags.publishedDateKey,
      collectedDateKey: flags.collectedDateKey,
      lastCheckedAt: r.lastCheckedAt ?? r.firstSeenAt,
      noticeYear,
      isPublishedToday: flags.isPublishedToday,
      isPublished7d: flags.isPublished7d,
      isCollectedToday: flags.isCollectedToday,
      isHistorical: flags.isHistorical,
      isDateUnknown: flags.isDateUnknown,
    };
  });

  // 按学校范围 + 关键词 + 类型 + 年份筛选出统计基线
  const baseScoped = enriched.filter((r) => {
    if (institutionId && r.institutionId !== institutionId) return false;
    if (instIdSet && !instIdSet.has(r.institutionId)) return false;
    if (typeFilter === "tuimian" && !TUIMIAN_RE.test(r.title)) return false;
    if (typeFilter === "camp" && !CAMP_RE.test(r.title)) return false;
    if (yearFilter !== "all" && r.noticeYear !== yearFilter) return false;
    if (qTokens.length > 0) {
      const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
      if (!qTokens.every((t) => hay.includes(t))) return false;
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

  return {
    data: pageData,
    total: sorted.length,
    totalInDb: enriched.length,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(sorted.length / limit)),
    hasMore: start + pageData.length < sorted.length,
    hasRecent: published7d > 0,
    todayKey,
    sort: sortMode,
    tab,
    availableYears: Array.from(yearSet).sort((a, b) => b.localeCompare(a)),
    monitoredSchoolsInDb: monitoredSchools.size,
    configuredTargetCount: CONFIGURED_MONITOR_SCHOOL_COUNT,
    latestSeenAt,
    counts: {
      all: baseScoped.length,
      publishedToday,
      published7d,
      collectedToday,
      tuimian,
      camp,
      unknownDate,
    },
  };
}
