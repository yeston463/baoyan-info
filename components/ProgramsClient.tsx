"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useEffect, useMemo, useState } from "react";
import { buildProgramSourceKey } from "@/lib/application-match";
import type { CuratedProgram } from "@/lib/curated-programs";
import {
  parseDirectoryQuery,
  resolveAmbiguousMatches,
  type SearchableSchool,
} from "@/lib/directory-search";
import { toBeijingDateKey } from "@/lib/domain";
import { useFollowedColleges } from "@/lib/followed-store";
import type { ImportMode } from "@/lib/program-import";
import { resolveProgramMaterials } from "@/lib/program-materials";
import { buildImportedOfficialSnapshot } from "@/lib/sync-merge";
import {
  computeCatalogIntegrityStats,
  computeProgramStatus,
  filterPrograms,
  PROGRAM_STATUS_META,
  sortPrograms,
  type ProgramSortMode,
  type ProgramStatusKey,
} from "@/lib/program-status";
import { useUserStore } from "@/lib/user-store";
import { ProgramImportModal } from "./ProgramImportModal";
import { SchoolEmblem } from "./SchoolEmblem";
import { SearchDisambigHint } from "./SearchDisambigHint";

type ViewMode = "card" | "table";
const VIEW_KEY = "baoyan-info.programs-view.v1";

export function ProgramsClient({
  programs,
  pilotScope,
  updatedAt,
  searchSchools = [],
}: {
  programs: CuratedProgram[];
  pilotScope: string;
  updatedAt: string;
  searchSchools?: SearchableSchool[];
}) {
  const router = useRouter();
  const { addApplication, findBySource } = useFollowedColleges();
  const { notify } = useUserStore();

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);
  const integrity = useMemo(() => computeCatalogIntegrityStats(programs), [programs]);

  const [keyword, setKeyword] = useState("");
  const [admissionYear, setAdmissionYear] = useState("all");
  const [programType, setProgramType] = useState("all");
  const [tier, setTier] = useState("all");
  const [level, setLevel] = useState("all");
  const [province, setProvince] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortMode, setSortMode] = useState<ProgramSortMode>("default");
  const [viewMode, setViewMode] = useState<ViewMode>("card");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [importDialog, setImportDialog] = useState<{
    program: CuratedProgram;
    initialMode?: ImportMode;
  } | null>(null);
  const importTriggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const onDocClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".program-more-wrap")) {
        setOpenMenuId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!filterDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilterDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [filterDrawerOpen]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === "table") {
        window.setTimeout(() => setViewMode("table"), 0);
      }
    } catch {
      // 忽略隐私模式限制
    }
  }, []);

  const changeView = (next: ViewMode) => {
    setViewMode(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // 忽略隐私模式限制
    }
  };

  const facetOptions = useMemo(() => {
    const years = Array.from(new Set(programs.map((p) => p.admissionYear))).sort((a, b) =>
      b.localeCompare(a),
    );
    const typeCounts = new Map<string, number>();
    for (const p of programs) {
      typeCounts.set(p.programType, (typeCounts.get(p.programType) ?? 0) + 1);
    }
    const types = Array.from(typeCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
      .map(([t]) => t);
    const provinces = Array.from(
      new Set(programs.map((p) => p.province ?? "").filter(Boolean)),
    ).sort();
    const statusSet = new Set<ProgramStatusKey>(
      programs.map((p) => computeProgramStatus(p, todayKey).key),
    );
    const statuses = Array.from(statusSet).sort(
      (a, b) => PROGRAM_STATUS_META[a].order - PROGRAM_STATUS_META[b].order,
    );
    return { years, types, typeCounts, provinces, statuses };
  }, [programs, todayKey]);

  const parsedQuery = useMemo(
    () =>
      keyword.trim()
        ? parseDirectoryQuery(keyword, searchSchools)
        : null,
    [keyword, searchSchools],
  );
  const ambiguousMatches = useMemo(
    () =>
      parsedQuery ? resolveAmbiguousMatches(parsedQuery, searchSchools) : [],
    [parsedQuery, searchSchools],
  );

  const visible = useMemo(() => {
    const filtered = filterPrograms(
      programs,
      { keyword, admissionYear, programType, tier, level, province, status: statusFilter },
      todayKey,
      searchSchools,
    );
    return sortPrograms(filtered, sortMode, todayKey);
  }, [programs, keyword, admissionYear, programType, tier, level, province, statusFilter, sortMode, todayKey, searchSchools]);

  const activeDrawerFilterCount =
    (admissionYear !== "all" ? 1 : 0) +
    (programType !== "all" ? 1 : 0) +
    (tier !== "all" ? 1 : 0) +
    (level !== "all" ? 1 : 0) +
    (province !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0);

  const hasActiveFilters = Boolean(keyword.trim()) || activeDrawerFilterCount > 0;

  const resetFilters = () => {
    setKeyword("");
    setAdmissionYear("all");
    setProgramType("all");
    setTier("all");
    setLevel("all");
    setProvince("all");
    setStatusFilter("all");
  };

  const openImportModal = (
    p: CuratedProgram,
    triggerEl: HTMLElement | null,
    initialMode?: ImportMode,
  ) => {
    importTriggerRef.current = triggerEl;
    setImportDialog({ program: p, initialMode });
  };

  const handleQuickReference = (p: CuratedProgram) => {
    const sourceKey = buildProgramSourceKey(p.id);
    const entryId = `prog-${p.id}`;
    const targetUrl = p.announcementUrl || p.portalUrl || p.officialUrl;
    const existing = findBySource(p.institutionId, targetUrl, sourceKey, entryId);
    if (existing) {
      router.push(`/saved?focus=${encodeURIComponent(existing.id)}`);
      return;
    }
    const st = computeProgramStatus(p, todayKey);
    const res = addApplication({
      id: entryId,
      institutionId: p.institutionId,
      schoolName: p.schoolName,
      moe985: p.tags.includes("985"),
      moe211: p.tags.includes("211"),
      doubleFirstClass: p.tags.includes("双一流"),
      campusName: p.collegeName,
      unitName: p.collegeName,
      unitType:
        p.level === "college"
          ? p.institutionId === "113"
            ? "institute"
            : "college"
          : "tuimian_column",
      collegeUnitId: p.collegeUnitId ?? undefined,
      isTuimianColumn: true,
      batchLabel: p.programType || "预推免",
      sourceKey,
      sourceProgramId: p.id,
      sourceProgramTitle: p.announcementTitle || p.title,
      sourceAnnouncementUrl: p.announcementUrl ?? undefined,
      sourceVerifiedAt: p.verifiedAt,
      importedSnapshot: buildImportedOfficialSnapshot(p, null),
      materialMode: "explicit_official",
      generalTemplateEnabled: false,
      isReferenceOnly: st.isHistorical ? true : undefined,
      url: targetUrl,
      tierTag: "",
      appStatus: "待关注",
      announcementYear: p.publishedAt ? p.publishedAt.slice(0, 4) : p.activityYear,
      activityYear: p.activityYear,
      admissionYear: p.admissionYear,
      graduationCohort: p.cohort,
      importedNote: `来源：${p.announcementTitle || p.title}；官方窗口参考：${p.applyWindowText}；核验日期：${p.verifiedAt}`,
      note: "",
      materials: {},
    });
    if (res.created) {
      notify(
        st.isHistorical
          ? `已收藏作参考：${p.schoolName}（不产生过期任务或日历事件）`
          : `已仅收藏为意向：${p.schoolName}`,
      );
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  return (
    <section className="page-section programs-page programs-page-v3">
      <div className="programs-head-compact">
        <div className="programs-head-top">
          <h1>招生项目库</h1>
          <Link href="/updates" className="subtle-link programs-head-updates-link">
            官网动态 →
          </Link>
        </div>
        <p className="programs-lead-short">
          已收录 <strong>{programs.length}</strong> 项结构化推免项目 · 核验于{" "}
          <strong>{updatedAt}</strong>
        </p>
        <details className="programs-integrity-details">
          <summary>
            数据完整性与核验说明（内容已核验 {integrity.verifiedContent} / {integrity.total}
            {integrity.pendingLink > 0 ? ` · 原文待补 ${integrity.pendingLink}` : ""}）
          </summary>
          <div className="programs-integrity-panel">
            <p className="subtle-meta" style={{ margin: "0 0 8px" }}>
              {pilotScope}
            </p>
            <div className="programs-integrity-strip" aria-label="项目库完整性与核验状态统计">
              <span className="tag">收录 {integrity.total}</span>
              <span className="tag">已存原文链接 {integrity.withLink}</span>
              <span className="tag">正文可读 {integrity.readableContent}</span>
              <span className="tag tag-accent">内容已核验 {integrity.verifiedContent}</span>
              {integrity.pendingLink > 0 && (
                <span className="tag tag-status-warn">原文待补 {integrity.pendingLink}</span>
              )}
            </div>
          </div>
        </details>
      </div>

      <div className="toolbar-card programs-toolbar-v2 programs-toolbar-v3">
        <div className="programs-search-row">
          <input
            type="search"
            className="toolbar-search"
            placeholder="搜学校、简称或学院（如：中科大）"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            aria-label="检索招生项目库"
          />
          <button
            type="button"
            className={`toggle-chip programs-mobile-filter-btn ${activeDrawerFilterCount > 0 ? "active" : ""}`}
            aria-expanded={filterDrawerOpen}
            aria-controls="programs-filter-drawer"
            onClick={() => setFilterDrawerOpen(true)}
          >
            筛选{activeDrawerFilterCount > 0 ? ` (${activeDrawerFilterCount})` : ""}
          </button>
          <div className="programs-view-controls programs-desktop-only">
            <select
              className="compact-filter-select"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as ProgramSortMode)}
              aria-label="排序方式"
            >
              <option value="default">默认排序</option>
              <option value="deadline_asc">状态 / 截止时间</option>
              <option value="published_desc">官网发布日期 ↓</option>
              <option value="school_id">院校编号</option>
            </select>
            <div className="pill-filter-row" role="tablist" aria-label="视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "card"}
                className={`pill-btn ${viewMode === "card" ? "active" : ""}`}
                onClick={() => changeView("card")}
              >
                卡片
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "table"}
                className={`pill-btn ${viewMode === "table" ? "active" : ""}`}
                onClick={() => changeView("table")}
              >
                表格
              </button>
            </div>
          </div>
        </div>

        {/* 高频招生类型快捷标签（含渐隐与移动端滑动提示） */}
        <div className="programs-quick-types-shell">
          <div className="programs-quick-types" role="tablist" aria-label="高频招生类型筛选">
            <button
              type="button"
              role="tab"
              aria-selected={programType === "all"}
              className={`pill-btn ${programType === "all" ? "active" : ""}`}
              onClick={() => setProgramType("all")}
            >
              全部 ({programs.length})
            </button>
            {facetOptions.types.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={programType === t}
                className={`pill-btn ${programType === t ? "active" : ""}`}
                onClick={() => setProgramType(programType === t ? "all" : t)}
              >
                {t} ({facetOptions.typeCounts.get(t) ?? 0})
              </button>
            ))}
          </div>
          <span className="programs-scroll-fade" aria-hidden="true" />
        </div>
        <span className="programs-scroll-hint subtle-meta" aria-hidden="true">
          ← 左右滑动查看更多招生类型 →
        </span>

        <SearchDisambigHint
          matches={ambiguousMatches}
          remainderTokens={parsedQuery?.remainderTokens ?? []}
          onSelect={(next) => setKeyword(next)}
        />

        {/* 桌面端 6 项细分筛选（手机端收纳到底部筛选抽屉） */}
        <div className="updates-select-row programs-facet-row programs-desktop-only">
          <select
            className="compact-filter-select"
            value={admissionYear}
            onChange={(e) => setAdmissionYear(e.target.value)}
            aria-label="按入学年份筛选"
          >
            <option value="all">入学年份：全部</option>
            {facetOptions.years.map((y) => (
              <option key={y} value={y}>
                {y} 级入学
              </option>
            ))}
          </select>

          <select
            className="compact-filter-select"
            value={programType}
            onChange={(e) => setProgramType(e.target.value)}
            aria-label="按招生类型筛选"
          >
            <option value="all">招生类型：全部</option>
            {facetOptions.types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            className="compact-filter-select"
            value={tier}
            onChange={(e) => setTier(e.target.value)}
            aria-label="按院校类别筛选"
          >
            <option value="all">院校类别：全部</option>
            <option value="985">985</option>
            <option value="211">211</option>
            <option value="双一流">双一流</option>
            <option value="科研院所">科研院所</option>
          </select>

          <select
            className="compact-filter-select"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            aria-label="按项目范围筛选"
          >
            <option value="all">项目范围：全部</option>
            <option value="school">校级总办法</option>
            <option value="college">学院级项目</option>
          </select>

          <select
            className="compact-filter-select"
            value={province}
            onChange={(e) => setProvince(e.target.value)}
            aria-label="按地区筛选"
          >
            <option value="all">地区：全部</option>
            {facetOptions.provinces.map((prov) => (
              <option key={prov} value={prov}>
                {prov}
              </option>
            ))}
          </select>

          <select
            className="compact-filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="按项目状态筛选"
          >
            <option value="all">项目状态：全部</option>
            {facetOptions.statuses.map((st) => (
              <option key={st} value={st}>
                {PROGRAM_STATUS_META[st].label}
              </option>
            ))}
          </select>

          <span className="subtle-meta programs-result-count">
            匹配 <strong>{visible.length}</strong> / {programs.length} 项
            {activeDrawerFilterCount + (keyword.trim() ? 1 : 0) > 0 && (
              <> · 已选 <strong>{activeDrawerFilterCount + (keyword.trim() ? 1 : 0)}</strong> 项条件</>
            )}
          </span>

          {hasActiveFilters && (
            <button type="button" className="subtle-link" onClick={resetFilters}>
              清空筛选
            </button>
          )}
        </div>

        <div className="programs-mobile-summary-row">
          <span className="subtle-meta">
            匹配 <strong>{visible.length}</strong> / {programs.length} 项
            {activeDrawerFilterCount + (keyword.trim() ? 1 : 0) > 0 && (
              <> · 已选 <strong>{activeDrawerFilterCount + (keyword.trim() ? 1 : 0)}</strong> 项</>
            )}
          </span>
          {hasActiveFilters && (
            <button type="button" className="subtle-link" onClick={resetFilters}>
              清空筛选
            </button>
          )}
        </div>
      </div>

      {/* 手机端底部筛选抽屉 */}
      {filterDrawerOpen && (
        <div
          className="modal-backdrop programs-drawer-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFilterDrawerOpen(false);
          }}
        >
          <div
            id="programs-filter-drawer"
            className="programs-filter-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="筛选招生项目"
          >
            <div className="programs-drawer-head">
              <h3>筛选与排序</h3>
              <button
                type="button"
                className="subtle-link"
                onClick={() => setFilterDrawerOpen(false)}
                aria-label="关闭筛选抽屉"
              >
                关闭 ×
              </button>
            </div>
            <div className="programs-drawer-grid">
              <label className="field-block">
                <span>入学年份</span>
                <select
                  className="compact-filter-select"
                  value={admissionYear}
                  onChange={(e) => setAdmissionYear(e.target.value)}
                >
                  <option value="all">全部</option>
                  {facetOptions.years.map((y) => (
                    <option key={y} value={y}>
                      {y} 级入学
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>招生类型</span>
                <select
                  className="compact-filter-select"
                  value={programType}
                  onChange={(e) => setProgramType(e.target.value)}
                >
                  <option value="all">全部</option>
                  {facetOptions.types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>院校类别</span>
                <select
                  className="compact-filter-select"
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                >
                  <option value="all">全部</option>
                  <option value="985">985</option>
                  <option value="211">211</option>
                  <option value="双一流">双一流</option>
                  <option value="科研院所">科研院所</option>
                </select>
              </label>

              <label className="field-block">
                <span>项目范围</span>
                <select
                  className="compact-filter-select"
                  value={level}
                  onChange={(e) => setLevel(e.target.value)}
                >
                  <option value="all">全部</option>
                  <option value="school">校级总办法</option>
                  <option value="college">学院级项目</option>
                </select>
              </label>

              <label className="field-block">
                <span>地区</span>
                <select
                  className="compact-filter-select"
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                >
                  <option value="all">全部</option>
                  {facetOptions.provinces.map((prov) => (
                    <option key={prov} value={prov}>
                      {prov}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>项目状态</span>
                <select
                  className="compact-filter-select"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">全部</option>
                  {facetOptions.statuses.map((st) => (
                    <option key={st} value={st}>
                      {PROGRAM_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>排序方式</span>
                <select
                  className="compact-filter-select"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as ProgramSortMode)}
                >
                  <option value="default">默认排序</option>
                  <option value="deadline_asc">状态 / 截止时间</option>
                  <option value="published_desc">官网发布日期 ↓</option>
                  <option value="school_id">院校编号</option>
                </select>
              </label>

              <div className="field-block">
                <span>显示视图</span>
                <div className="pill-filter-row" role="tablist" aria-label="移动端视图切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "card"}
                    className={`pill-btn ${viewMode === "card" ? "active" : ""}`}
                    onClick={() => changeView("card")}
                  >
                    卡片
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "table"}
                    className={`pill-btn ${viewMode === "table" ? "active" : ""}`}
                    onClick={() => changeView("table")}
                  >
                    表格
                  </button>
                </div>
              </div>
            </div>
            <div className="programs-drawer-actions">
              <button type="button" className="secondary-button" onClick={resetFilters}>
                重置
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => setFilterDrawerOpen(false)}
              >
                查看 {visible.length} 项结果
              </button>
            </div>
          </div>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">—</div>
          <h3>当前筛选条件下暂无项目</h3>
          <p>试点库当前重点收录头部高校 2027 入学季校级项目，后续将逐步扩展学院级与更多年份。</p>
          <div className="empty-actions">
            <button type="button" className="primary-button" onClick={resetFilters}>
              查看全部项目 ({programs.length})
            </button>
            <Link href="/updates" className="secondary-button">
              去全库官网动态检索 →
            </Link>
          </div>
        </div>
      ) : viewMode === "table" ? (
        <div className="programs-table-wrap">
          <table className="programs-table">
            <thead>
              <tr>
                <th>院校 / 层级</th>
                <th>项目与官方通知</th>
                <th>入学 / 类型</th>
                <th>地区</th>
                <th>报名窗口</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const st = computeProgramStatus(p, todayKey);
                const sourceKey = buildProgramSourceKey(p.id);
                const entryId = `prog-${p.id}`;
                const targetUrl = p.announcementUrl || p.portalUrl || p.officialUrl;
                const existing = findBySource(p.institutionId, targetUrl, sourceKey, entryId);
                return (
                  <tr key={p.id}>
                    <td>
                      <div className="programs-tbl-school">
                        <SchoolEmblem
                          institutionId={p.institutionId}
                          name={p.schoolName}
                          size={22}
                        />
                        <div>
                          <Link href={`/schools/${p.institutionId}`} className="update-school-link">
                            <strong>{p.schoolName}</strong>
                          </Link>
                          <div className="subtle-meta">
                            {p.level === "college" ? "学院级" : "校级"} · {p.tags[0] ?? ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Link href={`/programs/${p.id}`} className="update-school-link">
                        {p.announcementTitle || p.title}
                      </Link>
                      {p.publishedAt && (
                        <div className="subtle-meta nowrap-date">发布 {p.publishedAt}</div>
                      )}
                    </td>
                    <td>
                      <div>{p.admissionYear}级</div>
                      <div className="subtle-meta">{p.programType}</div>
                    </td>
                    <td className="nowrap-date">{p.province || "—"}</td>
                    <td>
                      <span className="programs-tbl-window">{p.applyWindowText}</span>
                    </td>
                    <td>
                      <span className={`tag ${st.badgeClass}`}>{st.label}</span>
                      {st.hint && <div className="subtle-meta programs-tbl-hint">{st.hint}</div>}
                    </td>
                    <td>
                      <div className="programs-tbl-actions">
                        <button
                          type="button"
                          className={`follow-btn ${existing ? "active" : ""}`}
                          onClick={(e) =>
                            openImportModal(
                              p,
                              e.currentTarget,
                              existing
                                ? "supplement"
                                : st.isHistorical
                                  ? "reference"
                                  : "apply",
                            )
                          }
                        >
                          {existing
                            ? "✓ 补充/查看"
                            : st.isHistorical
                              ? "收藏作参考"
                              : "+ 导入申请"}
                        </button>
                        <Link href={`/programs/${p.id}`} className="subtle-link">
                          详情
                        </Link>
                        {p.announcementUrl ? (
                          <a
                            href={p.announcementUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="subtle-link"
                          >
                            原文 ↗
                          </a>
                        ) : (
                          <span className="tag tag-status-warn">原文待补</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="programs-grid">
          {visible.map((p) => {
            const st = computeProgramStatus(p, todayKey);
            const sourceKey = buildProgramSourceKey(p.id);
            const entryId = `prog-${p.id}`;
            const targetUrl = p.announcementUrl || p.portalUrl || p.officialUrl;
            const existing = findBySource(p.institutionId, targetUrl, sourceKey, entryId);
            const isOpen = expandedId === p.id;
            const menuOpen = openMenuId === p.id;
            return (
              <article key={p.id} className="program-card program-card-v3">
                <div className="program-card-head">
                  <div className="inst-title-row compact">
                    <SchoolEmblem
                      institutionId={p.institutionId}
                      name={p.schoolName}
                      size={32}
                      priority
                    />
                    <div className="program-card-title-col">
                      <div className="detail-tags">
                        <span className="tag tag-accent">{p.tags[0] ?? p.institutionId}</span>
                        <span className="tag">{p.level === "college" ? "学院级" : "校级"}</span>
                        <span className="tag">{p.admissionYear}入学</span>
                        <span className={`tag ${st.badgeClass}`}>{st.label}</span>
                      </div>
                      <h2>
                        <Link href={`/programs/${p.id}`} className="update-school-link">
                          {p.schoolName}
                        </Link>
                        <span className="subtle-meta" style={{ fontWeight: 400 }}>
                          {" "}
                          · {p.collegeName}
                          {p.province ? ` · ${p.province}` : ""}
                        </span>
                      </h2>
                    </div>
                  </div>
                </div>

                <dl className="program-meta-dl program-meta-dl-compact">
                  {p.announcementTitle && (
                    <div>
                      <dt>官方通知</dt>
                      <dd>
                        <Link href={`/programs/${p.id}`} className="update-school-link program-notice-clamp">
                          {p.announcementTitle}
                        </Link>
                        {p.publishedAt && (
                          <span className="subtle-meta nowrap-date">
                            （{p.publishedAt}）
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>报名窗口</dt>
                    <dd>
                      {p.applyWindowText}
                      {st.hint && st.key === "closed" && (
                        <span className="subtle-meta nowrap-date">（{st.hint}）</span>
                      )}
                    </dd>
                  </div>
                  <div className="programs-desktop-meta-row">
                    <dt>英语要求</dt>
                    <dd>{p.englishRequirement}</dd>
                  </div>
                  <div className="programs-desktop-meta-row">
                    <dt>考核方式</dt>
                    <dd>{p.assessmentMode}</dd>
                  </div>
                </dl>

                {isOpen && (() => {
                  const rm = resolveProgramMaterials(p);
                  return (
                    <div className="program-expand-body">
                      <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                        <strong>排名要求：</strong>
                        {p.rankingRequirement}
                      </p>
                      <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                        <strong>招生范围：</strong>
                        {p.majors.join("；")}
                      </p>
                      <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                        <strong>主要材料：</strong>
                        {rm.items.length > 0
                          ? rm.items.map((mi) => mi.label).join("、")
                          : "暂未拆解具体清单，请查阅官方原文"}
                      </p>
                      {rm.notice && (
                        <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                          <strong>核验提示：</strong>
                          {rm.notice}
                        </p>
                      )}
                      <p className="subtle-meta" style={{ margin: 0 }}>
                        <strong>核验说明（{p.verifiedAt}）：</strong>
                        {p.sourceNote}
                      </p>
                    </div>
                  );
                })()}

                <div className="program-card-foot program-card-foot-v3">
                  <div className="program-card-primary-actions">
                    <button
                      type="button"
                      className={`follow-btn ${existing ? "active" : ""}`}
                      onClick={(e) =>
                        st.isHistorical && !existing
                          ? handleQuickReference(p)
                          : openImportModal(
                              p,
                              e.currentTarget,
                              existing ? "supplement" : "apply",
                            )
                      }
                    >
                      {existing
                        ? "✓ 已加入 · 查看"
                        : st.isHistorical
                          ? "收藏作参考"
                          : "+ 导入申请"}
                    </button>
                    {p.announcementUrl ? (
                      <a
                        href={p.announcementUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link program-primary-link"
                      >
                        官方原文 ↗
                      </a>
                    ) : (
                      <span className="tag tag-status-warn">原文待补</span>
                    )}
                  </div>

                  <div className="program-more-wrap">
                    <button
                      type="button"
                      className="subtle-link program-more-trigger"
                      aria-expanded={menuOpen}
                      aria-haspopup="menu"
                      onClick={() => setOpenMenuId(menuOpen ? null : p.id)}
                    >
                      更多 ▾
                    </button>
                    {menuOpen && (
                      <div className="program-more-menu" role="menu">
                        <Link
                          href={`/programs/${p.id}`}
                          role="menuitem"
                          onClick={() => setOpenMenuId(null)}
                        >
                          查看项目详情 →
                        </Link>
                        {!existing && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={(e) => {
                              setOpenMenuId(null);
                              openImportModal(
                                p,
                                e.currentTarget,
                                st.isHistorical ? "template" : "apply",
                              );
                            }}
                          >
                            {st.isHistorical ? "用作新申请模板" : "预览导入"}
                          </button>
                        )}
                        {existing && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={(e) => {
                              setOpenMenuId(null);
                              openImportModal(p, e.currentTarget, "supplement");
                            }}
                          >
                            补充 / 新增批次
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuId(null);
                            setExpandedId(isOpen ? null : p.id);
                          }}
                        >
                          {isOpen ? "收起材料与说明" : "展开材料与说明"}
                        </button>
                        {p.portalUrl && (
                          <a
                            href={p.portalUrl}
                            target="_blank"
                            rel="noreferrer"
                            role="menuitem"
                            onClick={() => setOpenMenuId(null)}
                          >
                            进入报名系统 ↗
                          </a>
                        )}
                        <a
                          href={p.officialUrl}
                          target="_blank"
                          rel="noreferrer"
                          role="menuitem"
                          onClick={() => setOpenMenuId(null)}
                        >
                          研招官网 ↗
                        </a>
                        <Link
                          href={`/schools/${p.institutionId}`}
                          role="menuitem"
                          onClick={() => setOpenMenuId(null)}
                        >
                          浏览 {p.schoolName} 院系 →
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {importDialog && (
        <ProgramImportModal
          program={importDialog.program}
          initialMode={importDialog.initialMode}
          triggerRef={importTriggerRef}
          onClose={() => setImportDialog(null)}
        />
      )}
    </section>
  );
}
