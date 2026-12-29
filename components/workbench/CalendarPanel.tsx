"use client";

import { useMemo, useState } from "react";
import { buildMonthGrid } from "@/lib/domain";
import { useUserPreferences } from "@/lib/preferences-store";
import type { FollowedCollegeItem } from "@/lib/validation";
import {
  buildCalendarEvents,
  type ConflictInfo,
  type WorkbenchCalendarEvent,
} from "@/lib/workbench";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const KIND_LABEL = {
  deadline: "截止",
  material_deadline: "材料",
  exam: "笔试",
  interview: "面试",
} as const;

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
        | "personalDeadline"
        | "personalDeadlineTime"
        | "examDate"
        | "interviewDate"
        | "interviewTime"
      >
    >,
  ) => void;
  onExportIcs: (opts: {
    onlySelected: boolean;
    hideEnded: boolean;
    reminderDays: number[];
  }) => void;
  onJumpEdit: (id: string) => void;
}) {
  const { prefs, toggleReminderDay, setHideEndedInCalendar } = useUserPreferences();
  const [initY, initM] = todayKey.split("-").map(Number);
  const [year, setYear] = useState(initY || 2026);
  const [month, setMonth] = useState(initM || 12);
  const hideEnded = prefs.hideEndedInCalendar;
  const reminderDays = prefs.reminderDaysBefore;
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [mobileShowGrid, setMobileShowGrid] = useState(false);

  const [addKind, setAddKind] = useState<"deadline" | "exam" | "interview">("deadline");
  const [addTargetId, setAddTargetId] = useState<string>("");
  const [addTimeText, setAddTimeText] = useState<string>("");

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

  // 按日聚合的近期/当月全部日程（手机默认视图）
  const agendaByDate = useMemo(() => {
    const upcomingOrCurrent = events.filter(
      (ev) => (ev.daysLeft !== null && ev.daysLeft >= -1) || ev.date.startsWith(`${year}-${String(month).padStart(2, "0")}`),
    );
    const map = new Map<string, WorkbenchCalendarEvent[]>();
    for (const ev of upcomingOrCurrent) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [events, year, month]);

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

  const selectedDayEvents = selectedDateKey ? eventsByDate.get(selectedDateKey) ?? [] : [];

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

  const resetToday = () => {
    const [y, m] = todayKey.split("-").map(Number);
    setYear(y || 2026);
    setMonth(m || 12);
    setSelectedDateKey(todayKey);
  };

  const toggleReminder = (d: number) => {
    toggleReminderDay(d);
  };

  const handleQuickAddForDate = () => {
    if (!selectedDateKey) return;
    const targetId = addTargetId || items[0]?.id;
    if (!targetId) return;
    const cleanTime = addTimeText.trim().replace("：", ":");
    if (addKind === "deadline") {
      onUpdateDate(targetId, {
        personalDeadline: selectedDateKey,
        personalDeadlineTime:
          /^([01]\d|2[0-3]):[0-5]\d$/.test(cleanTime) ? cleanTime : undefined,
      });
    } else if (addKind === "exam") {
      onUpdateDate(targetId, { examDate: selectedDateKey });
    } else {
      onUpdateDate(targetId, {
        interviewDate: selectedDateKey,
        interviewTime: cleanTime || undefined,
      });
    }
    setAddTimeText("");
  };

  return (
    <div className="calendar-workbench">
      <div className="calendar-workbench-bar">
        <div className="calendar-nav-group">
          <button
            type="button"
            className="secondary-button compact-btn"
            onClick={() => shiftMonth(-1)}
            aria-label="上个月"
          >
            ‹ 上月
          </button>
          <strong className="calendar-month-title">
            {year} 年 {month} 月
          </strong>
          <button
            type="button"
            className="secondary-button compact-btn"
            onClick={() => shiftMonth(1)}
            aria-label="下个月"
          >
            下月 ›
          </button>
          <button
            type="button"
            className="toggle-chip"
            onClick={resetToday}
          >
            今天
          </button>
          <button
            type="button"
            className="toggle-chip mobile-table-toggle"
            onClick={() => setMobileShowGrid((v) => !v)}
          >
            {mobileShowGrid ? "看日程列表" : "看月历网格"}
          </button>
        </div>

        <div className="calendar-ics-group">
          <label className="calendar-check-opt">
            <input
              type="checkbox"
              checked={hideEnded}
              onChange={(e) => setHideEndedInCalendar(e.target.checked)}
            />
            <span>隐藏已结束</span>
          </label>
          <label className="calendar-check-opt">
            <input
              type="checkbox"
              checked={reminderDays.includes(7)}
              onChange={() => toggleReminder(7)}
            />
            <span>前7天</span>
          </label>
          <label className="calendar-check-opt">
            <input
              type="checkbox"
              checked={reminderDays.includes(3)}
              onChange={() => toggleReminder(3)}
            />
            <span>前3天</span>
          </label>
          <label className="calendar-check-opt">
            <input
              type="checkbox"
              checked={reminderDays.includes(1)}
              onChange={() => toggleReminder(1)}
            />
            <span>前1天</span>
          </label>
          <button
            type="button"
            className="primary-button compact-btn"
            onClick={() =>
              onExportIcs({ onlySelected: false, hideEnded, reminderDays })
            }
          >
            导出 .ics
          </button>
          {selectedIds.size > 0 && (
            <button
              type="button"
              className="secondary-button compact-btn"
              onClick={() =>
                onExportIcs({ onlySelected: true, hideEnded, reminderDays })
              }
            >
              导出选中 ({selectedIds.size})
            </button>
          )}
        </div>
      </div>

      {/* 明确说明静态导出、时区、全天提醒行为及动态订阅缺项门禁 */}
      <p className="subtle-meta" style={{ margin: 0 }}>
        时区 Asia/Shanghai（北京时间）；未填具体时刻保留全天（不默填 00:00/23:59）。提醒预览：
        {reminderDays.length > 0
          ? `提前 ${reminderDays.join("、")} 天`
          : "无提前提醒"}
        （全天参考时刻 {prefs.allDayReminderTime}，实际触发由系统日历客户端决定）。静态 .ics 改期后需重新导出导入。
      </p>

      <details className="cal-sub-gate">
        <summary>
          动态日历订阅（暂未开放 · 安全门禁已关闭）
        </summary>
        <div className="updates-disclosure-body">
          <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
            为防止个人申请日程泄露，动态订阅链接当前保持关闭，开放前需满足以下三项能力：
          </p>
          <ul className="admin-mini-list">
            <li>独立鉴权只读令牌表与数据库迁移（当前生产 Neon 尚未部署令牌表）。</li>
            <li>单条订阅链接即时撤销 / 轮换能力。</li>
            <li>服务端严格脱敏（排除导师联系记录、同步码与私密备注）。</li>
          </ul>
          <button type="button" className="secondary-button compact-btn" disabled>
            生成动态订阅链接（暂不可用）
          </button>
        </div>
      </details>

      {/* 手机默认：按日排列近期与当月日程 */}
      {!mobileShowGrid && (
        <section className="mobile-agenda-list" aria-label="按日排列的日程列表">
          {agendaByDate.length === 0 ? (
            <p className="subtle-meta">暂无已填写日期的近期日程。</p>
          ) : (
            agendaByDate.map(([dateKey, dayEvents]) => (
              <div key={dateKey} className="mobile-agenda-day">
                <div className="mobile-agenda-day-head">
                  <strong>
                    {dateKey}
                    {dateKey === todayKey ? "（今天）" : ""}
                  </strong>
                  <button
                    type="button"
                    className="subtle-link"
                    onClick={() => setSelectedDateKey(dateKey)}
                  >
                    + 加事件
                  </button>
                </div>
                <ul className="overview-list">
                  {dayEvents.map((ev) => {
                    const cf = ev.kind === "interview" ? conflicts.get(ev.itemId) : undefined;
                    return (
                      <li
                        key={ev.uid}
                        className={`overview-row ${ev.ended ? "event-ended-row" : ""} ${cf ? "overview-row-danger" : ""}`}
                      >
                        <div>
                          <div className="detail-tags">
                            <span className={`tag cal-pill-${ev.kind}`}>
                              {KIND_LABEL[ev.kind]}
                            </span>
                            <span className="subtle-meta">
                              {ev.timeRange ?? "全天（时刻未填）"}
                            </span>
                            {ev.batchLabel && <span className="tag">{ev.batchLabel}</span>}
                            {cf && (
                              <span className="tag conflict-badge">
                                {cf.level === "exact" ? "时间冲突" : "可能冲突"}
                              </span>
                            )}
                          </div>
                          <strong>
                            {ev.schoolName} · {ev.unitName}
                          </strong>
                        </div>
                        <button
                          type="button"
                          className="secondary-button compact-btn"
                          onClick={() => setEditingItemId(ev.itemId)}
                        >
                          编辑
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </section>
      )}

      <div className={`calendar-layout-grid ${!mobileShowGrid ? "hide-grid-mobile" : ""}`}>
        <div>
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
                const isSelected = cell.dateKey === selectedDateKey;
                return (
                  <div
                    key={cell.dateKey}
                    role="button"
                    tabIndex={0}
                    className={`calendar-day-cell ${isToday ? "is-today" : ""} ${isSelected ? "is-selected-day" : ""}`}
                    onClick={() => setSelectedDateKey(cell.dateKey)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedDateKey(cell.dateKey);
                      }
                    }}
                    aria-label={`${cell.dateKey}，${dayEvents.length} 条日程`}
                  >
                    <div className="calendar-day-num">{cell.day}</div>
                    <div className="calendar-day-events">
                      {dayEvents.map((ev) => {
                        const cf = ev.kind === "interview" ? conflicts.get(ev.itemId) : undefined;
                        return (
                          <button
                            key={ev.uid}
                            type="button"
                            className={`cal-event-chip cal-pill-${ev.kind} ${cf ? "cal-pill-conflict" : ""} ${ev.ended ? "cal-pill-ended" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDateKey(ev.date);
                              setEditingItemId(ev.itemId);
                            }}
                            title={`${KIND_LABEL[ev.kind]}：${ev.schoolName}·${ev.unitName}${ev.timeRange ? ` (${ev.timeRange})` : " (全天)"}`}
                          >
                            <span>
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

          {/* 点击某天展开当天全部事件与快捷添加 */}
          {selectedDateKey && (
            <section className="overview-card cal-day-detail-card" aria-label="当天日程详情">
              <div className="overview-card-head">
                <h3>{selectedDateKey} 当天日程（{selectedDayEvents.length}）</h3>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setSelectedDateKey(null)}
                >
                  收起
                </button>
              </div>
              {selectedDayEvents.length > 0 && (
                <ul className="overview-list">
                  {selectedDayEvents.map((ev) => {
                    const cf = ev.kind === "interview" ? conflicts.get(ev.itemId) : undefined;
                    return (
                      <li key={ev.uid} className={`overview-row ${ev.ended ? "event-ended-row" : ""}`}>
                        <div>
                          <span className={`tag cal-pill-${ev.kind}`}>{KIND_LABEL[ev.kind]}</span>{" "}
                          <strong>
                            {ev.schoolName} · {ev.unitName}
                          </strong>
                          <span className="subtle-meta">
                            {ev.timeRange ?? "全天（时刻未填）"}
                            {ev.batchLabel ? ` · ${ev.batchLabel}` : ""}
                            {cf ? ` · ${cf.level === "exact" ? "时间冲突" : "可能冲突"}` : ""}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="secondary-button compact-btn"
                          onClick={() => setEditingItemId(ev.itemId)}
                        >
                          编辑
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {items.length > 0 && (
                <div className="cal-add-for-day">
                  <select
                    className="compact-filter-select"
                    value={addTargetId || items[0].id}
                    onChange={(e) => setAddTargetId(e.target.value)}
                    aria-label="选择申请项目"
                  >
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.schoolName} · {it.unitName}
                        {it.batchLabel ? `（${it.batchLabel}）` : ""}
                      </option>
                    ))}
                  </select>
                  <select
                    className="compact-filter-select"
                    value={addKind}
                    onChange={(e) => setAddKind(e.target.value as typeof addKind)}
                    aria-label="事件类型"
                  >
                    <option value="deadline">报名截止</option>
                    <option value="exam">笔试日期</option>
                    <option value="interview">面试日期</option>
                  </select>
                  {addKind !== "exam" && (
                    <input
                      type="text"
                      className="compact-filter-select"
                      placeholder={
                        addKind === "deadline"
                          ? "具体时刻(可空) 如 17:00"
                          : "时段(可空) 09:00-11:00"
                      }
                      value={addTimeText}
                      onChange={(e) => setAddTimeText(e.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    className="primary-button compact-btn"
                    onClick={handleQuickAddForDate}
                  >
                    添加到此日
                  </button>
                </div>
              )}
            </section>
          )}
        </div>

        <aside className="calendar-side-col">
          {editingItem && (
            <section className="overview-card cal-quick-editor">
              <div className="overview-card-head">
                <strong>
                  编辑：{editingItem.schoolName} · {editingItem.unitName}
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
                <span>报名截止日期</span>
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
                <span>截止具体时刻（可留空保留全天）</span>
                <input
                  type="time"
                  value={editingItem.personalDeadlineTime ?? ""}
                  onChange={(e) =>
                    onUpdateDate(editingItem.id, {
                      personalDeadlineTime: e.target.value || undefined,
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
                <span>面试时段（如 09:00-11:00，留空为全天）</span>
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
              <p className="subtle-meta">未来 7 天暂无自填日程。</p>
            ) : (
              <ul className="overview-list">
                {upcoming7.map((ev) => (
                  <li key={ev.uid} className={`overview-row ${ev.ended ? "event-ended-row" : ""}`}>
                    <div>
                      <span className={`tag cal-pill-${ev.kind}`}>
                        {KIND_LABEL[ev.kind]}
                      </span>{" "}
                      <strong>{ev.date.slice(5)}</strong>
                      {ev.timeRange ? ` ${ev.timeRange}` : " 全天"} · {ev.schoolName} {ev.unitName}
                    </div>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => setEditingItemId(ev.itemId)}
                    >
                      编辑
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="overview-card">
            <h3>尚未填日期（{undatedItems.length}）</h3>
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
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
