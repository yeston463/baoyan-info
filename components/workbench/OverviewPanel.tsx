"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { FollowedCollegeItem } from "@/lib/followed-store";
import {
  buildCalendarEvents,
  type ConflictInfo,
  diffDaysBeijing,
  getEffectiveMaterials,
  isEndedStatus,
} from "@/lib/workbench";
import { SchoolEmblem } from "../SchoolEmblem";

type FeedUpdateRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  title: string;
  articleUrl: string;
  publishedAtRaw: string | null;
  firstSeenAt: string;
};

const KIND_LABELS = {
  deadline: "报名截止",
  exam: "笔试",
  interview: "面试",
} as const;

export function OverviewPanel({
  items,
  todayKey,
  conflicts,
  onJumpEdit,
  onSwitchView,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  onJumpEdit: (itemId: string) => void;
  onSwitchView: (view: "cards" | "table" | "kanban" | "calendar") => void;
}) {
  const [updates, setUpdates] = useState<FeedUpdateRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/updates?limit=80")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: FeedUpdateRow[] } | null) => {
        if (!cancelled && payload?.data) setUpdates(payload.data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const followedIds = useMemo(
    () => new Set(items.map((i) => i.institutionId)),
    [items],
  );

  const followedUpdates = useMemo(
    () => updates.filter((u) => followedIds.has(u.institutionId)).slice(0, 6),
    [updates, followedIds],
  );

  const activeItems = useMemo(
    () => items.filter((i) => !isEndedStatus(i.appStatus)),
    [items],
  );

  const urgentItems = useMemo(() => {
    return activeItems
      .map((item) => {
        const daysLeft = item.personalDeadline
          ? diffDaysBeijing(item.personalDeadline, todayKey)
          : null;
        const mat = getEffectiveMaterials(item);
        return { item, daysLeft, mat };
      })
      .filter((x) => x.daysLeft !== null && x.daysLeft >= 0 && x.daysLeft <= 7)
      .sort((a, b) => (a.daysLeft ?? 99) - (b.daysLeft ?? 99));
  }, [activeItems, todayKey]);

  const upcoming7Days = useMemo(() => {
    const events = buildCalendarEvents(items, todayKey, { hideEnded: true });
    return events.filter(
      (ev) => ev.daysLeft !== null && ev.daysLeft >= 0 && ev.daysLeft <= 7,
    );
  }, [items, todayKey]);

  const missingMaterialsSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activeItems) {
      const mat = getEffectiveMaterials(item);
      for (const label of mat.missingLabels) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [activeItems]);

  const conflictEntries = useMemo(
    () =>
      items
        .filter((i) => conflicts.has(i.id))
        .map((i) => ({ item: i, info: conflicts.get(i.id)! })),
    [items, conflicts],
  );

  const actionCount =
    urgentItems.length + conflictEntries.length + followedUpdates.length;

  return (
    <div className="overview-grid">
      <div className="overview-banner">
        <div>
          <h2>今日保研总览</h2>
          <p className="subtle-meta">
            北京时间 {todayKey} · 当前有 <strong>{activeItems.length}</strong> 个进行中申请，
            <strong>{actionCount}</strong> 条值得优先关注的动态与日程（所有日期均为你本人填写）。
          </p>
        </div>
        <div className="overview-quick-links">
          <button
            type="button"
            className="secondary-button"
            onClick={() => onSwitchView("kanban")}
          >
            切到看板
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => onSwitchView("calendar")}
          >
            打开月历
          </button>
        </div>
      </div>

      {/* 紧急事项 & 冲突 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>⚠ 紧急事项与面试冲突</h3>
          <span className="subtle-meta">7 天内自填截止 / 面试撞车</span>
        </div>
        {conflictEntries.length === 0 && urgentItems.length === 0 ? (
          <p className="subtle-meta">
            暂无 7 天内截止或面试撞车项目。展开任意申请的「台账/材料」填写截止与面试日期后会自动汇总在这里。
          </p>
        ) : (
          <ul className="overview-list">
            {conflictEntries.map(({ item, info }) => (
              <li key={`cf-${item.id}`} className="overview-row overview-row-danger">
                <div>
                  <strong>
                    {item.schoolName} · {item.unitName}
                  </strong>
                  <span className="subtle-meta">
                    {info.exactTimeOverlap ? "时段重叠" : "同日面试"}（{info.date}）：与{" "}
                    {info.peers.join("、")}
                  </span>
                </div>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => onJumpEdit(item.id)}
                >
                  调整日期 →
                </button>
              </li>
            ))}
            {urgentItems.map(({ item, daysLeft, mat }) => (
              <li key={`ug-${item.id}`} className="overview-row">
                <div>
                  <strong>
                    {item.schoolName} · {item.unitName}
                    {item.batchLabel ? `（${item.batchLabel}）` : ""}
                  </strong>
                  <span className="subtle-meta">
                    {daysLeft === 0 ? "今天截止" : `剩余 ${daysLeft} 天`}（
                    {item.personalDeadline}）·{" "}
                    {mat.missingLabels.length > 0
                      ? `缺 ${mat.missingLabels.slice(0, 2).join("、")}`
                      : "材料已齐"}
                  </span>
                </div>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => onJumpEdit(item.id)}
                >
                  去核对 →
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 未来 7 天日程 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>📅 未来 7 天日程（{upcoming7Days.length}）</h3>
          <button
            type="button"
            className="subtle-link"
            onClick={() => onSwitchView("calendar")}
          >
            完整月历与 ICS →
          </button>
        </div>
        {upcoming7Days.length === 0 ? (
          <p className="subtle-meta">未来 7 天内暂无自填截止、笔试或面试安排。</p>
        ) : (
          <ul className="overview-list">
            {upcoming7Days.map((ev) => (
              <li key={ev.uid} className="overview-row">
                <div>
                  <span className={`tag cal-pill-${ev.kind}`}>
                    {KIND_LABELS[ev.kind]}
                  </span>{" "}
                  <strong>
                    {ev.date.slice(5)}
                    {ev.timeRange ? ` ${ev.timeRange}` : " 全天"}
                  </strong>{" "}
                  · {ev.schoolName} {ev.unitName}
                </div>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => onJumpEdit(ev.itemId)}
                >
                  编辑
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 关注的院校最新动态 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>📢 我关注的院校官网动态（{followedUpdates.length}）</h3>
          <Link href="/updates" className="subtle-link">
            查看全部动态 →
          </Link>
        </div>
        {followedUpdates.length === 0 ? (
          <p className="subtle-meta">
            你关注的学校近期暂未监测到新的公开官网公告（部分校级站点启用 WAF 或仅发公众号，请以各校官网与公众号为准）。
          </p>
        ) : (
          <ul className="overview-list">
            {followedUpdates.map((u) => (
              <li key={u.id} className="overview-row">
                <div className="inst-title-row compact">
                  <SchoolEmblem
                    institutionId={u.institutionId}
                    name={u.schoolName}
                    size={24}
                  />
                  <div>
                    <a
                      href={u.articleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="overview-update-link"
                    >
                      {u.schoolName}：{u.title} ↗
                    </a>
                    <span className="subtle-meta">
                      {u.publishedAtRaw ?? `发现于 ${u.firstSeenAt.slice(0, 10)}`}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 待完成材料汇总 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>📋 待完成材料汇总</h3>
          <span className="subtle-meta">统计进行中申请（不含已结束）</span>
        </div>
        {missingMaterialsSummary.length === 0 ? (
          <p className="subtle-meta">所有进行中申请的材料清单均已勾齐！</p>
        ) : (
          <ul className="overview-list">
            {missingMaterialsSummary.map(([label, count]) => (
              <li key={label} className="overview-row">
                <strong>{label}</strong>
                <span className="tag tag-status-warn">{count} 个项目待准备</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
