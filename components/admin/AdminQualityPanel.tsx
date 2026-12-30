"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminRole } from "@/lib/admin-auth";
import {
  QUALITY_RULE_META,
  buildQualityExportCsv,
  type QualityIssueItem,
  type QualityRuleCode,
} from "@/lib/admin-quality";

type QualityPayload = {
  data: QualityIssueItem[];
  total: number;
  countsByRule: Record<string, number>;
  countsByStatus: { open: number; resolved: number; ignored: number };
  checkedAt: string;
  persisted: boolean;
};

export function AdminQualityPanel({
  role,
  onNotice,
}: {
  role: AdminRole;
  onNotice?: (msg: string, isError?: boolean) => void;
}) {
  const [payload, setPayload] = useState<QualityPayload | null>(null);
  const [rule, setRule] = useState<string>("all");
  const [status, setStatus] = useState<string>("open");
  const [busy, setBusy] = useState(false);
  const canEdit = role === "editor" || role === "admin";

  const buildUrl = useCallback(() => {
    const sp = new URLSearchParams({ rule, status });
    return `/api/admin/quality-report?${sp.toString()}`;
  }, [rule, status]);

  const reload = useCallback(async () => {
    const res = await fetch(buildUrl(), { cache: "no-store" });
    if (res.ok) setPayload((await res.json()) as QualityPayload);
  }, [buildUrl]);

  useEffect(() => {
    let cancelled = false;
    fetch(buildUrl(), { cache: "no-store" })
      .then(async (res) => {
        if (!cancelled && res.ok) setPayload((await res.json()) as QualityPayload);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [buildUrl]);

  const handlePersistScan = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/quality-report", { method: "POST" });
      const json = (await res.json()) as {
        createdCount?: number;
        resolvedCount?: number;
        reopenedCount?: number;
        message?: string;
      };
      if (!res.ok) {
        onNotice?.(json.message ?? "执行持久化对账失败。", true);
        return;
      }
      onNotice?.(
        `巡检完成：新增 ${json.createdCount ?? 0} · 自动关闭 ${json.resolvedCount ?? 0} · 复发重开 ${json.reopenedCount ?? 0}`,
      );
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (item: QualityIssueItem, nextStatus: "open" | "resolved" | "ignored") => {
    const reason = window.prompt(
      `请填写将「${item.title}」标记为 ${nextStatus} 的理由：`,
      nextStatus === "resolved" ? "已人工核对修复" : nextStatus === "ignored" ? "确认无需处理" : "安排复查",
    );
    if (!reason || !reason.trim()) return;
    const res = await fetch("/api/admin/quality-report", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dedupeKey: item.dedupeKey, status: nextStatus, reason: reason.trim() }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      onNotice?.(json.message ?? "更新状态失败（请先执行一次扫描落库）。", true);
      return;
    }
    onNotice?.("异常状态已更新并写入 audit_log。");
    await reload();
  };

  const handleExportCsv = () => {
    if (!payload) return;
    const csv = buildQualityExportCsv(payload.data);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `baoyan-quality-${rule}-${status}-${payload.checkedAt.slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotice?.(`已导出 ${payload.data.length} 条记录（UTF-8 BOM + 公式防护）。`);
  };

  return (
    <div className="admin-section-stack">
      {payload && !payload.persisted && (
        <div className="banner-warn">
          当前数据库尚未应用 <code>d3batch23c</code> 迁移，以下为实时只读规则扫描（持久化去重/关闭/重开需执行迁移）。
        </div>
      )}

      {payload && (
        <div className="admin-kpi-strip">
          <button
            type="button"
            className="admin-kpi-chip warn"
            onClick={() => {
              setStatus("open");
              setRule("all");
            }}
          >
            <span>待处理</span>
            <strong>{payload.countsByStatus.open ?? 0}</strong>
          </button>
          <button type="button" className="admin-kpi-chip" onClick={() => setStatus("resolved")}>
            <span>已关闭</span>
            <strong>{payload.countsByStatus.resolved ?? 0}</strong>
          </button>
          <button type="button" className="admin-kpi-chip" onClick={() => setStatus("ignored")}>
            <span>已忽略</span>
            <strong>{payload.countsByStatus.ignored ?? 0}</strong>
          </button>
          {(Object.keys(QUALITY_RULE_META) as QualityRuleCode[]).map((code) => {
            const cnt = payload.countsByRule[code] ?? 0;
            if (cnt === 0) return null;
            return (
              <button
                key={code}
                type="button"
                className={`admin-kpi-chip ${rule === code ? "accent" : ""}`}
                onClick={() => {
                  setStatus("open");
                  setRule(rule === code ? "all" : code);
                }}
              >
                <span>{QUALITY_RULE_META[code].label}</span>
                <strong>{cnt}</strong>
              </button>
            );
          })}
        </div>
      )}

      <div className="admin-filter-card">
        <div className="admin-search-row" style={{ flexWrap: "wrap" }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="按状态筛选">
            <option value="open">待处理</option>
            <option value="resolved">已处理/已关闭</option>
            <option value="ignored">已忽略</option>
            <option value="all">全部状态</option>
          </select>
          <select value={rule} onChange={(e) => setRule(e.target.value)} aria-label="按异常规则筛选">
            <option value="all">全部规则</option>
            {(Object.entries(QUALITY_RULE_META) as Array<[QualityRuleCode, { label: string }]>).map(
              ([code, meta]) => (
                <option key={code} value={code}>
                  {meta.label}
                </option>
              ),
            )}
          </select>
          {canEdit && (
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              onClick={() => void handlePersistScan()}
            >
              {busy ? "对账中…" : "执行幂等巡检"}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={!payload || payload.data.length === 0}
            onClick={handleExportCsv}
          >
            导出 CSV ({payload?.total ?? 0})
          </button>
        </div>
      </div>

      {payload && (
        <div className="workbench-table-scroll">
          <table className="workbench-table">
            <thead>
              <tr>
                <th>规则 / 优先级</th>
                <th>对象</th>
                <th>触发依据与建议</th>
                <th>责任人 / 状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {payload.data.length === 0 ? (
                <tr>
                  <td colSpan={5} className="subtle-meta">
                    当前筛选下无异常待办。
                  </td>
                </tr>
              ) : (
                payload.data.map((it) => (
                  <tr key={it.dedupeKey}>
                    <td>
                      <span className={`tag ${it.severity === "p0" ? "tag-status-warn" : ""}`}>
                        {QUALITY_RULE_META[it.ruleCode]?.label ?? it.ruleCode} ·{" "}
                        {it.severity.toUpperCase()}
                      </span>
                      {it.reopenedCount > 0 && (
                        <div className="subtle-meta">复发重开 {it.reopenedCount} 次</div>
                      )}
                    </td>
                    <td>
                      <strong>{it.title}</strong>
                      <div className="subtle-meta">
                        {it.entityType} · <code>{it.entityId}</code>
                      </div>
                    </td>
                    <td>
                      <div>{it.evidence}</div>
                      <div className="subtle-meta">建议：{it.suggestion}</div>
                    </td>
                    <td className="subtle-meta">
                      <div>{it.status}</div>
                      <div>{it.assignee ?? "未指派"}</div>
                    </td>
                    <td>
                      {canEdit && payload.persisted && (
                        <div className="admin-row-actions">
                          {it.status !== "resolved" && (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => void handleTransition(it, "resolved")}
                            >
                              已处理
                            </button>
                          )}
                          {it.status !== "ignored" && (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => void handleTransition(it, "ignored")}
                            >
                              忽略
                            </button>
                          )}
                          {it.status !== "open" && (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => void handleTransition(it, "open")}
                            >
                              复查
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
