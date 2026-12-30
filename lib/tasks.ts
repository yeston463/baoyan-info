import type { FollowedCollegeItem } from "./validation";
import {
  buildCalendarEvents,
  detectInterviewConflicts,
  getEffectiveMaterials,
  isEndedStatus,
  isIntentStatus,
} from "./workbench";

export type TaskBucket = "expired" | "today" | "upcoming7";
export type TaskKind =
  | "deadline"
  | "material_deadline"
  | "exam"
  | "interview"
  | "material"
  | "conflict"
  | "update";

export type TodayTask = {
  key: string;
  bucket: TaskBucket;
  kind: TaskKind;
  itemId?: string;
  institutionId: string;
  schoolName: string;
  title: string;
  detail: string;
  url?: string;
  date?: string;
};

export type FollowedUpdateInput = {
  id: string;
  institutionId: string;
  schoolName: string;
  title: string;
  articleUrl: string;
  publishedDateKey?: string | null;
  publishedAtRaw?: string | null;
};

export function buildTodayTasks(
  items: FollowedCollegeItem[],
  todayKey: string,
  options?: {
    dismissedKeys?: string[];
    followedUpdates?: FollowedUpdateInput[];
  },
): Record<TaskBucket, TodayTask[]> {
  const dismissed = new Set(options?.dismissedKeys ?? []);
  const buckets: Record<TaskBucket, TodayTask[]> = {
    expired: [],
    today: [],
    upcoming7: [],
  };

  const pushIfOpen = (task: TodayTask) => {
    if (dismissed.has(task.key)) return;
    buckets[task.bucket].push(task);
  };

  // 1. 排除已结束项目（拟录取 / 未通过 / 已放弃）与仅作参考的历史收藏
  const activeItems = items.filter((i) => !isEndedStatus(i.appStatus) && !i.isReferenceOnly);

  // 2. 冲突提醒（归入今日待办）
  const conflicts = detectInterviewConflicts(activeItems);
  for (const item of activeItems) {
    const cf = conflicts.get(item.id);
    if (!cf) continue;
    pushIfOpen({
      key: `conflict:${item.id}:${cf.date}`,
      bucket: "today",
      kind: "conflict",
      itemId: item.id,
      institutionId: item.institutionId,
      schoolName: item.schoolName,
      title: `${cf.level === "exact" ? "时间冲突" : "可能冲突"} · ${item.schoolName} ${item.unitName}`,
      detail: `${cf.date} · 与 ${cf.peers.join("、")}`,
      date: cf.date,
      url: item.url,
    });
  }

  // 3. 截止 / 笔试 / 面试日期
  const events = buildCalendarEvents(activeItems, todayKey, { hideEnded: true });
  for (const ev of events) {
    if (ev.daysLeft === null) continue;
    const item = activeItems.find((i) => i.id === ev.itemId);
    const kindCn =
      ev.kind === "deadline"
        ? "报名截止"
        : ev.kind === "material_deadline"
          ? "材料截止"
          : ev.kind === "exam"
            ? "笔试"
            : "面试";
    // 已提交的截止日期不再作为过期/今日截止警告
    if (
      (ev.kind === "deadline" || ev.kind === "material_deadline") &&
      (item?.appStatus === "已投递" || item?.appStatus === "候补" || item?.appStatus === "优营")
    ) {
      continue;
    }

    let bucket: TaskBucket | null = null;
    if (ev.daysLeft < 0 && ev.daysLeft >= -14) bucket = "expired";
    else if (ev.daysLeft === 0) bucket = "today";
    else if (ev.daysLeft >= 1 && ev.daysLeft <= 7) bucket = "upcoming7";
    if (!bucket) continue;

    pushIfOpen({
      key: `ev:${ev.uid}:${ev.date}`,
      bucket,
      kind: ev.kind,
      itemId: ev.itemId,
      institutionId: ev.institutionId,
      schoolName: ev.schoolName,
      title: `${kindCn} · ${ev.schoolName} ${ev.unitName}`,
      detail: `${ev.date}${ev.timeRange ? ` ${ev.timeRange}` : " 全天"}${ev.daysLeft < 0 ? `（已过 ${Math.abs(ev.daysLeft)} 天）` : ev.daysLeft === 0 ? "（今日）" : `（剩 ${ev.daysLeft} 天）`}`,
      date: ev.date,
      url: ev.url,
    });
  }

  // 4. 正式申请缺失材料提醒（归入今日待办）
  for (const item of activeItems) {
    if (isIntentStatus(item.appStatus)) continue;
    if (item.appStatus === "已投递" || item.appStatus === "候补" || item.appStatus === "优营") {
      continue;
    }
    const mat = getEffectiveMaterials(item);
    if (mat.missingLabels.length === 0) continue;
    pushIfOpen({
      key: `mat:${item.id}:${mat.missingLabels.join(",")}`,
      bucket: "today",
      kind: "material",
      itemId: item.id,
      institutionId: item.institutionId,
      schoolName: item.schoolName,
      title: `缺材料 · ${item.schoolName} ${item.unitName}`,
      detail: `尚缺 ${mat.missingLabels.slice(0, 3).join("、")}（已完成 ${mat.done}/${mat.total}）`,
      url: item.url,
    });
  }

  // 5. 关注学校的官网公开动态（排除已结束与仅作参考的历史收藏，最多带入 3 条）
  const followedInstIds = new Set(
    items
      .filter((i) => !isEndedStatus(i.appStatus) && !i.isReferenceOnly)
      .map((i) => i.institutionId),
  );
  let updateAdded = 0;
  for (const u of options?.followedUpdates ?? []) {
    if (updateAdded >= 3) break;
    if (!followedInstIds.has(u.institutionId)) continue;
    pushIfOpen({
      key: `upd:${u.id}`,
      bucket: "upcoming7",
      kind: "update",
      institutionId: u.institutionId,
      schoolName: u.schoolName,
      title: `官网动态 · ${u.schoolName}`,
      detail: `${u.title}（官网日期：${u.publishedDateKey ?? u.publishedAtRaw ?? "未明确"}）`,
      url: u.articleUrl,
    });
    updateAdded += 1;
  }

  return buckets;
}

export type RatioDisplay = {
  numerator: number;
  denominator: number;
  text: string;
};

/**
 * 汇总梯队、进度与材料完成率（显式分母，分母为 0 时绝不展示 0% 或 NaN%，严格显示「暂无数据」）。
 */
export function computeProgressSummary(items: FollowedCollegeItem[]): {
  tierCounts: Array<{ label: string; count: number }>;
  formalCount: number;
  submittedCount: number;
  submissionRate: RatioDisplay;
  materialRate: RatioDisplay;
} {
  const tierMap: Record<string, number> = { 冲刺: 0, 稳妥: 0, 保底: 0, 未分级: 0 };
  let formalCount = 0;
  let submittedCount = 0;
  let matDone = 0;
  let matTotal = 0;

  for (const item of items) {
    const t = item.tierTag || "未分级";
    tierMap[t] = (tierMap[t] ?? 0) + 1;
    if (!isIntentStatus(item.appStatus)) {
      formalCount += 1;
      if (
        item.appStatus === "已投递" ||
        item.appStatus === "入营" ||
        item.appStatus === "待面试" ||
        item.appStatus === "优营" ||
        item.appStatus === "候补" ||
        item.appStatus === "拟录取"
      ) {
        submittedCount += 1;
      }
      if (!isEndedStatus(item.appStatus)) {
        const mat = getEffectiveMaterials(item);
        matDone += mat.done;
        matTotal += mat.total;
      }
    }
  }

  const fmtRatio = (num: number, den: number): RatioDisplay => ({
    numerator: num,
    denominator: den,
    text: den === 0 ? "暂无数据" : `${num}/${den}（${Math.round((num / den) * 100)}%）`,
  });

  return {
    tierCounts: [
      { label: "冲刺", count: tierMap["冲刺"] ?? 0 },
      { label: "稳妥", count: tierMap["稳妥"] ?? 0 },
      { label: "保底", count: tierMap["保底"] ?? 0 },
      { label: "未分级", count: tierMap["未分级"] ?? 0 },
    ],
    formalCount,
    submittedCount,
    submissionRate: fmtRatio(submittedCount, formalCount),
    materialRate: fmtRatio(matDone, matTotal),
  };
}
