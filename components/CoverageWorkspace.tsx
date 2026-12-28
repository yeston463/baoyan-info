"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  institutions as staticInstitutions,
} from "@/lib/institutions";
import type { CoverageStats, Institution } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { CoverageDrawer } from "./CoverageDrawer";
import { SchoolEmblem } from "./SchoolEmblem";

type TierKey =
  | "all"
  | "985"
  | "only211"
  | "doubleFirstClass"
  | "non211"
  | "added2025"
  | "withTuimian"
  | "manualReview"
  | "multiCampus"
  | "renamed";

type FlatUnitRow = {
  unitId: string;
  institutionId: string;
  schoolName: string;
  aliases?: string[];
  moe211?: boolean;
  moe985: boolean;
  doubleFirstClass?: boolean;
  added2025?: boolean;
  province: string;
  city: string;
  campusName: string;
  unitName: string;
  unitType: string;
  isTuimianColumn: boolean;
  url: string | null;
};

const CAS_TOKEN_ALIASES: Record<string, string[]> = {
  计算所: ["计算技术研究所"],
  信工所: ["信息工程研究所"],
  空天院: ["空天信息创新研究院"],
  数学院: ["数学与系统科学研究院"],
  心理所: ["心理研究所"],
  地理所: ["地理", "研究所"],
  地质地球所: ["地质与地球物理研究所"],
  生态中心: ["生态环境研究中心"],
  半导体所: ["半导体研究所"],
  自动化所: ["自动化研究所"],
  微电子所: ["微电子研究所"],
  软件所: ["软件研究所"],
  物理所: ["物理研究所"],
  理论物理所: ["理论物理研究所"],
  高能所: ["高能物理研究所"],
  力学所: ["力学研究所"],
  化学所: ["化学研究所"],
  理化所: ["理化技术研究所"],
  过程所: ["过程工程研究所"],
  纳米中心: ["国家纳米科学中心"],
  纳米能源所: ["纳米能源与系统研究所"],
  水保中心: ["水土保持与生态环境研究中心"],
  青藏所: ["青藏高原研究所"],
  大气所: ["大气物理研究所"],
  植物所: ["植物研究所"],
  动物所: ["动物研究所"],
  微生物所: ["微生物研究所"],
  遗传所: ["遗传与发育生物学研究所"],
  基因组所: ["北京基因组研究所"],
  生物物理所: ["生物物理研究所"],
  化物所: ["大连化学物理研究所"],
  金属所: ["金属研究所"],
  上海光机所: ["上海光学精密机械研究所"],
  光机所: ["光学精密机械研究所"],
  微系统所: ["上海微系统与信息技术研究所"],
  有机所: ["上海有机化学研究所"],
  药物所: ["上海药物研究所"],
  宁波材料所: ["宁波材料技术与工程研究所"],
  沈阳自动化所: ["沈阳自动化研究所"],
  长光所: ["长春光学精密机械与物理研究所"],
  应化所: ["长春应用化学研究所"],
  近物所: ["近代物理研究所"],
  兰化所: ["兰州化学物理研究所"],
  西光所: ["西安光学精密机械研究所"],
  声学所: ["声学研究所"],
  电工所: ["电工研究所"],
  工程热物理所: ["工程热物理研究所"],
};

const AUDIT_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  discovered: { text: "已录院系", tone: "tag-status-open" },
  partial: { text: "部分收录", tone: "tag-status-upcoming" },
  manual_review: { text: "待补缺口", tone: "tag-status-warn" },
};

export function CoverageWorkspace() {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const { count: followedCount, isFollowed, toggleFollow } = useFollowedColleges();
  const { notify } = useUserStore();

  const [allInstitutions, setAllInstitutions] = useState<Institution[]>(staticInstitutions);
  const [liveStats, setLiveStats] = useState<CoverageStats | null>(null);
  const [hasDirectoryData, setHasDirectoryData] = useState(false);
  const [activeInst, setActiveInst] = useState<Institution | null>(null);
  const [showLimit, setShowLimit] = useState(60);
  const [hitShowLimit, setHitShowLimit] = useState(12);

  const flatCacheRef = useRef<FlatUnitRow[] | null>(null);
  const apiLiveRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const urlKeyword = searchParams.get("q") ?? "";
  const lastOwnUrlQRef = useRef(urlKeyword);
  const [inputValue, setInputValue] = useState(urlKeyword);
  const [searchQuery, setSearchQuery] = useState(urlKeyword);
  const [collegeSearchState, setCollegeSearchState] = useState<{
    query: string;
    rows: FlatUnitRow[];
    total: number;
    loading: boolean;
  }>({ query: "", rows: [], total: 0, loading: false });

  useEffect(() => {
    let cancelled = false;
    const loadIndex = async () => {
      try {
        const res = await fetch("/api/coverage", { cache: "no-store" });
        if (res.ok) {
          const payload = (await res.json()) as {
            data?: Institution[];
            stats?: CoverageStats;
            meta?: { live?: boolean };
          };
          if (payload.meta?.live && payload.data?.length) {
            return { data: payload.data, stats: payload.stats ?? null, live: true };
          }
        }
      } catch {
        // 回退至静态快照
      }
      const staticRes = await fetch("/data/coverage-index.json");
      if (!staticRes.ok) return null;
      const staticPayload = (await staticRes.json()) as {
        data?: Institution[];
        stats?: CoverageStats;
      };
      if (!staticPayload.data?.length) return null;
      return { data: staticPayload.data, stats: staticPayload.stats ?? null, live: false };
    };

    loadIndex()
      .then((res) => {
        if (!cancelled && res) {
          apiLiveRef.current = res.live;
          setAllInstitutions(res.data);
          setLiveStats(res.stats);
          setHasDirectoryData(true);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);

  // 浏览器前进/后退或外部导航变更 ?q= 时同步输入框，但不打断中文输入法组合态
  useEffect(() => {
    if (urlKeyword !== lastOwnUrlQRef.current && !isComposingRef.current) {
      lastOwnUrlQRef.current = urlKeyword;
      setInputValue(urlKeyword);
      setSearchQuery(urlKeyword);
    }
  }, [urlKeyword]);

  useEffect(() => {
    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, []);

  const rawTier = searchParams.get("tier") ?? "all";
  const allowedTiers: TierKey[] = [
    "all",
    "985",
    "only211",
    "doubleFirstClass",
    "non211",
    "added2025",
    "withTuimian",
    "manualReview",
    "multiCampus",
    "renamed",
  ];
  const tier: TierKey = allowedTiers.includes(rawTier as TierKey)
    ? (rawTier as TierKey)
    : "all";
  const province = searchParams.get("province") ?? "全部";
  const keyword = searchQuery;
  const trimmedKeyword = searchQuery.trim();

  const syncQueryToUrl = useCallback(
    (rawValue: string) => {
      const normalized = rawValue.trim() ? rawValue : "";
      const next = new URLSearchParams(
        typeof window !== "undefined" ? window.location.search : searchParams.toString(),
      );
      if (!normalized) next.delete("q");
      else next.set("q", normalized);
      const qs = next.toString();
      const basePath = pathname.startsWith("/coverage") ? "/coverage" : "/";
      const targetUrl = qs ? `${basePath}?${qs}` : basePath;
      lastOwnUrlQRef.current = normalized;
      if (typeof window !== "undefined") {
        window.history.replaceState(window.history.state, "", targetUrl);
      } else {
        router.replace(targetUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const scheduleUrlSync = useCallback(
    (value: string) => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
      urlSyncTimerRef.current = setTimeout(() => {
        urlSyncTimerRef.current = null;
        syncQueryToUrl(value);
      }, 240);
    },
    [syncQueryToUrl],
  );

  const clearSearch = useCallback(
    (focusInput = true) => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
        urlSyncTimerRef.current = null;
      }
      setInputValue("");
      setSearchQuery("");
      setCollegeSearchState({ query: "", rows: [], total: 0, loading: false });
      syncQueryToUrl("");
      if (focusInput) {
        inputRef.current?.focus();
      }
    },
    [syncQueryToUrl],
  );

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
      urlSyncTimerRef.current = null;
    }
    const nextValue = inputRef.current?.value ?? inputValue;
    isComposingRef.current = false;
    setInputValue(nextValue);
    setSearchQuery(nextValue);
    syncQueryToUrl(nextValue);
  };

  // 全局跨校二级学院与推免专栏检索（仅在实时 API 可用时请求接口，否则直接读取并缓存静态快照）
  useEffect(() => {
    if (!trimmedKeyword) {
      return;
    }
    let cancelled = false;
    const delay = flatCacheRef.current && !apiLiveRef.current ? 40 : 120;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      if (!cancelled) {
        setCollegeSearchState((prev) =>
          prev.query === trimmedKeyword && !prev.loading
            ? prev
            : { query: trimmedKeyword, rows: [], total: 0, loading: true },
        );
      }

      if (apiLiveRef.current) {
        try {
          const res = await fetch(
            `/api/directory/search?q=${encodeURIComponent(trimmedKeyword)}&limit=12`,
            { cache: "no-store", signal: controller.signal },
          );
          if (res.ok) {
            const payload = (await res.json()) as { data?: FlatUnitRow[]; total?: number };
            if (!cancelled && payload.data) {
              setCollegeSearchState({
                query: trimmedKeyword,
                rows: payload.data,
                total: payload.total ?? payload.data.length,
                loading: false,
              });
              return;
            }
          } else {
            apiLiveRef.current = false;
          }
        } catch {
          if (cancelled) return;
          apiLiveRef.current = false;
        }
      }

      try {
        if (!flatCacheRef.current) {
          const staticRes = await fetch("/data/directory-flat.json", {
            signal: controller.signal,
          });
          if (staticRes.ok) {
            const payload = (await staticRes.json()) as { data?: FlatUnitRow[] };
            flatCacheRef.current = payload.data ?? [];
          } else {
            flatCacheRef.current = [];
          }
        }
        const rawTokens = trimmedKeyword.toLowerCase().split(/\s+/).filter(Boolean);
        const tokens = rawTokens.flatMap((t) => CAS_TOKEN_ALIASES[t] ?? [t]);
        const matched = flatCacheRef.current.filter((row) => {
          const hay = [
            row.institutionId,
            row.schoolName,
            ...(row.aliases ?? []),
            row.province,
            row.city,
            row.campusName,
            row.unitName,
          ]
            .join(" ")
            .toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });
        matched.sort((a, b) => {
          const tmDiff = Number(b.isTuimianColumn) - Number(a.isTuimianColumn);
          if (tmDiff !== 0) return tmDiff;
          // 优先展示中科院研究所/研究院与标题直接包含关键词的结果
          const aInst = Number(a.unitType === "institute" && a.institutionId === "113");
          const bInst = Number(b.unitType === "institute" && b.institutionId === "113");
          if (aInst !== bInst) return bInst - aInst;
          return a.institutionId.localeCompare(b.institutionId);
        });
        if (!cancelled) {
          setHitShowLimit(12);
          setCollegeSearchState({
            query: trimmedKeyword,
            rows: matched.slice(0, 120),
            total: matched.length,
            loading: false,
          });
        }
      } catch {
        if (!cancelled) {
          setCollegeSearchState({
            query: trimmedKeyword,
            rows: [],
            total: 0,
            loading: false,
          });
        }
      }
    }, delay);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [trimmedKeyword]);

  const collegeHits = useMemo(
    () =>
      trimmedKeyword && collegeSearchState.query === trimmedKeyword
        ? collegeSearchState.rows
        : [],
    [trimmedKeyword, collegeSearchState],
  );
  const collegeHitTotal =
    trimmedKeyword && collegeSearchState.query === trimmedKeyword
      ? collegeSearchState.total
      : 0;
  const visibleCollegeHits = useMemo(
    () => collegeHits.slice(0, hitShowLimit),
    [collegeHits, hitShowLimit],
  );
  const isSearchingColleges =
    Boolean(trimmedKeyword) &&
    (collegeSearchState.query !== trimmedKeyword || collegeSearchState.loading);

  const provinces = useMemo(() => ["全部", ...getProvinceOptions()], []);

  const totalCatalogCount = liveStats?.totalCatalog ?? liveStats?.total211 ?? BASELINE_STATS.total211;

  const tierFilters = useMemo(() => {
    const base: Array<{ key: TierKey; label: string }> = [
      { key: "all", label: `全部 (${totalCatalogCount})` },
      { key: "985", label: `985 (${liveStats?.total985 ?? BASELINE_STATS.total985})` },
      {
        key: "only211",
        label: `仅 211 (${liveStats?.only211 ?? BASELINE_STATS.only211})`,
      },
    ];
    if (hasDirectoryData && liveStats) {
      if ((liveStats.totalDoubleFirstClass ?? 0) > 0) {
        base.push({
          key: "doubleFirstClass",
          label: `双一流 (${liveStats.totalDoubleFirstClass})`,
        });
      }
      if ((liveStats.totalExpandedNon211 ?? 0) > 0) {
        base.push({
          key: "non211",
          label: `非 211 推免/院所 (${liveStats.totalExpandedNon211})`,
        });
      }
      if ((liveStats.totalAdded2025 ?? 0) > 0) {
        base.push({
          key: "added2025",
          label: `2025 新增 (${liveStats.totalAdded2025})`,
        });
      }
      base.push(
        {
          key: "withTuimian",
          label: `有推免专栏 (${liveStats.institutionsWithTuimian ?? 0})`,
        },
        {
          key: "manualReview",
          label: `待补缺口 (${liveStats.institutionsNeedingManualReview ?? 0})`,
        },
      );
    }
    base.push(
      {
        key: "multiCampus",
        label: `多校区 (${liveStats?.multiCampusFlagged ?? BASELINE_STATS.multiCampusFlagged})`,
      },
      {
        key: "renamed",
        label: `更名对照 (${liveStats?.renameFlagged ?? BASELINE_STATS.renameFlagged})`,
      },
    );
    return base;
  }, [hasDirectoryData, liveStats, totalCatalogCount]);

  const filtered = useMemo(() => {
    if (!hasDirectoryData) {
      if (
        tier === "withTuimian" ||
        tier === "non211" ||
        tier === "added2025" ||
        tier === "doubleFirstClass"
      ) {
        return [];
      }
      const fallbackTier = tier === "manualReview" ? "all" : tier;
      return filterInstitutions({ keyword, tier: fallbackTier, province });
    }
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allInstitutions.filter((inst) => {
      if (tier === "985" && !inst.moe985) return false;
      if (tier === "only211" && (!inst.moe211 || inst.moe985)) return false;
      if (tier === "doubleFirstClass" && !inst.doubleFirstClass) return false;
      if (tier === "non211" && inst.moe211) return false;
      if (tier === "added2025" && !inst.added2025) return false;
      if (tier === "multiCampus" && !inst.needsMultiCampusCheck) return false;
      if (tier === "renamed" && !inst.renameNote) return false;
      if (tier === "withTuimian" && (inst.tuimianCount ?? 0) === 0) return false;
      if (tier === "manualReview" && (inst.candidateCollegeCount ?? 0) >= 8) return false;
      if (province !== "全部" && !inst.province.includes(province)) return false;
      if (tokens.length > 0) {
        const hay = [
          inst.id,
          inst.canonicalName,
          inst.currentDisplayName ?? "",
          inst.province,
          inst.city,
          inst.rootDomain ?? "",
          inst.doubleFirstClass ? "双一流" : "",
          inst.added2025 ? "2025新增" : "",
          ...inst.aliases,
          ...(inst.campusNotes?.map((c) => c.name) ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [allInstitutions, hasDirectoryData, keyword, tier, province]);

  const visibleInstitutions = useMemo(
    () => (trimmedKeyword ? filtered : filtered.slice(0, showLimit)),
    [filtered, showLimit, trimmedKeyword],
  );

  const manualReviewList = useMemo(
    () =>
      hasDirectoryData
        ? allInstitutions.filter((item) => (item.candidateCollegeCount ?? 0) < 8)
        : [],
    [allInstitutions, hasDirectoryData],
  );

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : searchParams.toString(),
    );
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all" || v === "全部") next.delete(k);
      else next.set(k, v);
    }
    if ("q" in patch) {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
        urlSyncTimerRef.current = null;
      }
      const nextQ = next.get("q") ?? "";
      lastOwnUrlQRef.current = nextQ;
      setInputValue(nextQ);
      setSearchQuery(nextQ);
    }
    const qs = next.toString();
    const basePath = pathname.startsWith("/coverage") ? "/coverage" : "/";
    router.replace(qs ? `${basePath}?${qs}` : basePath, { scroll: false });
  };

  return (
    <section className="page-section navigator-page">
      <div className="nav-hero-compact">
        <div>
          <p className="eyebrow">全国推免资格高校与科研院所官方入口导航</p>
          <h1>找准学校和学院，直接进官网看。</h1>
          <p className="section-lead">
            覆盖教育部 <strong>112</strong> 所 211（含 <strong>39</strong> 所 985）基线及全部推免资格高校（含 <strong>国科大及中科院院属研究所</strong>、<strong>2025 新增 67 所</strong>），
            共 <strong>{totalCatalogCount}</strong> 个高校与科研院所、{" "}
            <strong>
              {liveStats ? (liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN") : "—"}
            </strong>{" "}
            个二级学术单元/研究所与{" "}
            <strong>{liveStats?.totalTuimianColumns ?? 0}</strong> 条推免/夏令营专栏直链。
            不自动抓取截止日期，具体公告与时间以各校官网为准。
          </p>
        </div>
        <Link href="/saved" className="secondary-button">
          我的关注院系{followedCount > 0 ? ` (${followedCount})` : ""} →
        </Link>
      </div>

      <div className="coverage-kpi-grid" aria-label="收录统计">
        <div className="kpi-card">
          <span>收录高校与科研院所</span>
          <strong>{totalCatalogCount}</strong>
          <small>
            {liveStats?.totalExpandedNon211
              ? `含 112 所 211（39 所 985）+ ${liveStats.totalExpandedNon211} 所非 211 推免/院所`
              : `含 ${liveStats?.total985 ?? BASELINE_STATS.total985} 所 985（去重）`}
          </small>
        </div>
        <div className="kpi-card">
          <span>二级学院 / 研究院 / 医院</span>
          <strong>
            {liveStats ? (liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN") : "加载中"}
          </strong>
          <small>
            {liveStats
              ? `${liveStats.institutionsWithGe1Unit ?? 0} 所已收录 · ${liveStats.totalTuimianColumns ?? 0} 条推免专栏`
              : "官方 .edu.cn 入口"}
          </small>
        </div>
        <div className="kpi-card">
          <span>我的关注院系</span>
          <strong>{followedCount}</strong>
          <small>
            <Link href="/saved" className="text-button inline-kpi-btn">
              打开关注与巡检清单 →
            </Link>
          </small>
        </div>
        <div className="kpi-card">
          <span>受限 / 待补缺口</span>
          <strong className={liveStats ? "kpi-pending" : undefined}>
            {liveStats ? liveStats.institutionsNeedingManualReview ?? 0 : "—"}
          </strong>
          <small>
            <button
              type="button"
              className="text-button inline-kpi-btn"
              onClick={() => updateParams({ tier: "manualReview" })}
            >
              筛选查看受限高校 →
            </button>
          </small>
        </div>
      </div>

      <section className="baseline-section">
        <div className="toolbar-card coverage-toolbar">
          <form
            className="search-box navigator-search-box"
            role="search"
            onSubmit={handleSearchSubmit}
          >
            <span className="search-icon" aria-hidden>
              <svg
                className="search-icon-svg"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="7" />
                <line x1="20" y1="20" x2="16.2" y2="16.2" />
              </svg>
            </span>
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              placeholder="搜学校、简称、学院或中科院院所（如：国科大 计算所、清华 计算机、西湖）"
              value={inputValue}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                isComposingRef.current = false;
                const committed = event.currentTarget.value;
                setInputValue(committed);
                setSearchQuery(committed);
                scheduleUrlSync(committed);
              }}
              onChange={(event) => {
                const nextValue = event.target.value;
                setInputValue(nextValue);
                if (!isComposingRef.current) {
                  setSearchQuery(nextValue);
                  scheduleUrlSync(nextValue);
                }
              }}
              aria-label="搜索全部推免高校、科研院所与二级学院"
            />
            {inputValue && (
              <button
                type="button"
                className="clear-search"
                onClick={() => clearSearch(true)}
                aria-label="清空搜索词"
              >
                ×
              </button>
            )}
            <button type="submit" className="search-button">
              搜索
            </button>
          </form>

          <div className="navigator-filter-bar">
            <div className="pill-filter-row" role="tablist" aria-label="名单筛选">
              {tierFilters.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  role="tab"
                  aria-selected={tier === opt.key}
                  className={`pill-btn ${tier === opt.key ? "active" : ""}`}
                  onClick={() => updateParams({ tier: opt.key })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="filter-select">
              <span>地区</span>
              <select
                value={province}
                onChange={(event) => updateParams({ province: event.target.value })}
              >
                {provinces.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <span className="select-arrow" aria-hidden>
                ⌄
              </span>
            </label>
          </div>
        </div>

        {trimmedKeyword && (isSearchingColleges || collegeHits.length > 0) && (
          <section className="inline-directory-box navigator-college-hits">
            <div className="inline-directory-head">
              <strong>
                {isSearchingColleges
                  ? "正在检索匹配的院系与推免专栏…"
                  : `直达匹配院系与推免专栏（命中 ${collegeHitTotal} 项，展示前 ${visibleCollegeHits.length} 项）`}
              </strong>
              {!isSearchingColleges && (
                <span className="subtle-meta">点 ☆ 关注即可加入巡检清单</span>
              )}
            </div>
            {visibleCollegeHits.length > 0 && (
              <ul className="college-list">
              {visibleCollegeHits.map((hit) => {
                const followed = isFollowed(hit.unitId);
                return (
                  <li key={hit.unitId} className="college-row">
                    <div className="college-row-top">
                      <div className="college-row-main">
                        <SchoolEmblem
                          institutionId={hit.institutionId}
                          name={hit.schoolName}
                          size={24}
                        />
                        <span className={`tag ${hit.isTuimianColumn ? "tag-accent" : ""}`}>
                          {hit.isTuimianColumn
                            ? "推免专栏"
                            : hit.moe985
                              ? "985"
                              : hit.moe211 === false
                                ? hit.doubleFirstClass
                                  ? "双一流"
                                  : "非211"
                                : "211"}
                        </span>
                        <strong>
                          {hit.institutionId} {hit.schoolName} · {hit.unitName}
                        </strong>
                        <span className="college-campus">{hit.campusName}</span>
                      </div>
                      {hit.url && (
                        <button
                          type="button"
                          className={`follow-btn ${followed ? "active" : ""}`}
                          aria-pressed={followed}
                          onClick={() => {
                            const added = toggleFollow({
                              id: hit.unitId,
                              institutionId: hit.institutionId,
                              schoolName: hit.schoolName,
                              moe211: hit.moe211,
                              moe985: hit.moe985,
                              doubleFirstClass: hit.doubleFirstClass,
                              added2025: hit.added2025,
                              campusName: hit.campusName,
                              unitName: hit.unitName,
                              unitType: hit.unitType,
                              isTuimianColumn: hit.isTuimianColumn,
                              url: hit.url!,
                            });
                            notify(
                              added
                                ? `已关注：${hit.schoolName} · ${hit.unitName}`
                                : `已取消关注：${hit.schoolName} · ${hit.unitName}`,
                            );
                          }}
                        >
                          {followed ? "★ 已关注" : "☆ 关注"}
                        </button>
                      )}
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
                );
              })}
              </ul>
            )}
            {!isSearchingColleges && collegeHits.length > visibleCollegeHits.length && (
              <div className="load-more-row compact-load-more">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setHitShowLimit((n) => n + 30)}
                >
                  展开更多匹配项（还有 {collegeHits.length - visibleCollegeHits.length} 项）
                </button>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setHitShowLimit(collegeHits.length)}
                >
                  显示全部 {collegeHits.length} 项
                </button>
              </div>
            )}
          </section>
        )}

        <p className="results-count-line">
          当前匹配 <strong>{filtered.length}</strong> / {totalCatalogCount} 所高校与院所（含 112 所 211 基线）
        </p>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-mark">—</div>
            <h3>没有匹配的高校卡片</h3>
            <p>
              {collegeHits.length > 0
                ? "上方已为你列出匹配的二级学院和推免专栏直链。"
                : "试试更换省份、清空搜索词或切换筛选标签。"}
            </p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => updateParams({ q: null, tier: "all", province: "全部" })}
            >
              清空筛选
            </button>
          </div>
        ) : (
          <>
            <div className="institution-grid">
              {visibleInstitutions.map((inst) => {
                const statusMeta = inst.auditStatus
                  ? AUDIT_STATUS_LABEL[inst.auditStatus]
                  : null;
                return (
                  <article key={inst.id} className="institution-card interactive-inst-card">
                    <div className="inst-head">
                      <span className="inst-id">{inst.id}</span>
                      <div className="inst-badges">
                        {inst.moe985 && <span className="tag tag-accent">985</span>}
                        {inst.moe211 ? (
                          <span className="tag">211</span>
                        ) : (
                          <>
                            {inst.doubleFirstClass && (
                              <span className="tag tag-accent">双一流</span>
                            )}
                            {inst.tuimianReceiverOnly ? (
                              <span className="tag">科研院所</span>
                            ) : inst.added2025 ? (
                              <span className="tag tag-status-open">2025新增</span>
                            ) : (
                              !inst.doubleFirstClass && <span className="tag">推免</span>
                            )}
                          </>
                        )}
                        <span className={`tag ${statusMeta ? statusMeta.tone : "tag-status-warn"}`}>
                          {statusMeta ? statusMeta.text : inst.coverageStatus}
                        </span>
                      </div>
                    </div>
                  <div className="inst-title-row">
                    <SchoolEmblem
                      institutionId={inst.id}
                      name={inst.currentDisplayName ?? inst.canonicalName}
                      size={40}
                    />
                    <div className="inst-title-text">
                      <h3>{inst.currentDisplayName ?? inst.canonicalName}</h3>
                      <p className="inst-meta">
                        {inst.province} · {inst.rootDomain ?? inst.aliases.join(" / ")}
                      </p>
                    </div>
                  </div>
                  {hasDirectoryData && (
                    <div className="inst-metrics-row">
                      <span>
                        院系 <strong>{inst.candidateCollegeCount ?? 0}</strong>
                      </span>
                      <span>
                        推免专栏 <strong>{inst.tuimianCount ?? 0}</strong>
                      </span>
                      <span>
                        入口 <strong>{inst.sourceCount ?? 0}</strong>
                      </span>
                    </div>
                  )}
                  {inst.renameNote && <p className="inst-note">{inst.renameNote}</p>}
                  {hasDirectoryData &&
                    inst.auditStatus !== "discovered" &&
                    (inst.auditErrors?.length ?? 0) > 0 && (
                      <p className="inst-note">
                        受限原因：{inst.auditErrors?.[0]}
                      </p>
                    )}
                  {inst.campusNotes && inst.campusNotes.length > 0 && (
                    <ul className="campus-notes">
                      {inst.campusNotes.slice(0, 3).map((c) => (
                        <li key={c.name}>
                          <strong>{c.name}</strong>（{c.city}）
                        </li>
                      ))}
                      {inst.campusNotes.length > 3 && (
                        <li>另有 {inst.campusNotes.length - 3} 个校区…</li>
                      )}
                    </ul>
                  )}
                  {hasDirectoryData && (
                    <div className="inst-card-footer">
                      <button
                        type="button"
                        className="text-button inst-open-btn"
                        onClick={() => setActiveInst(inst)}
                      >
                        浏览院系与直链 →
                      </button>
                      {inst.officialPortalUrl && (
                        <a
                          href={inst.officialPortalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link"
                        >
                          研招网 ↗
                        </a>
                      )}
                    </div>
                  )}
                  </article>
                );
              })}
            </div>
            {!trimmedKeyword && filtered.length > visibleInstitutions.length && (
              <div className="load-more-row">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setShowLimit((n) => n + 90)}
                >
                  展开更多（剩余 {filtered.length - visibleInstitutions.length} 所）
                </button>
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setShowLimit(filtered.length)}
                >
                  显示全部 {filtered.length} 所
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {hasDirectoryData && manualReviewList.length > 0 && tier !== "manualReview" && (
        <section className="detail-block">
          <h2>受限 / 待补缺口高校（{manualReviewList.length} 所）</h2>
          <p className="section-note">
            因 WAF（412/403）、TLS 证书链异常、超时或 JS 渲染等原因暂未自动收齐二级院系，未绕过任何限制；点击可查看原始受限信息与校级入口。
          </p>
          <div className="expansion-summary-grid">
            {manualReviewList.slice(0, 24).map((inst) => (
              <button
                key={inst.id}
                type="button"
                className="expansion-card expansion-btn"
                onClick={() => setActiveInst(inst)}
              >
                <div className="inst-title-row compact">
                  <SchoolEmblem
                    institutionId={inst.id}
                    name={inst.currentDisplayName ?? inst.canonicalName}
                    size={28}
                  />
                  <strong>
                    {inst.id} {inst.currentDisplayName ?? inst.canonicalName}
                  </strong>
                </div>
                <p>
                  院系 {inst.candidateCollegeCount ?? 0} · 推免专栏 {inst.tuimianCount ?? 0}
                  {inst.auditErrors?.[0]
                    ? ` · ${inst.auditErrors[0].split(":").pop()}`
                    : " · JS/特殊结构"}
                </p>
              </button>
            ))}
          </div>
          {manualReviewList.length > 24 && (
            <p className="section-note" style={{ marginTop: "12px" }}>
              <button
                type="button"
                className="text-button"
                onClick={() => updateParams({ tier: "manualReview" })}
              >
                筛选查看全部 {manualReviewList.length} 所待补缺口高校 →
              </button>
            </p>
          )}
        </section>
      )}

      {activeInst && (
        <CoverageDrawer
          institution={activeInst}
          onClose={() => setActiveInst(null)}
        />
      )}
    </section>
  );
}
