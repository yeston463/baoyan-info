import {
  type AppStatus,
  type FollowedCollegeItem,
  MATERIAL_KEYS,
  MATERIAL_LABELS,
  type MaterialKey,
} from "./validation";

export type KanbanStageKey =
  | "intent"
  | "preparing"
  | "submitted"
  | "assessment"
  | "closed";

export const KANBAN_STAGES: Array<{
  key: KanbanStageKey;
  title: string;
  defaultStatus: AppStatus;
  statuses: AppStatus[];
}> = [
  { key: "intent", title: "意向院校", defaultStatus: "待关注", statuses: ["", "待关注"] },
  { key: "preparing", title: "准备申请", defaultStatus: "准备材料", statuses: ["准备材料"] },
  { key: "submitted", title: "等待结果", defaultStatus: "已投递", statuses: ["已投递", "候补"] },
  { key: "assessment", title: "考核阶段", defaultStatus: "入营", statuses: ["入营", "待面试"] },
  {
    key: "closed",
    title: "申请结束",
    defaultStatus: "优营",
    statuses: ["优营", "拟录取", "未通过", "已放弃"],
  },
];

export const MATERIAL_TEMPLATES: Array<{ label: string; items: string[] }> = [
  { label: "通用工科/理科", items: ["个人简历", "科研成果/论文证明", "竞赛获奖证书"] },
  { label: "经管/文科", items: ["个人陈述/自述", "代表性学术论文", "实习证明"] },
  { label: "直博专项", items: ["研究计划书", "两位教授专家推荐信", "本科毕业论文/课题简介"] },
];

export function getKanbanStage(status?: AppStatus): KanbanStageKey {
  const s = status ?? "";
  for (const stage of KANBAN_STAGES) {
    if (stage.statuses.includes(s)) return stage.key;
  }
  return "intent";
}

export function isEndedStatus(status?: AppStatus): boolean {
  return status === "拟录取" || status === "未通过" || status === "已放弃";
}

export function diffDaysBeijing(targetDateKey: string, todayKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateKey) || !/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    return null;
  }
  const t = Date.parse(`${targetDateKey}T00:00:00+08:00`);
  const now = Date.parse(`${todayKey}T00:00:00+08:00`);
  if (Number.isNaN(t) || Number.isNaN(now)) return null;
  return Math.round((t - now) / 86_400_000);
}

export function getEffectiveMaterials(item: FollowedCollegeItem): {
  done: number;
  total: number;
  missingLabels: string[];
} {
  const skippedSet = new Set<MaterialKey>(item.skippedMaterials ?? []);
  let done = 0;
  let total = 0;
  const missingLabels: string[] = [];

  for (const key of MATERIAL_KEYS) {
    if (skippedSet.has(key)) continue;
    total += 1;
    if (item.materials?.[key]) {
      done += 1;
    } else {
      missingLabels.push(MATERIAL_LABELS[key]);
    }
  }

  for (const cm of item.customMaterials ?? []) {
    if (cm.skipped) continue;
    total += 1;
    if (cm.done) done += 1;
    else missingLabels.push(cm.label);
  }

  return { done, total, missingLabels };
}

export function parseTimeRangeMinutes(
  raw?: string,
): { startMin: number; endMin: number } | null {
  if (!raw) return null;
  const clean = raw.trim().replace("：", ":");
  const m = clean.match(/^([01]\d|2[0-3]):([0-5]\d)(?:-([01]\d|2[0-3]):([0-5]\d))?$/);
  if (!m) return null;
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  if (m[3] !== undefined && m[4] !== undefined) {
    const endMin = Number(m[3]) * 60 + Number(m[4]);
    return {
      startMin,
      endMin: endMin > startMin ? endMin : startMin + 60,
    };
  }
  return { startMin, endMin: startMin + 60 };
}

export type ConflictInfo = {
  date: string;
  exactTimeOverlap: boolean;
  peers: string[];
};

export function detectInterviewConflicts(
  items: FollowedCollegeItem[],
): Map<string, ConflictInfo> {
  const byDate = new Map<string, FollowedCollegeItem[]>();
  for (const item of items) {
    if (!item.interviewDate) continue;
    const list = byDate.get(item.interviewDate) ?? [];
    list.push(item);
    byDate.set(item.interviewDate, list);
  }

  const result = new Map<string, ConflictInfo>();
  for (const [date, list] of byDate) {
    if (list.length < 2) continue;
    for (const item of list) {
      const myRange = parseTimeRangeMinutes(item.interviewTime);
      let exactOverlap = false;
      const peers: string[] = [];
      for (const other of list) {
        if (other.id === item.id) continue;
        peers.push(
          `${other.schoolName}·${other.unitName}${other.interviewTime ? `(${other.interviewTime})` : ""}`,
        );
        const otherRange = parseTimeRangeMinutes(other.interviewTime);
        if (
          myRange &&
          otherRange &&
          myRange.startMin < otherRange.endMin &&
          otherRange.startMin < myRange.endMin
        ) {
          exactOverlap = true;
        }
      }
      result.set(item.id, { date, exactTimeOverlap: exactOverlap, peers });
    }
  }
  return result;
}

export type CalendarEventKind = "deadline" | "exam" | "interview";

export type WorkbenchCalendarEvent = {
  uid: string;
  itemId: string;
  institutionId: string;
  schoolName: string;
  unitName: string;
  batchLabel?: string;
  kind: CalendarEventKind;
  date: string;
  timeRange?: string;
  allDay: boolean;
  daysLeft: number | null;
  ended: boolean;
  url: string;
};

export function buildCalendarEvents(
  items: FollowedCollegeItem[],
  todayKey: string,
  options?: { hideEnded?: boolean },
): WorkbenchCalendarEvent[] {
  const hideEnded = options?.hideEnded ?? false;
  const events: WorkbenchCalendarEvent[] = [];

  for (const item of items) {
    const ended = isEndedStatus(item.appStatus);
    if (hideEnded && ended) continue;

    if (item.personalDeadline) {
      events.push({
        uid: `${item.id}:deadline`,
        itemId: item.id,
        institutionId: item.institutionId,
        schoolName: item.schoolName,
        unitName: item.unitName,
        batchLabel: item.batchLabel,
        kind: "deadline",
        date: item.personalDeadline,
        allDay: true,
        daysLeft: diffDaysBeijing(item.personalDeadline, todayKey),
        ended,
        url: item.url,
      });
    }
    if (item.examDate) {
      events.push({
        uid: `${item.id}:exam`,
        itemId: item.id,
        institutionId: item.institutionId,
        schoolName: item.schoolName,
        unitName: item.unitName,
        batchLabel: item.batchLabel,
        kind: "exam",
        date: item.examDate,
        allDay: true,
        daysLeft: diffDaysBeijing(item.examDate, todayKey),
        ended,
        url: item.url,
      });
    }
    if (item.interviewDate) {
      const parsed = parseTimeRangeMinutes(item.interviewTime);
      events.push({
        uid: `${item.id}:interview`,
        itemId: item.id,
        institutionId: item.institutionId,
        schoolName: item.schoolName,
        unitName: item.unitName,
        batchLabel: item.batchLabel,
        kind: "interview",
        date: item.interviewDate,
        timeRange: parsed ? item.interviewTime : undefined,
        allDay: !parsed,
        daysLeft: diffDaysBeijing(item.interviewDate, todayKey),
        ended,
        url: item.url,
      });
    }
  }

  events.sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    const ta = a.timeRange ?? "99:99";
    const tb = b.timeRange ?? "99:99";
    return ta.localeCompare(tb);
  });
  return events;
}
