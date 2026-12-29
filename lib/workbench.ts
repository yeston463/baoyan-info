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

/** 是否为「意向关注」（尚未显式开始正式申请） */
export function isIntentStatus(status?: AppStatus): boolean {
  return !status || status === "待关注";
}

/** 是否为正式申请（排除仅关注意向项） */
export function isFormalApplication(status?: AppStatus): boolean {
  return !isIntentStatus(status);
}

/** 是否处于正式申请进行中（准备材料 / 已投递 / 候补，不含意向与考核/已结束） */
export function isInProgressStatus(status?: AppStatus): boolean {
  return status === "准备材料" || status === "已投递" || status === "候补";
}

export function computeWorkbenchCounts(
  items: FollowedCollegeItem[],
  todayKey: string,
): {
  total: number;
  intent: number;
  formal: number;
  inProgress: number;
  assessment: number;
  admitted: number;
  closed: number;
  urgent: number;
  undated: number;
  schools: number;
} {
  let intent = 0;
  let formal = 0;
  let inProgress = 0;
  let assessment = 0;
  let admitted = 0;
  let closed = 0;
  let urgent = 0;
  let undated = 0;

  for (const item of items) {
    const stage = getKanbanStage(item.appStatus);
    if (stage === "intent") {
      intent += 1;
    } else {
      formal += 1;
    }
    if (isInProgressStatus(item.appStatus)) {
      inProgress += 1;
    } else if (stage === "assessment") {
      assessment += 1;
    } else if (stage === "closed") {
      closed += 1;
    }
    if (item.appStatus === "优营" || item.appStatus === "拟录取") {
      admitted += 1;
    }
    if (!isEndedStatus(item.appStatus)) {
      if (item.personalDeadline) {
        const d = diffDaysBeijing(item.personalDeadline, todayKey);
        if (d !== null && d >= 0 && d <= 7) urgent += 1;
      } else if (!item.examDate && !item.interviewDate) {
        undated += 1;
      }
    }
  }

  return {
    total: items.length,
    intent,
    formal,
    inProgress,
    assessment,
    admitted,
    closed,
    urgent,
    undated,
    schools: new Set(items.map((i) => i.institutionId)).size,
  };
}

export function isEndedStatus(status?: AppStatus): boolean {
  return status === "拟录取" || status === "未通过" || status === "已放弃";
}

export type DeadlineUrgencyTone =
  | "submitted"
  | "expired"
  | "today"
  | "soon"
  | "week"
  | "normal"
  | "unset";

export type DeadlineUrgency = {
  tone: DeadlineUrgencyTone;
  label: string;
  daysLeft: number | null;
};

/**
 * 按北京自然日计算报名截止紧迫度（文本+语义色双编码）。
 * 绝不在仅填日期的情况下凭空推算或展示剩余小时数。
 */
export function getDeadlineUrgency(
  item: Pick<FollowedCollegeItem, "appStatus" | "personalDeadline">,
  todayKey: string,
): DeadlineUrgency {
  const st = item.appStatus ?? "";
  if (st === "已投递" || st === "候补" || st === "优营" || st === "拟录取") {
    return {
      tone: "submitted",
      label: st === "已投递" ? "已提交" : st,
      daysLeft: item.personalDeadline ? diffDaysBeijing(item.personalDeadline, todayKey) : null,
    };
  }
  if (st === "未通过" || st === "已放弃") {
    return { tone: "unset", label: st, daysLeft: null };
  }
  if (!item.personalDeadline) {
    return { tone: "unset", label: "未填截止日期", daysLeft: null };
  }
  const days = diffDaysBeijing(item.personalDeadline, todayKey);
  if (days === null) {
    return { tone: "unset", label: "未填截止日期", daysLeft: null };
  }
  if (days < 0) {
    return { tone: "expired", label: `已截止 ${Math.abs(days)} 天`, daysLeft: days };
  }
  if (days === 0) {
    return { tone: "today", label: "今日截止", daysLeft: 0 };
  }
  if (days === 1) {
    return { tone: "soon", label: "明天截止", daysLeft: 1 };
  }
  if (days <= 3) {
    return { tone: "soon", label: `剩 ${days} 天`, daysLeft: days };
  }
  if (days <= 7) {
    return { tone: "week", label: `剩 ${days} 天`, daysLeft: days };
  }
  return { tone: "normal", label: `剩 ${days} 天`, daysLeft: days };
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
  level: "exact" | "possible";
  peers: string[];
};

/**
 * 面试时间冲突检测：
 * - 双方均有精确时段且区间实际重叠（startA < endB && startB < endA）=> exact（「时间冲突」）
 * - 结束恰等于下一场开始（如 09:00-10:00 与 10:00-11:00）=> 不算冲突
 * - 同日但至少一方未填精确时刻 => possible（「可能冲突」）
 */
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
      let hasPossible = false;
      const peers: string[] = [];
      for (const other of list) {
        if (other.id === item.id) continue;
        const otherRange = parseTimeRangeMinutes(other.interviewTime);
        if (myRange && otherRange) {
          // 精确时段：仅真正重叠才计入冲突，首尾相接不算冲突
          if (myRange.startMin < otherRange.endMin && otherRange.startMin < myRange.endMin) {
            exactOverlap = true;
            peers.push(
              `${other.schoolName}·${other.unitName}${other.interviewTime ? `(${other.interviewTime})` : ""}`,
            );
          }
        } else {
          // 至少一方时间未明确：提示“可能冲突”
          hasPossible = true;
          peers.push(
            `${other.schoolName}·${other.unitName}${other.interviewTime ? `(${other.interviewTime})` : "(时刻未填)"}`,
          );
        }
      }
      if (exactOverlap || hasPossible) {
        result.set(item.id, {
          date,
          exactTimeOverlap: exactOverlap,
          level: exactOverlap ? "exact" : "possible",
          peers,
        });
      }
    }
  }
  return result;
}

export type CalendarEventKind = "deadline" | "material_deadline" | "exam" | "interview";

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
    // 历史参考收藏：不产生任何过期提醒、日历事件或 ICS 节点
    if (item.isReferenceOnly) continue;
    const ended = isEndedStatus(item.appStatus);
    if (hideEnded && ended) continue;

    if (item.personalDeadline) {
      const cleanDlTime =
        item.personalDeadlineTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.personalDeadlineTime.trim())
          ? item.personalDeadlineTime.trim()
          : undefined;
      events.push({
        uid: `${item.id}:deadline`,
        itemId: item.id,
        institutionId: item.institutionId,
        schoolName: item.schoolName,
        unitName: item.unitName,
        batchLabel: item.batchLabel,
        kind: "deadline",
        date: item.personalDeadline,
        timeRange: cleanDlTime,
        allDay: !cleanDlTime,
        daysLeft: diffDaysBeijing(item.personalDeadline, todayKey),
        ended,
        url: item.url,
      });
    }
    if (item.materialDeadlineDate) {
      events.push({
        uid: `${item.id}:material_deadline`,
        itemId: item.id,
        institutionId: item.institutionId,
        schoolName: item.schoolName,
        unitName: item.unitName,
        batchLabel: item.batchLabel,
        kind: "material_deadline",
        date: item.materialDeadlineDate,
        allDay: true,
        daysLeft: diffDaysBeijing(item.materialDeadlineDate, todayKey),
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
