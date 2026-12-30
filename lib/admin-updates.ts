import type { AttributionLevel } from "./college-attribution";
import {
  matchesParsedDirectoryQuery,
  parseDirectoryQuery,
  type SearchableSchool,
} from "./directory-search";
import { normalizeGluedAnnouncementTitle, parseOfficialDateKey } from "./updates-date";

export type UpdateAnomalyCode =
  | "glued_date"
  | "missing_date"
  | "leading_bullet"
  | "year_conflict";

export type AdminUpdateRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  sourceUrl: string;
  title: string;
  rawTitle: string | null;
  rawPublishedAtText: string | null;
  rawArticleUrl: string | null;
  articleUrl: string;
  correctedTitle: string | null;
  correctedPublishedDate: string | null;
  publishedAtRaw: string | null;
  publishedDate: string | null;
  attributionLevel: AttributionLevel | null;
  attributionUnitId: string | null;
  attributionUnitName: string | null;
  isHidden: boolean;
  hiddenReason: string | null;
  hiddenAt: string | null;
  hiddenBy: string | null;
  manualVerifiedAt: string | null;
  manualVerifiedBy: string | null;
  linkedProgramId: string | null;
  linkedProgramCount?: number;
  pendingProposalCount?: number;
  rowVersion: number;
  firstSeenAt: string;
  lastCheckedAt: string | null;
  updatedAt: string | null;
};

export type AdminUpdateEnriched = AdminUpdateRow & {
  effectiveTitle: string;
  effectivePublishedDate: string | null;
  effectiveYear: string;
  anomalies: UpdateAnomalyCode[];
};

const GLUED_DATE_RE = /^\s*(\d{1,2})\s*(20\d{2})[.\-/年](\d{1,2})/;
const LEADING_BULLET_RE = /^\s*[·•▪・●○◆◇\-—–]/;
const TITLE_YEAR_RE = /(20\d{2})\s*年/;

export function detectUpdateAnomalies(row: {
  title: string;
  rawTitle?: string | null;
  correctedTitle?: string | null;
  correctedPublishedDate?: string | null;
  publishedDate?: string | null;
  publishedAtRaw?: string | null;
}): UpdateAnomalyCode[] {
  const anomalies: UpdateAnomalyCode[] = [];
  const effectiveTitle = (row.correctedTitle ?? row.title).trim();
  const effectiveDate =
    parseOfficialDateKey(row.correctedPublishedDate ?? null) ??
    parseOfficialDateKey(row.publishedDate ?? null) ??
    parseOfficialDateKey(row.publishedAtRaw ?? null) ??
    normalizeGluedAnnouncementTitle(effectiveTitle).extractedDateKey;

  if (!row.correctedTitle && GLUED_DATE_RE.test(row.title)) {
    anomalies.push("glued_date");
  }
  if (!row.correctedTitle && LEADING_BULLET_RE.test(row.title)) {
    anomalies.push("leading_bullet");
  }
  if (!effectiveDate) {
    anomalies.push("missing_date");
  } else {
    const pubYear = Number(effectiveDate.slice(0, 4));
    const titleMatch = effectiveTitle.match(TITLE_YEAR_RE);
    if (titleMatch) {
      const titleYear = Number(titleMatch[1]);
      // 招生年份通常等于发布年或发布年 + 1，差距超过 2 年或早于发布年 1 年视为疑似冲突
      if (titleYear < pubYear - 1 || titleYear > pubYear + 2) {
        anomalies.push("year_conflict");
      }
    }
  }
  return anomalies;
}

export type AdminUpdatesFilterParams = {
  q?: string;
  institutionId?: string;
  year?: string;
  attribution?: "all" | AttributionLevel | "unset";
  verified?: "all" | "verified" | "unverified";
  hidden?: "all" | "visible" | "hidden";
  anomaly?: "all" | "any" | UpdateAnomalyCode;
  sort?: "newest" | "published" | "oldest" | "version";
  page?: number;
  limit?: number;
  searchSchools?: SearchableSchool[];
};

export function queryAdminUpdates(
  rows: AdminUpdateRow[],
  params: AdminUpdatesFilterParams,
) {
  const rawQ = (params.q ?? "").trim();
  const schools: SearchableSchool[] =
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
  const parsedQ = rawQ ? parseDirectoryQuery(rawQ, schools) : null;

  const enriched: AdminUpdateEnriched[] = rows.map((r) => {
    const norm = normalizeGluedAnnouncementTitle(r.title);
    const effectiveTitle = r.correctedTitle?.trim() || norm.title;
    const effectivePublishedDate =
      parseOfficialDateKey(r.correctedPublishedDate ?? null) ??
      parseOfficialDateKey(r.publishedDate ?? null) ??
      parseOfficialDateKey(r.publishedAtRaw ?? null) ??
      norm.extractedDateKey ??
      null;
    const effectiveYear = effectivePublishedDate
      ? effectivePublishedDate.slice(0, 4)
      : "unknown";
    const anomalies = detectUpdateAnomalies(r);
    return {
      ...r,
      effectiveTitle,
      effectivePublishedDate,
      effectiveYear,
      anomalies,
    };
  });

  const stats = {
    total: enriched.length,
    visible: enriched.filter((r) => !r.isHidden).length,
    hidden: enriched.filter((r) => r.isHidden).length,
    verified: enriched.filter((r) => Boolean(r.manualVerifiedAt)).length,
    withAnomaly: enriched.filter((r) => r.anomalies.length > 0).length,
    gluedDate: enriched.filter((r) => r.anomalies.includes("glued_date")).length,
    missingDate: enriched.filter((r) => r.anomalies.includes("missing_date")).length,
    pendingProposals: enriched.reduce((sum, r) => sum + (r.pendingProposalCount ?? 0), 0),
  };

  const instId = (params.institutionId ?? "").trim();
  const year = (params.year ?? "all").trim();
  const attribution = params.attribution ?? "all";
  const verified = params.verified ?? "all";
  const hidden = params.hidden ?? "all";
  const anomaly = params.anomaly ?? "all";

  const filtered = enriched.filter((r) => {
    if (instId && r.institutionId !== instId) return false;
    if (year !== "all" && r.effectiveYear !== year) return false;
    if (attribution === "unset") {
      if (r.attributionLevel !== null) return false;
    } else if (attribution !== "all") {
      if (r.attributionLevel !== attribution) return false;
    }
    if (verified === "verified" && !r.manualVerifiedAt) return false;
    if (verified === "unverified" && r.manualVerifiedAt) return false;
    if (hidden === "visible" && r.isHidden) return false;
    if (hidden === "hidden" && !r.isHidden) return false;
    if (anomaly === "any" && r.anomalies.length === 0) return false;
    if (
      anomaly !== "all" &&
      anomaly !== "any" &&
      !r.anomalies.includes(anomaly)
    ) {
      return false;
    }
    if (parsedQ && parsedQ.normalized) {
      const hay = `${r.institutionId} ${r.schoolName} ${r.attributionUnitName ?? ""} ${r.title} ${r.rawTitle ?? ""} ${r.effectiveTitle}`;
      if (!matchesParsedDirectoryQuery(parsedQ, { institutionId: r.institutionId, haystack: hay })) {
        return false;
      }
    }
    return true;
  });

  const sort = params.sort ?? "newest";
  const sorted = [...filtered].sort((a, b) => {
    if (sort === "published") {
      const da = a.effectivePublishedDate ?? "";
      const db = b.effectivePublishedDate ?? "";
      if (da && db && da !== db) return db.localeCompare(da);
      if (da && !db) return -1;
      if (!da && db) return 1;
      return b.firstSeenAt.localeCompare(a.firstSeenAt);
    }
    if (sort === "oldest") return a.firstSeenAt.localeCompare(b.firstSeenAt);
    if (sort === "version") return b.rowVersion - a.rowVersion;
    return b.firstSeenAt.localeCompare(a.firstSeenAt);
  });

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const start = (page - 1) * limit;
  const pageData = sorted.slice(start, start + limit);

  return {
    data: pageData,
    total: sorted.length,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(sorted.length / limit)),
    stats,
  };
}
