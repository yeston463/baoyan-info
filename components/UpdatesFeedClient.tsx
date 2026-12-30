"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvedAmbiguousMatch } from "@/lib/directory-search";
import { toBeijingDateKey } from "@/lib/domain";
import { buildFollowTargetsSummary } from "@/lib/follow-scope";
import {
  buildAnnouncementSourceKey,
  useFollowedColleges,
} from "@/lib/followed-store";
import type { UpdateSortMode } from "@/lib/updates-date";
import { useReadUpdates } from "@/lib/updates-read-store";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
import { SchoolEmblem } from "./SchoolEmblem";
import { SearchDisambigHint } from "./SearchDisambigHint";

type UpdateItem = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe211: boolean;
  moe985: boolean;
  doubleFirstClass: boolean;
  sourceUrl: string;
  title: string;
  rawTitle?: string;
  articleUrl: string;
  publishedAtRaw: string | null;
  publishedDateKey?: string | null;
  collectedDateKey?: string | null;
  firstSeenAt: string;
  lastCheckedAt?: string;
  isHistorical?: boolean;
  isDateUnknown?: boolean;
  collegeUnitId?: string | null;
  collegeName?: string | null;
  attributionLevel?: "college" | "school" | "institute" | "unknown";
  attributionMethod?: "url_host" | "title_exact" | "school_default";
};

type UpdatesApiPayload = {
  data?: UpdateItem[];
  total?: number;
  totalInDb?: number;
  collegeAttributedCount?: number;
  page?: number;
  totalPages?: number;
  hasMore?: boolean;
  availableYears?: string[];
  monitoredSchoolsInDb?: number;
  configuredTargetCount?: number;
  latestSeenAt?: string | null;
  ambiguousMatches?: ResolvedAmbiguousMatch[];
  remainderTokens?: string[];
  counts?: {
    all: number;
    publishedToday: number;
    published7d: number;
    collectedToday: number;
    tuimian: number;
    camp: number;
    unknownDate: number;
  };
};

type ChannelSummary = {
  totalSchools: number;
  schoolsWithChannel: number;
  schoolsWithPortal: number;
  schoolsWithWechat: number;
  totalChannels: number;
  pendingTopSchools: Array<{
    id: string;
    schoolName: string;
    province: string;
    moe985: boolean;
    moe211: boolean;
    doubleFirstClass: boolean;
  }>;
};

type PrimaryScope = "all" | "followed" | "unread" | "sinceLast";
type TimeFilter = "all" | "publishedToday" | "published7d" | "collectedToday" | "unknownDate";
type TypeFilter = "all" | "tuimian" | "camp";

const PAGE_SIZE = 30;

function inferBatchLabelFromTitle(title: string): string {
  if (/夏令营/.test(title)) return "夏令营";
  if (/预推免/.test(title)) return "预推免";
  if (/直博/.test(title)) return "直博";
  if (/推免|推荐免试/.test(title)) return "九推/推免";
  return "";
}

export function UpdatesFeedClient({
  schoolNameMap = {},
}: {
  schoolNameMap?: Record<string, string>;
} = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlInst = (searchParams.get("inst") ?? "").trim();
  const urlUnitId = (searchParams.get("unitId") ?? "").trim();
  const urlCollege = (searchParams.get("college") ?? "").trim();
  const urlKind = (searchParams.get("kind") ?? "").trim();
  const urlScope = (searchParams.get("scope") ?? "").trim();
  const urlQ = (searchParams.get("q") ?? "").trim();

  const {
    items: followedItems,
    addApplication,
    attachRelatedAnnouncement,
    findBySource,
  } = useFollowedColleges();
  const {
    baselineInitialized,
    initBaselineIfNeeded,
    lastVisitAt,
    touchLastVisit,
    isUnread,
    markRead,
    markAllRead,
  } = useReadUpdates();
  const { notify } = useUserStore();

  const [rows, setRows] = useState<UpdateItem[]>([]);
  const [totalFiltered, setTotalFiltered] = useState<number>(0);
  const [totalInDb, setTotalInDb] = useState<number>(0);
  const [collegeAttrCount, setCollegeAttrCount] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [availableYears, setAvailableYears] = useState<string[]>([]);
  const [monitoredInDb, setMonitoredInDb] = useState<number>(0);
  const [configuredTargets, setConfiguredTargets] = useState<number>(100);
  const [latestSeenAt, setLatestSeenAt] = useState<string | null>(null);
  const [ambiguousMatches, setAmbiguousMatches] = useState<ResolvedAmbiguousMatch[]>([]);
  const [remainderTokens, setRemainderTokens] = useState<string[]>([]);
  const [includeSchoolLevel, setIncludeSchoolLevel] = useState<boolean>(true);
  const [serverCounts, setServerCounts] = useState({
    all: 0,
    publishedToday: 0,
    published7d: 0,
    collectedToday: 0,
    tuimian: 0,
    camp: 0,
    unknownDate: 0,
  });

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const [scope, setScope] = useState<PrimaryScope>(() =>
    urlScope === "followed" || (urlInst && (urlUnitId || urlCollege))
      ? "followed"
      : urlScope === "unread"
        ? "unread"
        : "all",
  );
  const [drillFilter, setDrillFilter] = useState<{
    inst: string;
    unitId: string;
    college: string;
    kind: string;
  } | null>(() =>
    /^\d{3}$/.test(urlInst)
      ? { inst: urlInst, unitId: urlUnitId, college: urlCollege, kind: urlKind }
      : null,
  );
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [yearFilter, setYearFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<UpdateSortMode>("official");
  const [keyword, setKeyword] = useState(urlQ);
  const [debouncedQ, setDebouncedQ] = useState(urlQ);
  const [channelSummary, setChannelSummary] = useState<ChannelSummary | null>(null);
  const [feedbackSchool, setFeedbackSchool] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [visitCutoff] = useState<string>(() => lastVisitAt);
  const baselineSeededRef = useRef(false);
  const reqSeqRef = useRef(0);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  // 区分整校关注、二级学院精准关注与科研院所独立关注（不混入同校其他学院公告）
  const {
    followTargets,
    followedSchoolIds,
    schoolWideCount,
    collegeCount,
    instituteCount,
    preciseCount,
  } = useMemo(() => buildFollowTargetsSummary(followedItems), [followedItems]);
  const followedSet = useMemo(() => new Set(followedSchoolIds), [followedSchoolIds]);

  const effectiveFollowTargets = useMemo(() => {
    if (drillFilter) {
      if (drillFilter.unitId || drillFilter.college) {
        const list: string[] = [];
        if (drillFilter.unitId) list.push(`${drillFilter.inst}:u:${drillFilter.unitId}`);
        if (drillFilter.college) list.push(`${drillFilter.inst}:n:${drillFilter.college}`);
        return list.sort();
      }
      return [`${drillFilter.inst}:*`];
    }
    return followTargets;
  }, [drillFilter, followTargets]);
  const hasPreciseScopeActive = drillFilter
    ? Boolean(drillFilter.unitId || drillFilter.college)
    : preciseCount > 0;
  const followTargetsKey = effectiveFollowTargets.join(",");

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(keyword.trim()), 220);
    return () => window.clearTimeout(t);
  }, [keyword]);

  const fetchPage = useCallback(
    async (targetPage: number, append: boolean) => {
      if (scope === "followed" && !drillFilter && followedSchoolIds.length === 0) {
        setRows([]);
        setTotalFiltered(0);
        setHasMore(false);
        setLoading(false);
        return;
      }

      const mySeq = ++reqSeqRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setLoadFailed(false);

      const sp = new URLSearchParams();
      sp.set("page", String(targetPage));
      sp.set("limit", String(PAGE_SIZE));
      sp.set("sort", scope === "sinceLast" ? "collected" : sortMode);
      sp.set("tab", timeFilter);
      if (typeFilter !== "all") sp.set("type", typeFilter);
      if (yearFilter !== "all") sp.set("year", yearFilter);
      if (debouncedQ) sp.set("q", debouncedQ);
      if (drillFilter && !drillFilter.unitId && !drillFilter.college) {
        sp.set("institutionId", drillFilter.inst);
      } else if (scope === "followed" && followTargetsKey) {
        sp.set("followTargets", followTargetsKey);
        sp.set("includeSchoolLevel", includeSchoolLevel ? "1" : "0");
      }

      try {
        const res = await fetch(`/api/updates?${sp.toString()}`, { cache: "no-store" });
        if (mySeq !== reqSeqRef.current) return;
        if (!res.ok) {
          setLoadFailed(true);
          return;
        }
        const payload = (await res.json()) as UpdatesApiPayload;
        if (mySeq !== reqSeqRef.current) return;
        const incoming = payload.data ?? [];
        setRows((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
        });
        setPage(payload.page ?? targetPage);
        setTotalFiltered(payload.total ?? incoming.length);
        setTotalInDb(payload.totalInDb ?? incoming.length);
        if (typeof payload.collegeAttributedCount === "number") {
          setCollegeAttrCount(payload.collegeAttributedCount);
        }
        setHasMore(Boolean(payload.hasMore));
        if (Array.isArray(payload.availableYears)) setAvailableYears(payload.availableYears);
        if (typeof payload.monitoredSchoolsInDb === "number") {
          setMonitoredInDb(payload.monitoredSchoolsInDb);
        }
        if (typeof payload.configuredTargetCount === "number") {
          setConfiguredTargets(payload.configuredTargetCount);
        }
        if (payload.latestSeenAt !== undefined) setLatestSeenAt(payload.latestSeenAt);
        setAmbiguousMatches(Array.isArray(payload.ambiguousMatches) ? payload.ambiguousMatches : []);
        setRemainderTokens(Array.isArray(payload.remainderTokens) ? payload.remainderTokens : []);
        if (payload.counts) setServerCounts(payload.counts);

        if (!baselineSeededRef.current && incoming.length > 0 && scope === "all") {
          baselineSeededRef.current = true;
          initBaselineIfNeeded(incoming.map((d) => d.id));
          touchLastVisit();
        }
      } catch {
        if (mySeq === reqSeqRef.current) setLoadFailed(true);
      } finally {
        if (mySeq === reqSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [
      scope,
      drillFilter,
      followedSchoolIds.length,
      followTargetsKey,
      includeSchoolLevel,
      sortMode,
      timeFilter,
      typeFilter,
      yearFilter,
      debouncedQ,
      initBaselineIfNeeded,
      touchLastVisit,
    ],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPage(1, false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchPage]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/channels/summary")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: ChannelSummary | null) => {
        if (!cancelled && payload) setChannelSummary(payload);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = useMemo(() => {
    const cutoffMs = visitCutoff ? Date.parse(visitCutoff) : Number.NaN;
    return rows.filter((r) => {
      if (scope === "unread" && !isUnread(r.id)) return false;
      if (scope === "sinceLast") {
        const seenMs = Date.parse(r.firstSeenAt);
        if (Number.isNaN(cutoffMs) || Number.isNaN(seenMs) || seenMs <= cutoffMs) {
          return false;
        }
      }
      return true;
    });
  }, [rows, scope, isUnread, visitCutoff]);

  const loadedUnreadCount = useMemo(
    () => visible.filter((r) => isUnread(r.id)).length,
    [visible, isUnread],
  );

  const handleAddOrView = (item: UpdateItem) => {
    const sourceKey = buildAnnouncementSourceKey(item.institutionId, item.articleUrl);
    const existing = findBySource(item.institutionId, item.articleUrl, sourceKey);
    if (existing) {
      markRead(item.id);
      router.push(`/saved?focus=${encodeURIComponent(existing.id)}`);
      return;
    }
    const batch = inferBatchLabelFromTitle(item.title);
    const res = addApplication({
      id: `upd-${item.institutionId}-${item.id.slice(0, 12)}`,
      institutionId: item.institutionId,
      schoolName: item.schoolName,
      moe211: item.moe211,
      moe985: item.moe985,
      doubleFirstClass: item.doubleFirstClass,
      campusName: item.collegeName ? item.collegeName : "官方公告",
      unitName: item.collegeName ? item.collegeName : "校级研招公告",
      unitType: item.attributionLevel === "college" ? "college" : "tuimian_column",
      isTuimianColumn: item.attributionLevel !== "college",
      batchLabel: batch || undefined,
      sourceKey,
      url: item.articleUrl,
      tierTag: "",
      appStatus: "待关注",
      note: `来自官网动态：${item.title}（请核对原文后自填截止日期）`,
      materials: {},
    });
    markRead(item.id);
    if (res.created) {
      notify(`已加入意向关注：${item.schoolName}（截止日期请以原文为准）`);
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  const resetFilters = () => {
    setScope("all");
    setDrillFilter(null);
    setTimeFilter("all");
    setTypeFilter("all");
    setYearFilter("all");
    setKeyword("");
    setDebouncedQ("");
    router.replace("/updates", { scroll: false });
  };

  const { preciseRows, schoolWideRows } = useMemo(() => {
    const p: UpdateItem[] = [];
    const s: UpdateItem[] = [];
    for (const r of visible) {
      if (r.attributionLevel === "college") p.push(r);
      else s.push(r);
    }
    return { preciseRows: p, schoolWideRows: s };
  }, [visible]);

  const renderUpdateCard = (item: UpdateItem) => {
    const unread = isUnread(item.id);
    const isFollowedSchool = followedSet.has(item.institutionId);
    const sourceKey = buildAnnouncementSourceKey(item.institutionId, item.articleUrl);
    const existing = findBySource(item.institutionId, item.articleUrl, sourceKey);
    const sameSchoolApps = followedItems.filter(
      (f) => f.institutionId === item.institutionId && f.id !== existing?.id,
    );
    return (
      <li
        key={item.id}
        className={`update-feed-card ${unread ? "update-feed-unread" : "update-feed-read"}`}
      >
        <div className="update-feed-head">
          <div className="inst-title-row compact">
            <SchoolEmblem
              institutionId={item.institutionId}
              name={item.schoolName}
              size={24}
            />
            <Link href={`/schools/${item.institutionId}`} className="update-school-link">
              <strong>{item.schoolName}</strong>
            </Link>
            {item.attributionLevel === "institute" && item.collegeName ? (
              <span className="tag tag-accent">院所：{item.collegeName}</span>
            ) : item.attributionLevel === "college" && item.collegeName ? (
              <span className="tag tag-accent">
                {item.institutionId === "113" ? "院所：" : "学院："}
                {item.collegeName}
              </span>
            ) : item.attributionLevel === "unknown" ? (
              <span className="tag">归属待确认</span>
            ) : (
              <span className="tag">校级公告</span>
            )}
            {isFollowedSchool && <span className="tag tag-status-open">已关注</span>}
            {item.isHistorical && <span className="tag">历史参考</span>}
            {item.isDateUnknown && <span className="tag">日期未明确</span>}
            {unread && <span className="tag tag-status-warn">新</span>}
          </div>
          <div className="update-date-stack subtle-meta">
            <span>
              官网：<strong>{item.publishedDateKey ?? item.publishedAtRaw ?? "未明确"}</strong>
            </span>
            <span>· 收录：{item.collectedDateKey ?? item.firstSeenAt.slice(0, 10)}</span>
          </div>
        </div>
        <a
          href={item.articleUrl}
          target="_blank"
          rel="noreferrer"
          className="update-title-link"
          onClick={() => markRead(item.id)}
        >
          {item.title.replace(/^[·•▪・\s\-–—]+/, "")} ↗
        </a>
        <div className="update-feed-meta">
          <a
            href={item.articleUrl}
            target="_blank"
            rel="noreferrer"
            className="subtle-link"
            onClick={() => markRead(item.id)}
          >
            查看原文 ↗
          </a>
          <button
            type="button"
            className={`follow-btn ${existing ? "active" : ""}`}
            onClick={() => handleAddOrView(item)}
          >
            {existing ? "✓ 已加入 · 查看申请" : "+ 加入申请"}
          </button>
          {sameSchoolApps.length > 0 && !existing && (
            <button
              type="button"
              className="subtle-link"
              onClick={() => {
                const target = sameSchoolApps[0];
                const ok = attachRelatedAnnouncement(target.id, {
                  title: item.title,
                  url: item.articleUrl,
                });
                markRead(item.id);
                notify(
                  ok
                    ? `已作为补充公告关联至「${target.schoolName}·${target.unitName}」`
                    : "该公告已关联",
                );
              }}
            >
              关联到「{sameSchoolApps[0].unitName}」
            </button>
          )}
          {unread && (
            <button type="button" className="subtle-link" onClick={() => markRead(item.id)}>
              已读
            </button>
          )}
        </div>
      </li>
    );
  };

  const channelPct =
    channelSummary && channelSummary.totalSchools > 0
      ? ((channelSummary.schoolsWithChannel / channelSummary.totalSchools) * 100).toFixed(1)
      : null;

  return (
    <section className="page-section updates-compact-page">
      <div className="updates-head-compact">
        <div>
          <h1>官网动态</h1>
          <p className="subtle-meta" style={{ margin: "2px 0 0" }}>
            {loading && totalInDb === 0 ? (
              "正在加载官网动态…"
            ) : scope === "unread" ? (
              <>
                当前已加载批次未读 <strong>{loadedUnreadCount}</strong> 条（已扫描 {rows.length} / 服务端 {totalFiltered} 条 · 全库共 <strong>{totalInDb}</strong> 条）
              </>
            ) : (
              <>
                当前匹配 <strong>{totalFiltered}</strong> 条 · 全库共 <strong>{totalInDb}</strong> 条
                {monitoredInDb > 0 && ` · 配置监测 ${configuredTargets} 所（有公告 ${monitoredInDb} 所）`}
                {latestSeenAt && ` · 最近入库 ${latestSeenAt.slice(0, 10)}`}
              </>
            )}
          </p>
        </div>
        {loadedUnreadCount > 0 ? (
          <button
            type="button"
            className="secondary-button compact-btn"
            onClick={() => {
              markAllRead(visible.map((r) => r.id));
              notify(`已将已加载的 ${loadedUnreadCount} 条标为已读`);
            }}
          >
            当前标为已读 ({loadedUnreadCount})
          </button>
        ) : (
          <Link href="/programs" className="secondary-button compact-btn">
            招生项目库 →
          </Link>
        )}
      </div>

      {/* 服务端全量筛选工具栏（无 200 条静默截断） */}
      <div className="toolbar-card updates-toolbar-compact">
        <input
          type="search"
          className="toolbar-search"
          placeholder="搜学校、简称或关键词（如：中科大、清华计算机、夏令营）"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label="筛选官网更新动态"
        />

        <SearchDisambigHint
          matches={ambiguousMatches}
          remainderTokens={remainderTokens}
          onSelect={(next) => {
            setKeyword(next);
            setDebouncedQ(next);
          }}
        />

        <div className="pill-filter-row" role="tablist" aria-label="动态范围">
          <button
            type="button"
            role="tab"
            aria-selected={scope === "followed"}
            className={`pill-btn ${scope === "followed" ? "active" : ""}`}
            onClick={() => setScope("followed")}
          >
            我的关注 ({followedSchoolIds.length} 校
            {collegeCount > 0 ? ` · ${collegeCount} 院` : ""}
            {instituteCount > 0 ? ` · ${instituteCount} 院所` : ""})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "all"}
            className={`pill-btn ${scope === "all" ? "active" : ""}`}
            onClick={() => setScope("all")}
          >
            全部 ({totalInDb})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "unread"}
            className={`pill-btn ${scope === "unread" ? "active" : ""}`}
            onClick={() => setScope("unread")}
          >
            未读
          </button>
          {visitCutoff && (
            <button
              type="button"
              role="tab"
              aria-selected={scope === "sinceLast"}
              className={`pill-btn ${scope === "sinceLast" ? "active" : ""}`}
              onClick={() => setScope("sinceLast")}
            >
              上次后新增
            </button>
          )}
        </div>

        <div className="updates-select-row updates-select-grid-22e">
          <select
            className="compact-filter-select"
            value={timeFilter}
            onChange={(e) => setTimeFilter(e.target.value as TimeFilter)}
            aria-label="按时间筛选"
          >
            <option value="all">时间：全部 ({serverCounts.all})</option>
            <option value="publishedToday">今日发布 ({serverCounts.publishedToday})</option>
            <option value="published7d">近7天发布 ({serverCounts.published7d})</option>
            <option value="collectedToday">本站今日收录 ({serverCounts.collectedToday})</option>
            <option value="unknownDate">日期未明确 ({serverCounts.unknownDate})</option>
          </select>

          <select
            className="compact-filter-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            aria-label="按公告类型筛选"
          >
            <option value="all">类型：全部</option>
            <option value="tuimian">推免 / 预推免</option>
            <option value="camp">夏令营 / 暑校</option>
          </select>

          <select
            className="compact-filter-select"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            aria-label="按年份筛选"
          >
            <option value="all">年份：全部</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr} 年
              </option>
            ))}
            <option value="unknown">年份未明</option>
          </select>

          <select
            className="compact-filter-select"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as UpdateSortMode)}
            aria-label="公告排序方式"
          >
            <option value="official">官网发布日期 ↓</option>
            <option value="collected">本站新收录 ↓</option>
          </select>
        </div>

        {(scope === "followed" && hasPreciseScopeActive) ||
        scope !== "all" ||
        timeFilter !== "all" ||
        typeFilter !== "all" ||
        yearFilter !== "all" ||
        keyword.trim() ? (
          <div className="updates-toggle-actions-row">
            {scope === "followed" && hasPreciseScopeActive && (
              <label className="inline-toggle-label updates-school-group-toggle subtle-meta">
                <input
                  type="checkbox"
                  checked={includeSchoolLevel}
                  onChange={(e) => setIncludeSchoolLevel(e.target.checked)}
                />
                <span>含校级通用公告（独立分组）</span>
              </label>
            )}
            {(scope !== "all" ||
              timeFilter !== "all" ||
              typeFilter !== "all" ||
              yearFilter !== "all" ||
              keyword.trim()) && (
              <button
                type="button"
                className="subtle-link updates-clear-btn"
                onClick={resetFilters}
              >
                清空筛选
              </button>
            )}
          </div>
        ) : null}

        {drillFilter && (
          <div className="updates-drilldown-bar" role="status">
            <span>
              当前精准筛选：
              <strong>
                {schoolNameMap[drillFilter.inst] ??
                  rows.find((r) => r.institutionId === drillFilter.inst)?.schoolName ??
                  drillFilter.inst}
              </strong>
              {drillFilter.college
                ? ` · ${drillFilter.kind === "institute" ? "科研院所" : "学院"}「${drillFilter.college}」`
                : "（整校视图）"}
              {hasPreciseScopeActive && "（不会混入同校其他学院通知）"}
            </span>
            <button
              type="button"
              className="subtle-link"
              onClick={() => {
                setDrillFilter(null);
                router.replace("/updates", { scroll: false });
              }}
            >
              返回全部关注 ×
            </button>
          </div>
        )}

        {scope === "followed" && !drillFilter && followedSchoolIds.length > 0 && (
          <div className="updates-scope-bar subtle-meta">
            <span>关注范围：</span>
            <span className="tag">整校 {schoolWideCount}</span>
            <span className="tag tag-accent">学院精准 {collegeCount}</span>
            <span className="tag tag-accent">科研院所 {instituteCount}</span>
            <span className="updates-scope-note">
              无法确认学院归属的公告独立归入校级分组，不强行关联到具体学院。
            </span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="drawer-skeleton" aria-busy="true">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
          <div className="skeleton-line" />
        </div>
      ) : loadFailed ? (
        <div className="empty-state">
          <div className="empty-mark">!</div>
          <h3>公告加载失败</h3>
          <p>请检查网络后重试，或直接从「院校导航」进入学校官网查看。</p>
          <div className="empty-actions">
            <button type="button" className="primary-button" onClick={() => void fetchPage(1, false)}>
              重试加载
            </button>
            <Link href="/" className="secondary-button">
              前往院校导航 →
            </Link>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">—</div>
          <h3>
            {scope === "followed" && followedSchoolIds.length === 0
              ? "尚未关注任何高校"
              : scope === "followed"
                ? "你关注的学校当前暂无收录公告"
                : scope === "unread" && baselineInitialized
                  ? "当前已加载批次暂无未读公告"
                  : timeFilter === "publishedToday"
                    ? "今日暂无确认当天发布的新公告"
                    : "当前筛选条件下没有公告"}
          </h3>
          <p>
            {scope === "followed" && followedSchoolIds.length > 0
              ? "目前配置监测 100 所公开可达院校（部分站点限制访问或仅通过公众号发布）。未收录不代表高校未发布，请以学校官网为准。"
              : "未收录不代表高校未发布；你可以切换筛选条件或直接前往学校官网核对。"}
          </p>
          <div className="empty-actions">
            {scope === "followed" && followedSchoolIds.length > 0 && (
              <Link href={`/schools/${followedSchoolIds[0]}`} className="primary-button">
                查看关注学校官网 →
              </Link>
            )}
            {hasMore && (
              <button
                type="button"
                className="secondary-button"
                disabled={loadingMore}
                onClick={() => void fetchPage(page + 1, true)}
              >
                {loadingMore ? "加载中…" : "继续扫描更早记录"}
              </button>
            )}
            <button type="button" className="secondary-button" onClick={resetFilters}>
              查看全部公告
            </button>
          </div>
        </div>
      ) : (
        <>
          {scope === "followed" && hasPreciseScopeActive ? (
            <div className="updates-grouped-wrap">
              <section className="updates-group-section" aria-label="精准匹配的学院与科研院所公告">
                <div className="updates-group-head">
                  <h2>精准匹配的学院 / 科研院所公告（{preciseRows.length}）</h2>
                  <span className="subtle-meta">同校其他学院公告不会进入本分组</span>
                </div>
                {preciseRows.length > 0 ? (
                  <ul className="updates-feed-list">
                    {preciseRows.map(renderUpdateCard)}
                  </ul>
                ) : (
                  <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
                    当前批次暂无直接署名目标学院/科研院所的公告；如已开启，下方独立展示所属高校的校级通用公告。
                  </p>
                )}
              </section>

              {includeSchoolLevel && schoolWideRows.length > 0 && (
                <section className="updates-group-section updates-group-school" aria-label="校级通用公告">
                  <div className="updates-group-head">
                    <h2>校级通用公告（独立分组 · {schoolWideRows.length}）</h2>
                    <span className="subtle-meta">未明确学院归属或全校性通知，不强行关联到单一学院</span>
                  </div>
                  <ul className="updates-feed-list">
                    {schoolWideRows.map(renderUpdateCard)}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            <ul className="updates-feed-list">
              {visible.map(renderUpdateCard)}
            </ul>
          )}

          {hasMore && (
            <div className="load-more-row compact-load-more">
              <button
                type="button"
                className="secondary-button"
                disabled={loadingMore}
                onClick={() => void fetchPage(page + 1, true)}
              >
                {loadingMore
                  ? "加载中…"
                  : `加载更多（已显示 ${rows.length} / ${totalFiltered} 条）`}
              </button>
            </div>
          )}
        </>
      )}

      <details className="updates-meta-disclosure">
        <summary>
          收录说明与待补充渠道
          {channelSummary
            ? `（已收录 ${channelSummary.schoolsWithChannel}/${channelSummary.totalSchools} 所报名系统或公众号 · 统计 ${totalInDb} 条公告）`
            : ""}
        </summary>

        <div className="updates-disclosure-body">
          <p className="subtle-meta">
            覆盖分层说明：院校库 431 所 ≠ 自动公告监测 <strong>{configuredTargets} 所</strong> ≠ 当前有公开公告 <strong>{monitoredInDb} 所</strong>（其中可靠识别二级学院 <strong>{collegeAttrCount} 条</strong>，北京时间 {todayKey}）。全库服务端分页检索，不再受 200 条前端上限限制。<strong>未收录不代表高校未发布。</strong>
          </p>

          {channelSummary && (
            <div className="channel-completeness-inner">
              <div className="channel-completeness-head">
                <strong>
                  官方报名系统与公众号覆盖：{channelSummary.schoolsWithChannel} /{" "}
                  {channelSummary.totalSchools} 所（{channelPct}%）
                </strong>
                <span className="subtle-meta">
                  报名系统 {channelSummary.schoolsWithPortal} 所 · 公众号{" "}
                  {channelSummary.schoolsWithWechat} 所
                </span>
              </div>
              <div className="kanban-progress-bar" aria-hidden="true">
                <div
                  className="kanban-progress-fill"
                  style={{ width: `${Math.min(100, Number(channelPct ?? 0))}%` }}
                />
              </div>

              <div className="pending-channels-grid">
                {channelSummary.pendingTopSchools.map((s) => (
                  <div key={s.id} className="pending-channel-item">
                    <div>
                      <Link href={`/schools/${s.id}`} className="update-school-link">
                        <strong>
                          {s.id} {s.schoolName}
                        </strong>
                      </Link>
                      <span className="subtle-meta"> · {s.province}</span>
                    </div>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => setFeedbackSchool({ id: s.id, name: s.schoolName })}
                    >
                      + 补充入口
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="subtle-meta">
            说明：关注筛选支持区分整校与指定二级学院（仅当公告来自二级学院独立域名或标题唯一命中该院全称时标注学院归属，其余按校级公告展示）；遇 WAF/403/412 或仅在公众号发布的站点不绕过限制。具体要求请以原文为准。
          </p>
        </div>
      </details>

      {feedbackSchool && (
        <FeedbackModal
          institutionId={feedbackSchool.id}
          schoolName={feedbackSchool.name}
          onClose={() => setFeedbackSchool(null)}
        />
      )}
    </section>
  );
}
