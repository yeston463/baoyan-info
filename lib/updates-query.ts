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
  lastCheckedAt?: string | null;
  // Batch 23A-1/23A-2 增量字段（全部可选，兼容旧库与旧测试数据）
  rawTitle?: string | null;
  rawPublishedAtText?: string | null;
  rawArticleUrl?: string | null;
  correctedTitle?: string | null;
  correctedPublishedDate?: string | null;
  publishedDate?: string | null;
  attributionLevel?: AttributionLevel | null;
  attributionUnitId?: string | null;
  attributionUnitName?: string | null;
  isHidden?: boolean;
  manualVerifiedAt?: string | null;
  manualVerifiedBy?: string | null;
  linkedProgramId?: string | null;
  rowVersion?: number;
};

export type EnrichedUpdateRecord = UpdateRecordInput & {
  /** 原始采集标题（历史未保存时为 null/undefined 或原始 title），保留供审计溯源 */
  rawTitle?: string | null;
  publishedDateKey: string | null;
  collectedDateKey: string | null;
  lastCheckedAt: string;
  /** 统一对外显式字段（Batch 23A-2），未知保持 null */
  published_date: string | null;
  first_seen_at: string;
  last_checked_at: string | null;
  manual_verified_at: string | null;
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
  followTargets?: string[];
  includeSchoolLevel?: boolean;
  collegeLookup?: CollegeLookupMap;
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
  // 归属不明不得自动当作校级推送给学院精准关注
  if (r.attributionLevel === "unknown") {
    return false;
  }

  const uidSet = parsed.unitIdsBySchool.get(r.institutionId);
  if (r.collegeUnitId && uidSet?.has(r.collegeUnitId)) return true;

  const nameSet = parsed.unitNamesBySchool.get(r.institutionId);
  if (r.collegeName && nameSet?.has(r.collegeName)) return true;

  return false;
}

/**
 * 全库服务端筛选、排序、学院级归属与分页（解决 200 条截断问题）。
 * - 强制先排除 isHidden=true，确保隐藏公告不进入任何公开列表、计数、统计、未读或缓存。
 * - 日期优先级：人工校正值 -> 结构化 publishedDate -> 兼容解析结果；未知保持 null。
 * - 归属优先级：人工/显式标注（含 unknown，绝不强转校级） -> 独立域名 -> 唯一学院全称 -> school_default。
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

  // 先彻底排除隐藏公告，防止计数/学校数/latestSeenAt 泄露
  const visibleRows = rows.filter((r) => r.isHidden !== true);

  const rawQ = (params.q ?? "").trim();
  const effectiveSearchSchools: SearchableSchool[] =
    params.searchSchools && params.searchSchools.length > 0
      ? params.searchSchools
      : Array.from(
          new Map(
            visibleRows.map((r) => [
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

  const enriched: EnrichedUpdateRecord[] = visibleRows.map((r) => {
    monitoredSchools.add(r.institutionId);
    if (!latestSeenAt || r.firstSeenAt > latestSeenAt) latestSeenAt = r.firstSeenAt;

    const normTitle = normalizeGluedAnnouncementTitle(r.title);
    const effectiveTitle = r.correctedTitle?.trim() || normTitle.title;

    // 严格日期优先级：1) 人工校正值  2) 有效结构化日期  3) 兼容解析结果
    const manualDate = parseOfficialDateKey(r.correctedPublishedDate ?? null);
    const structuredDate = parseOfficialDateKey(r.publishedDate ?? null);
    const fallbackDate =
      parseOfficialDateKey(r.publishedAtRaw) ?? normTitle.extractedDateKey ?? null;
    const resolvedPubDate = manualDate ?? structuredDate ?? fallbackDate ?? null;
    const effectiveRawDate = manualDate ?? r.publishedAtRaw ?? normTitle.extractedDateKey ?? null;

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

    // 归属优先级：显式人工标注（保留 unknown / institute） -> 自动可靠识别
    let attributionLevel: AttributionLevel;
    let attributionMethod: AttributionMethod;
    let collegeUnitId: string | null = null;
    let collegeName: string | null = null;

    if (
      r.attributionLevel === "unknown" ||
      r.attributionLevel === "school" ||
      r.attributionLevel === "college" ||
      r.attributionLevel === "institute"
    ) {
      attributionLevel = r.attributionLevel;
      attributionMethod =
        r.attributionLevel === "unknown" ? "unknown_explicit" : "manual_override";
      if (r.attributionLevel === "college" || r.attributionLevel === "institute") {
        collegeUnitId = r.attributionUnitId ?? null;
        collegeName = r.attributionUnitName ?? null;
      }
    } else {
      const attr = attributeUpdateToCollege(
        { ...r, title: effectiveTitle },
        collegeLookup,
      );
      attributionLevel = attr.attributionLevel;
      attributionMethod = attr.attributionMethod;
      collegeUnitId = attr.collegeUnitId;
      collegeName = attr.collegeName;
    }

    if (attributionLevel === "college" || attributionLevel === "institute") {
      collegeAttributedCount += 1;
    }

    const lastCheckedIso = r.lastCheckedAt ?? r.firstSeenAt ?? null;
    const manualVerifiedIso = r.manualVerifiedAt ?? null;

    return {
      ...r,
      rawTitle: r.rawTitle !== undefined ? r.rawTitle : r.title,
      title: effectiveTitle,
      publishedAtRaw: effectiveRawDate,
      publishedDateKey: flags.publishedDateKey,
      collectedDateKey: flags.collectedDateKey,
      lastCheckedAt: lastCheckedIso ?? r.firstSeenAt,
      published_date: flags.publishedDateKey,
      first_seen_at: r.firstSeenAt,
      last_checked_at: lastCheckedIso,
      manual_verified_at: manualVerifiedIso,
      noticeYear,
      isPublishedToday: flags.isPublishedToday,
      isPublished7d: flags.isPublished7d,
      isCollectedToday: flags.isCollectedToday,
      isHistorical: flags.isHistorical,
      isDateUnknown: flags.isDateUnknown,
      collegeUnitId,
      collegeName,
      attributionLevel,
      attributionMethod,
    };
  });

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