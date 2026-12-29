"use client";

import { useMemo, useState } from "react";
import { buildMonthGrid } from "@/lib/domain";
import type { FollowedCollegeItem } from "@/lib/followed-store";
import {
  buildCalendarEvents,
  type ConflictInfo,
  type WorkbenchCalendarEvent,
} from "@/lib/workbench";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const KIND_LABEL = { deadline: "截止", exam: "笔试", interview: "面试" } as const;

export function CalendarPanel({
  items,
  todayKey,
  conflicts,
  selectedIds,
  onUpdateDate,
  onExportIcs,
  onJumpEdit,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  selectedIds: Set<string>;
  onUpdateDate: (
    id: string,
    patch: Partial<
      Pick<
        FollowedCollegeItem,
        "personalDeadline" | "examDate" | "interviewDate" | "interviewTime"
      >
    >,
  ) => void;
  onExportIcs: (opts: { onlySelected: boolean; hideEnded: boolean; reminderDays: number[] }) => void;
  onJumpEdit: (id: string) => void;
}) {
  const [initY, initM] = todayKey.split("-").map(Number);
  const [year, setYear] = useState(initY || 2026);
  const [month, setMonth] = useState(initM || 12);
  const [hideEnded, setHideEnded] = useState(true);
  const [reminderDays, setReminderDays] = useState<number[]>([1, 3]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  const events = useMemo(
    () => buildCalendarEvents(items, todayKey, { hideEnded }),
    [items, todayKey, hideEnded],
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, WorkbenchCalendarEvent[]>();
    for (const ev of events) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [events]);

  const grid = useMemo(() => buildMonthGrid(year, month), [year, month]);

  const upcoming7 = useMemo(
    () =>
      events.filter(
        (ev) => ev.daysLeft !== null && ev.daysLeft >= 0 && ev.daysLeft <= 7,
      ),
    [events],
  );

  const undatedItems = useMemo(
    () =>
      items.filter(
        (i) => !i.personalDeadline && !i.examDate && !i.interviewDate,
      ),
    [items],
  );

  const editingItem = editingItemId
    ? items.find((i) => i.id === editingItemId) ?? null
    : null;

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    setYear(y);
    setMonth(m);
  };

  const toggleReminder = (d: number) => {
    setReminderDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b),
    );
  };

  return (
    <div className="calendar-workbench">
      <div className="calendar-top-bar">
        <div className="calendar-month-nav">
          <button
            type="button"
            className="secondary-button"
            onClick={() => shiftMonth(-1)}
            aria-label="上个月"
          >
            ‹
          </button>
          <strong>
            {year} 年 {month} 月
          </strong>
          <button
            type="button"
            className="secondary-button"
            onClick={() => shiftMonth(1)}
            aria-label="下个月"
          >
            ›
          </button>
          <button
            type="button"
            className="subtle-link"
            onClick={() => {
              setYear(initY);
              setMonth(initM);
            }}
          >
            返回今天
          </button>
        </div>

        <div className="calendar-export-controls">
          <label className="material-chip">
            <input
              type="checkbox"
              checked={hideEnded}
              onChange={(e) => setHideEnded(e.target.checked)}
            />
            <span>隐藏已结束</span>
          </label>
          <label className="material-chip">
            <input
              type="checkbox"
              checked={reminderDays.includes(1)}
              onChange={() => toggleReminder(1)}
            />
            <span>提前1天提醒</span>
          </label>
          <label className="material-chip">
            <input
              type="checkbox"
              checked={reminderDays.includes(3)}
              onChange={() => toggleReminder(3)}
            />
            <span>提前3天提醒</span>
          </label>
          <button
            type="button"
            className="primary-button"
            onClick={() =>
              onExportIcs({ onlySelected: false, hideEnded, reminderDays })
            }
          >
            导出全部 .ics
          </button>
          {selectedIds.size > 0 && (
            <button
              type="button"
              className="secondary-button"
              onClick={() =>
                onExportIcs({ onlySelected: true, hideEnded, reminderDays })
              }
            >
              导出选中 ({selectedIds.size}) .ics
            </button>
          )}
        </div>
      </div>

      <p className="subtle-meta" style={{ margin: 0 }}>
        静态 iCalendar（.ics，Asia/Shanghai 时区）导出后可直接导入苹果/安卓/Outlook 系统日历；网站修改日期后不会自动同步，需重新导出导入。
      </p>

      <div className="calendar-layout-grid">
        <div className="calendar-grid-box">
          <div className="calendar-weekdays">
            {WEEKDAYS.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="calendar-days-grid">
            {grid.map((cell, idx) => {
              if (!cell.dateKey) {
                return (
                  <div
                    key={`blank-${idx}`}
                    className="calendar-day-cell out-month"
                    aria-hidden="true"
                  />
                );
              }
              const dayEvents = eventsByDate.get(cell.dateKey) ?? [];
              const isToday = cell.dateKey === todayKey;
              return (
                <div
                  key={cell.dateKey}
                  className={`calendar-day-cell ${isToday ? "is-today" : ""}`}
                >
                  <div className="calendar-day-num">{cell.day}</div>
                  <div className="calendar-day-events">
                    {dayEvents.map((ev) => {
                      const cf = ev.kind === "interview" ? conflicts.get(ev.itemId) : undefined;
                      return (
                        <button
                          key={ev.uid}
                          type="button"
                          className={`cal-event-chip cal-pill-${ev.kind} ${cf ? "cal-pill-conflict" : ""}`}
                          onClick={() => setEditingItemId(ev.itemId)}
                          title={`${KIND_LABEL[ev.kind]}：${ev.schoolName}·${ev.unitName}${ev.timeRange ? ` (${ev.timeRange})` : " (全天)"}`}
                        >
                          <span>
                            {cf ? "⚠ " : ""}
                            {ev.timeRange ? `${ev.timeRange.split("-")[0]} ` : ""}
                            {KIND_LABEL[ev.kind]}·{ev.schoolName}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <aside className="calendar-side-col">
          {editingItem && (
            <section className="overview-card cal-quick-editor">
              <div className="overview-card-head">
                <strong>
                  快速修改：{editingItem.schoolName} · {editingItem.unitName}
                </strong>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setEditingItemId(null)}
                >
                  关闭
                </button>
              </div>
              <label className="field-block">
                <span>报名截止（全天）</span>
                <input
                  type="date"
                  value={editingItem.personalDeadline ?? ""}
                  onChange={(e) =>
                    onUpdateDate(editingItem.id, {
                      personalDeadline: e.target.value || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>笔试日期（全天）</span>
                <input
                  type="date"
                  value={editingItem.examDate ?? ""}
                  onChange={(e) =>
                    onUpdateDate(editingItem.id, {
                      examDate: e.target.value || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>面试日期</span>
                <input
                  type="date"
                  value={editingItem.interviewDate ?? ""}
                  onChange={(e) =>
                    onUpdateDate(editingItem.id, {
                      interviewDate: e.target.value || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>面试具体时段（如 09:00-11:00，留空为全天）</span>
                <input
                  type="text"
                  placeholder="09:00-11:00"
                  value={editingItem.interviewTime ?? ""}
                  onChange={(e) =>
                    onUpdateDate(editingItem.id, {
                      interviewTime: e.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
            </section>
          )}

          <section className="overview-card">
            <h3>未来 7 天日程（{upcoming7.length}）</h3>
            {upcoming7.length === 0 ? (
              <p className="subtle-meta">未来 7 天暂无安排。</p>
            ) : (
              <ul className="overview-list">
                {upcoming7.map((ev) => (
                  <li key={ev.uid} className="overview-row">
                    <div>
                      <span className={`tag cal-pill-${ev.kind}`}>
                        {KIND_LABEL[ev.kind]}
                      </span>{" "}
                      <strong>{ev.date.slice(5)}</strong>
                      {ev.timeRange ? ` ${ev.timeRange}` : " 全天"} · {ev.schoolName}
                    </div>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => setEditingItemId(ev.itemId)}
                    >
                      改
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="overview-card">
            <h3>尚未填日期的申请（{undatedItems.length}）</h3>
            {undatedItems.length === 0 ? (
              <p className="subtle-meta">所有申请均已标注日期。</p>
            ) : (
              <ul className="overview-list">
                {undatedItems.slice(0, 8).map((item) => (
                  <li key={item.id} className="overview-row">
                    <span>
                      {item.schoolName} · {item.unitName}
                    </span>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => onJumpEdit(item.id)}
                    >
                      填日期 →
                    </button>
                  </li>
                ))}
                {undatedItems.length > 8 && (
                  <li className="subtle-meta">另有 {undatedItems.length - 8} 项…</li>
                )}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
