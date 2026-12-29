export type ProgramStatusKey =
  | "upcoming"
  | "open"
  | "closing_soon"
  | "closed"
  | "reference"
  | "unknown_time"
  | "needs_verify";

export type ProgramSortMode = "default" | "deadline_asc" | "published_desc" | "school_id";

export type ProgramStatusInput = {
  applyStartDate?: string | null;
  applyEndDate?: string | null;
  applyWindowText: string;
  sourceStatus?: "verified" | "needs_verify" | null;
};

export type ProgramFilterable = ProgramStatusInput & {
  id: string;
  institutionId: string;
  schoolName: string;
  collegeName: string;
  level: "school" | "college";
  title: string;
  announcementTitle?: string | null;
  programType: string;
  tags: string[];
  majors: string[];
  admissionYear: string;
  province?: string;
  city?: string;
  englishRequirement: string;
  sourceNote: string;
  publishedAt?: string | null;
};

export const PROGRAM_STATUS_META: Record<
  ProgramStatusKey,
  { label: string; badgeClass: string; order: number }
> = {
  closing_soon: { label: "即将截止", badgeClass: "tag-status-warn", order: 1 },
  open: { label: "正在报名", badgeClass: "tag-status-open", order: 2 },
  upcoming: { label: "尚未开始", badgeClass: "tag-accent", order: 3 },
  needs_verify: { label: "待重新核验", badgeClass: "tag-status-warn", order: 4 },
  reference: { label: "时间参考", badgeClass: "tag-status-ref", order: 5 },
  closed: { label: "已经截止", badgeClass: "", order: 6 },
  unknown_time: { label: "时间未明确", badgeClass: "", order: 7 },
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function dateKeyToUtcDay(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function diffDateKeys(fromKey: string, toKey: string): number {
  return dateKeyToUtcDay(toKey) - dateKeyToUtcDay(fromKey);
}

/**
 * 基于已核验日期诚实计算项目状态，绝不伪造“正在报名”：
 * - sourceStatus=needs_verify -> 待重新核验
 * - applyStartDate > todayKey -> 尚未开始
 * - applyEndDate 已明确：
 *     - todayKey > applyEndDate -> 已经截止（往期可作下届参考）
 *     - 0 <= daysLeft <= 3 -> 即将截止
 *     - 其余（且无未到的开始日期）-> 正在报名
 * - 无单一截止日期但有时间范围说明 -> 时间参考
 * - 其余 -> 时间未明确
 */
export function computeProgramStatus(
  program: ProgramStatusInput,
  todayKey: string,
): { key: ProgramStatusKey; label: string; badgeClass: string; daysLeft: number | null; hint: string | null } {
  if (program.sourceStatus === "needs_verify") {
    const meta = PROGRAM_STATUS_META.needs_verify;
    return { key: "needs_verify", ...meta, daysLeft: null, hint: "来源有变动，请回官网复核" };
  }

  const start = program.applyStartDate && DATE_KEY_RE.test(program.applyStartDate)
    ? program.applyStartDate
    : null;
  const end = program.applyEndDate && DATE_KEY_RE.test(program.applyEndDate)
    ? program.applyEndDate
    : null;

  if (start && todayKey < start) {
    const daysToStart = diffDateKeys(todayKey, start);
    const meta = PROGRAM_STATUS_META.upcoming;
    return { key: "upcoming", ...meta, daysLeft: daysToStart, hint: `${daysToStart} 天后开放` };
  }

  if (end) {
    const daysLeft = diffDateKeys(todayKey, end);
    if (daysLeft < 0) {
      const meta = PROGRAM_STATUS_META.closed;
      return { key: "closed", ...meta, daysLeft, hint: "往期截止 · 可作下届参考" };
    }
    if (daysLeft <= 3) {
      const meta = PROGRAM_STATUS_META.closing_soon;
      return {
        key: "closing_soon",
        ...meta,
        daysLeft,
        hint: daysLeft === 0 ? "今日截止" : `剩余 ${daysLeft} 天`,
      };
    }
    const meta = PROGRAM_STATUS_META.open;
    return { key: "open", ...meta, daysLeft, hint: `距截止 ${daysLeft} 天` };
  }

  const win = (program.applyWindowText ?? "").trim();
  if (!win || /^(未明确|待公布|待定)$/.test(win)) {
    const meta = PROGRAM_STATUS_META.unknown_time;
    return { key: "unknown_time", ...meta, daysLeft: null, hint: "官方未明确统一时间" };
  }

  const meta = PROGRAM_STATUS_META.reference;
  return { key: "reference", ...meta, daysLeft: null, hint: "分院系或往期时间参考" };
}

export type ProgramFilterState = {
  keyword?: string;
  admissionYear?: string;
  programType?: string;
  tier?: string;
  level?: string;
  province?: string;
  status?: string;
};

export function filterPrograms<T extends ProgramFilterable>(
  programs: readonly T[],
  filters: ProgramFilterState,
  todayKey: string,
): T[] {
  const tokens = (filters.keyword ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const year = filters.admissionYear ?? "all";
  const pType = filters.programType ?? "all";
  const tier = filters.tier ?? "all";
  const level = filters.level ?? "all";
  const province = filters.province ?? "all";
  const status = filters.status ?? "all";

  return programs.filter((p) => {
    if (year !== "all" && p.admissionYear !== year) return false;
    if (pType !== "all" && p.programType !== pType) return false;
    if (tier !== "all" && !p.tags.includes(tier)) return false;
    if (level !== "all" && p.level !== level) return false;
    if (province !== "all" && (p.province ?? "") !== province) return false;
    if (status !== "all" && computeProgramStatus(p, todayKey).key !== status) return false;
    if (tokens.length === 0) return true;
    const hay = [
      p.institutionId,
      p.schoolName,
      p.collegeName,
      p.province ?? "",
      p.city ?? "",
      p.title,
      p.announcementTitle ?? "",
      p.programType,
      p.majors.join(" "),
      p.englishRequirement,
      p.sourceNote,
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

export function sortPrograms<T extends ProgramFilterable>(
  programs: readonly T[],
  mode: ProgramSortMode,
  todayKey: string,
): T[] {
  const copy = [...programs];
  if (mode === "school_id") {
    return copy.sort((a, b) => a.institutionId.localeCompare(b.institutionId));
  }
  if (mode === "published_desc") {
    return copy.sort((a, b) => {
      const pa = a.publishedAt ?? "";
      const pb = b.publishedAt ?? "";
      if (pa && pb) return pb.localeCompare(pa);
      if (pa) return -1;
      if (pb) return 1;
      return a.institutionId.localeCompare(b.institutionId);
    });
  }
  if (mode === "deadline_asc") {
    return copy.sort((a, b) => {
      const sa = computeProgramStatus(a, todayKey);
      const sb = computeProgramStatus(b, todayKey);
      const oa = PROGRAM_STATUS_META[sa.key].order;
      const ob = PROGRAM_STATUS_META[sb.key].order;
      if (oa !== ob) return oa - ob;
      const da = a.applyEndDate ?? "9999-99-99";
      const db = b.applyEndDate ?? "9999-99-99";
      if (da !== db) return da.localeCompare(db);
      return a.institutionId.localeCompare(b.institutionId);
    });
  }
  return copy;
}
