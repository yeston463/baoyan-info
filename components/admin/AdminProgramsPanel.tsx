"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminRole } from "@/lib/admin-auth";
import {
  PROGRAM_DB_STATUS_LABELS,
  RELATION_KIND_LABELS,
  validateProgramDraft,
  type AnnouncementRelationKind,
  type LinkedAnnouncementInput,
  type ProgramDbStatus,
} from "@/lib/admin-programs";
import type { FieldDiffEntry } from "@/lib/admin-audit";
import type {
  CuratedProgram,
  MaterialRequirementLevel,
  ProgramBatchOption,
  ProgramMaterialItem,
} from "@/lib/curated-programs";
import { ProgramDetailClient } from "../ProgramDetailClient";

type ProgramListRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  collegeName: string;
  level: string;
  title: string;
  programType: string;
  admissionYear: string;
  activityYear: string;
  cohort: string;
  applyEndDate: string | null;
  applyEndTime: string | null;
  contentVerification: string;
  status: ProgramDbStatus;
  draftRevision: number;
  publishedRevision: number;
  rowVersion: number;
  isManuallyManaged: boolean;
  updatedAt: string | null;
  sourceTier: "db" | "static_fallback";
  payload: CuratedProgram;
};

type ProgramListPayload = {
  data: ProgramListRow[];
  total: number;
  page: number;
  totalPages: number;
  sourceTier: "db" | "static_fallback";
  migrationRequired: boolean;
  stats: {
    total: number;
    draft: number;
    pendingReview: number;
    published: number;
    unpublished: number;
    verifiedContent: number;
    linkReadable: number;
  };
};

type VersionRow = {
  id: string;
  version_number: number;
  action: string;
  actor_id: string;
  reason: string | null;
  restored_from_version_id: string | null;
  created_at: string;
};

type ProgramDetailPayload = {
  program: {
    id: string;
    status: ProgramDbStatus;
    rowVersion: number;
    draftRevision: number;
    publishedRevision: number;
    draftVersionId: string | null;
    publishedVersionId: string | null;
  };
  draftPayload: CuratedProgram;
  publishedPayload: CuratedProgram | null;
  draftLinks: LinkedAnnouncementInput[];
  publishedLinks: LinkedAnnouncementInput[];
  pendingDiff: FieldDiffEntry[];
  versions: VersionRow[];
};

const EMPTY_PROGRAM: CuratedProgram = {
  id: "",
  institutionId: "",
  schoolName: "",
  collegeUnitId: null,
  collegeName: "",
  level: "college",
  schoolReferenceId: null,
  title: "",
  programType: "预推免/推免",
  tags: [],
  majors: [],
  admissionYear: "2027",
  activityYear: "2026",
  cohort: "2027届",
  timezone: "Asia/Shanghai",
  applyStartDate: null,
  applyStartTime: null,
  applyWindowText: "未明确",
  applyEndDate: null,
  applyEndTime: null,
  batches: [],
  englishRequirement: "未明确",
  rankingRequirement: "未明确",
  assessmentMode: "未明确",
  materials: [],
  materialItems: [],
  materialNotice: null,
  officialUrl: "",
  announcementUrl: null,
  announcementTitle: null,
  publishedAt: null,
  portalUrl: null,
  verifiedAt: "",
  sourceStatus: "needs_verify",
  contentVerification: "link_readable",
  sourceNote: "",
};

export function AdminProgramsPanel({
  role,
  initialOpenProgramId,
  onInitialOpened,
  onNotice,
}: {
  role: AdminRole;
  initialOpenProgramId?: string | null;
  onInitialOpened?: () => void;
  onNotice?: (msg: string, isError?: boolean) => void;
}) {
  const [payload, setPayload] = useState<ProgramListPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [levelFilter, setLevelFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [verifyFilter, setVerifyFilter] = useState("all");
  const [page, setPage] = useState(1);

  // 编辑态
  const [editorOpen, setEditorOpen] = useState(false);
  const [isNew, setIsNew] = useState(false);
  const [detail, setDetail] = useState<ProgramDetailPayload | null>(null);
  const [form, setForm] = useState<CuratedProgram>(EMPTY_PROGRAM);
  const [links, setLinks] = useState<LinkedAnnouncementInput[]>([]);
  const [dirty, setDirty] = useState(false);
  const [mobilePane, setMobilePane] = useState<"source" | "form" | "preview" | "history">("form");
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [newLinkTitle, setNewLinkTitle] = useState("");
  const [newLinkKind, setNewLinkKind] = useState<AnnouncementRelationKind>("supplement");

  // 发布 / 下架确认弹窗
  const [confirmMode, setConfirmMode] = useState<"publish" | "unpublish" | null>(null);
  const [confirmReason, setConfirmReason] = useState("");

  const canEditor = role === "editor" || role === "admin";
  const canAdmin = role === "admin";

  // 未保存离开提醒
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const buildListUrl = useCallback(() => {
    const sp = new URLSearchParams({
      page: String(page),
      limit: "25",
      status: statusFilter,
      level: levelFilter,
      year: yearFilter,
      verification: verifyFilter,
    });
    if (appliedQ.trim()) sp.set("q", appliedQ.trim());
    return `/api/admin/programs?${sp.toString()}`;
  }, [page, appliedQ, statusFilter, levelFilter, yearFilter, verifyFilter]);

  const refreshList = useCallback(async () => {
    try {
      const res = await fetch(buildListUrl(), { cache: "no-store" });
      const json = (await res.json()) as ProgramListPayload & { message?: string };
      if (!res.ok) {
        setError(json.message ?? "读取招生项目失败。");
        return;
      }
      setError(null);
      setPayload(json);
    } catch {
      setError("网络异常，无法加载项目列表。");
    }
  }, [buildListUrl]);

  useEffect(() => {
    let cancelled = false;
    fetch(buildListUrl(), { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json()) as ProgramListPayload & { message?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(json.message ?? "读取招生项目失败。");
          return;
        }
        setError(null);
        setPayload(json);
      })
      .catch(() => {
        if (!cancelled) setError("网络异常，无法加载项目列表。");
      });
    return () => {
      cancelled = true;
    };
  }, [buildListUrl]);

  const openEditor = useCallback(async (row: ProgramListRow) => {
    setIsNew(false);
    setDirty(false);
    setReason("");
    setShowPreview(false);
    setMobilePane("form");
    setForm(row.payload);
    setLinks(
      row.payload.announcementUrl
        ? [
            {
              articleUrl: row.payload.announcementUrl,
              articleTitle: row.payload.announcementTitle,
              publishedDate: row.payload.publishedAt,
              relationKind: "primary",
            },
          ]
        : [],
    );
    setEditorOpen(true);

    if (row.sourceTier === "db") {
      const res = await fetch(`/api/admin/programs/${encodeURIComponent(row.id)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as ProgramDetailPayload;
        setDetail(json);
        setForm(json.draftPayload);
        setLinks(json.draftLinks);
      }
    } else {
      setDetail(null);
    }
  }, []);

  useEffect(() => {
    if (!initialOpenProgramId) return;
    let cancelled = false;
    fetch(`/api/admin/programs/${encodeURIComponent(initialOpenProgramId)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const json = (await res.json()) as ProgramDetailPayload;
          setIsNew(false);
          setDetail(json);
          setForm(json.draftPayload);
          setLinks(json.draftLinks);
          setDirty(false);
          setEditorOpen(true);
        }
        onInitialOpened?.();
      })
      .catch(() => onInitialOpened?.());
    return () => {
      cancelled = true;
    };
  }, [initialOpenProgramId, onInitialOpened]);

  const closeEditor = () => {
    if (dirty && !window.confirm("有尚未保存的草稿改动，确定放弃并关闭吗？")) {
      return;
    }
    setEditorOpen(false);
    setDirty(false);
    setDetail(null);
    setShowPreview(false);
  };

  const updateForm = (patch: Partial<CuratedProgram>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const handleSaveDraft = async (submitForReview = false) => {
    const issues = validateProgramDraft(form, links);
    const errors = issues.filter((i) => i.severity === "error");
    if (errors.length > 0) {
      onNotice?.(errors[0].message, true);
      return;
    }
    setSaving(true);
    try {
      if (isNew) {
        const res = await fetch("/api/admin/programs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            program: form,
            links,
            reason: reason.trim() || "后台新建项目草稿",
          }),
        });
        const json = (await res.json()) as { id?: string; message?: string };
        if (!res.ok) {
          onNotice?.(json.message ?? "创建草稿失败。", true);
          return;
        }
        onNotice?.(`草稿 ${json.id} 已创建（不会影响公开页面）。`);
        setDirty(false);
        setEditorOpen(false);
        await refreshList();
      } else if (detail) {
        const res = await fetch(`/api/admin/programs/${encodeURIComponent(detail.program.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedRowVersion: detail.program.rowVersion,
            payload: form,
            links,
            submitForReview,
            reason: reason.trim() || (submitForReview ? "提交审核" : "保存草稿"),
          }),
        });
        const json = (await res.json()) as { message?: string };
        if (res.status === 409) {
          onNotice?.("并发编辑冲突（409）：请保留当前改动，刷新后核对最新版本。", true);
          return;
        }
        if (!res.ok) {
          onNotice?.(json.message ?? "保存草稿失败。", true);
          return;
        }
        onNotice?.(submitForReview ? "已送审，待管理员发布。" : "草稿已保存（公开版未受影响）。");
        setDirty(false);
        setReason("");
        const reload = await fetch(`/api/admin/programs/${encodeURIComponent(detail.program.id)}`, {
          cache: "no-store",
        });
        if (reload.ok) setDetail((await reload.json()) as ProgramDetailPayload);
        await refreshList();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClone = async (id: string) => {
    const res = await fetch(`/api/admin/programs/${encodeURIComponent(id)}/clone`, {
      method: "POST",
    });
    const json = (await res.json()) as { id?: string; message?: string };
    if (!res.ok) {
      onNotice?.(json.message ?? "复制草稿失败。", true);
      return;
    }
    onNotice?.(`已复制为新草稿 ${json.id}（已清空历史日期与核验结论）。`);
    await refreshList();
  };

  const handleConfirmLifecycle = async () => {
    if (!detail || !confirmMode) return;
    if (!confirmReason.trim()) {
      onNotice?.("请填写操作理由（写入审计日志）。", true);
      return;
    }
    const endpoint =
      confirmMode === "publish"
        ? `/api/admin/programs/${encodeURIComponent(detail.program.id)}/publish`
        : `/api/admin/programs/${encodeURIComponent(detail.program.id)}/unpublish`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRowVersion: detail.program.rowVersion,
        reason: confirmReason.trim(),
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (res.status === 409) {
      onNotice?.("并发冲突（409），请刷新后确认最新状态。", true);
      return;
    }
    if (!res.ok) {
      onNotice?.(json.message ?? "操作失败。", true);
      return;
    }
    onNotice?.(
      confirmMode === "publish"
        ? "已正式发布新版本并失效前台/sitemap缓存。"
        : "项目已下架并记录审计日志（保留全部历史版本）。",
    );
    setConfirmMode(null);
    setConfirmReason("");
    const reload = await fetch(`/api/admin/programs/${encodeURIComponent(detail.program.id)}`, {
      cache: "no-store",
    });
    if (reload.ok) setDetail((await reload.json()) as ProgramDetailPayload);
    await refreshList();
  };

  const handleRestoreVersion = async (ver: VersionRow) => {
    if (!detail || !canAdmin) return;
    const publishNow = window.confirm(
      `将基于 v${ver.version_number} 生成全新版本。\n点击「确定」保存为草稿并预览；如需直接上线可在恢复后点击发布。`,
    );
    if (!publishNow) return;
    const res = await fetch(
      `/api/admin/programs/${encodeURIComponent(detail.program.id)}/restore`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersionId: ver.id,
          expectedRowVersion: detail.program.rowVersion,
          publishImmediately: false,
          reason: `恢复历史版本 v${ver.version_number} 为新草稿`,
        }),
      },
    );
    const json = (await res.json()) as { newVersionNumber?: number; message?: string };
    if (!res.ok) {
      onNotice?.(json.message ?? "恢复版本失败。", true);
      return;
    }
    onNotice?.(`已生成新草稿 v${json.newVersionNumber}（旧历史完整保留）。`);
    const reload = await fetch(`/api/admin/programs/${encodeURIComponent(detail.program.id)}`, {
      cache: "no-store",
    });
    if (reload.ok) {
      const nextDetail = (await reload.json()) as ProgramDetailPayload;
      setDetail(nextDetail);
      setForm(nextDetail.draftPayload);
      setLinks(nextDetail.draftLinks);
      setDirty(false);
    }
    await refreshList();
  };

  const draftIssues = validateProgramDraft(form, links);
  const draftErrors = draftIssues.filter((i) => i.severity === "error");
  const draftWarnings = draftIssues.filter((i) => i.severity === "warning");

  return (
    <div className="admin-section-stack">
      {payload?.migrationRequired && (
        <div className="banner-warn" role="status">
          当前数据库尚未执行 <code>d2batch23b</code> 迁移或未导入种子；以下为静态基线只读视图（新建/编辑/发布/下架/恢复需先迁移隔离或生产库）。
        </div>
      )}

      {payload && (
        <div className="admin-kpi-strip">
          <button type="button" className="admin-kpi-chip" onClick={() => setStatusFilter("all")}>
            <span>总项目</span>
            <strong>{payload.stats.total}</strong>
          </button>
          <button type="button" className="admin-kpi-chip" onClick={() => setStatusFilter("published")}>
            <span>已发布</span>
            <strong>{payload.stats.published}</strong>
          </button>
          <button type="button" className="admin-kpi-chip accent" onClick={() => setStatusFilter("draft")}>
            <span>草稿</span>
            <strong>{payload.stats.draft}</strong>
          </button>
          <button type="button" className="admin-kpi-chip warn" onClick={() => setStatusFilter("pending_review")}>
            <span>待审核</span>
            <strong>{payload.stats.pendingReview}</strong>
          </button>
          <button type="button" className="admin-kpi-chip" onClick={() => setStatusFilter("unpublished")}>
            <span>已下架</span>
            <strong>{payload.stats.unpublished}</strong>
          </button>
          <span className="admin-kpi-chip">
            <span>正文已核验</span>
            <strong>{payload.stats.verifiedContent}</strong>
          </span>
          {canEditor && !payload.migrationRequired && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => {
                setIsNew(true);
                setDetail(null);
                setForm({
                  ...EMPTY_PROGRAM,
                  id: `prog-new-${Date.now().toString(36).slice(-5)}`,
                });
                setLinks([]);
                setDirty(false);
                setEditorOpen(true);
              }}
            >
              + 新建项目草稿
            </button>
          )}
        </div>
      )}

      <div className="admin-filter-card">
        <form
          className="admin-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedQ(q);
          }}
        >
          <input
            type="search"
            className="toolbar-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜院校、简称、院系、项目 ID 或标题（如：中科大、清华计算机）"
          />
          <button type="submit" className="btn-primary btn-sm">
            搜索
          </button>
        </form>
        <div className="admin-select-grid">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">全部状态</option>
            <option value="draft">草稿</option>
            <option value="pending_review">待审核</option>
            <option value="published">已发布</option>
            <option value="unpublished">已下架</option>
          </select>
          <select value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)}>
            <option value="all">全部范围</option>
            <option value="school">校级总览</option>
            <option value="college">学院 / 研究所</option>
          </select>
          <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
            <option value="all">全部入学年</option>
            <option value="2027">2027</option>
            <option value="2028">2028</option>
            <option value="2026">2026</option>
          </select>
          <select value={verifyFilter} onChange={(e) => setVerifyFilter(e.target.value)}>
            <option value="all">全部核验级别</option>
            <option value="verified_content">正文已核验</option>
            <option value="link_readable">仅链接可读</option>
            <option value="pending_link">待补原文</option>
          </select>
        </div>
      </div>

      {error && <div className="banner-error">{error}</div>}

      {payload && (
        <>
          <div className="workbench-table-scroll">
            <table className="workbench-table">
              <thead>
                <tr>
                  <th>高校 / 院系</th>
                  <th>项目标题与 ID</th>
                  <th>状态 / 版本</th>
                  <th>年份与截止</th>
                  <th>核验级别</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {payload.data.map((row) => (
                  <tr key={row.id} className={row.status === "unpublished" ? "row-dimmed" : undefined}>
                    <td>
                      <strong>{row.institutionId}</strong> {row.schoolName}
                      <div className="subtle-meta">{row.collegeName || "未明确"}</div>
                    </td>
                    <td>
                      <div className="admin-cell-title">{row.title}</div>
                      <code className="subtle-meta">{row.id}</code>
                    </td>
                    <td>
                      <span
                        className={`tag ${
                          row.status === "published"
                            ? "tag-status-open"
                            : row.status === "pending_review"
                              ? "tag-status-warn"
                              : ""
                        }`}
                      >
                        {PROGRAM_DB_STATUS_LABELS[row.status] ?? row.status}
                      </span>
                      <div className="subtle-meta">
                        草 v{row.draftRevision} · 公 v{row.publishedRevision}
                      </div>
                    </td>
                    <td className="subtle-meta">
                      {row.admissionYear || "未明确"} 入学 · {row.applyEndDate ?? "未明确"}
                    </td>
                    <td>
                      <span
                        className={`tag ${row.contentVerification === "verified_content" ? "tag-status-open" : "tag-status-warn"}`}
                      >
                        {row.contentVerification === "verified_content" ? "正文已核验" : "仅原文可读"}
                      </span>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => void openEditor(row)}
                        >
                          {row.sourceTier === "db" && canEditor ? "编辑 / 预览" : "查看"}
                        </button>
                        {canEditor && row.sourceTier === "db" && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => void handleClone(row.id)}
                          >
                            复制
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="admin-pager">
            <span className="subtle-meta">
              共 {payload.total} 条 · 第 {payload.page} / {payload.totalPages} 页
            </span>
            <div className="admin-row-actions">
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={page >= payload.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        </>
      )}

      {/* 项目左右分栏编辑器（桌面并排，手机切标签；含学生视角实时预览） */}
      {editorOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="项目编辑与预览">
          <div className="admin-modal-card admin-modal-xl">
            <div className="admin-modal-head">
              <div>
                <h3>
                  {isNew ? "新建项目草稿" : `${form.schoolName} · ${form.id}`}
                  {dirty && <span className="tag tag-status-warn"> 未保存</span>}
                </h3>
                <p className="subtle-meta">
                  {detail
                    ? `状态：${PROGRAM_DB_STATUS_LABELS[detail.program.status]} · 行版本 v${detail.program.rowVersion} · 草稿修改不影响线上公开版`
                    : "静态基线只读查看（写入需先执行 d2batch23b 迁移）"}
                </p>
              </div>
              <div className="admin-row-actions">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    setShowPreview((v) => !v);
                    setMobilePane(showPreview ? "form" : "preview");
                  }}
                >
                  {showPreview ? "返回编辑" : "学生视角预览"}
                </button>
                <button type="button" className="btn-ghost btn-sm" onClick={closeEditor}>
                  关闭
                </button>
              </div>
            </div>

            <div className="admin-subtabs" role="tablist">
              <button
                type="button"
                className={mobilePane === "source" ? "active" : undefined}
                onClick={() => {
                  setMobilePane("source");
                  setShowPreview(false);
                }}
              >
                官方来源与关联 ({links.length})
              </button>
              <button
                type="button"
                className={mobilePane === "form" && !showPreview ? "active" : undefined}
                onClick={() => {
                  setMobilePane("form");
                  setShowPreview(false);
                }}
              >
                结构化字段
              </button>
              <button
                type="button"
                className={showPreview || mobilePane === "preview" ? "active" : undefined}
                onClick={() => {
                  setMobilePane("preview");
                  setShowPreview(true);
                }}
              >
                学生预览（不写个人申请）
              </button>
              {detail && (
                <button
                  type="button"
                  className={mobilePane === "history" ? "active" : undefined}
                  onClick={() => {
                    setMobilePane("history");
                    setShowPreview(false);
                  }}
                >
                  版本历史 ({detail.versions.length})
                </button>
              )}
            </div>

            {showPreview || mobilePane === "preview" ? (
              <div className="admin-preview-wrap">
                <div className="banner-warn">
                  当前为授权预览模式（no-store，不进入公开 API、搜索、缓存或 sitemap），点击收藏/导入不会写入任何个人申请。
                </div>
                <ProgramDetailClient program={form} siblings={[]} previewMode />
              </div>
            ) : mobilePane === "history" && detail ? (
              <div className="admin-mini-list">
                {detail.pendingDiff.length > 0 && (
                  <div className="admin-diff-box">
                    <h4>当前草稿 vs 已发布差异（{detail.pendingDiff.length} 项）</h4>
                    {detail.pendingDiff.map((d) => (
                      <p key={d.field}>
                        <code>{d.field}</code>：{JSON.stringify(d.before)} →{" "}
                        <strong>{JSON.stringify(d.after)}</strong>
                      </p>
                    ))}
                  </div>
                )}
                {detail.versions.map((v) => (
                  <div key={v.id} className="admin-diff-box">
                    <p>
                      <strong>v{v.version_number}</strong> · {v.action} · {v.actor_id} ·{" "}
                      {v.created_at.slice(0, 19).replace("T", " ")}
                    </p>
                    {v.reason && <p>理由：{v.reason}</p>}
                    {canAdmin && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => void handleRestoreVersion(v)}
                      >
                        从此版本恢复为新草稿
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className={`admin-split-editor pane-${mobilePane}`}>
                {/* 左侧：官方原文与多对多关联公告 */}
                <section className="admin-diff-box admin-split-left" aria-label="官方来源">
                  <h4>官方来源与关联公告（多对多）</h4>
                  <p className="subtle-meta">
                    绝大多数高校官网开启了防内嵌策略，请直接新标签打开核对原文。
                  </p>
                  <div className="admin-row-actions">
                    {form.announcementUrl && (
                      <a
                        href={form.announcementUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-primary btn-sm"
                      >
                        新标签打开原文 ↗
                      </a>
                    )}
                    {form.portalUrl && (
                      <a
                        href={form.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-ghost btn-sm"
                      >
                        报名系统 ↗
                      </a>
                    )}
                  </div>

                  <ul className="admin-link-list">
                    {links.map((ln, idx) => (
                      <li key={`${ln.articleUrl}-${idx}`}>
                        <span className="tag">{RELATION_KIND_LABELS[ln.relationKind]}</span>{" "}
                        <a href={ln.articleUrl} target="_blank" rel="noreferrer" className="subtle-link">
                          {ln.articleTitle || ln.articleUrl} ↗
                        </a>
                        {canEditor && (
                          <button
                            type="button"
                            className="danger-link"
                            onClick={() => {
                              setLinks((prev) => prev.filter((_, i) => i !== idx));
                              setDirty(true);
                            }}
                          >
                            移除
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>

                  {canEditor && (
                    <div className="admin-add-link-box">
                      <select
                        value={newLinkKind}
                        onChange={(e) => setNewLinkKind(e.target.value as AnnouncementRelationKind)}
                      >
                        {Object.entries(RELATION_KIND_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <input
                        type="url"
                        value={newLinkUrl}
                        onChange={(e) => setNewLinkUrl(e.target.value)}
                        placeholder="https://... 补充公告URL"
                      />
                      <input
                        type="text"
                        value={newLinkTitle}
                        onChange={(e) => setNewLinkTitle(e.target.value)}
                        placeholder="公告标题（可选）"
                      />
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => {
                          if (!/^https?:\/\//i.test(newLinkUrl.trim())) {
                            onNotice?.("请填写有效的 http/https 链接。", true);
                            return;
                          }
                          setLinks((prev) => [
                            ...prev,
                            {
                              articleUrl: newLinkUrl.trim(),
                              articleTitle: newLinkTitle.trim() || null,
                              relationKind: newLinkKind,
                            },
                          ]);
                          setNewLinkUrl("");
                          setNewLinkTitle("");
                          setDirty(true);
                        }}
                      >
                        添加关联公告
                      </button>
                    </div>
                  )}
                </section>

                {/* 右侧：结构化表单 */}
                <section className="admin-diff-box admin-split-right" aria-label="结构化字段编辑">
                  <h4>结构化招生字段（未知留空 / 标“未明确”）</h4>
                  {draftErrors.length > 0 && (
                    <div className="banner-error">{draftErrors.map((e) => e.message).join("；")}</div>
                  )}
                  {draftWarnings.length > 0 && (
                    <div className="banner-warn">{draftWarnings.map((w) => w.message).join("；")}</div>
                  )}

                  <div className="admin-inline-2">
                    <label className="admin-field">
                      <span>项目 ID（唯一稳定）</span>
                      <input
                        value={form.id}
                        disabled={!isNew}
                        onChange={(e) => updateForm({ id: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>院校编号（3位）</span>
                      <input
                        value={form.institutionId}
                        disabled={!canEditor || (!isNew && detail === null)}
                        onChange={(e) => updateForm({ institutionId: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="admin-inline-2">
                    <label className="admin-field">
                      <span>学校名称</span>
                      <input
                        value={form.schoolName}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ schoolName: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>院系 / 研究所名称</span>
                      <input
                        value={form.collegeName}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ collegeName: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="admin-field">
                    <span>项目标题</span>
                    <input
                      value={form.title}
                      disabled={!canEditor}
                      onChange={(e) => updateForm({ title: e.target.value })}
                    />
                  </label>
                  <div className="admin-inline-2">
                    <label className="admin-field">
                      <span>项目范围</span>
                      <select
                        value={form.level}
                        disabled={!canEditor}
                        onChange={(e) =>
                          updateForm({ level: e.target.value as "school" | "college" })
                        }
                      >
                        <option value="school">校级总览</option>
                        <option value="college">学院 / 研究所</option>
                      </select>
                    </label>
                    <label className="admin-field">
                      <span>核验级别（URL可读≠正文核验）</span>
                      <select
                        value={form.contentVerification ?? "link_readable"}
                        disabled={!canEditor}
                        onChange={(e) =>
                          updateForm({
                            contentVerification: e.target.value as
                              | "verified_content"
                              | "link_readable"
                              | "pending_link",
                          })
                        }
                      >
                        <option value="link_readable">仅原文可读</option>
                        <option value="verified_content">正文已核验</option>
                        <option value="pending_link">待补原文</option>
                      </select>
                    </label>
                  </div>

                  {/* 四类独立年份字段 */}
                  <div className="admin-select-grid">
                    <label className="admin-field">
                      <span>活动年份</span>
                      <input
                        value={form.activityYear}
                        disabled={!canEditor}
                        placeholder="如 2026"
                        onChange={(e) => updateForm({ activityYear: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>入学年份</span>
                      <input
                        value={form.admissionYear}
                        disabled={!canEditor}
                        placeholder="如 2027"
                        onChange={(e) => updateForm({ admissionYear: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>毕业届别</span>
                      <input
                        value={form.cohort}
                        disabled={!canEditor}
                        placeholder="如 2027届"
                        onChange={(e) => updateForm({ cohort: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>原文发布日期</span>
                      <input
                        type="date"
                        value={form.publishedAt ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ publishedAt: e.target.value || null })}
                      />
                    </label>
                  </div>

                  {/* 北京时间起止日期 + 可选时刻 */}
                  <div className="admin-select-grid">
                    <label className="admin-field">
                      <span>报名开始日期</span>
                      <input
                        type="date"
                        value={form.applyStartDate ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ applyStartDate: e.target.value || null })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>开始时刻（北京时间）</span>
                      <input
                        type="time"
                        value={form.applyStartTime ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ applyStartTime: e.target.value || null })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>报名截止日期</span>
                      <input
                        type="date"
                        value={form.applyEndDate ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ applyEndDate: e.target.value || null })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>截止时刻（北京时间）</span>
                      <input
                        type="time"
                        value={form.applyEndTime ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ applyEndTime: e.target.value || null })}
                      />
                    </label>
                  </div>

                  <label className="admin-field">
                    <span>报名窗口说明</span>
                    <input
                      value={form.applyWindowText}
                      disabled={!canEditor}
                      onChange={(e) => updateForm({ applyWindowText: e.target.value })}
                    />
                  </label>
                  <div className="admin-inline-2">
                    <label className="admin-field">
                      <span>英语要求</span>
                      <input
                        value={form.englishRequirement}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ englishRequirement: e.target.value })}
                      />
                    </label>
                    <label className="admin-field">
                      <span>排名要求</span>
                      <input
                        value={form.rankingRequirement}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ rankingRequirement: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="admin-field">
                    <span>官方原文 URL</span>
                    <input
                      type="url"
                      value={form.announcementUrl ?? ""}
                      disabled={!canEditor}
                      onChange={(e) => updateForm({ announcementUrl: e.target.value || null })}
                    />
                  </label>
                  <label className="admin-field">
                    <span>报名系统 URL</span>
                    <input
                      type="url"
                      value={form.portalUrl ?? ""}
                      disabled={!canEditor}
                      onChange={(e) => updateForm({ portalUrl: e.target.value || null })}
                    />
                  </label>

                  {/* 多批次快捷管理 */}
                  <div className="admin-sub-box">
                    <div className="admin-modal-head">
                      <strong>多批次节点（{(form.batches ?? []).length}）</strong>
                      {canEditor && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => {
                            const next: ProgramBatchOption[] = [
                              ...(form.batches ?? []),
                              {
                                id: `${form.id}-b${(form.batches ?? []).length + 1}`,
                                label: `批次 ${(form.batches ?? []).length + 1}`,
                                applyEndDate: null,
                                interviewDate: null,
                              },
                            ];
                            updateForm({ batches: next });
                          }}
                        >
                          + 添加批次
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 结构化材料与纯说明分开 */}
                  <div className="admin-sub-box">
                    <div className="admin-modal-head">
                      <strong>材料清单（{(form.materialItems ?? []).length}）</strong>
                      {canEditor && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => {
                            const next: ProgramMaterialItem[] = [
                              ...(form.materialItems ?? []),
                              { label: "", requirement: "required" as MaterialRequirementLevel },
                            ];
                            updateForm({ materialItems: next });
                          }}
                        >
                          + 添加材料
                        </button>
                      )}
                    </div>
                    {(form.materialItems ?? []).map((m, idx) => (
                      <div key={idx} className="admin-inline-2">
                        <input
                          value={m.label}
                          disabled={!canEditor}
                          placeholder="材料名称"
                          onChange={(e) => {
                            const copy = [...(form.materialItems ?? [])];
                            copy[idx] = { ...copy[idx], label: e.target.value };
                            updateForm({ materialItems: copy });
                          }}
                        />
                        <select
                          value={m.requirement}
                          disabled={!canEditor}
                          onChange={(e) => {
                            const copy = [...(form.materialItems ?? [])];
                            copy[idx] = {
                              ...copy[idx],
                              requirement: e.target.value as MaterialRequirementLevel,
                            };
                            updateForm({ materialItems: copy });
                          }}
                        >
                          <option value="required">官方必交</option>
                          <option value="conditional">条件性材料</option>
                          <option value="optional">建议 / 可选</option>
                          <option value="verify">待核验</option>
                        </select>
                      </div>
                    ))}
                    <label className="admin-field">
                      <span>材料纯说明（不计入核验进度分母）</span>
                      <textarea
                        rows={2}
                        value={form.materialNotice ?? ""}
                        disabled={!canEditor}
                        onChange={(e) => updateForm({ materialNotice: e.target.value || null })}
                      />
                    </label>
                  </div>

                  {canEditor && (isNew || detail) && (
                    <>
                      <label className="admin-field">
                        <span>变更说明（可选，审计留痕）</span>
                        <input
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="如：核验官方延期通知并更新截止日期"
                        />
                      </label>
                      <div className="admin-modal-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          disabled={saving}
                          onClick={() => void handleSaveDraft(false)}
                        >
                          保存草稿
                        </button>
                        {!isNew && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            disabled={saving}
                            onClick={() => void handleSaveDraft(true)}
                          >
                            保存并送审
                          </button>
                        )}
                        {canAdmin && detail && (
                          <>
                            <button
                              type="button"
                              className="btn-primary btn-sm"
                              disabled={dirty || draftErrors.length > 0}
                              onClick={() => {
                                setConfirmMode("publish");
                                setConfirmReason("");
                              }}
                              title={dirty ? "请先保存草稿后再发布" : undefined}
                            >
                              发布草稿
                            </button>
                            {detail.program.status === "published" && (
                              <button
                                type="button"
                                className="danger-link"
                                onClick={() => {
                                  setConfirmMode("unpublish");
                                  setConfirmReason("");
                                }}
                              >
                                下架项目
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 发布 / 下架二次确认弹窗 */}
      {confirmMode && detail && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="确认操作">
          <div className="admin-modal-card">
            <h3>
              {confirmMode === "publish"
                ? `确认正式发布 ${detail.program.id}？`
                : `确认下架 ${detail.program.id}？`}
            </h3>
            {confirmMode === "publish" && (
              <div className="admin-diff-box">
                <p>
                  变更字段数：<strong>{detail.pendingDiff.length}</strong> · 提醒项：
                  <strong>{draftWarnings.length}</strong>
                </p>
                {draftWarnings.map((w) => (
                  <p key={w.code} className="subtle-meta">
                    ⚠ {w.message}
                  </p>
                ))}
              </div>
            )}
            <label className="admin-field">
              <span>操作理由（必填，写入 audit_log）</span>
              <textarea
                rows={2}
                value={confirmReason}
                onChange={(e) => setConfirmReason(e.target.value)}
                placeholder={confirmMode === "publish" ? "如：已完成正文核验，正式上线" : "如：报名已结束/通知撤回"}
              />
            </label>
            <div className="admin-modal-actions">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setConfirmMode(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => void handleConfirmLifecycle()}
              >
                {confirmMode === "publish" ? "确认发布" : "确认下架"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
