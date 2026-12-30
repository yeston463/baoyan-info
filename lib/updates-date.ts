import { toBeijingDateKey } from "./domain";

export type UpdateSortMode = "official" | "collected";
export type UpdateFilterTab =
  | "all"
  | "followed"
  | "unread"
  | "publishedToday"
  | "published7d"
  | "collectedToday"
  | "tuimian"
  | "camp"
  | "unknownDate";

const FULL_DATE_RE =
  /^\s*(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:\s*日)?(?:\s|$|T)/;
const GLUED_PREFIX_RE =
  /^\s*([0-3]\d)\s*(20\d{2})[.\-/](0?[1-9]|1[0-2])(?:\s+|$)/;
const LEADING_BULLET_RE = /^[·•▪・\s\-–—]+/;

/**
 * 兼容解析历史存量标题中的粘连日期前缀（如 `182026.09 2027年推荐免试...`）。
 * 绝不删除 `2027年` 等招生年份，返回清理后的标题与校验通过的 YYYY-MM-DD。
 */
export function normalizeGluedAnnouncementTitle(rawTitle: string): {
  title: string;
  extractedDateKey: string | null;
} {
  const input = (rawTitle ?? "").normalize("NFKC").trim();
  const gm = input.match(GLUED_PREFIX_RE);
  if (gm) {
    const day = Number(gm[1]);
    const year = Number(gm[2]);
    const month = Number(gm[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    ) {
      const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const stripped = input
        .slice(gm[0].length)
        .replace(LEADING_BULLET_RE, "")
        .trim();
      if (stripped.length >= 6) {
        return { title: stripped, extractedDateKey: dateKey };
      }
      return { title: input, extractedDateKey: dateKey };
    }
  }
  return {
    title: input.replace(LEADING_BULLET_RE, "").trim() || input,
    extractedDateKey: null,
  };
}

/**
 * 严格解析官网公告原文日期为 YYYY-MM-DD。
 * 规则：
 * - 兼容 2026-09-14 / 2026/09/14 / 2026.09.14 / 2026年9月14日 / ISO 时间戳
 * - 校验真实公历日期（拒绝 2026-02-30、13 月、0 日等）
 * - 缺少年份（如 09-14、9月14日）、缺少日期（2026-09）或有歧义格式（09/10/2026）一律返回 null，绝不补猜
 */
export function parseOfficialDateKey(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.normalize("NFKC").trim();
  if (!clean) return null;
  const m = clean.match(FULL_DATE_RE);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * 将数据库返回的 Date 对象或非标准 JS Date.toString() 文本安全转为 ISO-8601 字符串。
 */
export function normalizeTimestampIso(raw: string | Date | null | undefined): string {
  if (!raw) return "";
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? "" : raw.toISOString();
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return String(raw);
  return new Date(parsed).toISOString();
}

export function diffBeijingCalendarDays(dateKey: string, todayKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    return null;
  }
  const a = Date.parse(`${dateKey}T00:00:00+08:00`);
  const b = Date.parse(`${todayKey}T00:00:00+08:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * 判断官网发布日期是否落在「今天 + 前 6 个自然日」（北京时间共 7 天）。
 * 未来异常日期（diff < 0）不计入过去 7 天。
 */
export function isWithinBeijingLast7Days(
  publishedDateKey: string | null,
  todayKey: string,
): boolean {
  if (!publishedDateKey) return false;
  const diff = diffBeijingCalendarDays(publishedDateKey, todayKey);
  return diff !== null && diff >= 0 && diff <= 6;
}

export function toBeijingDateKeyFromTimestamp(raw: string | Date | null | undefined): string | null {
  const iso = normalizeTimestampIso(raw);
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return toBeijingDateKey(d);
}

export type UpdateDateFlags = {
  publishedDateKey: string | null;
  collectedDateKey: string | null;
  isPublishedToday: boolean;
  isPublished7d: boolean;
  isCollectedToday: boolean;
  isHistorical: boolean;
  isDateUnknown: boolean;
};

export function classifyUpdateDates(
  item: {
    publishedAtRaw?: string | null;
    publishedDateKey?: string | null;
    firstSeenAt: string;
  },
  todayKey: string,
): UpdateDateFlags {
  const publishedDateKey =
    item.publishedDateKey !== undefined
      ? item.publishedDateKey
      : parseOfficialDateKey(item.publishedAtRaw);
  const collectedDateKey = toBeijingDateKeyFromTimestamp(item.firstSeenAt);
  const ageDays = publishedDateKey
    ? diffBeijingCalendarDays(publishedDateKey, todayKey)
    : null;

  return {
    publishedDateKey,
    collectedDateKey,
    isPublishedToday: publishedDateKey === todayKey,
    isPublished7d: isWithinBeijingLast7Days(publishedDateKey, todayKey),
    isCollectedToday: collectedDateKey === todayKey,
    isHistorical: ageDays !== null && ageDays > 30,
    isDateUnknown: publishedDateKey === null,
  };
}

export function sortUpdates<
  T extends {
    id: string;
    publishedDateKey: string | null;
    firstSeenAt: string;
  },
>(items: T[], mode: UpdateSortMode = "official"): T[] {
  const out = [...items];
  out.sort((a, b) => {
    if (mode === "collected") {
      const seenCmp = (b.firstSeenAt || "").localeCompare(a.firstSeenAt || "");
      if (seenCmp !== 0) return seenCmp;
      const ad = a.publishedDateKey ?? "0000-00-00";
      const bd = b.publishedDateKey ?? "0000-00-00";
      if (ad !== bd) return bd.localeCompare(ad);
      return a.id.localeCompare(b.id);
    }
    // 默认按官网发布日期降序，日期未知置后
    if (a.publishedDateKey && !b.publishedDateKey) return -1;
    if (!a.publishedDateKey && b.publishedDateKey) return 1;
    if (a.publishedDateKey && b.publishedDateKey && a.publishedDateKey !== b.publishedDateKey) {
      return b.publishedDateKey.localeCompare(a.publishedDateKey);
    }
    const seenCmp = (b.firstSeenAt || "").localeCompare(a.firstSeenAt || "");
    if (seenCmp !== 0) return seenCmp;
    return a.id.localeCompare(b.id);
  });
  return out;
}
