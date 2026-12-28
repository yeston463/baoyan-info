"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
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
import type { CoverageStats, Notice, NoticeSort, NoticeTab } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { NoticeDrawer } from "./NoticeDrawer";

type DirectoryHit = {
  unitId: string;
  institutionId: string;
  schoolName: string;
  moe985: boolean;
  province: string;
  city: string;
  campusName: string;
  unitName: string;
  unitType: string;
  isTuimianColumn: boolean;
  sourceCount: number;
  url: string | null;
  enabled: boolean;
};

type ShadowCandidate = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe985: boolean;
  campusName: string;
  unitName: string;
  city: string;
  title: string;
  sourceUrl: string;
  publishedAtRaw: string | null;
  retrievedAt: string | null;
  reasonCode: string;
  dateCandidates: Array<{ purpose?: string; raw_text?: string; precision?: string }>;
  status: string;
};

type ExtendedTab = NoticeTab | "shadow";

const REASON_LABELS: Record<string, string> = {
  unverified_source: "来源待核验",
  deadline_unknown: "截止时间待核",
  deadline_conflict: "日期冲突",
  missing_evidence: "待补证据",
  missing_required_identity: "缺字段依据",
  attachment_only_unread: "正文指向附件",
  shadow_mode_candidate: "试跑候选",
  revocation_or_filled_verify: "疑似撤销/额满",
};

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

const TAB_ITEMS: Array<{ key: ExtendedTab; label: string }> = [
  { key: "shadow", label: "官网试跑" },
  { key: "all", label: "已核验通知" },
  { key: "open", label: "报名中" },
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
  const rawTab = searchParams.get("tab") ?? "shadow";
  const tab: ExtendedTab = TAB_ITEMS.some((t) => t.key === rawTab) ? (rawTab as ExtendedTab) : "shadow";
  const rawSort = searchParams.get("sort") ?? "default";
  const sort: NoticeSort =
    rawSort === "deadline" || rawSort === "latest" || rawSort === "default" ? rawSort : "default";
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const [liveStats, setLiveStats] = useState<CoverageStats | null>(null);
  const [dirHits, setDirHits] = useState<DirectoryHit[]>([]);
  const [dirTotal, setDirTotal] = useState(0);
  const [shadowItems, setShadowItems] = useState<ShadowCandidate[]>([]);
  const [shadowTotal, setShadowTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/coverage", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { stats?: CoverageStats; meta?: { live?: boolean } } | null) => {
        if (!cancelled && payload?.meta?.live && payload.stats) {
          setLiveStats(payload.stats);
        }
      })
      .catch(() => null);
    fetch("/api/shadow-candidates?limit=30", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: ShadowCandidate[]; total?: number } | null) => {
        if (!cancelled && payload?.data) {
          setShadowItems(payload.data);
          setShadowTotal(payload.total ?? payload.data.length);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`/api/directory/search?q=${encodeURIComponent(trimmed)}&limit=8`, {
        cache: "no-store",
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { data?: DirectoryHit[]; total?: number } | null) => {
          if (!cancelled && payload?.data) {
            setDirHits(payload.data);
            setDirTotal(payload.total ?? payload.data.length);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setDirHits([]);
            setDirTotal(0);
          }
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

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

  const today = useMemo(() => new Date(), []);
  const todayParts = getBeijingDateParts(today);
  const todayKey = toBeijingDateKey(today);
  const [calMonth, setCalMonth] = useState({ year: todayParts.year, month: todayParts.month });

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (!value || value === "全部" || (key === "tab" && value === "shadow") || (key === "sort" && value === "default") || (key === "page" && value === "1") || (key === "includeEnded" && value === "0")) {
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
          tab: tab === "shadow" ? "all" : tab,
          sort,
        },
        DEMO_NOW,
      ),
    [query, phase, status, tier, city, cultivation, announcementYear, admissionYear, includeEnded, tab, sort],
  );

  const filteredShadow = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return shadowItems;
    return shadowItems.filter((item) => {
      const hay = [item.schoolName, item.institutionId, item.unitName, item.city, item.title, item.sourceUrl]
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [shadowItems, query]);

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
      shadow: filteredShadow.length,
    };
  }, [query, phase, status, tier, city, cultivation, announcementYear, admissionYear, includeEnded, sort, filteredShadow.length]);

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
            <strong>
              {liveStats
                ? (liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN")
                : BASELINE_STATS.total211}
            </strong>
            <span>
              {liveStats
                ? `个候选二级学院（${liveStats.total211} 所 985/211 · ${liveStats.totalTuimianColumns ?? 0} 条推免专栏）`
                : `所 985/211 历史基线（含 ${BASELINE_STATS.total985} 所 985）`}
            </span>
          </div>
          <div className="hero-stat">
            <strong>{shadowTotal > 0 ? shadowTotal : openNoticeCount}</strong>
            <span>
              {shadowTotal > 0
                ? "条真实官网试跑候选待复核（正式启用来源 0）"
                : "条已核验正式通知（请先运行采集核验）"}
            </span>
          </div>
          <p>
            {liveStats ? (
              <>
                已录入真实高校、二级学院与推免专栏入口；输入校名或学院可直接查官方直链，或前往{" "}
                <Link href="/coverage" className="subtle-link">
                  院校覆盖页 →
                </Link>
              </>
            ) : (
              "仅展示真实官方来源与试跑候选；输入真实校名可查看覆盖状态。"
            )}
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
              <span className="update-note">北京时间 · {todayKey}</span>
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
              placeholder="搜索真实高校、简称、二级学院或通知（如：清华 计算机、复旦 医学、地大）"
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
              {tab === "shadow" ? (
                <>
                  {query.trim() && dirHits.length > 0 && (
                    <section className="inline-directory-box">
                      <div className="inline-directory-head">
                        <strong>
                          命中 {dirTotal} 个真实高校院系 / 推免专栏（待核验 · 直链官方）
                        </strong>
                        <Link
                          href={`/coverage?q=${encodeURIComponent(query.trim())}`}
                          className="subtle-link"
                        >
                          查看全部 →
                        </Link>
                      </div>
                      <div className="inline-directory-grid">
                        {dirHits.slice(0, 6).map((hit) => (
                          <a
                            key={hit.unitId}
                            href={hit.url ?? `/coverage?q=${encodeURIComponent(hit.institutionId)}`}
                            target={hit.url ? "_blank" : undefined}
                            rel={hit.url ? "noreferrer" : undefined}
                            className="inline-dir-chip"
                          >
                            <span className={`tag ${hit.isTuimianColumn ? "tag-accent" : ""}`}>
                              {hit.isTuimianColumn ? "推免专栏" : hit.moe985 ? "985" : "211"}
                            </span>
                            <strong>
                              {hit.schoolName} · {hit.unitName}
                            </strong>
                          </a>
                        ))}
                      </div>
                    </section>
                  )}
                  {filteredShadow.length > 0 ? (
                  <>
                    <div className="live-ledger-banner offline" role="status">
                      <span className="tag tag-status-warn">真实官网试跑 · 待人工核验</span>
                      <span>
                        以下标题与原文链接由 shadow mode 从各校官方公开推免专栏抓取入库，未开启自动发布，也不作为已确认截止日期依据。
                      </span>
                    </div>
                    {filteredShadow.map((item) => (
                      <article key={item.id} className="notice-card shadow-notice-card">
                        <div className="notice-card-main">
                          <div className="notice-card-topline">
                            <span className="status-dot status-warn" aria-hidden />
                            <span className="status-text status-text-warn">
                              {REASON_LABELS[item.reasonCode] ?? "待复核"}
                            </span>
                            <span className="separator">·</span>
                            <span>{item.moe985 ? "985" : "211"}</span>
                            <span className="separator">·</span>
                            <span>Shadow Mode</span>
                          </div>
                          <h3>
                            <a
                              href={item.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="notice-title-link"
                            >
                              {item.title} ↗
                            </a>
                          </h3>
                          <p className="notice-location">
                            <strong>
                              {item.institutionId} {item.schoolName}
                            </strong>
                            <span>{item.campusName}</span>
                            <span>{item.unitName}</span>
                            <span>{item.city}</span>
                          </p>
                          {item.dateCandidates.length > 0 && (
                            <p className="notice-summary">
                              原文提及日期线索：
                              {item.dateCandidates
                                .map((d) => `${d.purpose ?? "时间"}：${d.raw_text ?? ""}`)
                                .join(" · ")}
                            </p>
                          )}
                          <div className="notice-footer">
                            <span>
                              抓取日期线索 · {item.publishedAtRaw ?? "原文未注明"}
                            </span>
                            <a
                              href={item.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-button"
                            >
                              查看官方原文 ↗
                            </a>
                          </div>
                        </div>
                        <div className="notice-deadline">
                          <span className="deadline-kicker">核验状态</span>
                          <strong>待复核</strong>
                          <span>未启用提醒</span>
                        </div>
                      </article>
                    ))}
                  </>
                ) : (
                  <div className="empty-state">
                    <div className="empty-mark">待</div>
                    <h3>暂无匹配的官网试跑候选</h3>
                    <p>可清空搜索词查看全部已抓取的真实官网候选通知，或前往院校覆盖页浏览全部 112 所高校与二级学院。</p>
                    <div className="empty-actions">
                      <button type="button" className="secondary-button" onClick={resetAll}>
                        清空筛选条件
                      </button>
                      <Link href="/coverage" className="subtle-link">
                        查看院校覆盖清册 →
                      </Link>
                    </div>
                  </div>
                )}
                </>
              ) : pagedNotices.length > 0 ? (
                <>
                  {query.trim() && dirHits.length > 0 && (
                    <section className="inline-directory-box">
                      <div className="inline-directory-head">
                        <strong>
                          同时命中 {dirTotal} 个真实高校院系 / 推免专栏（待核验 · 直链官方）
                        </strong>
                        <Link
                          href={`/coverage?q=${encodeURIComponent(query.trim())}`}
                          className="subtle-link"
                        >
                          查看全部 →
                        </Link>
                      </div>
                      <div className="inline-directory-grid">
                        {dirHits.slice(0, 4).map((hit) => (
                          <a
                            key={hit.unitId}
                            href={hit.url ?? `/coverage?q=${encodeURIComponent(hit.institutionId)}`}
                            target={hit.url ? "_blank" : undefined}
                            rel={hit.url ? "noreferrer" : undefined}
                            className="inline-dir-chip"
                          >
                            <span className={`tag ${hit.isTuimianColumn ? "tag-accent" : ""}`}>
                              {hit.isTuimianColumn ? "推免专栏" : hit.moe985 ? "985" : "211"}
                            </span>
                            <strong>
                              {hit.schoolName} · {hit.unitName}
                            </strong>
                          </a>
                        ))}
                      </div>
                    </section>
                  )}
                  {pagedNotices.map((notice) => (
                    <NoticeCard
                      key={notice.id}
                      notice={notice}
                      onPreview={(target) => setSelectedId(target.id)}
                    />
                  ))}
                </>
              ) : query.trim() && dirHits.length > 0 ? (
                <div className="empty-state state-pending directory-result-card">
                  <div className="empty-mark">校</div>
                  <h3>已命中 {dirTotal} 个真实高校院系与推免专栏（待人工核验）</h3>
                  <p>
                    “{query.trim()}”尚未有已核验上线的保研通知正文，以下为 PostgreSQL 16 中已录入的真实官方入口：
                  </p>
                  <ul className="college-list home-dir-list">
                    {dirHits.map((hit) => (
                      <li key={hit.unitId} className="college-row">
                        <div className="college-row-main">
                          <span className={`tag ${hit.isTuimianColumn ? "tag-accent" : ""}`}>
                            {hit.isTuimianColumn ? "推免专栏" : hit.moe985 ? "985" : "211"}
                          </span>
                          <strong>
                            {hit.institutionId} {hit.schoolName} · {hit.unitName}
                          </strong>
                          <span className="college-campus">{hit.campusName}</span>
                        </div>
                        {hit.url && (
                          <a
                            href={hit.url}
                            target="_blank"
                            rel="noreferrer"
                            className="subtle-link college-link"
                          >
                            {hit.url} ↗
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="empty-actions">
                    <Link
                      href={`/coverage?q=${encodeURIComponent(query.trim())}`}
                      className="primary-button"
                    >
                      展开全部院系清册 →
                    </Link>
                    <button type="button" className="secondary-button" onClick={resetAll}>
                      返回官网试跑
                    </button>
                  </div>
                </div>
              ) : matchedBaselineInstitutions.length > 0 ? (
                <div className="empty-state state-pending">
                  <div className="empty-mark">待</div>
                  <h3>该校来源尚待核对（不是“暂无招生”）</h3>
                  <p>
                    “{query.trim()}”已命中教育部 112 / 39 基线名单，但当前尚未完成正式通知人工核验上线。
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
                      返回官网试跑
                    </button>
                  </div>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-mark">待</div>
                  <h3>暂无已核验上线的正式保研通知</h3>
                  <p>
                    虚构演示数据已全部移除。你可以切换「官网试跑」查看真实抓取的待复核公告，或前往院校覆盖页浏览全部 112 所高校与二级学院。
                  </p>
                  <div className="empty-actions">
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => updateParams({ tab: "shadow" })}
                    >
                      查看官网试跑 ({filteredShadow.length})
                    </button>
                    <Link href="/coverage" className="secondary-button">
                      浏览 112 所高校与院系 →
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {tab === "shadow" ? (
              <div className="list-footer">
                <span>
                  共 {filteredShadow.length} 条真实官网试跑候选（待人工核验 · 未启用自动发布）
                </span>
              </div>
            ) : (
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
            )}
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
