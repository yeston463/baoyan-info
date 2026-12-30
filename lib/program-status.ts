import {
  matchesParsedDirectoryQuery,
  parseDirectoryQuery,
  type SearchableSchool,
} from "./directory-search";

export type ProgramStatusKey =
  | "upcoming"
  | "open"
  | "closing_soon"
  | "closed"
  | "reference"
  | "unknown_time"
  | "needs_verify";

export type ProgramSortMode = "default" | "deadline_asc" | "published_desc" | "school_id";

export type ProgramContentVerification =
  | "verified_content"
  | "link_readable"
  | "pending_link";

export type ProgramStatusInput = {
  applyStartDate?: string | null;
  applyStartTime?: string | null;
  applyEndDate?: string | null;
  applyEndTime?: string | null;
  timezone?: string | null;
  applyWindowText: string;
  sourceStatus?: "verified" | "needs_verify" | "conflict" | null;
  announcementUrl?: string | null;
  contentVerification?: ProgramContentVerification | null;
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
const TIME_HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function dateKeyToUtcDay(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function diffDateKeys(fromKey: string, toKey: string): number {
  return dateKeyToUtcDay(toKey) - dateKeyToUtcDay(fromKey);
}

function parseBeijingNow(nowOrDateKey: string | Date): {
  dateKey: string;
  instantMs: number | null;
} {
  if (nowOrDateKey instanceof Date) {
    const ms = nowOrDateKey.getTime();
    const bj = new Date(ms + 8 * 3600_000);
    return { dateKey: bj.toISOString().slice(0, 10), instantMs: ms };
  }
  const s = nowOrDateKey.trim();
  if (DATE_KEY_RE.test(s)) {
    return { dateKey: s, instantMs: null };
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const bj = new Date(parsed + 8 * 3600_000);
    return { dateKey: bj.toISOString().slice(0, 10), instantMs: parsed };
  }
  return { dateKey: s.slice(0, 10), instantMs: null };
}

function parseBeijingTimeInstant(
  dateKey: string,
  timeHm?: string | null,
  role: "start" | "end" = "end",
): number | null {
  if (!DATE_KEY_RE.test(dateKey)) return null;
  const clean = (timeHm ?? "").trim();
  if (clean === "24:00" && role === "end") {
    return Date.parse(`${dateKey}T00:00:00+08:00`) + 86_400_000;
  }
  if (TIME_HM_RE.test(clean)) {
    return Date.parse(`${dateKey}T${clean}:00+08:00`);
  }
  return null;
}

/**
 * 基于已核验日期与精确时刻（Asia/Shanghai）诚实计算项目状态，绝不虚标「正在报名」：
 * - sourceStatus=needs_verify/conflict -> 待重新核验
 * - 无单一截止日期但有时间范围说明 -> 时间参考（否则时间未明确）
 * - 原文写明具体时刻（如 15:00）则精确按北京时间该时刻判定；只写日期则按北京自然日判定，绝不补 23:59
 * - 只有截止日、缺少开放日期时，若尚未截止仍不得虚标“正在报名”，统一归为“时间参考”
 */
export function computeProgramStatus(
  program: ProgramStatusInput,
  nowOrDateKey: string | Date,
): {
  key: ProgramStatusKey;
  label: string;
  badgeClass: string;
  daysLeft: number | null;
  hint: string | null;
  isHistorical: boolean;
} {
  if (program.sourceStatus === "needs_verify" || program.sourceStatus === "conflict") {
    const meta = PROGRAM_STATUS_META.needs_verify;
    return {
      key: "needs_verify",
      ...meta,
      daysLeft: null,
      hint: program.sourceStatus === "conflict" ? "来源存在冲突，请回官网复核" : "原文待补或待复核",
      isHistorical: false,
    };
  }

  const { dateKey: todayKey, instantMs } = parseBeijingNow(nowOrDateKey);
  const start =
    program.applyStartDate && DATE_KEY_RE.test(program.applyStartDate)
      ? program.applyStartDate
      : null;
  const end =
    program.applyEndDate && DATE_KEY_RE.test(program.applyEndDate)
      ? program.applyEndDate
      : null;

  // 检查是否尚未开放（精确时刻优先，否则按自然日）
  if (start) {
    const startMs = parseBeijingTimeInstant(start, program.applyStartTime, "start");
    const isBeforeStart =
      instantMs !== null && startMs !== null ? instantMs < startMs : todayKey < start;
    if (isBeforeStart) {
      const daysToStart = Math.max(0, diffDateKeys(todayKey, start));
      const meta = PROGRAM_STATUS_META.upcoming;
      return {
        key: "upcoming",
        ...meta,
        daysLeft: daysToStart,
        hint:
          daysToStart === 0 && program.applyStartTime
            ? `今日 ${program.applyStartTime} 开放`
            : `${daysToStart} 天后开放`,
        isHistorical: false,
      };
    }
  }

  if (end) {
    const endMs = parseBeijingTimeInstant(end, program.applyEndTime, "end");
    const daysLeft = diffDateKeys(todayKey, end);
    const isClosedByInstant =
      instantMs !== null && endMs !== null ? instantMs > endMs : daysLeft < 0;

    if (isClosedByInstant) {
      const meta = PROGRAM_STATUS_META.closed;
      return {
        key: "closed",
        ...meta,
        daysLeft: Math.min(daysLeft, 0),
        hint:
          daysLeft === 0 && program.applyEndTime
            ? `已于今日 ${program.applyEndTime} 截止`
            : "往期截止 · 可作下届参考",
        isHistorical: true,
      };
    }

    // 关键语义约束：只有截止日、没有明确开放日期时，不足以确认已开放
    if (!start) {
      const meta = PROGRAM_STATUS_META.reference;
      return {
        key: "reference",
        ...meta,
        daysLeft,
        hint: "仅明确截止日，开放时间未明确，请核对原文",
        isHistorical: false,
      };
    }

    if (daysLeft <= 3) {
      const meta = PROGRAM_STATUS_META.closing_soon;
      return {
        key: "closing_soon",
        ...meta,
        daysLeft,
        hint:
          daysLeft === 0
            ? program.applyEndTime
              ? `今日 ${program.applyEndTime} 截止`
              : "今日截止（具体时刻以原文为准）"
            : `剩余 ${daysLeft} 天`,
        isHistorical: false,
      };
    }
    const meta = PROGRAM_STATUS_META.open;
    return {
      key: "open",
      ...meta,
      daysLeft,
      hint: `距截止 ${daysLeft} 天`,
      isHistorical: false,
    };
  }

  const win = (program.applyWindowText ?? "").trim();
  if (!win || /^(未明确|待公布|待定)$/.test(win)) {
    const meta = PROGRAM_STATUS_META.unknown_time;
    return {
      key: "unknown_time",
      ...meta,
      daysLeft: null,
      hint: "官方未明确统一时间",
      isHistorical: false,
    };
  }

  const meta = PROGRAM_STATUS_META.reference;
  return {
    key: "reference",
    ...meta,
    daysLeft: null,
    hint: "分院系/分批次或往期时间参考",
    isHistorical: true,
  };
}

export function formatDeadlineDisplay(program: {
  applyEndDate?: string | null;
  applyEndTime?: string | null;
  timezone?: string | null;
}): string {
  if (!program.applyEndDate) return "未明确";
  const tzSuffix = program.applyEndTime ? "（北京时间）" : "";
  return program.applyEndTime
    ? `${program.applyEndDate} ${program.applyEndTime}${tzSuffix}`
    : program.applyEndDate;
}

export function getProgramVerificationState(
  program: Pick<ProgramStatusInput, "announcementUrl" | "contentVerification" | "sourceStatus">,
): ProgramContentVerification {
  if (!program.announcementUrl) return "pending_link";
  if (program.contentVerification) return program.contentVerification;
  if (program.sourceStatus === "needs_verify" || program.sourceStatus === "conflict") {
    return "link_readable";
  }
  return "verified_content";
}

export function computeCatalogIntegrityStats(
  programs: ReadonlyArray<
    Pick<ProgramStatusInput, "announcementUrl" | "contentVerification" | "sourceStatus">
  >,
): {
  total: number;
  withLink: number;
  readableContent: number;
  verifiedContent: number;
  pendingLink: number;
} {
  let withLink = 0;
  let readableContent = 0;
  let verifiedContent = 0;
  let pendingLink = 0;
  for (const p of programs) {
    const st = getProgramVerificationState(p);
    if (st === "pending_link") {
      pendingLink += 1;
    } else {
      withLink += 1;
      if (st === "verified_content") {
        readableContent += 1;
        verifiedContent += 1;
      } else {
        readableContent += 1;
      }
    }
  }
  return {
    total: programs.length,
    withLink,
    readableContent,
    verifiedContent,
    pendingLink,
  };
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

function deriveMinimalSearchSchools<T extends ProgramFilterable>(
  programs: readonly T[],
): SearchableSchool[] {
  const seen = new Map<string, SearchableSchool>();
  for (const p of programs) {
    if (!seen.has(p.institutionId)) {
      seen.set(p.institutionId, {
        id: p.institutionId,
        canonicalName: p.schoolName,
        aliases: [],
      });
    }
  }
  return Array.from(seen.values());
}

export function filterPrograms<T extends ProgramFilterable>(
  programs: readonly T[],
  filters: ProgramFilterState,
  nowOrDateKey: string | Date,
  searchSchools?: SearchableSchool[],
): T[] {
  const rawKeyword = (filters.keyword ?? "").trim();
  const parsed = rawKeyword
    ? parseDirectoryQuery(
        rawKeyword,
        searchSchools && searchSchools.length > 0
          ? searchSchools
          : deriveMinimalSearchSchools(programs),
      )
    : null;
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
    if (status !== "all" && computeProgramStatus(p, nowOrDateKey).key !== status) return false;
    if (!parsed || !parsed.normalized) return true;
    const haystack = [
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
    ].join(" ");
    return matchesParsedDirectoryQuery(parsed, {
      institutionId: p.institutionId,
      haystack,
    });
  });
}

export function sortPrograms<T extends ProgramFilterable>(
  programs: readonly T[],
  mode: ProgramSortMode,
  nowOrDateKey: string | Date,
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
      const sa = computeProgramStatus(a, nowOrDateKey);
      const sb = computeProgramStatus(b, nowOrDateKey);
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
