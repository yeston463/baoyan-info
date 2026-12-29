"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useUserPreferences } from "@/lib/preferences-store";
import { buildTodayTasks, computeProgressSummary, type FollowedUpdateInput } from "@/lib/tasks";
import type { FollowedCollegeItem } from "@/lib/validation";

const BUCKET_META = [
  { key: "expired" as const, label: "已过期", tone: "expired" },
  { key: "today" as const, label: "今日待办", tone: "today" },
  { key: "upcoming7" as const, label: "未来七天", tone: "upcoming" },
];

export function TodayTasksStrip({
  items,
  todayKey,
  followedUpdates,
  compact = false,
  onJumpEdit,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  followedUpdates?: FollowedUpdateInput[];
  compact?: boolean;
  onJumpEdit?: (itemId: string) => void;
}) {
  const { prefs, dismissTask, restoreDismissedTasks } = useUserPreferences();

  const grouped = useMemo(
    () =>
      buildTodayTasks(items, todayKey, {
        dismissedKeys: prefs.dismissedTaskKeys,
        followedUpdates,
      }),
    [items, todayKey, prefs.dismissedTaskKeys, followedUpdates],
  );

  const summary = useMemo(() => computeProgressSummary(items), [items]);
  const totalOpen =
    grouped.expired.length + grouped.today.length + grouped.upcoming7.length;

  if (items.length === 0) return null;

  return (
    <section className={`today-tasks-strip ${compact ? "today-tasks-compact" : ""}`} aria-label="今日任务与提醒中心">
      <div className="overview-card-head">
        <h2>{compact ? "今日待办提醒" : "今日任务与提醒"}</h2>
        <div className="school-detail-actions">
          <span className="subtle-meta">共 {totalOpen} 项</span>
          {prefs.dismissedTaskKeys.length > 0 && (
            <button
              type="button"
              className="subtle-link"
              onClick={restoreDismissedTasks}
            >
              恢复已忽略 ({prefs.dismissedTaskKeys.length})
            </button>
          )}
        </div>
      </div>

      {totalOpen === 0 ? (
        <p className="subtle-meta" style={{ margin: 0 }}>
          暂无过期、今日或未来七天的待办事项。忽略提醒不会修改申请状态。
        </p>
      ) : (
        <div className="task-buckets-grid">
          {BUCKET_META.map((b) => {
            const list = grouped[b.key];
            if (list.length === 0) return null;
            const shown = compact ? list.slice(0, 2) : list;
            return (
              <div key={b.key} className={`task-bucket task-bucket-${b.tone}`}>
                <div className="task-bucket-head">
                  <strong>{b.label}</strong>
                  <span>{list.length}</span>
                </div>
                <ul className="task-list">
                  {shown.map((t) => (
                    <li key={t.key} className="task-row">
                      <div className="task-row-text">
                        <strong>{t.title}</strong>
                        <span className="subtle-meta">{t.detail}</span>
                      </div>
                      <div className="task-row-actions">
                        {t.itemId && onJumpEdit ? (
                          <button
                            type="button"
                            className="subtle-link"
                            onClick={() => onJumpEdit(t.itemId!)}
                          >
                            处理
                          </button>
                        ) : t.url ? (
                          <a
                            href={t.url}
                            target="_blank"
                            rel="noreferrer"
                            className="subtle-link"
                          >
                            查看 ↗
                          </a>
                        ) : null}
                        <button
                          type="button"
                          className="subtle-link"
                          title="仅隐藏本条提醒，不修改申请状态"
                          onClick={() => dismissTask(t.key)}
                        >
                          忽略
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {!compact && (
        <details className="tasks-summary-disclosure">
          <summary>
            申请进度与材料汇总（提交率 {summary.submissionRate.text} · 材料 {summary.materialRate.text}）
          </summary>
          <div className="tasks-summary-body">
            <div className="pill-filter-row">
              {summary.tierCounts.map((tc) => (
                <span key={tc.label} className="tag">
                  {tc.label}：{tc.count}
                </span>
              ))}
            </div>
            <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
              提交率分母为正式申请数（不含意向关注，当前 {summary.formalCount}）；材料率分母为未结束正式申请的应交材料总数。分母为 0 时显示“暂无数据”。
            </p>
          </div>
        </details>
      )}

      {compact && (
        <div style={{ marginTop: "8px" }}>
          <Link href="/saved" className="subtle-link">
            前往我的申请处理全部 →
          </Link>
        </div>
      )}
    </section>
  );
}
