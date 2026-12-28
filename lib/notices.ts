import {
  computeBatchOfficialStatus,
  getBatchCutoffMs,
  isEndedStatus,
  parseBeijingTimestamp,
  pickPrimaryBatch,
  statusSortRank,
} from "./domain";
import type { Notice, NoticeBatch, NoticeQuery, OfficialStatus } from "./types";

export const DEMO_DATA_VERSION = 0;

/**
 * 正式已核验保研通知集合。
 * 虚构演示样例已全部移除：真实官网试跑候选通过 /api/shadow-candidates 实时读取，
 * 仅在完成人工核验后才发布为正式通知。
 */
export const notices: Notice[] = [];

export function filterNotices(query: NoticeQuery = {}, now: Date = new Date()): Notice[] {
  const keywords = (query.keyword ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const tab = query.tab ?? "all";
  const sort = query.sort ?? "default";
  const includeEnded = Boolean(query.includeEnded);
  const recentCutoff = now.getTime() - 72 * 60 * 60 * 1000;

  const filtered = notices.filter((notice) => {
    if (tab === "reference") {
      if (!notice.isReferenceOnly) return false;
    } else if (notice.isReferenceOnly) {
      return false;
    }

    const primary = pickPrimaryBatch(notice, now);
    const allBatchStatuses = notice.batches.map((b) => computeBatchOfficialStatus(b, now));
    const allEnded = allBatchStatuses.every((s) => isEndedStatus(s));

    if (tab !== "reference" && !includeEnded && allEnded) return false;
    if (tab === "open" && !allBatchStatuses.some((s) => s === "报名中" || s === "开始时间未说明")) {
      return false;
    }
    if (tab === "recent" && parseBeijingTimestamp(notice.firstSeenAt) < recentCutoff) {
      return false;
    }
    if (query.phases?.length && !query.phases.includes(notice.phase)) return false;
    if (query.statuses?.length) {
      const hit = allBatchStatuses.some((s) => query.statuses!.includes(s));
      if (!hit && !query.statuses.includes(primary.status)) return false;
    }
    if (query.tier && query.tier !== "全部") {
      if (query.tier === "985" && notice.tier !== "985") return false;
      if (query.tier === "211" && notice.tier !== "211" && notice.tier !== "985") return false;
      if (query.tier === "仅211非985" && notice.tier !== "211") return false;
      if (query.tier === "双一流" && notice.tier !== "双一流") return false;
    }
    if (query.cities?.length && !query.cities.includes(notice.city)) return false;
    if (query.cultivation?.length) {
      const hit = notice.batches.some((b) =>
        b.cultivationTypes.some((c) => query.cultivation!.includes(c)),
      );
      if (!hit) return false;
    }
    if (
      query.announcementYear &&
      query.announcementYear !== "全部" &&
      notice.announcementYear !== query.announcementYear
    ) {
      return false;
    }
    if (
      query.admissionYear &&
      query.admissionYear !== "全部" &&
      (!notice.admissionYear || notice.admissionYear !== query.admissionYear)
    ) {
      return false;
    }
    if (keywords.length > 0) {
      const searchable = [
        notice.title,
        notice.school,
        ...(notice.schoolAliases ?? []),
        notice.campus,
        notice.unit,
        notice.city,
        notice.province,
        notice.category,
        ...notice.majors,
        ...(notice.majorCodes ?? []),
        ...notice.batches.map((b) => b.label),
      ]
        .join(" ")
        .toLowerCase();
      if (!keywords.every((kw) => searchable.includes(kw))) return false;
    }
    return true;
  });

  return filtered.sort((left, right) => {
    if (sort === "latest") {
      return (
        parseBeijingTimestamp(right.postedAt) - parseBeijingTimestamp(left.postedAt) ||
        left.id.localeCompare(right.id)
      );
    }
    const leftPrimary = pickPrimaryBatch(left, now);
    const rightPrimary = pickPrimaryBatch(right, now);
    if (sort === "deadline") {
      const lc = getBatchCutoffMs(leftPrimary.batch);
      const rc = getBatchCutoffMs(rightPrimary.batch);
      if (lc === null && rc === null) return left.id.localeCompare(right.id);
      if (lc === null) return 1;
      if (rc === null) return -1;
      return lc - rc || left.id.localeCompare(right.id);
    }
    const rankDiff = statusSortRank(leftPrimary.status) - statusSortRank(rightPrimary.status);
    if (rankDiff !== 0) return rankDiff;
    const lc = getBatchCutoffMs(leftPrimary.batch) ?? Number.MAX_SAFE_INTEGER;
    const rc = getBatchCutoffMs(rightPrimary.batch) ?? Number.MAX_SAFE_INTEGER;
    if (lc !== rc) return lc - rc;
    return (
      parseBeijingTimestamp(right.postedAt) - parseBeijingTimestamp(left.postedAt) ||
      left.id.localeCompare(right.id)
    );
  });
}

export function getNotice(id: string): Notice | undefined {
  return notices.find((notice) => notice.id === id);
}

export function getNoticeAndBatch(noticeId: string, batchId: string) {
  const notice = getNotice(noticeId);
  if (!notice) return undefined;
  const batch = notice.batches.find((item) => item.id === batchId) ?? notice.batches[0];
  return { notice, batch };
}

export function getAllCityOptions(): string[] {
  return [];
}

export function getAllAnnouncementYears(): string[] {
  return [];
}

export function getAllAdmissionYears(): string[] {
  return [];
}

export function getNextUrgentDeadline(now: Date = new Date()): {
  notice: Notice;
  batch: NoticeBatch;
  status: OfficialStatus;
  cutoffMs: number | null;
} | null {
  void now;
  return null;
}
