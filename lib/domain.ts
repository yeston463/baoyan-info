import type {
  Notice,
  NoticeBatch,
  NotificationPreference,
  OfficialStatus,
  UserProgress,
} from "./types";

/**
 * 可控演示基准时钟（北京时间 2027-06-07 10:00）。
 * 真实后端接入后由服务端 API 返回当前北京时间。
 */
export const DEMO_NOW_ISO = "2027-06-07T10:00:00+08:00";
export const DEMO_NOW = new Date(DEMO_NOW_ISO);

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export function parseBeijingTimestamp(value: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00+08:00`).getTime();
  }
  return new Date(value).getTime();
}

/**
 * 将时间戳转为北京时间（UTC+8）的 YYYY-MM-DD 字符串。
 */
export function toBeijingDateKey(input: Date | number | string): string {
  const ms =
    input instanceof Date
      ? input.getTime()
      : typeof input === "number"
        ? input
        : parseBeijingTimestamp(input);
  const shifted = new Date(ms + BEIJING_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getBeijingDateParts(input: Date | number | string) {
  const ms =
    input instanceof Date
      ? input.getTime()
      : typeof input === "number"
        ? input
        : parseBeijingTimestamp(input);
  const shifted = new Date(ms + BEIJING_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(), // 0 = Sun, 1 = Mon ... 6 = Sat
  };
}

export function makeBeijingTimestamp(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): number {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return new Date(`${y}-${m}-${d}T${hh}:${mm}:00+08:00`).getTime();
}

export function diffBeijingCalendarDays(from: Date | number | string, toDateKey: string): number {
  const fromKey = toBeijingDateKey(from);
  const [fy, fm, fd] = fromKey.split("-").map(Number);
  const [ty, tm, td] = toDateKey.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / DAY_MS);
}

/**
 * 批次截止失效时刻：
 * - datetime: 达到该精确时刻即截止
 * - date / rolling_until(仅日期): 当日仍有效，次日 00:00（北京时间）起截止
 */
export function getBatchCutoffMs(batch: NoticeBatch): number | null {
  if (!batch.endAt) return null;
  if (batch.datePrecision === "datetime") {
    return parseBeijingTimestamp(batch.endAt);
  }
  if (batch.datePrecision === "date" || batch.datePrecision === "rolling_until") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(batch.endAt)) {
      return parseBeijingTimestamp(batch.endAt) + DAY_MS;
    }
    return parseBeijingTimestamp(batch.endAt);
  }
  return null;
}

/**
 * 按 docs/product.md 第 5 节优先级计算官方报名状态：
 * 已确认撤销 / 已满 → 关键时间争议 → 已截止 → 未来开始 → 招满即止 → 其余情况
 */
export function computeBatchOfficialStatus(
  batch: NoticeBatch,
  now: Date = DEMO_NOW,
): OfficialStatus {
  if (batch.cancelled) return "已撤销";
  if (batch.filled) return "已满";
  if (batch.pausedReview || batch.datePrecision === "unknown") return "时间待核实";

  const nowMs = now.getTime();
  const cutoffMs = getBatchCutoffMs(batch);

  if (cutoffMs !== null && nowMs >= cutoffMs) {
    return "已截止";
  }

  if (batch.startAt) {
    const startMs = parseBeijingTimestamp(batch.startAt);
    if (nowMs < startMs) return "未开始";
  }

  if (batch.datePrecision === "rolling" || batch.datePrecision === "rolling_until") {
    return "招满即止";
  }

  if (!batch.startExplicit && !batch.startAt) {
    return "开始时间未说明";
  }

  return "报名中";
}

export function isEndedStatus(status: OfficialStatus): boolean {
  return status === "已截止" || status === "已撤销" || status === "已满";
}

export function formatDeadlineShort(batch: NoticeBatch, now: Date = DEMO_NOW): string {
  if (batch.cancelled) return "已撤销";
  if (batch.filled) return "名额已满";
  if (batch.pausedReview || batch.datePrecision === "unknown") return "截止时间待核实";
  if (batch.datePrecision === "rolling") return "招满即止";

  if (!batch.endAt) return "原文未说明";
  const parts = getBeijingDateParts(batch.endAt);
  const dateText = `${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const timeText = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;

  if (batch.datePrecision === "rolling_until") {
    const suffix = /^\d{4}-\d{2}-\d{2}$/.test(batch.endAt) ? dateText : `${dateText} ${timeText}`;
    return `招满即止（至 ${suffix}）`;
  }

  if (batch.datePrecision === "date") {
    const status = computeBatchOfficialStatus(batch, now);
    const diff = diffBeijingCalendarDays(now, toBeijingDateKey(batch.endAt));
    if (status !== "已截止" && diff === 0) return "今日截止";
    return dateText;
  }

  return `${dateText} ${timeText}`;
}

export function formatDeadlineHint(batch: NoticeBatch, now: Date = DEMO_NOW): string {
  const status = computeBatchOfficialStatus(batch, now);
  if (status === "已撤销") return "项目已撤销，保留原文供核查";
  if (status === "已满") return "官方明确名额已满";
  if (status === "时间待核实") return batch.uncertaintyReason ?? "待人工复核，暂不排期提醒";
  if (status === "已截止") return "已过网上报名截止";
  if (batch.datePrecision === "rolling") return "无固定日期，请确认余量";

  if (!batch.endAt) return "请以官方原文为准";

  const endDateKey = toBeijingDateKey(batch.endAt);
  const dayDiff = diffBeijingCalendarDays(now, endDateKey);

  if (batch.datePrecision === "rolling_until") {
    if (dayDiff === 0) return "今日最晚截止，可能提前额满";
    return `最晚 ${dayDiff} 天后，可能提前额满`;
  }

  if (batch.datePrecision === "date") {
    if (dayDiff === 0) return "今日截止，时刻未注明";
    if (dayDiff === 1) return "明日截止，时刻未注明";
    return `${dayDiff} 天后，时刻未注明`;
  }

  const remainingMs = parseBeijingTimestamp(batch.endAt) - now.getTime();
  if (dayDiff === 0) {
    const hours = Math.max(1, Math.ceil(remainingMs / 3_600_000));
    return `今日截止（约 ${hours} 小时）`;
  }
  if (dayDiff === 1) return "明日截止";
  return `${dayDiff} 天后`;
}

export function isBatchUrgent(batch: NoticeBatch, now: Date = DEMO_NOW): boolean {
  const status = computeBatchOfficialStatus(batch, now);
  if (isEndedStatus(status) || status === "时间待核实") return false;
  if (!batch.endAt || batch.datePrecision === "rolling") return false;
  const diff = diffBeijingCalendarDays(now, toBeijingDateKey(batch.endAt));
  return diff >= 0 && diff <= 2;
}

export function statusSortRank(status: OfficialStatus): number {
  switch (status) {
    case "报名中":
      return 0;
    case "开始时间未说明":
      return 1;
    case "未开始":
      return 2;
    case "时间待核实":
      return 3;
    case "招满即止":
      return 4;
    case "已截止":
      return 5;
    case "已满":
      return 6;
    case "已撤销":
      return 7;
  }
}

export function statusVisualTone(
  status: OfficialStatus,
): "open" | "upcoming" | "rolling" | "warn" | "ended" {
  switch (status) {
    case "报名中":
    case "开始时间未说明":
      return "open";
    case "未开始":
      return "upcoming";
    case "招满即止":
      return "rolling";
    case "时间待核实":
      return "warn";
    case "已截止":
    case "已满":
    case "已撤销":
      return "ended";
  }
}

export type PrimaryBatchSummary = {
  batch: NoticeBatch;
  status: OfficialStatus;
};

/**
 * 为列表卡片选择最有代表性的展示批次：优先选未结束且最近截止的批次。
 */
export function pickPrimaryBatch(notice: Notice, now: Date = DEMO_NOW): PrimaryBatchSummary {
  const enriched = notice.batches.map((batch) => ({
    batch,
    status: computeBatchOfficialStatus(batch, now),
  }));

  enriched.sort((a, b) => {
    const rankDiff = statusSortRank(a.status) - statusSortRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    const aEnd = a.batch.endAt ? getBatchCutoffMs(a.batch) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    const bEnd = b.batch.endAt ? getBatchCutoffMs(b.batch) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    return aEnd - bEnd || a.batch.id.localeCompare(b.batch.id);
  });

  return enriched[0];
}

export function getCalendarDateKeyForBatch(batch: NoticeBatch): string | null {
  if (batch.cancelled || batch.filled || batch.pausedReview) return null;
  if (batch.datePrecision === "rolling" || batch.datePrecision === "unknown") return null;
  if (!batch.endAt) return null;
  return toBeijingDateKey(batch.endAt);
}

export type ScheduledReminderPoint = {
  daysBefore: number;
  dateKey: string;
  fireAtIso: string;
  fireAtMs: number;
  eventKey: string;
  label: string;
};

/**
 * 按北京时间 09:00、自然日倒推生成“未来可触发”的临期提醒点。
 * 规则与 docs/product.md 第 6 节一致：
 * - 仅“准备中”且开启单项提醒的项目排期；
 * - 撤销、已满、待核实、纯招满即止、已截止不排期；
 * - 已错过的提醒点不补发。
 */
export function computeFutureReminderSchedule(
  batch: NoticeBatch,
  progress: UserProgress,
  remindEnabled: boolean,
  preference: NotificationPreference,
  now: Date = DEMO_NOW,
): ScheduledReminderPoint[] {
  if (!remindEnabled || progress !== "准备中") return [];
  const status = computeBatchOfficialStatus(batch, now);
  if (
    status === "已撤销" ||
    status === "已满" ||
    status === "时间待核实" ||
    status === "已截止"
  ) {
    return [];
  }
  if (!batch.endAt || batch.datePrecision === "rolling" || batch.datePrecision === "unknown") {
    return [];
  }

  const deadlineDateKey = toBeijingDateKey(batch.endAt);
  const [dy, dm, dd] = deadlineDateKey.split("-").map(Number);
  const cutoffMs = getBatchCutoffMs(batch);
  const nowMs = now.getTime();
  const uniqueDays = Array.from(new Set(preference.daysBefore)).sort((a, b) => b - a);

  const points: ScheduledReminderPoint[] = [];
  for (const days of uniqueDays) {
    if (days <= 0) continue;
    const baseUtc = Date.UTC(dy, dm - 1, dd) - days * DAY_MS;
    const base = new Date(baseUtc);
    const ty = base.getUTCFullYear();
    const tm = base.getUTCMonth() + 1;
    const td = base.getUTCDate();
    const fireAtMs = makeBeijingTimestamp(ty, tm, td, 9, 0);
    if (fireAtMs <= nowMs) continue;
    if (cutoffMs !== null && fireAtMs >= cutoffMs) continue;
    const dateKey = `${String(ty).padStart(4, "0")}-${String(tm).padStart(2, "0")}-${String(td).padStart(2, "0")}`;
    points.push({
      daysBefore: days,
      dateKey,
      fireAtIso: `${dateKey}T09:00:00+08:00`,
      fireAtMs,
      eventKey: `reminder:${batch.id}:v${batch.version}:d${days}`,
      label: `截止前 ${days} 天 · ${String(tm).padStart(2, "0")}-${String(td).padStart(2, "0")} 09:00`,
    });
  }

  return points;
}

export function buildMonthGrid(year: number, month: number): Array<{
  dateKey: string | null;
  day: number | null;
}> {
  const firstDayWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const offset = (firstDayWeekday + 6) % 7; // Monday first
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ dateKey: string | null; day: number | null }> = [];
  for (let i = 0; i < offset; i += 1) {
    cells.push({ dateKey: null, day: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({
      dateKey: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      day: d,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateKey: null, day: null });
  }
  return cells;
}

export function formatMonthLabel(year: number, month: number): string {
  return `${year} 年 ${month} 月`;
}

export function formatBeijingDateTime(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return `${iso}（时刻未注明）`;
  }
  const p = getBeijingDateParts(iso);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

export function getResultOptionsForPhase(phase: string): string[] {
  if (phase === "夏令营" || phase === "冬令营") {
    return ["未出结果", "入营", "优秀营员", "候补", "拟录取", "未通过", "其他"];
  }
  return ["未出结果", "通过", "候补", "拟录取", "未通过", "其他"];
}
