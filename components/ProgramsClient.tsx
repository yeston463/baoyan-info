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
  const [importDialog, setImportDialog] = useState<{
    program: CuratedProgram;
    initialMode?: ImportMode;
  } | null>(null);
  const importTriggerRef = useRef<HTMLElement | null>(null);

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
    const types = Array.from(new Set(programs.map((p) => p.programType))).sort();
    const provinces = Array.from(
      new Set(programs.map((p) => p.province ?? "").filter(Boolean)),
    ).sort();
    const statusSet = new Set<ProgramStatusKey>(
      programs.map((p) => computeProgramStatus(p, todayKey).key),
    );
    const statuses = Array.from(statusSet).sort(
      (a, b) => PROGRAM_STATUS_META[a].order - PROGRAM_STATUS_META[b].order,
    );
    return { years, types, provinces, statuses };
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

  const hasActiveFilters =
    Boolean(keyword.trim()) ||
    admissionYear !== "all" ||
    programType !== "all" ||
    tier !== "all" ||
    level !== "all" ||
    province !== "all" ||
    statusFilter !== "all";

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
      unitType: p.level === "college" ? "college" : "tuimian_column",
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
    <section className="page-section programs-page">
      <div className="page-intro-row">
        <div>
          <h1>招生项目库（精选试点）</h1>
          <p className="section-lead">
            {pilotScope} 更新核验：<strong>{updatedAt}</strong>。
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
        <Link href="/updates" className="secondary-button">
          查看全库官网动态 →
        </Link>
      </div>

      <div className="toolbar-card programs-toolbar-v2">
        <div className="programs-search-row">
          <input
            type="search"
            className="toolbar-search"
            placeholder="搜学校、学院、方向（如：清华、直博、CET-6）"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            aria-label="检索招生项目库"
          />
          <div className="programs-view-controls">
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

        <SearchDisambigHint
          matches={ambiguousMatches}
          remainderTokens={parsedQuery?.remainderTokens ?? []}
          onSelect={(next) => setKeyword(next)}
        />

        <div className="updates-select-row programs-facet-row">
          <select
            className="compact-filter-select"
            value={admissionYear}
            onChange={(e) => setAdmissionYear(e.target.value)}
            aria-label="按入学年份筛选"
          >
            <option value="all">年份：全部</option>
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
            <option value="all">类型：全部</option>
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
            aria-label="按院校层次筛选"
          >
            <option value="all">层次：全部</option>
            <option value="985">985</option>
            <option value="211">211</option>
            <option value="双一流">双一流</option>
            <option value="科研院所">科研院所</option>
          </select>

          <select
            className="compact-filter-select"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            aria-label="按信息层级筛选"
          >
            <option value="all">层级：全部</option>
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
            <option value="all">状态：全部</option>
            {facetOptions.statuses.map((st) => (
              <option key={st} value={st}>
                {PROGRAM_STATUS_META[st].label}
              </option>
            ))}
          </select>

          <span className="subtle-meta programs-result-count">
            匹配 <strong>{visible.length}</strong> / {programs.length} 项
          </span>

          {hasActiveFilters && (
            <button type="button" className="subtle-link" onClick={resetFilters}>
              清空筛选
            </button>
          )}
        </div>
      </div>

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
            return (
              <article key={p.id} className="program-card">
                <div className="program-card-head">
                  <div className="inst-title-row compact">
                    <SchoolEmblem
                      institutionId={p.institutionId}
                      name={p.schoolName}
                      size={36}
                      priority
                    />
                    <div>
                      <div className="detail-tags">
                        <span className="tag">{p.institutionId}</span>
                        {p.tags.slice(0, 2).map((t) => (
                          <span key={t} className="tag tag-accent">
                            {t}
                          </span>
                        ))}
                        <span className="tag">{p.level === "college" ? "学院级" : "校级"}</span>
                        <span className="tag">{p.admissionYear}入学</span>
                        <span className={`tag ${st.badgeClass}`}>{st.label}</span>
                      </div>
                      <h2>
                        <Link href={`/schools/${p.institutionId}`} className="update-school-link">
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

                <dl className="program-meta-dl">
                  {p.announcementTitle && (
                    <div>
                      <dt>官方通知</dt>
                      <dd>
                        {p.announcementUrl ? (
                          <a
                            href={p.announcementUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="update-school-link"
                          >
                            {p.announcementTitle} ↗
                          </a>
                        ) : (
                          p.announcementTitle
                        )}
                        {p.publishedAt && (
                          <span className="subtle-meta nowrap-date">
                            （发布 {p.publishedAt}）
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
                  <div>
                    <dt>英语要求</dt>
                    <dd>{p.englishRequirement}</dd>
                  </div>
                  <div>
                    <dt>排名要求</dt>
                    <dd>{p.rankingRequirement}</dd>
                  </div>
                  <div>
                    <dt>考核方式</dt>
                    <dd>{p.assessmentMode}</dd>
                  </div>
                </dl>

                {isOpen && (() => {
                  const rm = resolveProgramMaterials(p);
                  return (
                    <div className="program-expand-body">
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

                <div className="program-card-foot">
                  <div className="school-detail-actions">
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
                    {!existing && (
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={(e) =>
                          openImportModal(
                            p,
                            e.currentTarget,
                            st.isHistorical ? "template" : "apply",
                          )
                        }
                      >
                        {st.isHistorical ? "用作新申请模板" : "预览导入"}
                      </button>
                    )}
                    {existing && (
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={(e) =>
                          openImportModal(p, e.currentTarget, "supplement")
                        }
                      >
                        补充/新增批次
                      </button>
                    )}
                    <Link href={`/programs/${p.id}`} className="subtle-link">
                      项目详情 →
                    </Link>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => setExpandedId(isOpen ? null : p.id)}
                    >
                      {isOpen ? "收起 ▲" : "材料 ▼"}
                    </button>
                  </div>
                  <div className="school-detail-actions">
                    {p.announcementUrl ? (
                      <a
                        href={p.announcementUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link program-primary-link"
                      >
                        查看官方原文 ↗
                      </a>
                    ) : (
                      <span className="tag tag-status-warn">原文待补</span>
                    )}
                    {p.portalUrl && (
                      <a
                        href={p.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link"
                      >
                        进入报名系统 ↗
                      </a>
                    )}
                    <a
                      href={p.officialUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link"
                    >
                      研招官网 ↗
                    </a>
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
