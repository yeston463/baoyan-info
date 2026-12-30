"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminRole } from "@/lib/admin-auth";

type AuditLogRow = {
  id: string;
  actorType: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson: unknown;
  afterJson: unknown;
  reason: string | null;
  createdAt: string;
};

type OperatorRow = {
  id: string;
  name: string;
  role: AdminRole;
  enabled: boolean;
  source?: string;
  created_at?: string;
};

function formatAuditTime(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 19).replace("T", " ");
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function AdminAuditAndRolesPanel({
  role,
  onNotice,
}: {
  role: AdminRole;
  onNotice?: (msg: string, isError?: boolean) => void;
}) {
  const [sub, setSub] = useState<"audit" | "roles">("audit");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [entityType, setEntityType] = useState("");
  const [actorId, setActorId] = useState("");
  const [q, setQ] = useState("");

  const [envOps, setEnvOps] = useState<OperatorRow[]>([]);
  const [dbOps, setDbOps] = useState<OperatorRow[]>([]);
  const [opMigReq, setOpMigReq] = useState(false);

  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<AdminRole>("editor");
  const [newToken, setNewToken] = useState("");

  const loadAudit = useCallback(async () => {
    const sp = new URLSearchParams({ limit: "60" });
    if (entityType) sp.set("entityType", entityType);
    if (actorId.trim()) sp.set("actorId", actorId.trim());
    if (q.trim()) sp.set("q", q.trim());
    const res = await fetch(`/api/admin/audit-logs?${sp.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { data?: AuditLogRow[] };
      setLogs(Array.isArray(json.data) ? json.data : []);
    }
  }, [entityType, actorId, q]);

  const loadOperators = useCallback(async () => {
    if (role !== "admin") return;
    const res = await fetch("/api/admin/operators", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        envOperators?: OperatorRow[];
        dbOperators?: OperatorRow[];
        migrationRequired?: boolean;
      };
      setEnvOps(json.envOperators ?? []);
      setDbOps(json.dbOperators ?? []);
      setOpMigReq(Boolean(json.migrationRequired));
    }
  }, [role]);

  useEffect(() => {
    let cancelled = false;
    const sp = new URLSearchParams({ limit: "60" });
    if (entityType) sp.set("entityType", entityType);
    if (actorId.trim()) sp.set("actorId", actorId.trim());
    if (q.trim()) sp.set("q", q.trim());
    fetch(`/api/admin/audit-logs?${sp.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const json = (await res.json()) as { data?: AuditLogRow[] };
          setLogs(Array.isArray(json.data) ? json.data : []);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [entityType, actorId, q]);

  useEffect(() => {
    if (sub !== "roles" || role !== "admin") return;
    let cancelled = false;
    fetch("/api/admin/operators", { cache: "no-store" })
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const json = (await res.json()) as {
            envOperators?: OperatorRow[];
            dbOperators?: OperatorRow[];
            migrationRequired?: boolean;
          };
          setEnvOps(json.envOperators ?? []);
          setDbOps(json.dbOperators ?? []);
          setOpMigReq(Boolean(json.migrationRequired));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sub, role]);

  const handleCreateOperator = async () => {
    const res = await fetch("/api/admin/operators", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: newId, name: newName, role: newRole, token: newToken }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      onNotice?.(json.message ?? "新增操作者失败。", true);
      return;
    }
    setNewId("");
    setNewName("");
    setNewToken("");
    onNotice?.("已新增操作者（仅保存 SHA-256 哈希，不存明文口令）。");
    await loadOperators();
  };

  return (
    <div className="admin-section-stack">
      <div className="admin-subtabs" role="tablist">
        <button
          type="button"
          className={sub === "audit" ? "active" : undefined}
          onClick={() => setSub("audit")}
        >
          操作审计日志
        </button>
        {role === "admin" && (
          <button
            type="button"
            className={sub === "roles" ? "active" : undefined}
            onClick={() => setSub("roles")}
          >
            角色与操作者管理
          </button>
        )}
      </div>

      {sub === "audit" && (
        <>
          <div className="admin-filter-card">
            <div className="admin-select-grid">
              <select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                <option value="">全部对象类型</option>
                <option value="source_feed_update">官网公告</option>
                <option value="source_feed_proposal">公告提案</option>
                <option value="curated_program">招生项目</option>
                <option value="official_channel_meta">官方渠道</option>
                <option value="link_feedback">用户反馈</option>
                <option value="data_quality_issue">质量异常</option>
                <option value="admin_operator">操作者权限</option>
              </select>
              <input
                type="text"
                value={actorId}
                onChange={(e) => setActorId(e.target.value)}
                placeholder="操作者 ID"
              />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索动作 / 对象ID / 理由"
              />
              <button type="button" className="btn-ghost btn-sm" onClick={() => void loadAudit()}>
                刷新日志
              </button>
            </div>
          </div>

          <div className="workbench-table-scroll">
            <table className="workbench-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作者</th>
                  <th>动作与对象</th>
                  <th>理由</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="subtle-meta">
                      暂无匹配的审计记录。
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id}>
                      <td className="subtle-meta" style={{ whiteSpace: "nowrap" }}>{formatAuditTime(l.createdAt)}</td>
                      <td>
                        <strong>{l.actorId ?? l.actorType}</strong>
                        <div className="subtle-meta">{l.actorType}</div>
                      </td>
                      <td>
                        <code>{l.action}</code>
                        <div className="subtle-meta">
                          {l.entityType} · {l.entityId}
                        </div>
                      </td>
                      <td className="subtle-meta">{l.reason ?? "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {sub === "roles" && role === "admin" && (
        <div className="admin-section-stack">
          <div className="admin-diff-box">
            <h4>环境变量授权操作者（脱敏展示）</h4>
            <ul className="admin-mini-list">
              {envOps.map((op) => (
                <li key={op.id}>
                  <strong>{op.name}</strong>（<code>{op.id}</code> · {op.role}）
                </li>
              ))}
            </ul>
          </div>

          <div className="admin-diff-box">
            <h4>数据库具名操作者（admin_operator）</h4>
            {opMigReq && (
              <p className="subtle-meta">数据库尚未应用 d1batch23a 迁移，暂不可新增数据库操作者。</p>
            )}
            <ul className="admin-mini-list">
              {dbOps.map((op) => (
                <li key={op.id}>
                  <strong>{op.name}</strong>（<code>{op.id}</code> · {op.role} ·{" "}
                  {op.enabled ? "启用" : "停用"}）
                </li>
              ))}
            </ul>
            {!opMigReq && (
              <div className="admin-select-grid" style={{ marginTop: 10 }}>
                <input
                  value={newId}
                  onChange={(e) => setNewId(e.target.value)}
                  placeholder="操作者ID（如 ed-zhang）"
                />
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="显示名称"
                />
                <select value={newRole} onChange={(e) => setNewRole(e.target.value as AdminRole)}>
                  <option value="viewer">viewer（只读）</option>
                  <option value="editor">editor（编辑/草稿）</option>
                  <option value="admin">admin（管理员）</option>
                </select>
                <input
                  type="password"
                  value={newToken}
                  onChange={(e) => setNewToken(e.target.value)}
                  placeholder="初始口令（至少12位）"
                />
                <button type="button" className="btn-primary btn-sm" onClick={() => void handleCreateOperator()}>
                  新增操作者
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
