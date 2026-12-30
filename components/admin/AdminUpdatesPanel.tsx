"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminRole } from "@/lib/admin-auth";
import type { AdminUpdateEnriched, UpdateAnomalyCode } from "@/lib/admin-updates";
import type { AttributionLevel } from "@/lib/college-attribution";

type UpdatesListPayload = {
  data: AdminUpdateEnriched[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  schemaTier: "23a" | "b6" | "base";
  migrationRequired: boolean;
  stats: {
    total: number;
    visible: number;
    hidden: number;
    verified: number;
    withAnomaly: number;
    gluedDate: number;
    missingDate: number;
    pendingProposals: number;
  };
};

type ProposalRow = {
  id: string;
  proposed_title: string | null;
  proposed_published_date: string | null;
  proposed_attribution_level: string | null;
  proposed_unit_id: string | null;
  proposed_unit_name: string | null;
  proposed_is_hidden: boolean | null;
  reason: string;
  base_row_version: number;
  status: string;
  proposed_by: string;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: string;
};

type AuditRow = {
  id: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  before_json: unknown;
  after_json: unknown;
  reason: string | null;
  created_at: string;
};

const ANOMALY_LABELS: Record<UpdateAnomalyCode, string> = {
  glued_date: "粘连日期",
  missing_date: "缺发布日",
  leading_bullet: "前导符号",
  year_conflict: "年份疑似冲突",
};

const ATTR_LABELS: Record<AttributionLevel, string> = {
  school: "校级通用",
  college: "二级学院",
  institute: "科研院所",
  unknown: "归属未知",
};

export function AdminUpdatesPanel({
  role,
  onCreateDraft,
  onNotice,
}: {
  role: AdminRole;
  onCreateDraft?: (row: AdminUpdateEnriched) => void;
  onNotice?: (msg: string, isError?: boolean) => void;
}) {
  const [payload, setPayload] = useState<UpdatesListPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [year, setYear] = useState("all");
  const [attribution, setAttribution] = useState("all");
  const [verified, setVerified] = useState("all");
  const [hidden, setHidden] = useState("all");
  const [anomaly, setAnomaly] = useState("all");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<AdminUpdateEnriched | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [proposals, setProposals] = useState<ProposalRow[]>([]);
  const [history, setHistory] = useState<AuditRow[]>([]);
  const [drawerTab, setDrawerTab] = useState<"edit" | "proposals" | "history">("edit");

  // 编辑草稿状态
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editAttr, setEditAttr] = useState<AttributionLevel>("unknown");
  const [editUnitId, setEditUnitId] = useState("");
  const [editUnitName, setEditUnitName] = useState("");
  const [editHidden, setEditHidden] = useState(false);
  const [editVerified, setEditVerified] = useState(true);
  const [editReason, setEditReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflictLatest, setConflictLatest] = useState<Record<string, unknown> | null>(null);

  const canAdmin = role === "admin";
  const canEditor = role === "editor" || role === "admin";

  const buildListUrl = useCallback(() => {
    const sp = new URLSearchParams({
      page: String(page),
      limit: "25",
      year,
      attribution,
      verified,
      hidden,
      anomaly,
      sort,
    });
    if (appliedQ.trim()) sp.set("q", appliedQ.trim());
    return `/api/admin/updates?${sp.toString()}`;
  }, [page, appliedQ, year, attribution, verified, hidden, anomaly, sort]);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(buildListUrl(), { cache: "no-store" });
      const json = (await res.json()) as UpdatesListPayload & { message?: string };
      if (!res.ok) {
        setError(json.message ?? "加载官网公告失败。");
        return;
      }
      setPayload(json);
    } catch {
      setError("网络异常，无法加载官网公告列表。");
    } finally {
      setLoading(false);
    }
  }, [buildListUrl]);

  useEffect(() => {
    let cancelled = false;
    const url = buildListUrl();
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json()) as UpdatesListPayload & { message?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(json.message ?? "加载官网公告失败。");
          return;
        }
        setError(null);
        setPayload(json);
      })
      .catch(() => {
        if (!cancelled) setError("网络异常，无法加载官网公告列表。");
      });
    return () => {
      cancelled = true;
    };
  }, [buildListUrl]);

  const openDetail = async (row: AdminUpdateEnriched) => {
    setSelected(row);
    setDrawerTab("edit");
    setConflictLatest(null);
    setEditTitle(row.correctedTitle ?? row.effectiveTitle);
    setEditDate(row.correctedPublishedDate ?? row.effectivePublishedDate ?? "");
    setEditAttr(row.attributionLevel ?? "unknown");
    setEditUnitId(row.attributionUnitId ?? "");
    setEditUnitName(row.attributionUnitName ?? "");
    setEditHidden(row.isHidden);
    setEditVerified(true);
    setEditReason("");
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/updates/${encodeURIComponent(row.id)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as {
          proposals?: ProposalRow[];
          history?: AuditRow[];
        };
        setProposals(Array.isArray(json.proposals) ? json.proposals : []);
        setHistory(Array.isArray(json.history) ? json.history : []);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSave = async () => {
    if (!selected) return;
    if (!editReason.trim()) {
      onNotice?.("请填写变更或提案理由。", true);
      return;
    }
    setSaving(true);
    setConflictLatest(null);
    try {
      if (canAdmin) {
        const res = await fetch(`/api/admin/updates/${encodeURIComponent(selected.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedVersion: selected.rowVersion,
            correctedTitle: editTitle.trim(),
            correctedPublishedDate: editDate.trim(),
            attributionLevel: editAttr,
            attributionUnitId: editUnitId.trim() || null,
            attributionUnitName: editUnitName.trim() || null,
            isHidden: editHidden,
            hiddenReason: editHidden ? editReason.trim() : null,
            markVerified: editVerified,
            reason: editReason.trim(),
          }),
        });
        const json = (await res.json()) as {
          message?: string;
          latest?: Record<string, unknown>;
          data?: Record<string, unknown>;
        };
        if (res.status === 409) {
          setConflictLatest(json.latest ?? {});
          onNotice?.("检测到并发修改冲突（409），已保留你的输入供对比。", true);
          return;
        }
        if (!res.ok) {
          onNotice?.(json.message ?? "保存公告校正失败。", true);
          return;
        }
        onNotice?.("公告校正已原子写入并刷新公开缓存。");
        setSelected(null);
        await loadList();
      } else if (canEditor) {
        const res = await fetch(
          `/api/admin/updates/${encodeURIComponent(selected.id)}/proposals`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              baseRowVersion: selected.rowVersion,
              proposedTitle: editTitle.trim(),
              proposedPublishedDate: editDate.trim() || null,
              proposedAttributionLevel: editAttr,
              proposedUnitId: editUnitId.trim() || null,
              proposedUnitName: editUnitName.trim() || null,
              proposedIsHidden: editHidden,
              reason: editReason.trim(),
            }),
          },
        );
        const json = (await res.json()) as { message?: string };
        if (!res.ok) {
          onNotice?.(json.message ?? "提交校正提案失败。", true);
          return;
        }
        onNotice?.("校正提案已提交，待管理员审核通过后生效。");
        await openDetail(selected);
        await loadList();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReviewProposal = async (
    proposalId: string,
    action: "approve" | "reject",
  ) => {
    if (!selected || !canAdmin) return;
    const res = await fetch(
      `/api/admin/updates/${encodeURIComponent(selected.id)}/proposals`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposalId,
          action,
          reviewNote: action === "approve" ? "管理员审核通过" : "管理员驳回",
        }),
      },
    );
    const json = (await res.json()) as { message?: string; latest?: Record<string, unknown> };
    if (res.status === 409) {
      setConflictLatest(json.latest ?? {});
      onNotice?.(json.message ?? "版本冲突，请核对最新记录后再审核。", true);
      return;
    }
    if (!res.ok) {
      onNotice?.(json.message ?? "处理提案失败。", true);
      return;
    }
    onNotice?.(action === "approve" ? "提案已通过并更新公开数据。" : "提案已驳回。");
    setSelected(null);
    await loadList();
  };

  const quickToggleHide = async (row: AdminUpdateEnriched) => {
    if (!canAdmin) return;
    const nextHidden = !row.isHidden;
    const ok = window.confirm(
      nextHidden
        ? `确认软隐藏「${row.effectiveTitle}」？隐藏后不再出现在学生端列表、搜索、计数与未读中。`
        : `确认恢复展示「${row.effectiveTitle}」？`,
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/updates/${encodeURIComponent(row.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedVersion: row.rowVersion,
        isHidden: nextHidden,
        reason: nextHidden ? "后台快捷软隐藏误采公告" : "后台快捷恢复公开",
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      onNotice?.(json.message ?? "操作失败。", true);
      return;
    }
    onNotice?.(nextHidden ? "已软隐藏并刷新公开缓存。" : "已恢复公开并刷新缓存。");
    await loadList();
  };

  return (
    <div className="admin-section-stack">
      {payload?.migrationRequired && (
        <div className="banner-warn" role="status">
          当前数据库尚未应用 <code>d1batch23a</code> 迁移，列表为兼容只读模式（人工校正、隐藏与提案写入需先在数据库执行迁移）。
        </div>
      )}

      {payload && (
        <div className="admin-kpi-strip">
          <button
            type="button"
            className="admin-kpi-chip"
            onClick={() => {
              setAnomaly("all");
              setHidden("all");
              setVerified("all");
              setPage(1);
            }}
          >
            <span>总收录</span>
            <strong>{payload.stats.total}</strong>
          </button>
          <button
            type="button"
            className="admin-kpi-chip"
            onClick={() => {
              setHidden("visible");
              setPage(1);
            }}
          >
            <span>公开中</span>
            <strong>{payload.stats.visible}</strong>
          </button>
          <button
            type="button"
            className="admin-kpi-chip"
            onClick={() => {
              setHidden("hidden");
              setPage(1);
            }}
          >
            <span>已隐藏</span>
            <strong>{payload.stats.hidden}</strong>
          </button>
          <button
            type="button"
            className="admin-kpi-chip"
            onClick={() => {
              setVerified("verified");
              setPage(1);
            }}
          >
            <span>已人工核验</span>
            <strong>{payload.stats.verified}</strong>
          </button>
          <button
            type="button"
            className="admin-kpi-chip warn"
            onClick={() => {
              setAnomaly("any");
              setPage(1);
            }}
          >
            <span>存在异常</span>
            <strong>{payload.stats.withAnomaly}</strong>
          </button>
          {payload.stats.pendingProposals > 0 && (
            <span className="admin-kpi-chip accent">
              <span>待审提案</span>
              <strong>{payload.stats.pendingProposals}</strong>
            </span>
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
            placeholder="搜院校、简称、学院、公告标题（如：清华 2027、中科大）"
            aria-label="搜索官网公告"
          />
          <button type="submit" className="btn-primary btn-sm">
            搜索
          </button>
          {(appliedQ ||
            year !== "all" ||
            attribution !== "all" ||
            verified !== "all" ||
            hidden !== "all" ||
            anomaly !== "all") && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setQ("");
                setAppliedQ("");
                setYear("all");
                setAttribution("all");
                setVerified("all");
                setHidden("all");
                setAnomaly("all");
                setPage(1);
              }}
            >
              清空
            </button>
          )}
        </form>

        <div className="admin-select-grid">
          <select
            aria-label="按年份筛选"
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部年份</option>
            <option value="2027">2027</option>
            <option value="2026">2026</option>
            <option value="2025">2025</option>
            <option value="unknown">日期未知</option>
          </select>

          <select
            aria-label="按归属筛选"
            value={attribution}
            onChange={(e) => {
              setAttribution(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部归属</option>
            <option value="school">校级通用</option>
            <option value="college">二级学院</option>
            <option value="institute">科研院所</option>
            <option value="unknown">归属未知</option>
            <option value="unset">尚未标注</option>
          </select>

          <select
            aria-label="按核验状态筛选"
            value={verified}
            onChange={(e) => {
              setVerified(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部核验状态</option>
            <option value="verified">已人工核验</option>
            <option value="unverified">未核验</option>
          </select>

          <select
            aria-label="按隐藏状态筛选"
            value={hidden}
            onChange={(e) => {
              setHidden(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部公开状态</option>
            <option value="visible">仅公开</option>
            <option value="hidden">仅已隐藏</option>
          </select>

          <select
            aria-label="按异常筛选"
            value={anomaly}
            onChange={(e) => {
              setAnomaly(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部异常类型</option>
            <option value="any">任意异常</option>
            <option value="glued_date">粘连日期</option>
            <option value="missing_date">缺发布日</option>
            <option value="leading_bullet">前导符号</option>
            <option value="year_conflict">年份疑似冲突</option>
          </select>

          <select
            aria-label="排序方式"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
          >
            <option value="newest">按发现时间倒序</option>
            <option value="published">按发布日期倒序</option>
            <option value="oldest">按发现时间正序</option>
            <option value="version">按版本号倒序</option>
          </select>
        </div>
      </div>

      {error && <div className="banner-error">{error}</div>}
      {loading && <p className="subtle-meta">正在加载官网公告…</p>}

      {payload && !loading && (
        <>
          <div className="workbench-table-scroll">
            <table className="workbench-table admin-updates-table">
              <thead>
                <tr>
                  <th>高校 / 归属</th>
                  <th>公告标题与原文</th>
                  <th>官方日期</th>
                  <th>状态 / 异常</th>
                  <th>关联项目</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {payload.data.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="subtle-meta">
                      当前筛选条件下没有匹配的官网公告。
                    </td>
                  </tr>
                ) : (
                  payload.data.map((row) => (
                    <tr key={row.id} className={row.isHidden ? "row-dimmed" : undefined}>
                      <td>
                        <strong>{row.institutionId}</strong> {row.schoolName}
                        <div className="subtle-meta">
                          {row.attributionLevel
                            ? ATTR_LABELS[row.attributionLevel]
                            : "未标注归属"}
                          {row.attributionUnitName ? ` · ${row.attributionUnitName}` : ""}
                        </div>
                      </td>
                      <td>
                        <div className="admin-cell-title">{row.effectiveTitle}</div>
                        <div className="admin-cell-links">
                          <a
                            href={row.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="subtle-link"
                          >
                            原文 ↗
                          </a>
                          <span className="subtle-meta">· v{row.rowVersion}</span>
                        </div>
                      </td>
                      <td>
                        <strong>{row.effectivePublishedDate ?? "未知"}</strong>
                        <div className="subtle-meta">
                          收：{row.firstSeenAt.slice(0, 10)}
                        </div>
                      </td>
                      <td>
                        <div className="admin-tag-cluster">
                          {row.isHidden && <span className="tag tag-status-warn">已隐藏</span>}
                          {row.manualVerifiedAt && (
                            <span className="tag tag-status-open">已核验</span>
                          )}
                          {(row.pendingProposalCount ?? 0) > 0 && (
                            <span className="tag tag-accent">
                              提案 {row.pendingProposalCount}
                            </span>
                          )}
                          {row.anomalies.map((code) => (
                            <span key={code} className="tag tag-status-warn">
                              {ANOMALY_LABELS[code]}
                            </span>
                          ))}
                          {!row.isHidden &&
                            !row.manualVerifiedAt &&
                            row.anomalies.length === 0 && (
                              <span className="subtle-meta">正常</span>
                            )}
                        </div>
                      </td>
                      <td className="subtle-meta">
                        {row.linkedProgramId ? <code>{row.linkedProgramId}</code> : "—"}
                      </td>
                      <td>
                        <div className="admin-row-actions">
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => void openDetail(row)}
                          >
                            {canAdmin ? "校正 / 详情" : canEditor ? "提议 / 详情" : "查看"}
                          </button>
                          {onCreateDraft && canEditor && (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => onCreateDraft(row)}
                            >
                              创建项目草稿
                            </button>
                          )}
                          {canAdmin && (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={payload.migrationRequired}
                              onClick={() => void quickToggleHide(row)}
                            >
                              {row.isHidden ? "恢复" : "隐藏"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="admin-pager">
            <span className="subtle-meta">
              共 {payload.total} 条匹配 · 第 {payload.page} / {payload.totalPages} 页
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

      {/* 公告校正与并排对比弹窗（桌面左右并排，手机分区堆叠） */}
      {selected && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="官网公告详情与校正"
        >
          <div className="admin-modal-card admin-modal-wide">
            <div className="admin-modal-head">
              <div>
                <h3>
                  {selected.institutionId} {selected.schoolName} · 公告校正（v
                  {selected.rowVersion}）
                </h3>
                <a
                  href={selected.articleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="subtle-link"
                >
                  打开官方原文 ↗
                </a>
              </div>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setSelected(null)}
              >
                关闭
              </button>
            </div>

            <div className="admin-subtabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === "edit"}
                className={drawerTab === "edit" ? "active" : undefined}
                onClick={() => setDrawerTab("edit")}
              >
                {canAdmin ? "原文对比与校正" : "原文与提案"}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === "proposals"}
                className={drawerTab === "proposals" ? "active" : undefined}
                onClick={() => setDrawerTab("proposals")}
              >
                校正提案 ({proposals.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === "history"}
                className={drawerTab === "history" ? "active" : undefined}
                onClick={() => setDrawerTab("history")}
              >
                操作历史 ({history.length})
              </button>
            </div>

            {conflictLatest && (
              <div className="banner-error" role="alert">
                <strong>并发修改冲突（409）：</strong>
                数据库当前版本已变为 v{String(conflictLatest.row_version ?? "?")}，标题：
                {String(conflictLatest.title ?? "")}。请关闭重新打开或核对差异后再提交。
              </div>
            )}

            {drawerTab === "edit" && (
              <div className="admin-compare-split">
                <section className="admin-diff-box" aria-label="原始采集内容">
                  <h4>原始内容（只读留痕）</h4>
                  <p>
                    <strong>原始标题：</strong>
                    {selected.rawTitle ?? "（历史记录未保存原始快照）"}
                  </p>
                  <p>
                    <strong>当前展示标题：</strong>
                    {selected.title}
                  </p>
                  <p>
                    <strong>原始日期文本：</strong>
                    {selected.rawPublishedAtText ?? selected.publishedAtRaw ?? "缺失"}
                  </p>
                  <p>
                    <strong>结构化日期：</strong>
                    {selected.publishedDate ?? "未明确"}
                  </p>
                  <p>
                    <strong>首次发现：</strong>
                    {selected.firstSeenAt}
                  </p>
                  <p>
                    <strong>最近检查：</strong>
                    {selected.lastCheckedAt ?? "暂无"}
                  </p>
                  <p>
                    <strong>人工核验：</strong>
                    {selected.manualVerifiedAt
                      ? `${selected.manualVerifiedAt}（${selected.manualVerifiedBy ?? "admin"}）`
                      : "未核验"}
                  </p>
                </section>

                <section className="admin-diff-box admin-diff-proposed" aria-label="待保存值">
                  <h4>{canAdmin ? "待保存校正值（管理员直写）" : "提交校正提案（需管理员审核）"}</h4>
                  <label className="admin-field">
                    <span>校正标题</span>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      disabled={!canEditor}
                    />
                  </label>
                  <label className="admin-field">
                    <span>官方发布日期（YYYY-MM-DD，未知请留空）</span>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      disabled={!canEditor}
                    />
                  </label>
                  <label className="admin-field">
                    <span>归属层级（未知不得自动归为校级）</span>
                    <select
                      value={editAttr}
                      onChange={(e) => setEditAttr(e.target.value as AttributionLevel)}
                      disabled={!canEditor}
                    >
                      <option value="unknown">归属未知</option>
                      <option value="school">校级通用</option>
                      <option value="college">二级学院</option>
                      <option value="institute">科研院所</option>
                    </select>
                  </label>
                  {(editAttr === "college" || editAttr === "institute") && (
                    <div className="admin-inline-2">
                      <label className="admin-field">
                        <span>院系/所 ID</span>
                        <input
                          type="text"
                          value={editUnitId}
                          onChange={(e) => setEditUnitId(e.target.value)}
                          disabled={!canEditor}
                          placeholder="可选"
                        />
                      </label>
                      <label className="admin-field">
                        <span>院系/所全称</span>
                        <input
                          type="text"
                          value={editUnitName}
                          onChange={(e) => setEditUnitName(e.target.value)}
                          disabled={!canEditor}
                        />
                      </label>
                    </div>
                  )}
                  <label className="admin-checkbox-line">
                    <input
                      type="checkbox"
                      checked={editHidden}
                      onChange={(e) => setEditHidden(e.target.checked)}
                      disabled={!canEditor}
                    />
                    <span>软隐藏（误采/无关公告，不再在前台显示）</span>
                  </label>
                  {canAdmin && (
                    <label className="admin-checkbox-line">
                      <input
                        type="checkbox"
                        checked={editVerified}
                        onChange={(e) => setEditVerified(e.target.checked)}
                      />
                      <span>标记为已人工核验（防止后续采集覆盖）</span>
                    </label>
                  )}
                  {canEditor && (
                    <label className="admin-field">
                      <span>操作理由（必填，写入审计日志）</span>
                      <textarea
                        rows={2}
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder="如：核对官网原文 2026-09-18 分节点日期粘连"
                      />
                    </label>
                  )}
                  {canEditor && (
                    <div className="admin-modal-actions">
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={saving || payload?.migrationRequired}
                        onClick={() => void handleSave()}
                      >
                        {saving
                          ? "提交中…"
                          : canAdmin
                            ? "保存校正并刷新缓存"
                            : "提交校正提案"}
                      </button>
                    </div>
                  )}
                </section>
              </div>
            )}

            {drawerTab === "proposals" && (
              <div className="admin-mini-list">
                {detailLoading ? (
                  <p className="subtle-meta">加载中…</p>
                ) : proposals.length === 0 ? (
                  <p className="subtle-meta">暂无校正提案。</p>
                ) : (
                  proposals.map((p) => (
                    <div key={p.id} className="admin-diff-box">
                      <p>
                        <strong>状态：</strong>
                        {p.status} · <strong>提交人：</strong>
                        {p.proposed_by} · <strong>基于：</strong>v{p.base_row_version}
                      </p>
                      {p.proposed_title && <p>建议标题：{p.proposed_title}</p>}
                      {p.proposed_published_date && (
                        <p>建议日期：{p.proposed_published_date}</p>
                      )}
                      {p.proposed_attribution_level && (
                        <p>
                          建议归属：{p.proposed_attribution_level}{" "}
                          {p.proposed_unit_name ?? ""}
                        </p>
                      )}
                      <p>理由：{p.reason}</p>
                      {canAdmin && p.status === "pending" && (
                        <div className="admin-row-actions">
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            onClick={() => void handleReviewProposal(p.id, "approve")}
                          >
                            通过并生效
                          </button>
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => void handleReviewProposal(p.id, "reject")}
                          >
                            驳回
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {drawerTab === "history" && (
              <div className="admin-mini-list">
                {detailLoading ? (
                  <p className="subtle-meta">加载中…</p>
                ) : history.length === 0 ? (
                  <p className="subtle-meta">暂无审计历史。</p>
                ) : (
                  history.map((h) => (
                    <div key={h.id} className="admin-diff-box">
                      <p>
                        <strong>{h.action}</strong> · {h.actor_id ?? h.actor_type} ·{" "}
                        {h.created_at.slice(0, 19).replace("T", " ")}
                      </p>
                      {h.reason && <p>理由：{h.reason}</p>}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
