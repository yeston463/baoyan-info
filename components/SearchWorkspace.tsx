"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  buildMonthGrid,
  computeBatchOfficialStatus,
  DEMO_NOW,
  formatDeadlineHint,
  formatDeadlineShort,
  formatMonthLabel,
  getBeijingDateParts,
  getCalendarDateKeyForBatch,
  isBatchUrgent,
  pickPrimaryBatch,
  statusVisualTone,
  toBeijingDateKey,
} from "@/lib/domain";
import { BASELINE_STATS, filterInstitutions } from "@/lib/institutions";
import {
  filterNotices,
  getAllAdmissionYears,
  getAllCityOptions,
  getAllAnnouncementYears,
  getNextUrgentDeadline,
  getNotice,
  notices as allNotices,
} from "@/lib/notices";
import type { Notice, NoticeSort, NoticeTab } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { NoticeDrawer } from "./NoticeDrawer";

const PHASE_OPTIONS = ["全部", "夏令营", "冬令营", "预推免", "正式推免", "补报名"] as const;
const STATUS_OPTIONS = [
  "全部",
  "报名中",
  "开始时间未说明",
  "未开始",
  "招满即止",
  "时间待核实",
  "已截止",
  "已撤销",
] as const;
const TIER_OPTIONS = ["全部", "985", "211", "仅211非985", "双一流"] as const;
const CULTIVATION_OPTIONS = ["全部", "直硕", "直博", "硕博连读"] as const;
const PAGE_SIZE = 6;

const TAB_ITEMS: Array<{ key: NoticeTab; label: string }> = [
  { key: "all", label: "全部" },
  { key: "open", label: "报名中" },
  { key: "recent", label: "近 72 小时" },
  { key: "reference", label: "参考公告" },
];

const SORT_LABELS: Record<NoticeSort, string> = {
  default: "默认排序",
  deadline: "即将截止",
  latest: "最新发布",
};

function NoticeCard({
  notice,
  onPreview,
}: {
  notice: Notice;
  onPreview: (notice: Notice) => void;
}) {
  const { isSaved, getApplication, toggleSave } = useUserStore();
  const primary = pickPrimaryBatch(notice, DEMO_NOW);
  const { batch, status } = primary;
  const tone = statusVisualTone(status);
  const urgent = isBatchUrgent(batch, DEMO_NOW);
  const saved = isSaved(batch.id);
  const tracked = getApplication(batch.id);
  const verifiedChange = notice.changeRecords.find((c) => c.verified);

  return (
    <article className="notice-card" onClick={() => onPreview(notice)}>
      <div className="notice-card-main">
        <div className="notice-card-topline">
          <span className={`status-dot status-${tone}`} aria-hidden />
          <span className={`status-text status-text-${tone}`}>{status}</span>
          <span className="separator">·</span>
          <span>{notice.phase}</span>
          <span className="separator">·</span>
          <span>{notice.tier}</span>
          {notice.batches.length > 1 && (
            <>
              <span className="separator">·</span>
              <span className="inline-meta-tag">{notice.batches.length} 个批次</span>
            </>
          )}
          {verifiedChange && (
            <span className={`inline-change-tag kind-${verifiedChange.kind === "撤销" ? "cancel" : "update"}`}>
              已{verifiedChange.kind}
            </span>
          )}
          {notice.sourceHealthy === false && (
            <span className="inline-change-tag kind-warn">核实中</span>
          )}
        </div>

        <h3>
          <Link
            href={`/notices/${notice.id}`}
            className="notice-title-link"
            onClick={(event) => event.stopPropagation()}
          >
            {notice.title}
          </Link>
        </h3>

        <p className="notice-location">
          <strong>{notice.school}</strong>
          <span>{notice.campus}</span>
          <span>{notice.unit}</span>
          <span>{notice.city}</span>
          <span>{notice.admissionYear ? `${notice.admissionYear} 级` : "入学年未说明"}</span>
        </p>

        <p className="notice-summary">{notice.summary}</p>

        <div className="notice-footer">
          <span>
            原文核对 · {notice.verifiedAt.slice(5)}
            {tracked && <b className="tracked-badge"> · 清单：{tracked.progress}</b>}
          </span>
          <div className="notice-footer-actions">
            <button
              type="button"
              className={`subtle-link ${saved ? "is-saved-text" : ""}`}
              aria-pressed={saved}
              onClick={(event) => {
                event.stopPropagation();
                toggleSave(notice.id, batch.id);
              }}
            >
              {saved ? "已收藏" : "收藏"}
            </button>
            <button
              type="button"
              className="text-button"
              onClick={(event) => {
                event.stopPropagation();
                onPreview(notice);
              }}
            >
              快速预览 <span aria-hidden>→</span>
            </button>
          </div>
        </div>
      </div>

      <div className={`notice-deadline ${urgent ? "urgent" : ""}`}>
        <span className="deadline-kicker">
          {notice.batches.length > 1 ? `${batch.label.split("（")[0]}截止` : "报名截止"}
        </span>
        <strong>{formatDeadlineShort(batch, DEMO_NOW)}</strong>
        <span>{formatDeadlineHint(batch, DEMO_NOW)}</span>
      </div>
    </article>
  );
}

export function SearchWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const query = searchParams.get("q") ?? "";
  const phase = searchParams.get("phase") ?? "全部";
  const tier = searchParams.get("tier") ?? "全部";
  const status = searchParams.get("status") ?? "全部";
  const city = searchParams.get("city") ?? "全部";
  const cultivation = searchParams.get("cultivation") ?? "全部";
  const announcementYear = searchParams.get("announcementYear") ?? "全部";
  const admissionYear = searchParams.get("admissionYear") ?? "全部";
  const includeEnded = searchParams.get("includeEnded") === "1";
  const rawTab = searchParams.get("tab") ?? "all";
  const tab: NoticeTab = TAB_ITEMS.some((t) => t.key === rawTab) ? (rawTab as NoticeTab) : "all";
  const rawSort = searchParams.get("sort") ?? "default";
  const sort: NoticeSort =
    rawSort === "deadline" || rawSort === "latest" || rawSort === "default" ? rawSort : "default";
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const [showMore, setShowMore] = useState(
    Boolean(
      city !== "全部" ||
        cultivation !== "全部" ||
        announcementYear !== "全部" ||
        admissionYear !== "全部" ||
        includeEnded,
    ),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const todayParts = getBeijingDateParts(DEMO_NOW);
  const todayKey = toBeijingDateKey(DEMO_NOW);
  const [calMonth, setCalMonth] = useState({ year: todayParts.year, month: todayParts.month });

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (!value || value === "全部" || (key === "tab" && value === "all") || (key === "sort" && value === "default") || (key === "page" && value === "1") || (key === "includeEnded" && value === "0")) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      if (resetPage && !("page" in patch)) {
        next.delete("page");
      }
      const qs = next.toString();
      router.replace(qs ? `/?${qs}` : "/", { scroll: false });
    },
    [router, searchParams],
  );

  const cityOptions = useMemo(() => ["全部", ...getAllCityOptions()], []);
  const announcementYears = useMemo(() => ["全部", ...getAllAnnouncementYears()], []);
  const admissionYears = useMemo(() => ["全部", ...getAllAdmissionYears()], []);

  const filtered = useMemo(
    () =>
      filterNotices(
        {
          keyword: query,
          phases: phase === "全部" ? [] : [phase],
          statuses: status === "全部" ? [] : [status],
          tier,
          cities: city === "全部" ? [] : [city],
          cultivation: cultivation === "全部" ? [] : [cultivation],
          announcementYear,
          admissionYear,
          includeEnded,
          tab,
          sort,
        },
        DEMO_NOW,
      ),
    [query, phase, status, tier, city, cultivation, announcementYear, admissionYear, includeEnded, tab, sort],
  );

  const tabCounts = useMemo(() => {
    const base = {
      keyword: query,
      phases: phase === "全部" ? [] : [phase],
      statuses: status === "全部" ? [] : [status],
      tier,
      cities: city === "全部" ? [] : [city],
      cultivation: cultivation === "全部" ? [] : [cultivation],
      announcementYear,
      admissionYear,
      includeEnded,
      sort,
    };
    return {
      all: filterNotices({ ...base, tab: "all" }, DEMO_NOW).length,
      open: filterNotices({ ...base, tab: "open" }, DEMO_NOW).length,
      recent: filterNotices({ ...base, tab: "recent" }, DEMO_NOW).length,
      reference: filterNotices({ ...base, tab: "reference" }, DEMO_NOW).length,
    };
  }, [query, phase, status, tier, city, cultivation, announcementYear, admissionYear, includeEnded, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedNotices = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const matchedBaselineInstitutions = useMemo(() => {
    if (!query.trim() || filtered.length > 0) return [];
    return filterInstitutions({ keyword: query }).slice(0, 4);
  }, [query, filtered.length]);

  const eventDateCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const notice of allNotices) {
      if (notice.isReferenceOnly) continue;
      for (const batch of notice.batches) {
        const key = getCalendarDateKeyForBatch(batch);
        if (key) map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return map;
  }, []);

  const miniGrid = useMemo(
    () => buildMonthGrid(calMonth.year, calMonth.month),
    [calMonth.year, calMonth.month],
  );

  const nextDeadline = useMemo(() => getNextUrgentDeadline(DEMO_NOW), []);
  const selectedNotice = selectedId ? getNotice(selectedId) ?? null : null;

  const hasActiveFilters = Boolean(
    query.trim() ||
      phase !== "全部" ||
      tier !== "全部" ||
      status !== "全部" ||
      city !== "全部" ||
      cultivation !== "全部" ||
      announcementYear !== "全部" ||
      admissionYear !== "全部" ||
      includeEnded ||
      tab !== "all",
  );

  const resetAll = () => {
    router.replace("/", { scroll: false });
  };

  const shiftMonth = (delta: number) => {
    setCalMonth((prev) => {
      const date = new Date(Date.UTC(prev.year, prev.month - 1 + delta, 1));
      return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
    });
  };

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const openNoticeCount = allNotices.filter(
    (n) =>
      !n.isReferenceOnly &&
      n.batches.some((b) => {
        const s = computeBatchOfficialStatus(b, DEMO_NOW);
        return s === "报名中" || s === "开始时间未说明";
      }),
  ).length;

  return (
    <>
      <section className="hero-section">
        <div className="hero-copy">
          <p className="eyebrow">全国高校推免信息整理</p>
          <h1>
            先看清截止，
            <br />
            <em>再决定去哪里。</em>
          </h1>
          <p className="hero-intro">
            把夏令营、预推免和正式推免放进同一条时间线。核对官方原文与变更记录，再加入个人申请清单。
          </p>
        </div>

        <div className="hero-aside">
          <div className="hero-stat">
            <strong>{BASELINE_STATS.total211}</strong>
            <span>所 985/211 历史基线（含 {BASELINE_STATS.total985} 所 985）</span>
          </div>
          <div className="hero-stat">
            <strong>{openNoticeCount}</strong>
            <span>条演示通知当前可报名（共 {allNotices.length} 条样例）</span>
          </div>
          <p>
            真实高校来源尚未接入；可先搜索虚构学校走查多批次、延期变更与提醒逻辑，或输入真实校名核对覆盖状态。
          </p>
        </div>
      </section>

      <section className="workspace" id="notices">
        <div className="search-area">
          <div className="section-heading">
            <div>
              <h2>检索保研通知</h2>
            </div>
            <div className="heading-meta">
              <span className="update-note">基准时间 · 2027-06-07 10:00</span>
              <button type="button" className="subtle-link" onClick={copyShareLink}>
                {copiedLink ? "已复制链接" : "复制筛选链接"}
              </button>
            </div>
          </div>

          <form
            className="search-box"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <span className="search-icon" aria-hidden>
              ⌕
            </span>
            <input
              value={query}
              onChange={(event) => updateParams({ q: event.target.value || null })}
              placeholder="搜索学校、简称、院系、专业或代码（如：计算机 985、云岫、081200）"
              aria-label="搜索学校、简称、院系、专业或通知标题"
            />
            {query && (
              <button
                type="button"
                className="clear-search"
                onClick={() => updateParams({ q: null })}
                aria-label="清空搜索词"
              >
                ×
              </button>
            )}
            <button type="submit" className="search-button">
              搜索
            </button>
          </form>

          <div className="filter-row" aria-label="筛选条件">
            <FilterSelect
              label="项目阶段"
              value={phase}
              options={PHASE_OPTIONS}
              onChange={(value) => updateParams({ phase: value })}
            />
            <FilterSelect
              label="学校层级"
              value={tier}
              options={TIER_OPTIONS}
              onChange={(value) => updateParams({ tier: value })}
            />
            <FilterSelect
              label="报名状态"
              value={status}
              options={STATUS_OPTIONS}
              onChange={(value) => updateParams({ status: value })}
            />
            <button
              type="button"
              className={`more-filter-button ${showMore ? "selected" : ""}`}
              aria-expanded={showMore}
              onClick={() => setShowMore((prev) => !prev)}
            >
              更多筛选 <span aria-hidden>{showMore ? "−" : "+"}</span>
            </button>
            {hasActiveFilters && (
              <button type="button" className="reset-button" onClick={resetAll}>
                清空条件
              </button>
            )}
          </div>

          {showMore && (
            <div className="more-filters-panel">
              <FilterSelect
                label="地区"
                value={city}
                options={cityOptions}
                onChange={(value) => updateParams({ city: value })}
              />
              <FilterSelect
                label="培养类型"
                value={cultivation}
                options={CULTIVATION_OPTIONS}
                onChange={(value) => updateParams({ cultivation: value })}
              />
              <FilterSelect
                label="公告年份"
                value={announcementYear}
                options={announcementYears}
                onChange={(value) => updateParams({ announcementYear: value })}
              />
              <FilterSelect
                label="入学年份"
                value={admissionYear}
                options={admissionYears}
                onChange={(value) => updateParams({ admissionYear: value })}
              />
              <label className="checkbox-chip">
                <input
                  type="checkbox"
                  checked={includeEnded}
                  onChange={(event) =>
                    updateParams({ includeEnded: event.target.checked ? "1" : "0" })
                  }
                />
                <span>含已截止 / 已撤销</span>
              </label>
            </div>
          )}
        </div>

        <div className="content-grid">
          <div className="results-column">
            <div className="results-meta">
              <div className="tabs" role="tablist" aria-label="通知分类">
                {TAB_ITEMS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.key}
                    className={tab === item.key ? "active" : undefined}
                    onClick={() => updateParams({ tab: item.key })}
                  >
                    {item.label} <span>{tabCounts[item.key]}</span>
                  </button>
                ))}
              </div>

              <label className="sort-select">
                <span className="sr-only">排序方式</span>
                <select
                  value={sort}
                  onChange={(event) => updateParams({ sort: event.target.value })}
                  aria-label="排序方式"
                >
                  {(Object.keys(SORT_LABELS) as NoticeSort[]).map((key) => (
                    <option key={key} value={key}>
                      {SORT_LABELS[key]}
                    </option>
                  ))}
                </select>
                <span className="select-arrow" aria-hidden>
                  ⌄
                </span>
              </label>
            </div>

            <div className="result-list">
              {pagedNotices.length > 0 ? (
                pagedNotices.map((notice) => (
                  <NoticeCard
                    key={notice.id}
                    notice={notice}
                    onPreview={(target) => setSelectedId(target.id)}
                  />
                ))
              ) : matchedBaselineInstitutions.length > 0 ? (
                <div className="empty-state state-pending">
                  <div className="empty-mark">待</div>
                  <h3>该校来源尚待核对（不是“暂无招生”）</h3>
                  <p>
                    “{query.trim()}”已命中教育部 112 / 39 基线名单，但当前尚未接入该校真实官方通知与院系栏目。
                  </p>
                  <div className="baseline-hit-list">
                    {matchedBaselineInstitutions.map((inst) => (
                      <span key={inst.id} className="tag">
                        {inst.id} {inst.canonicalName}
                        {inst.needsMultiCampusCheck ? "（多校区重点核对）" : ""}
                      </span>
                    ))}
                  </div>
                  <div className="empty-actions">
                    <Link
                      href={`/coverage?q=${encodeURIComponent(query.trim())}`}
                      className="primary-button"
                    >
                      查看该校覆盖状态 →
                    </Link>
                    <button type="button" className="secondary-button" onClick={resetAll}>
                      返回演示通知
                    </button>
                  </div>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-mark">—</div>
                  <h3>已核对演示样例，暂无匹配通知</h3>
                  <p>试试换个关键词（如“计算机”“北原”“直博”），或放宽筛选条件、勾选“含已截止”。</p>
                  <div className="empty-actions">
                    <button type="button" className="secondary-button" onClick={resetAll}>
                      清空筛选条件
                    </button>
                    <Link href="/coverage" className="subtle-link">
                      查看院校覆盖说明 →
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <div className="list-footer">
              <span>
                共 {filtered.length} 条匹配 · 当前第 {safePage} / {totalPages} 页
                {tab === "all" && !includeEnded && "（默认隐藏已结束项目）"}
              </span>
              {totalPages > 1 && (
                <div className="pagination">
                  <button
                    type="button"
                    className="page-btn"
                    disabled={safePage <= 1}
                    onClick={() => updateParams({ page: String(safePage - 1) }, false)}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="page-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => updateParams({ page: String(safePage + 1) }, false)}
                  >
                    下一页
                  </button>
                </div>
              )}
            </div>
          </div>

          <aside className="sidebar">
            <section className="side-card calendar-card" aria-label="快速截止日历">
              <div className="side-card-head">
                <div>
                  <h3>{formatMonthLabel(calMonth.year, calMonth.month)}</h3>
                  <p className="side-sub">按报名截止日期聚合</p>
                </div>
                <div className="month-nav-group">
                  <button
                    type="button"
                    className="month-arrow"
                    aria-label="上个月"
                    onClick={() => shiftMonth(-1)}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="month-arrow"
                    aria-label="下个月"
                    onClick={() => shiftMonth(1)}
                  >
                    ›
                  </button>
                </div>
              </div>

              <div className="weekdays" aria-hidden>
                {["一", "二", "三", "四", "五", "六", "日"].map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>

              <div className="mini-calendar">
                {miniGrid.map((cell, index) => {
                  if (!cell.dateKey || !cell.day) {
                    return <span key={`empty-${index}`} className="cal-empty" aria-hidden />;
                  }
                  const count = eventDateCounts.get(cell.dateKey) ?? 0;
                  const isToday = cell.dateKey === todayKey;
                  return (
                    <Link
                      key={cell.dateKey}
                      href={`/calendar?date=${cell.dateKey}`}
                      className={`cal-day-link ${isToday ? "today" : ""} ${count > 0 ? "has-event" : ""}`}
                      aria-label={`${cell.dateKey}${count > 0 ? `，${count} 个批次截止` : ""}${isToday ? "（今天）" : ""}`}
                    >
                      {cell.day}
                    </Link>
                  );
                })}
              </div>

              <div className="calendar-caption">
                <span>
                  <i className="legend-dot accent" /> 有报名截止
                </span>
                <span>
                  <i className="legend-dot ring" /> 今天
                </span>
              </div>
              <Link href="/calendar" className="full-width-button">
                打开完整日历 <span aria-hidden>→</span>
              </Link>
            </section>

            {nextDeadline && (
              <section className="side-card deadline-card">
                <p className="eyebrow">最近截止</p>
                <p className="deadline-school">
                  {nextDeadline.notice.school} · {nextDeadline.notice.unit}
                </p>
                <strong>{formatDeadlineShort(nextDeadline.batch, DEMO_NOW)}</strong>
                <span>
                  {nextDeadline.notice.title} · {nextDeadline.batch.label}
                </span>
                <div className="deadline-card-links">
                  <button
                    type="button"
                    className="subtle-link"
                    onClick={() => setSelectedId(nextDeadline.notice.id)}
                  >
                    快速预览 →
                  </button>
                  <Link href={`/notices/${nextDeadline.notice.id}`} className="subtle-link">
                    独立详情 ↗
                  </Link>
                </div>
              </section>
            )}

            <section className="side-card coverage-card">
              <div className="coverage-icon" aria-hidden>
                112
              </div>
              <div>
                <h3>院校覆盖基线</h3>
                <p>
                  已导入教育部 112 个 211 / 39 个 985 历史校名基线；院系与来源台账正在逐校核定，当前不展示虚构 100%。
                </p>
                <Link href="/coverage" className="subtle-link">
                  查看覆盖说明 →
                </Link>
              </div>
            </section>
          </aside>
        </div>
      </section>

      <NoticeDrawer notice={selectedNotice} onClose={() => setSelectedId(null)} />
    </>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="filter-select">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <span className="select-arrow" aria-hidden>
        ⌄
      </span>
    </label>
  );
}
