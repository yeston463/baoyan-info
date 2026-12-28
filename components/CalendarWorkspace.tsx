"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import {
  buildMonthGrid,
  computeBatchOfficialStatus,
  DEMO_NOW,
  formatDeadlineHint,
  formatDeadlineShort,
  formatMonthLabel,
  getBeijingDateParts,
  getCalendarDateKeyForBatch,
  isEndedStatus,
  statusVisualTone,
  toBeijingDateKey,
} from "@/lib/domain";
import { notices } from "@/lib/notices";
import type { Notice, NoticeBatch, OfficialStatus } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";

type CalendarEntry = {
  notice: Notice;
  batch: NoticeBatch;
  status: OfficialStatus;
  dateKey: string | null;
};

const PHASE_FILTERS = ["全部", "夏令营", "冬令营", "预推免", "正式推免", "补报名"] as const;

export function CalendarWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { email, applications, openLogin } = useUserStore();

  const todayKey = toBeijingDateKey(DEMO_NOW);
  const todayParts = getBeijingDateParts(DEMO_NOW);
  const requestedDate = searchParams.get("date");
  const initialDate =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : todayKey;

  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [viewMonth, setViewMonth] = useState(() => {
    const [y, m] = initialDate.split("-").map(Number);
    return { year: y || todayParts.year, month: m || todayParts.month };
  });
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [phase, setPhase] = useState<string>("全部");
  const [schoolQuery, setSchoolQuery] = useState("");

  const trackedBatchIds = useMemo(
    () => new Set(applications.map((item) => item.batchId)),
    [applications],
  );

  const allEntries = useMemo<CalendarEntry[]>(() => {
    const keyword = schoolQuery.trim().toLowerCase();
    const list: CalendarEntry[] = [];
    for (const notice of notices) {
      if (notice.isReferenceOnly) continue;
      if (phase !== "全部" && notice.phase !== phase) continue;
      if (
        keyword &&
        ![notice.school, notice.unit, notice.title, notice.city, ...(notice.schoolAliases ?? [])]
          .join(" ")
          .toLowerCase()
          .includes(keyword)
      ) {
        continue;
      }
      for (const batch of notice.batches) {
        if (scope === "mine" && (!email || !trackedBatchIds.has(batch.id))) continue;
        const status = computeBatchOfficialStatus(batch, DEMO_NOW);
        if (status === "已撤销") continue;
        list.push({
          notice,
          batch,
          status,
          dateKey: getCalendarDateKeyForBatch(batch),
        });
      }
    }
    return list;
  }, [email, phase, schoolQuery, scope, trackedBatchIds]);

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const entry of allEntries) {
      if (!entry.dateKey) continue;
      const bucket = map.get(entry.dateKey) ?? [];
      bucket.push(entry);
      map.set(entry.dateKey, bucket);
    }
    return map;
  }, [allEntries]);

  const unscheduledEntries = useMemo(
    () => allEntries.filter((entry) => entry.dateKey === null),
    [allEntries],
  );

  const monthCells = useMemo(
    () => buildMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );

  const monthPrefix = `${String(viewMonth.year).padStart(4, "0")}-${String(viewMonth.month).padStart(2, "0")}`;
  const monthEventDates = useMemo(
    () =>
      Array.from(byDate.keys())
        .filter((k) => k.startsWith(monthPrefix))
        .sort(),
    [byDate, monthPrefix],
  );

  const selectedDayEntries = byDate.get(selectedDate) ?? [];

  const selectDate = (dateKey: string) => {
    setSelectedDate(dateKey);
    const [y, m] = dateKey.split("-").map(Number);
    if (y && m) setViewMonth({ year: y, month: m });
    router.replace(`/calendar?date=${dateKey}`, { scroll: false });
  };

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.month - 1 + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 };
    });
  };

  const handleScopeChange = (nextScope: "all" | "mine") => {
    if (nextScope === "mine" && !email) {
      openLogin("登录演示账号后即可按“我的清单”筛选截止日历。");
      return;
    }
    setScope(nextScope);
  };

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">截止日历 · 北京时间</p>
          <h1>报名截止时间总览</h1>
          <p className="section-lead">
            仅按独立报名批次的“网上报名截止日期”计数；材料邮寄、面试和重复转载不增加计数。
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={() => selectDate(todayKey)}>
          回到今天（06-07）
        </button>
      </div>

      <div className="toolbar-card">
        <div className="scope-switch" role="tablist" aria-label="日历范围">
          <button
            type="button"
            role="tab"
            aria-selected={scope === "all"}
            className={scope === "all" ? "active" : undefined}
            onClick={() => handleScopeChange("all")}
          >
            全部项目
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "mine"}
            className={scope === "mine" ? "active" : undefined}
            onClick={() => handleScopeChange("mine")}
          >
            我的清单{email ? ` (${applications.length})` : ""}
          </button>
        </div>

        <div className="toolbar-filters">
          <label className="filter-select">
            <span>阶段</span>
            <select value={phase} onChange={(event) => setPhase(event.target.value)}>
              {PHASE_FILTERS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <span className="select-arrow" aria-hidden>
              ⌄
            </span>
          </label>

          <input
            type="search"
            className="toolbar-search"
            placeholder="筛选学校 / 院系 / 城市"
            value={schoolQuery}
            onChange={(event) => setSchoolQuery(event.target.value)}
            aria-label="筛选日历中的学校、院系或城市"
          />
        </div>
      </div>

      <div className="calendar-layout">
        <div className="calendar-main-card">
          <div className="cal-header">
            <button type="button" className="month-arrow" aria-label="上个月" onClick={() => shiftMonth(-1)}>
              ‹
            </button>
            <h2>{formatMonthLabel(viewMonth.year, viewMonth.month)}</h2>
            <button type="button" className="month-arrow" aria-label="下个月" onClick={() => shiftMonth(1)}>
              ›
            </button>
          </div>

          <div className="cal-weekdays" aria-hidden>
            {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>

          <div className="cal-grid" role="grid" aria-label={formatMonthLabel(viewMonth.year, viewMonth.month)}>
            {monthCells.map((cell, index) => {
              if (!cell.dateKey || !cell.day) {
                return <div key={`empty-${index}`} className="cal-cell empty" aria-hidden />;
              }
              const items = byDate.get(cell.dateKey) ?? [];
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === selectedDate;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  className={`cal-cell ${isToday ? "today" : ""} ${isSelected ? "selected" : ""} ${items.length > 0 ? "has-items" : ""}`}
                  aria-pressed={isSelected}
                  onClick={() => selectDate(cell.dateKey!)}
                >
                  <span className="cal-cell-num">{cell.day}</span>
                  {items.length > 0 && (
                    <em className="cal-cell-count">{items.length} 项</em>
                  )}
                </button>
              );
            })}
          </div>

          {monthEventDates.length > 0 && (
            <div className="month-quick-strip">
              <span className="quick-strip-label">本月有截止的日期：</span>
              {monthEventDates.map((dKey) => (
                <button
                  key={dKey}
                  type="button"
                  className={`quick-date-pill ${selectedDate === dKey ? "active" : ""}`}
                  onClick={() => selectDate(dKey)}
                >
                  {dKey.slice(5)}（{byDate.get(dKey)?.length ?? 0}）
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="calendar-agenda-card">
          <div className="agenda-head">
            <h3>{selectedDate} 截止清单</h3>
            <span className="tag">{selectedDayEntries.length} 个批次</span>
          </div>

          {selectedDayEntries.length > 0 ? (
            <ul className="agenda-list">
              {selectedDayEntries.map((entry) => {
                const ended = isEndedStatus(entry.status);
                const tone = statusVisualTone(entry.status);
                return (
                  <li key={entry.batch.id} className={ended ? "agenda-ended" : undefined}>
                    <div className="agenda-top">
                      <span className={`tag tag-status-${tone}`}>{entry.status}</span>
                      <span className="agenda-phase">{entry.notice.phase}</span>
                    </div>
                    <Link
                      href={`/notices/${entry.notice.id}?batch=${encodeURIComponent(entry.batch.id)}`}
                      className="agenda-title"
                    >
                      {entry.notice.school} · {entry.notice.title}
                    </Link>
                    <p className="agenda-meta">
                      {entry.notice.campus} · {entry.notice.unit} · {entry.batch.label}
                    </p>
                    <p className="agenda-deadline">
                      <strong>{formatDeadlineShort(entry.batch, DEMO_NOW)}</strong> ·{" "}
                      {formatDeadlineHint(entry.batch, DEMO_NOW)}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="agenda-empty">
              <p>这一天没有符合条件的网上报名截止批次。</p>
              {monthEventDates.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => selectDate(monthEventDates[0])}
                >
                  跳到本月最近截止（{monthEventDates[0].slice(5)}）→
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      <section className="unscheduled-section">
        <div className="unscheduled-head">
          <h2>待确认日期（招满即止 / 时间待核实）</h2>
          <span className="tag">{unscheduledEntries.length} 个批次</span>
        </div>
        <p className="section-note">
          以下项目没有固定报名截止日或日期冲突复核中，不填入虚构日历格；若原文写明“最晚至某日”，则同时出现在最晚日期格中。
        </p>

        {unscheduledEntries.length > 0 ? (
          <div className="unscheduled-grid">
            {unscheduledEntries.map((entry) => {
              const tone = statusVisualTone(entry.status);
              return (
                <Link
                  key={entry.batch.id}
                  href={`/notices/${entry.notice.id}?batch=${encodeURIComponent(entry.batch.id)}`}
                  className="unscheduled-card"
                >
                  <div className="agenda-top">
                    <span className={`tag tag-status-${tone}`}>{entry.status}</span>
                    <span>{entry.notice.phase}</span>
                  </div>
                  <h3>
                    {entry.notice.school} · {entry.notice.title}
                  </h3>
                  <p>
                    {entry.notice.unit} · {entry.batch.deadlineRaw}
                  </p>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="empty-inline">当前筛选下没有待确认日期的批次。</p>
        )}
      </section>
    </section>
  );
}
