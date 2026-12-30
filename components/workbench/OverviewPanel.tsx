"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { FollowedCollegeItem } from "@/lib/validation";
import {
  buildCalendarEvents,
  type ConflictInfo,
  diffDaysBeijing,
  getEffectiveMaterials,
  isEndedStatus,
  isIntentStatus,
} from "@/lib/workbench";
import { SchoolEmblem } from "../SchoolEmblem";
import { TodayTasksStrip } from "./TodayTasksStrip";

type FeedUpdateRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  title: string;
  articleUrl: string;
  publishedDateKey?: string | null;
  publishedAtRaw: string | null;
  firstSeenAt: string;
};

const KIND_LABELS = {
  deadline: "报名截止",
  material_deadline: "材料截止",
  exam: "笔试",
  interview: "面试",
} as const;

export function OverviewPanel({
  items,
  todayKey,
  conflicts,
  onJumpEdit,
  onSwitchView,
  onStartApplication,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  onJumpEdit: (itemId: string) => void;
  onSwitchView: (view: "cards" | "table" | "kanban" | "calendar") => void;
  onStartApplication: (itemId: string) => void;
}) {
  const [updates, setUpdates] = useState<FeedUpdateRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/updates?limit=60&sort=official")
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
    () => updates.filter((u) => followedIds.has(u.institutionId)).slice(0, 5),
    [updates, followedIds],
  );

  const activeItems = useMemo(
    () => items.filter((i) => !isEndedStatus(i.appStatus) && !i.isReferenceOnly),
    [items],
  );

  const todayEvents = useMemo(() => {
    return buildCalendarEvents(items, todayKey, { hideEnded: true }).filter(
      (ev) => ev.date === todayKey,
    );
  }, [items, todayKey]);

  const nearestDeadlines = useMemo(() => {
    return activeItems
      .map((item) => ({
        item,
        daysLeft: item.personalDeadline
          ? diffDaysBeijing(item.personalDeadline, todayKey)
          : null,
        mat: getEffectiveMaterials(item),
      }))
      .filter((x) => x.daysLeft !== null && x.daysLeft >= 0)
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999))
      .slice(0, 5);
  }, [activeItems, todayKey]);

  const undatedItems = useMemo(
    () =>
      activeItems
        .filter((i) => !i.personalDeadline && !i.examDate && !i.interviewDate)
        .slice(0, 5),
    [activeItems],
  );

  const missingMatItems = useMemo(
    () =>
      activeItems
        .filter((i) => !isIntentStatus(i.appStatus))
        .map((item) => ({ item, mat: getEffectiveMaterials(item) }))
        .filter((x) => x.mat.missingLabels.length > 0)
        .slice(0, 5),
    [activeItems],
  );

  const conflictEntries = useMemo(
    () =>
      items
        .filter((i) => conflicts.has(i.id))
        .map((i) => ({ item: i, info: conflicts.get(i.id)! })),
    [items, conflicts],
  );

  const nextStepItem =
    conflictEntries[0]?.item ??
    nearestDeadlines[0]?.item ??
    undatedItems[0] ??
    activeItems[0];

  return (
    <div className="overview-grid">
      {/* 统一今日任务与提醒中心（可忽略但不改申请状态 + 显式分母进度汇总） */}
      <div className="overview-card-full">
        <TodayTasksStrip
          items={items}
          todayKey={todayKey}
          followedUpdates={followedUpdates}
          onJumpEdit={onJumpEdit}
        />
      </div>

      {/* 首屏「下一步做什么」高优先级行动卡 */}
      <section className="overview-card overview-card-full overview-next-card">
        <div className="overview-card-head">
          <h2>接下来先处理</h2>
          <span className="subtle-meta">北京时间 {todayKey} · 自填日期</span>
        </div>

        {conflictEntries.length === 0 &&
        todayEvents.length === 0 &&
        nearestDeadlines.length === 0 &&
        undatedItems.length === 0 &&
        missingMatItems.length === 0 ? (
          <p className="subtle-meta" style={{ margin: 0 }}>
            当前没有待处理截止、冲突或缺失材料。{nextStepItem ? "可继续关注官网最新通知。" : ""}
          </p>
        ) : (
          <ul className="overview-list">
            {conflictEntries.map(({ item, info }) => (
              <li key={`cf-${item.id}`} className="overview-row overview-row-danger">
                <div>
                  <strong>
                    {info.level === "exact" ? "时间冲突" : "可能冲突"} · {item.schoolName} {item.unitName}
                  </strong>
                  <span className="subtle-meta">
                    {info.date} · 与 {info.peers.join("、")}
                  </span>
                </div>
                <div className="overview-row-actions">
                  <button
                    type="button"
                    className="secondary-button compact-btn"
                    onClick={() => onSwitchView("calendar")}
                  >
                    调日程
                  </button>
                </div>
              </li>
            ))}

            {todayEvents.map((ev) => (
              <li key={`td-${ev.uid}`} className="overview-row">
                <div>
                  <strong>
                    今日{KIND_LABELS[ev.kind]} · {ev.schoolName} {ev.unitName}
                  </strong>
                  <span className="subtle-meta">
                    {ev.timeRange ?? "全天（未填具体时刻）"}
                    {ev.batchLabel ? ` · ${ev.batchLabel}` : ""}
                  </span>
                </div>
                <div className="overview-row-actions">
                  <button
                    type="button"
                    className="secondary-button compact-btn"
                    onClick={() => onJumpEdit(ev.itemId)}
                  >
                    查看
                  </button>
                </div>
              </li>
            ))}

            {nearestDeadlines.slice(0, 3).map(({ item, daysLeft, mat }) => (
              <li key={`dl-${item.id}`} className="overview-row">
                <div>
                  <strong>
                    {item.schoolName} · {item.unitName}
                    {item.batchLabel ? `（${item.batchLabel}）` : ""}
                  </strong>
                  <span className="subtle-meta">
                    {daysLeft === 0 ? "今天截止" : `剩余 ${daysLeft} 天`}（{item.personalDeadline}
                    {item.personalDeadlineTime ? ` ${item.personalDeadlineTime}` : ""}）·{" "}
                    {mat.missingLabels.length > 0
                      ? `缺 ${mat.missingLabels.slice(0, 2).join("、")}`
                      : "材料已齐"}
                  </span>
                </div>
                <div className="overview-row-actions">
                  {mat.missingLabels.length > 0 && (
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => onJumpEdit(item.id)}
                    >
                      补材料
                    </button>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="subtle-link"
                  >
                    查看官网 ↗
                  </a>
                </div>
              </li>
            ))}

            {undatedItems.slice(0, 3).map((item) => (
              <li key={`ud-${item.id}`} className="overview-row">
                <div>
                  <strong>
                    {item.schoolName} · {item.unitName}
                    {isIntentStatus(item.appStatus) && (
                      <span className="tag" style={{ marginLeft: "6px" }}>意向</span>
                    )}
                  </strong>
                  <span className="subtle-meta">尚未填写截止或面试日期</span>
                </div>
                <div className="overview-row-actions">
                  <button
                    type="button"
                    className="primary-button compact-btn"
                    onClick={() => onJumpEdit(item.id)}
                  >
                    填日期
                  </button>
                  {isIntentStatus(item.appStatus) && (
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => onStartApplication(item.id)}
                    >
                      开始申请
                    </button>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="subtle-link"
                  >
                    查看官网 ↗
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 缺失材料 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>缺材料项目（{missingMatItems.length}）</h3>
          <button
            type="button"
            className="subtle-link"
            onClick={() => onSwitchView("cards")}
          >
            打开详情 →
          </button>
        </div>
        {missingMatItems.length === 0 ? (
          <p className="subtle-meta" style={{ margin: 0 }}>
            正式申请的材料均已齐备（或尚未开始正式申请）。
          </p>
        ) : (
          <ul className="overview-list">
            {missingMatItems.map(({ item, mat }) => (
              <li key={item.id} className="overview-row">
                <div>
                  <strong>
                    {item.schoolName} · {item.unitName}
                  </strong>
                  <span className="subtle-meta">
                    缺 {mat.missingLabels.slice(0, 3).join("、")}（{mat.done}/{mat.total}）
                  </span>
                </div>
                <button
                  type="button"
                  className="secondary-button compact-btn"
                  onClick={() => onJumpEdit(item.id)}
                >
                  补材料
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 关注学校的最新官网动态 */}
      <section className="overview-card">
        <div className="overview-card-head">
          <h3>关注学校官网动态（{followedUpdates.length}）</h3>
          <Link href="/updates" className="subtle-link">
            全部动态 →
          </Link>
        </div>
        {followedUpdates.length === 0 ? (
          <p className="subtle-meta" style={{ margin: 0 }}>
            你关注的学校近期暂未收录到新的公开公告（未收录不代表未发布，请以官网与官微为准）。
          </p>
        ) : (
          <ul className="overview-list">
            {followedUpdates.map((u) => (
              <li key={u.id} className="overview-row">
                <div className="inst-title-row compact">
                  <SchoolEmblem
                    institutionId={u.institutionId}
                    name={u.schoolName}
                    size={22}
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
                      官网：{u.publishedDateKey ?? u.publishedAtRaw ?? "未明确"}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
