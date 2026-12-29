"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  matchAndRankDirectoryRows,
  normalizeSearchText,
  parseDirectoryQuery,
  type SearchableDirectoryRow,
} from "@/lib/directory-search";
import { toBeijingDateKey } from "@/lib/domain";
import { useFollowedColleges } from "@/lib/followed-store";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  institutions as staticInstitutions,
} from "@/lib/institutions";
import { useRecentSchools } from "@/lib/recent-schools-store";
import type { CoverageStats, Institution } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { CoverageDrawer } from "./CoverageDrawer";
import { SchoolEmblem } from "./SchoolEmblem";
import { TodayTasksStrip } from "./workbench/TodayTasksStrip";

type TierKey =
  | "all"
  | "985"
  | "only211"
  | "doubleFirstClass"
  | "non211"
  | "added2025"
  | "withTuimian"
  | "schoolPortalOnly"
  | "noTuimian"
  | "multiCampus"
  | "renamed"
  | "manualReview";

type FlatUnitRow = SearchableDirectoryRow;

const SCROLL_RESTORE_KEY = "baoyan-info.home-scroll.v1";

type CompactDirectoryPayload = {
  version: number;
  unitTypes: string[];
  schools: Array<[string, string, string[], number, string, string, number]>;
  rows: Array<[string, number, string, string, number, number, string | null, number]>;
};

function inflateCompactDirectory(payload: CompactDirectoryPayload): FlatUnitRow[] {
  const { unitTypes, schools, rows } = payload;
  return rows.map((r) => {
    const school = schools[r[1]];
    const flags = school ? school[3] : 0;
    return {
      unitId: r[0],
      institutionId: school ? school[0] : "",
      schoolName: school ? school[1] : "",
      aliases: school ? school[2] : [],
      moe211: (flags & 1) !== 0,
      moe985: (flags & 2) !== 0,
      doubleFirstClass: (flags & 4) !== 0,
      added2025: (flags & 8) !== 0,
      needsMultiCampusCheck: (flags & 16) !== 0,
      tuimianReceiverOnly: (flags & 32) !== 0,
      isSearchIndexOnly: school ? school[6] === 1 : false,
      province: school ? school[4] : "",
      city: school ? school[5] : "",
      campusName: r[2],
      unitName: r[3],
      unitType: unitTypes[r[4]] ?? "college",
      isTuimianColumn: r[5] === 1,
      url: r[6],
      isRootOnly: r[7] === 1,
    };
  });
}

type QuickChipItem = {
  label: string;
  query?: string;
  tier?: TierKey;
};

const QUICK_SEARCH_CHIPS: QuickChipItem[] = [
  { label: "国科大 计算所", query: "国科大 计算所" },
  { label: "清华 计算机", query: "清华 计算机" },
  { label: "西湖大学", query: "西湖大学" },
  { label: "2025新增", tier: "added2025" },
  { label: "医学院", query: "医学院" },
  { label: "法学院", query: "法学院" },
  { label: "金融", query: "金融" },
  { label: "地理所", query: "地理所" },
];

type SubjectFilterDef = {
  key: string;
  label: string;
  match: (row: FlatUnitRow) => boolean;
};

const SUBJECT_FILTERS: SubjectFilterDef[] = [
  {
    key: "cs",
    label: "计算机/网安/AI",
    match: (r) => /计算机|软件|人工智能|网络空间安全|网安|信息与计算/.test(r.unitName),
  },
  {
    key: "ee",
    label: "电子/通信/微电子",
    match: (r) => /电子|通信|微电子|集成电路|光电|信息工程/.test(r.unitName),
  },
  {
    key: "math",
    label: "数学/统计",
    match: (r) => /数学|统计/.test(r.unitName),
  },
  {
    key: "econ",
    label: "经管/金融",
    match: (r) => /经济|金融|管理|商学院|会计/.test(r.unitName),
  },
  {
    key: "law",
    label: "法学",
    match: (r) => /法学院|法学|知识产权学院/.test(r.unitName),
  },
  {
    key: "med",
    label: "医学/药学/医院",
    match: (r) => /医学|药学|口腔|公共卫生|医院|护理|临床/.test(r.unitName),
  },
  {
    key: "cas",
    label: "中科院院所",
    match: (r) => r.institutionId === "113" && r.unitType === "institute",
  },
];

const AUDIT_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  discovered: { text: "已录院系", tone: "tag-status-open" },
  partial: { text: "部分收录", tone: "tag-status-upcoming" },
  manual_review: { text: "小规模/待补", tone: "tag-status-warn" },
};

export function CoverageWorkspace({
  initialInstitutions,
  initialStats,
}: {
  initialInstitutions?: Institution[];
  initialStats?: CoverageStats;
} = {}) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const { items: followedItems, isFollowed, toggleFollow } = useFollowedColleges();
  const { recent: recentSchools, addRecent, clearRecent } = useRecentSchools();
  const { notify } = useUserStore();

  const [allInstitutions, setAllInstitutions] = useState<Institution[]>(
    initialInstitutions && initialInstitutions.length > 0
      ? initialInstitutions
      : staticInstitutions,
  );
  const [liveStats, setLiveStats] = useState<CoverageStats | null>(initialStats ?? null);
  const [hasDirectoryData, setHasDirectoryData] = useState(
    Boolean(initialInstitutions && initialInstitutions.length > 0),
  );
  const [activeInst, setActiveInst] = useState<Institution | null>(null);
  const [showLimit, setShowLimit] = useState(60);
  const [hitShowLimit, setHitShowLimit] = useState(12);
  const [activeSubjectKey, setActiveSubjectKey] = useState<string>("");
  const [onlyTuimianHits, setOnlyTuimianHits] = useState(false);
  const [onlyDirectLinks, setOnlyDirectLinks] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);
  const [recentUpdates, setRecentUpdates] = useState<
    Array<{
      id: string;
      institutionId: string;
      schoolName: string;
      title: string;
      articleUrl: string;
      publishedDateKey?: string | null;
      publishedAtRaw?: string | null;
    }>
  >([]);

  const flatCacheRef = useRef<FlatUnitRow[] | null>(null);
  const flatLoadPromiseRef = useRef<Promise<FlatUnitRow[]> | null>(null);
  const apiLiveRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsAnchorRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [channelPortalMap, setChannelPortalMap] = useState<Record<string, string>>({});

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

  const ensureCompactIndex = useCallback(async (signal?: AbortSignal): Promise<FlatUnitRow[]> => {
    if (flatCacheRef.current) return flatCacheRef.current;
    if (!flatLoadPromiseRef.current) {
      flatLoadPromiseRef.current = (async () => {
        try {
          const compactRes = await fetch("/data/directory-compact.json", { signal });
          if (compactRes.ok) {
            const payload = (await compactRes.json()) as CompactDirectoryPayload;
            const inflated = inflateCompactDirectory(payload);
            flatCacheRef.current = inflated;
            return inflated;
          }
        } catch (err) {
          if (signal?.aborted) {
            flatLoadPromiseRef.current = null;
            throw err;
          }
        }
        const fallbackRes = await fetch("/data/directory-flat.json", { signal });
        if (fallbackRes.ok) {
          const payload = (await fallbackRes.json()) as { data?: FlatUnitRow[] };
          const rows = payload.data ?? [];
          flatCacheRef.current = rows;
          return rows;
        }
        flatLoadPromiseRef.current = null;
        return [];
      })();
    }
    return flatLoadPromiseRef.current;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadIndex = async () => {
      if (process.env.NEXT_PUBLIC_DATA_MODE === "live") {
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

    // 轻量读取已收录报名系统映射（用于搜索命中直接展示官方报名入口）
    fetch("/data/official-channels.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: { data?: Record<string, Array<{ channelKind: string; value: string }>> } | null) => {
        if (cancelled || !payload?.data) return;
        const map: Record<string, string> = {};
        for (const [iid, list] of Object.entries(payload.data)) {
          const portal = list.find((c) => c.channelKind === "portal_system");
          if (portal?.value) map[iid] = portal.value;
        }
        setChannelPortalMap(map);
      })
      .catch(() => undefined);

    // 轻量读取近期 3 条官网公告（首页预览）
    fetch("/api/updates?limit=3&sort=official")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          payload: {
            data?: Array<{
              id: string;
              institutionId: string;
              schoolName: string;
              title: string;
              articleUrl: string;
              publishedDateKey?: string | null;
              publishedAtRaw?: string | null;
            }>;
          } | null,
        ) => {
          if (!cancelled && Array.isArray(payload?.data)) {
            setRecentUpdates(payload.data);
          }
        },
      )
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  // 返回首页时恢复滚动位置
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = window.sessionStorage.getItem(SCROLL_RESTORE_KEY);
      if (saved) {
        const y = Number(saved);
        window.sessionStorage.removeItem(SCROLL_RESTORE_KEY);
        if (Number.isFinite(y) && y > 0) {
          window.requestAnimationFrame(() => window.scrollTo(0, y));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  // 空闲时预加载压缩索引，让首次检索零等待
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (process.env.NEXT_PUBLIC_DATA_MODE === "live" && apiLiveRef.current) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const trigger = () => {
      ensureCompactIndex().catch(() => undefined);
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(trigger, { timeout: 2200 });
      return () => {
        win.cancelIdleCallback?.(id);
      };
    }
    const timer = window.setTimeout(trigger, 1500);
    return () => window.clearTimeout(timer);
  }, [ensureCompactIndex]);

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
    "schoolPortalOnly",
    "noTuimian",
    "multiCampus",
    "renamed",
    "manualReview",
  ];
  const tier: TierKey = allowedTiers.includes(rawTier as TierKey)
    ? (rawTier as TierKey)
    : "all";
  const province = searchParams.get("province") ?? "全部";
  const keyword = searchQuery;
  const trimmedKeyword = searchQuery.trim();
  const hasHitFilter =
    Boolean(trimmedKeyword) || Boolean(activeSubjectKey) || onlyTuimianHits || onlyDirectLinks;
  const searchCacheKey = `${trimmedKeyword}|${activeSubjectKey}|${onlyTuimianHits ? 1 : 0}|${onlyDirectLinks ? 1 : 0}`;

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

  const parsedQuery = useMemo(
    () => parseDirectoryQuery(trimmedKeyword, allInstitutions),
    [trimmedKeyword, allInstitutions],
  );

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isComposingRef.current) return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
      urlSyncTimerRef.current = null;
    }
    const nextValue = inputRef.current?.value ?? inputValue;
    isComposingRef.current = false;
    setInputValue(nextValue);
    setSearchQuery(nextValue);
    syncQueryToUrl(nextValue);
    // 提交后收起移动端软键盘并滚动到第一条结果
    inputRef.current?.blur();
    if (nextValue.trim()) {
      window.setTimeout(() => {
        resultsAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }
  };

  // 全局跨校二级学院与推免专栏检索（支持中文连写、全半角、大小写、反向输入、歧义提示）
  useEffect(() => {
    if (!hasHitFilter) {
      return;
    }
    let cancelled = false;
    const delay = flatCacheRef.current && !apiLiveRef.current ? 40 : 100;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      if (!cancelled) {
        setCollegeSearchState((prev) =>
          prev.query === searchCacheKey && !prev.loading
            ? prev
            : { query: searchCacheKey, rows: [], total: 0, loading: true },
        );
      }

      if (apiLiveRef.current && trimmedKeyword && !activeSubjectKey && !onlyTuimianHits && !onlyDirectLinks) {
        try {
          const res = await fetch(
            `/api/directory/search?q=${encodeURIComponent(trimmedKeyword)}&limit=120`,
            { cache: "no-store", signal: controller.signal },
          );
          if (res.ok) {
            const payload = (await res.json()) as { data?: FlatUnitRow[]; total?: number };
            if (!cancelled && payload.data) {
              setCollegeSearchState({
                query: searchCacheKey,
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
        const dataset = await ensureCompactIndex(controller.signal);
        const subjectDef = activeSubjectKey
          ? SUBJECT_FILTERS.find((s) => s.key === activeSubjectKey)
          : undefined;
        const matched = matchAndRankDirectoryRows(dataset, parsedQuery, {
          onlyTuimian: onlyTuimianHits,
          onlyDirectLinks,
          subjectMatch: subjectDef?.match,
          province,
        });
        if (!cancelled) {
          setHitShowLimit(12);
          setCollegeSearchState({
            query: searchCacheKey,
            rows: matched.slice(0, 120),
            total: matched.length,
            loading: false,
          });
        }
      } catch {
        if (!cancelled) {
          setCollegeSearchState({
            query: searchCacheKey,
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
  }, [
    activeSubjectKey,
    ensureCompactIndex,
    hasHitFilter,
    onlyDirectLinks,
    onlyTuimianHits,
    parsedQuery,
    province,
    searchCacheKey,
    trimmedKeyword,
  ]);

  const collegeHits = useMemo(
    () =>
      hasHitFilter && collegeSearchState.query === searchCacheKey
        ? collegeSearchState.rows
        : [],
    [hasHitFilter, searchCacheKey, collegeSearchState],
  );
  const collegeHitTotal =
    hasHitFilter && collegeSearchState.query === searchCacheKey
      ? collegeSearchState.total
      : 0;
  const visibleCollegeHits = useMemo(
    () => collegeHits.slice(0, hitShowLimit),
    [collegeHits, hitShowLimit],
  );
  const isSearchingColleges =
    hasHitFilter &&
    (collegeSearchState.query !== searchCacheKey || collegeSearchState.loading);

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
          key: "schoolPortalOnly",
          label: `待补直链 (${liveStats.institutionsSearchIndexOnly ?? 0})`,
        },
        {
          key: "noTuimian",
          label: `无推免专栏 (${liveStats.institutionsWithoutTuimian ?? 0})`,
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
    if (hasDirectoryData && liveStats) {
      base.push({
        key: "manualReview",
        label: `少量单元/待核 (${liveStats.institutionsNeedingManualReview ?? 0})`,
      });
    }
    return base;
  }, [hasDirectoryData, liveStats, totalCatalogCount]);

  const filtered = useMemo(() => {
    const unitMatchedSchoolIds = new Set(collegeHits.map((h) => h.institutionId));
    if (!hasDirectoryData) {
      if (
        tier === "withTuimian" ||
        tier === "schoolPortalOnly" ||
        tier === "noTuimian" ||
        tier === "non211" ||
        tier === "added2025" ||
        tier === "doubleFirstClass"
      ) {
        return [];
      }
      const fallbackTier = tier === "manualReview" ? "all" : tier;
      return filterInstitutions({ keyword, tier: fallbackTier, province });
    }
    const tokens = normalizeSearchText(keyword).split(" ").filter(Boolean);
    const parsedSchoolIds = new Set(parsedQuery.matchedSchoolIds);

    return allInstitutions.filter((inst) => {
      if (tier === "985" && !inst.moe985) return false;
      if (tier === "only211" && (!inst.moe211 || inst.moe985)) return false;
      if (tier === "doubleFirstClass" && !inst.doubleFirstClass) return false;
      if (tier === "non211" && inst.moe211) return false;
      if (tier === "added2025" && !inst.added2025) return false;
      if (tier === "multiCampus" && !inst.needsMultiCampusCheck) return false;
      if (tier === "renamed" && (!inst.moe211 || !inst.renameNote)) return false;
      if (tier === "withTuimian" && (inst.tuimianCount ?? 0) === 0) return false;
      if (tier === "noTuimian" && (inst.tuimianCount ?? 0) > 0) return false;
      if (
        tier === "schoolPortalOnly" &&
        inst.dataSourceMode !== "public_search_index"
      )
        return false;
      if (tier === "manualReview" && (inst.candidateCollegeCount ?? 0) >= 8) return false;
      if (province !== "全部" && !inst.province.includes(province)) return false;

      if (!hasHitFilter) return true;

      // 院系/推免专栏命中时，对应学校计入学校结果集合，不再出现「上方命中 1 个院系、下方 0 所空状态」
      if (unitMatchedSchoolIds.has(inst.id)) return true;

      if (tokens.length > 0 && parsedQuery.remainderTokens.length === 0 && parsedSchoolIds.has(inst.id)) {
        return true;
      }

      if (tokens.length > 0) {
        const hay = normalizeSearchText(
          [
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
          ].join(" "),
        );
        return tokens.every((t) => hay.includes(t));
      }
      return false;
    });
  }, [
    allInstitutions,
    collegeHits,
    hasDirectoryData,
    hasHitFilter,
    keyword,
    parsedQuery,
    province,
    tier,
  ]);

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

  const PRIMARY_TIERS: Array<{ key: TierKey; label: string }> = [
    { key: "all", label: "全部类型" },
    { key: "985", label: `985 (${liveStats?.total985 ?? BASELINE_STATS.total985})` },
    { key: "only211", label: `仅 211 (${liveStats?.only211 ?? BASELINE_STATS.only211})` },
    {
      key: "doubleFirstClass",
      label: `双一流 (${liveStats?.totalDoubleFirstClass ?? 0})`,
    },
    {
      key: "non211",
      label: `非 211 推免/院所 (${liveStats?.totalExpandedNon211 ?? 0})`,
    },
  ];
  const ADVANCED_TIER_KEYS: TierKey[] = [
    "added2025",
    "withTuimian",
    "schoolPortalOnly",
    "noTuimian",
    "multiCampus",
    "renamed",
    "manualReview",
  ];
  const isAdvancedTier = ADVANCED_TIER_KEYS.includes(tier);
  const activeAdvancedCount =
    (isAdvancedTier ? 1 : 0) +
    (onlyTuimianHits ? 1 : 0) +
    (onlyDirectLinks ? 1 : 0);
  const activeFilterCount =
    (tier !== "all" ? 1 : 0) +
    (province !== "全部" ? 1 : 0) +
    (activeSubjectKey ? 1 : 0) +
    (onlyTuimianHits ? 1 : 0) +
    (onlyDirectLinks ? 1 : 0);

  const isReturningUser = followedItems.length > 0 || recentSchools.length > 0;
  const resetAllFilters = () => {
    setActiveSubjectKey("");
    setOnlyTuimianHits(false);
    setOnlyDirectLinks(false);
    updateParams({ q: null, tier: "all", province: "全部" });
  };

  return (
    <section className="page-section navigator-page home-compact-page">
      {/* 1. 简短主标题（360px 第一屏直接露出搜索框） */}
      <div className="home-head-compact">
        <h1>找准学校和学院，直达官网。</h1>
      </div>

      {/* 2. 主搜索框 + 常用搜索 + 单行覆盖摘要 */}
      <section className="baseline-section home-search-section">
        <div className="toolbar-card coverage-toolbar home-search-card">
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
              placeholder="搜学校或学院（如：浙大计算机）"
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
              aria-label="搜索全部推免高校、科研院所与学院或研究所"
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

          {/* 3. 常用搜索 */}
          <div className="quick-search-row home-common-chips" aria-label="常用搜索">
            <span className="quick-search-label">常用搜索：</span>
            {QUICK_SEARCH_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="quick-chip"
                onClick={() => {
                  if (chip.tier) {
                    updateParams({ q: null, tier: chip.tier });
                  } else if (chip.query) {
                    updateParams({ q: chip.query, tier: "all" });
                  }
                }}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* 4. 单行覆盖摘要（全部来自真实数据） */}
          <p className="home-coverage-inline">
            已收录 <strong>{totalCatalogCount}</strong> 所院校与院所（含{" "}
            {liveStats?.total985 ?? BASELINE_STATS.total985} 所 985 /{" "}
            {liveStats?.total211 ?? BASELINE_STATS.total211} 所 211）·{" "}
            <strong>
              {liveStats ? (liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN") : "—"}
            </strong>{" "}
            个学院或研究所 · <strong>{liveStats?.totalTuimianColumns ?? 0}</strong> 条推免专栏
          </p>

          {/* 5. 常驻精简筛选（地区 / 学科 / 院校类型 / 更多筛选） */}
          <div className="home-filter-row">
            <select
              className="compact-filter-select"
              value={province}
              onChange={(event) => updateParams({ province: event.target.value })}
              aria-label="按地区筛选"
            >
              {provinces.map((p) => (
                <option key={p} value={p}>
                  {p === "全部" ? "地区：全部" : `地区：${p}`}
                </option>
              ))}
            </select>

            <select
              className="compact-filter-select"
              value={activeSubjectKey}
              onChange={(event) => setActiveSubjectKey(event.target.value)}
              aria-label="按学科筛选"
            >
              <option value="">学科：全部</option>
              {SUBJECT_FILTERS.map((subj) => (
                <option key={subj.key} value={subj.key}>
                  学科：{subj.label}
                </option>
              ))}
            </select>

            <select
              className="compact-filter-select"
              value={isAdvancedTier ? "all" : tier}
              onChange={(event) => updateParams({ tier: event.target.value })}
              aria-label="按院校类型筛选"
            >
              {PRIMARY_TIERS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`toggle-chip ${moreFiltersOpen || activeAdvancedCount > 0 ? "active" : ""}`}
              aria-expanded={moreFiltersOpen}
              onClick={() => setMoreFiltersOpen((v) => !v)}
            >
              更多筛选{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ""}{" "}
              {moreFiltersOpen ? "▲" : "▾"}
            </button>

            {activeFilterCount > 0 && (
              <button
                type="button"
                className="subtle-link"
                onClick={resetAllFilters}
              >
                重置 ({activeFilterCount})
              </button>
            )}
          </div>

          {/* 更多筛选抽屉（低频标签收拢在此） */}
          {moreFiltersOpen && (
            <div className="more-filters-drawer" role="region" aria-label="更多筛选条件">
              <div className="more-filters-group">
                <span className="quick-search-label">专项与收录状态：</span>
                <div className="pill-filter-row">
                  {tierFilters
                    .filter((opt) => ADVANCED_TIER_KEYS.includes(opt.key))
                    .map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`pill-btn ${tier === opt.key ? "active" : ""}`}
                        onClick={() =>
                          updateParams({ tier: tier === opt.key ? "all" : opt.key })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                </div>
              </div>
              <div className="more-filters-group">
                <span className="quick-search-label">链接质量：</span>
                <div className="pill-filter-row">
                  <button
                    type="button"
                    className={`toggle-chip ${onlyTuimianHits ? "active" : ""}`}
                    aria-pressed={onlyTuimianHits}
                    onClick={() => setOnlyTuimianHits((v) => !v)}
                  >
                    仅看推免专栏
                  </button>
                  <button
                    type="button"
                    className={`toggle-chip ${onlyDirectLinks ? "active" : ""}`}
                    aria-pressed={onlyDirectLinks}
                    onClick={() => setOnlyDirectLinks((v) => !v)}
                  >
                    仅看院系直链
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 6. 非搜索态：个人快捷区 + 近期动态（搜索时被结果取代，不挡首屏） */}
        {!hasHitFilter && tier === "all" && province === "全部" && (
          <>
            {isReturningUser && followedItems.length > 0 && (
              <TodayTasksStrip
                items={followedItems}
                todayKey={todayKey}
                followedUpdates={recentUpdates}
                compact
              />
            )}
            <div className="home-context-grid">
            <section className="home-context-card" aria-label="快速开始与最近浏览">
              {!isReturningUser ? (
                <>
                  <h2>三步用好保研信息网</h2>
                  <ol className="home-steps-list">
                    <li>
                      <strong>搜学院</strong>：支持连写，如“浙大计算机”
                    </li>
                    <li>
                      <strong>点关注</strong>：进入「我的申请」意向清单
                    </li>
                    <li>
                      <strong>填日期</strong>：自动检测面试冲突并导出日历
                    </li>
                  </ol>
                </>
              ) : (
                <>
                  <div className="overview-card-head">
                    <h2>我的快捷入口</h2>
                    <Link href="/saved" className="subtle-link">
                      打开我的申请 ({followedItems.length}) →
                    </Link>
                  </div>
                  {recentSchools.length > 0 && (
                    <div className="home-recent-row">
                      <span className="subtle-meta">最近浏览：</span>
                      <div className="home-recent-pills">
                        {recentSchools.slice(0, 5).map((rs) => (
                          <Link
                            key={rs.id}
                            href={`/schools/${rs.id}`}
                            className="quick-chip"
                          >
                            {rs.name}
                          </Link>
                        ))}
                        <button
                          type="button"
                          className="subtle-link"
                          onClick={() => {
                            clearRecent();
                            notify("已清除最近浏览记录");
                          }}
                        >
                          清除
                        </button>
                      </div>
                    </div>
                  )}
                  <p className="subtle-meta" style={{ margin: 0 }}>
                    当前收藏 <strong>{followedItems.length}</strong> 个学院或项目，可前往「我的申请」补充截止日期与材料。
                  </p>
                </>
              )}
            </section>

            {recentUpdates.length > 0 && (
              <section className="home-context-card" aria-label="近期官网动态">
                <div className="overview-card-head">
                  <h2>近期官网动态</h2>
                  <Link href="/updates" className="subtle-link">
                    查看全部 →
                  </Link>
                </div>
                <ul className="home-updates-mini">
                  {recentUpdates.map((u) => (
                    <li key={u.id}>
                      <a
                        href={u.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="home-update-link"
                      >
                        <span className="home-update-school">{u.schoolName}</span>
                        <span className="home-update-title">{u.title}</span>
                      </a>
                      <span className="subtle-meta">
                        {u.publishedDateKey ?? u.publishedAtRaw ?? "日期未明"}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          </>
        )}

        <div ref={resultsAnchorRef} className="search-results-anchor" />

        {hasHitFilter && (
          <section className="inline-directory-box navigator-college-hits">
            <div className="inline-directory-head">
              <strong>
                {isSearchingColleges
                  ? "正在检索匹配的院校与院系…"
                  : `找到 ${filtered.length} 所院校 · ${collegeHitTotal} 个相关院系/专栏`}
              </strong>
              {!isSearchingColleges && (
                <div className="quality-toggle-row">
                  <span className="subtle-meta">点 ☆ 关注即可加入意向清单</span>
                  {(activeSubjectKey || onlyTuimianHits || onlyDirectLinks) && (
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => {
                        setActiveSubjectKey("");
                        setOnlyTuimianHits(false);
                        setOnlyDirectLinks(false);
                      }}
                    >
                      重置筛选
                    </button>
                  )}
                </div>
              )}
            </div>

            {!isSearchingColleges && parsedQuery.ambiguousMatches.length > 0 && (
              <div className="ambiguity-hint-row" role="note">
                {parsedQuery.ambiguousMatches.map((amb) => (
                  <span key={amb.term}>
                    简称「<strong>{amb.term}</strong>」对应多所高校，已全部列出：
                    {amb.instIds.map((iid, idx) => {
                      const sc = allInstitutions.find((x) => x.id === iid);
                      return (
                        <span key={iid}>
                          {idx > 0 ? "、" : " "}
                          <button
                            type="button"
                            className="inline-disambig-btn"
                            onClick={() =>
                              updateParams({
                                q: [
                                  sc?.canonicalName ?? iid,
                                  ...parsedQuery.remainderTokens,
                                ]
                                  .filter(Boolean)
                                  .join(" "),
                              })
                            }
                          >
                            {sc?.canonicalName ?? iid}
                          </button>
                        </span>
                      );
                    })}
                  </span>
                ))}
              </div>
            )}

            {!isSearchingColleges && visibleCollegeHits.length === 0 && filtered.length > 0 && (
              <p className="subtle-meta" style={{ margin: "10px 0 0" }}>
                已匹配下方 {filtered.length} 所院校，当前条件下暂无对应的具体学院或专栏直链。
              </p>
            )}
            {visibleCollegeHits.length > 0 && (
              <ul className="college-list">
              {visibleCollegeHits.map((hit) => {
                const followed = isFollowed(hit.unitId);
                const portalUrl = channelPortalMap[hit.institutionId];
                return (
                  <li key={hit.unitId} className="college-row">
                    <div className="college-row-top">
                      <div className="college-row-main">
                        <SchoolEmblem
                          institutionId={hit.institutionId}
                          name={hit.schoolName}
                          size={24}
                          priority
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
                        {hit.needsMultiCampusCheck && (
                          <span className="tag campus-tag-pill">多校区</span>
                        )}
                        {hit.isRootOnly && (
                          <span className="search-source-badge">仅校级入口</span>
                        )}
                        <strong>
                          <Link
                            href={`/schools/${hit.institutionId}`}
                            onClick={() => {
                              try {
                                window.sessionStorage.setItem(
                                  SCROLL_RESTORE_KEY,
                                  String(window.scrollY),
                                );
                              } catch {
                                // ignore
                              }
                            }}
                          >
                            {hit.institutionId} {hit.schoolName}
                          </Link>{" "}
                          · {hit.unitName}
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
                              appStatus: "待关注",
                              url: hit.url!,
                            });
                            notify(
                              added
                                ? `已加入意向关注：${hit.schoolName} · ${hit.unitName}`
                                : `已取消关注：${hit.schoolName} · ${hit.unitName}`,
                            );
                          }}
                        >
                          {followed ? "★ 已关注" : "☆ 关注"}
                        </button>
                      )}
                    </div>
                    <div className="college-row-links">
                      {hit.url && (
                        <a
                          href={hit.url}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link college-link"
                        >
                          学院官网 ↗
                        </a>
                      )}
                      {portalUrl && (
                        <a
                          href={portalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link"
                        >
                          报名系统 ↗
                        </a>
                      )}
                      <Link
                        href={`/schools/${hit.institutionId}`}
                        className="subtle-link"
                        onClick={() => {
                          try {
                            window.sessionStorage.setItem(
                              SCROLL_RESTORE_KEY,
                              String(window.scrollY),
                            );
                          } catch {
                            // ignore
                          }
                        }}
                      >
                        学校详情 →
                      </Link>
                    </div>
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

        {!hasHitFilter && (
          <p id="school-list" className="results-count-line">
            当前展示 <strong>{filtered.length}</strong> / {totalCatalogCount} 所高校与院所（含 112 所 211 基线）
          </p>
        )}

        {filtered.length === 0 && collegeHits.length === 0 && !isSearchingColleges ? (
          <div className="empty-state">
            <div className="empty-mark">—</div>
            <h3>未找到匹配的院校或院系</h3>
            <p>试试更换省份、缩短关键词、取消「仅看推免专栏」或清空全部筛选。</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setActiveSubjectKey("");
                setOnlyTuimianHits(false);
                setOnlyDirectLinks(false);
                updateParams({ q: null, tier: "all", province: "全部" });
              }}
            >
              清空筛选
            </button>
          </div>
        ) : filtered.length > 0 ? (
          <>
            <div className="institution-grid">
              {visibleInstitutions.map((inst, index) => {
                const isSearchFallback = inst.dataSourceMode === "public_search_index";
                const statusMeta = isSearchFallback
                  ? { text: "仅校级入口", tone: "tag-status-warn" }
                  : inst.auditStatus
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
                        {inst.needsMultiCampusCheck && (
                          <span className="tag campus-tag-pill">多校区</span>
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
                      priority={index < 12}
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
                        onClick={() => {
                          addRecent(inst.id, inst.currentDisplayName ?? inst.canonicalName);
                          setActiveInst(inst);
                        }}
                      >
                        查看学院与入口 →
                      </button>
                      <div className="inst-card-footer-links">
                        <Link
                          href={`/schools/${inst.id}`}
                          className="subtle-link"
                          onClick={() =>
                            addRecent(inst.id, inst.currentDisplayName ?? inst.canonicalName)
                          }
                        >
                          详情页
                        </Link>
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
        ) : null}
      </section>

      {hasDirectoryData && !hasHitFilter && tier === "manualReview" && manualReviewList.length > 0 && (
        <section className="detail-block">
          <h2>学院数量较少的特色院校（{manualReviewList.length} 所）</h2>
          <p className="section-note">
            含小规模特色院校及官网暂仅收录部分学院的高校；如需查看全部待补直链清单，请前往<Link href="/coverage" className="text-button">数据说明页</Link>。
          </p>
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
