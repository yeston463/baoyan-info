import {
  attributeUpdateToCollege,
  type AttributionLevel,
  type AttributionMethod,
  type CollegeLookupMap,
} from "./college-attribution";
import {
  matchesParsedDirectoryQuery,
  parseDirectoryQuery,
  resolveAmbiguousMatches,
  type SearchableSchool,
} from "./directory-search";
import {
  classifyUpdateDates,
  normalizeGluedAnnouncementTitle,
  parseOfficialDateKey,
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
  /** 原始采集标题（未清理前），保留供审计溯源 */
  rawTitle?: string;
  publishedDateKey: string | null;
  collectedDateKey: string | null;
  lastCheckedAt: string;
  noticeYear: string;
  isPublishedToday: boolean;
  isPublished7d: boolean;
  isCollectedToday: boolean;
  isHistorical: boolean;
  isDateUnknown: boolean;
  collegeUnitId: string | null;
  collegeName: string | null;
  attributionLevel: AttributionLevel;
  attributionMethod: AttributionMethod;
};

export type UpdatesQueryParams = {
  todayKey: string;
  institutionId?: string;
  institutionIds?: string[];
  /**
   * 精准关注目标列表（学校级或学院级）：
   * - `"062:*"` 关注整所大学（匹配该校全部公告）
   * - `"062:u:<unitId>"` 关注指定学院 unitId
   * - `"062:n:<collegeName>"` 关注指定学院名称
   */
  followTargets?: string[];
  /** 当按学院级 followTargets 筛选时，是否同时保留所属学校的校级通用公告（默认 true） */
  includeSchoolLevel?: boolean;
  /** 可选：静态学院归属词典（未传时所有公告诚实标记为 school_default） */
  collegeLookup?: CollegeLookupMap;
  /** 可选：全量院校别名词典（供全站统一搜索、中文连写与歧义提示使用） */
  searchSchools?: SearchableSchool[];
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

type ParsedFollowTargets = {
  wholeSchools: Set<string>;
  unitIdsBySchool: Map<string, Set<string>>;
  unitNamesBySchool: Map<string, Set<string>>;
  anySchools: Set<string>;
};

export function parseFollowTargets(targets: string[]): ParsedFollowTargets {
  const wholeSchools = new Set<string>();
  const unitIdsBySchool = new Map<string, Set<string>>();
  const unitNamesBySchool = new Map<string, Set<string>>();
  const anySchools = new Set<string>();

  for (const raw of targets) {
    const s = raw.trim();
    const m = s.match(/^(\d{3}):(\*|u:.+|n:.+)$/);
    if (!m) continue;
    const iid = m[1];
    const spec = m[2];
    anySchools.add(iid);
    if (spec === "*") {
      wholeSchools.add(iid);
    } else if (spec.startsWith("u:")) {
      const uid = spec.slice(2).trim();
      if (!uid) continue;
      if (!unitIdsBySchool.has(iid)) unitIdsBySchool.set(iid, new Set());
      unitIdsBySchool.get(iid)!.add(uid);
    } else if (spec.startsWith("n:")) {
      const uname = spec.slice(2).trim();
      if (!uname) continue;
      if (!unitNamesBySchool.has(iid)) unitNamesBySchool.set(iid, new Set());
      unitNamesBySchool.get(iid)!.add(uname);
    }
  }
  return { wholeSchools, unitIdsBySchool, unitNamesBySchool, anySchools };
}

function matchesFollowTargets(
  r: EnrichedUpdateRecord,
  parsed: ParsedFollowTargets,
  includeSchoolLevel: boolean,
): boolean {
  if (!parsed.anySchools.has(r.institutionId)) return false;
  if (parsed.wholeSchools.has(r.institutionId)) return true;

  if (r.attributionLevel === "school") {
    return includeSchoolLevel;
  }

  const uidSet = parsed.unitIdsBySchool.get(r.institutionId);
  if (r.collegeUnitId && uidSet?.has(r.collegeUnitId)) return true;

  const nameSet = parsed.unitNamesBySchool.get(r.institutionId);
  if (r.collegeName && nameSet?.has(r.collegeName)) return true;

  return false;
}

/**
 * 全库服务端筛选、排序、学院级归属与分页（解决 200 条截断问题）。
 * 支持整校 / 指定学院精准关注，无法可靠判断学院时诚实保持 school_default。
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
  const parsedTargets =
    params.followTargets && params.followTargets.length > 0
      ? parseFollowTargets(params.followTargets)
      : null;
  const includeSchoolLevel = params.includeSchoolLevel !== false;
  const collegeLookup = params.collegeLookup ?? {};

  const rawQ = (params.q ?? "").trim();
  const effectiveSearchSchools: SearchableSchool[] =
    params.searchSchools && params.searchSchools.length > 0
      ? params.searchSchools
      : Array.from(
          new Map(
            rows.map((r) => [
              r.institutionId,
              { id: r.institutionId, canonicalName: r.schoolName, aliases: [] },
            ]),
          ).values(),
        );
  const parsedQuery = rawQ ? parseDirectoryQuery(rawQ, effectiveSearchSchools) : null;
  const ambiguousMatches = parsedQuery
    ? resolveAmbiguousMatches(parsedQuery, effectiveSearchSchools)
    : [];
  const tab = params.tab ?? "all";
  const typeFilter = params.type ?? "all";
  const yearFilter = (params.year ?? "all").trim();
  const sortMode: UpdateSortMode = params.sort === "collected" ? "collected" : "official";
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 30));

  let latestSeenAt: string | null = null;
  let collegeAttributedCount = 0;
  const monitoredSchools = new Set<string>();
  const yearSet = new Set<string>();

  const enriched: EnrichedUpdateRecord[] = rows.map((r) => {
    monitoredSchools.add(r.institutionId);
    if (!latestSeenAt || r.firstSeenAt > latestSeenAt) latestSeenAt = r.firstSeenAt;
    const normTitle = normalizeGluedAnnouncementTitle(r.title);
    const effectiveRawDate =
      r.publishedAtRaw ?? normTitle.extractedDateKey ?? null;
    const resolvedPubDate =
      parseOfficialDateKey(r.publishedAtRaw) ?? normTitle.extractedDateKey ?? null;
    const flags = classifyUpdateDates(
      {
        publishedAtRaw: effectiveRawDate,
        publishedDateKey: resolvedPubDate,
        firstSeenAt: r.firstSeenAt,
      },
      todayKey,
    );
    const noticeYear = extractUpdateYear(flags.publishedDateKey, effectiveRawDate);
    if (noticeYear !== "unknown") yearSet.add(noticeYear);
    const attr = attributeUpdateToCollege(
      { ...r, title: normTitle.title },
      collegeLookup,
    );
    if (attr.attributionLevel === "college") collegeAttributedCount += 1;
    return {
      ...r,
      rawTitle: r.title,
      title: normTitle.title,
      publishedAtRaw: effectiveRawDate,
      publishedDateKey: flags.publishedDateKey,
      collectedDateKey: flags.collectedDateKey,
      lastCheckedAt: r.lastCheckedAt ?? r.firstSeenAt,
      noticeYear,
      isPublishedToday: flags.isPublishedToday,
      isPublished7d: flags.isPublished7d,
      isCollectedToday: flags.isCollectedToday,
      isHistorical: flags.isHistorical,
      isDateUnknown: flags.isDateUnknown,
      collegeUnitId: attr.collegeUnitId,
      collegeName: attr.collegeName,
      attributionLevel: attr.attributionLevel,
      attributionMethod: attr.attributionMethod,
    };
  });

  // 按学校/学院范围 + 关键词 + 类型 + 年份筛选出统计基线
  const baseScoped = enriched.filter((r) => {
    if (institutionId && r.institutionId !== institutionId) return false;
    if (parsedTargets) {
      if (!matchesFollowTargets(r, parsedTargets, includeSchoolLevel)) return false;
    } else if (instIdSet && !instIdSet.has(r.institutionId)) {
      return false;
    }
    if (typeFilter === "tuimian" && !TUIMIAN_RE.test(r.title)) return false;
    if (typeFilter === "camp" && !CAMP_RE.test(r.title)) return false;
    if (yearFilter !== "all" && r.noticeYear !== yearFilter) return false;
    if (parsedQuery && parsedQuery.normalized) {
      const haystack = `${r.institutionId} ${r.schoolName} ${r.collegeName ?? ""} ${r.title}`;
      if (
        !matchesParsedDirectoryQuery(parsedQuery, {
          institutionId: r.institutionId,
          haystack,
        })
      ) {
        return false;
      }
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
    collegeAttributedCount,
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
    ambiguousMatches,
    remainderTokens: parsedQuery?.remainderTokens ?? [],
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
