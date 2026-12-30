"use client";

import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { escapeCsvCell } from "@/lib/csv-export";
import { useUserStore } from "@/lib/user-store";

import { AdminAuditAndRolesPanel } from "./admin/AdminAuditAndRolesPanel";
import { AdminProgramsPanel } from "./admin/AdminProgramsPanel";
import { AdminQualityPanel } from "./admin/AdminQualityPanel";
import { AdminSidebarShell, type AdminPrincipalView } from "./admin/AdminSidebarShell";
import { AdminUpdatesPanel } from "./admin/AdminUpdatesPanel";

type AdminTab =
  | "overview"
  | "updates"
  | "programs"
  | "feedback"
  | "channels"
  | "quality"
  | "monitor"
  | "audit";
type FeedbackStatusFilter = "pending" | "needs_verify" | "approved" | "rejected" | "all";
type MissingFilter = "all" | "no_portal" | "no_wechat" | "both_missing";

type ChannelItem = {
  id: string;
  institutionId: string;
  schoolName?: string;
  channelKind: string;
  label: string;
  value: string;
  sourceNote: string | null;
  updatedAt?: string;
};

type FeedbackRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe985: boolean;
  moe211: boolean;
  unitId: string | null;
  unitName: string | null;
  kind: string;
  suggestedUrl: string | null;
  wechatName: string | null;
  note: string;
  status: string;
  createdAt: string;
  currentSnapshot: {
    officialPortalUrl: string | null;
    channels: Array<{
      id: string;
      channelKind: string;
      label: string;
      value: string;
      sourceNote: string | null;
    }>;
  };
};

type OverviewPayload = {
  coverage: {
    totalSchools: number;
    total985: number;
    total211: number;
    directSchools: number;
    portalOnlySchools: number;
    totalUnits: number;
    totalSources: number;
    tuimianColumns: number;
    totalChannels: number;
    schoolsWithChannel: number;
    schoolsWithPortal: number;
    schoolsWithWechat: number;
  };
  feedback: {
    pending: number;
    needsVerify: number;
    approved: number;
    rejected: number;
    total: number;
  };
  feedWatch: {
    totalUpdates: number;
    monitoredSchools: number;
    latestSeenAt: string | null;
    recentUpdates: Array<{
      id: string;
      institutionId: string;
      schoolName: string;
      title: string;
      articleUrl: string;
      sourceUrl: string;
      publishedAtRaw: string | null;
      firstSeenAt: string;
    }>;
  };
  missingChannelSchools: Array<{
    id: string;
    schoolName: string;
    province: string;
    moe985: boolean;
    moe211: boolean;
    doubleFirstClass: boolean;
    officialPortalUrl: string | null;
    hasPortal: boolean;
    hasWechat: boolean;
  }>;
  auditLogs: Array<{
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
  }>;
};

const KIND_LABELS: Record<string, string> = {
  broken_link: "链接失效/迁移",
  better_url: "补充直链",
  tuimian_column: "补充推免专栏",
  portal_system: "补充报名系统",
  wechat_mp: "补充官方公众号",
  other: "其他纠错",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "待审核",
  needs_verify: "待核验",
  approved: "已通过",
  rejected: "已驳回",
};

const CHANNEL_KIND_LABELS: Record<string, string> = {
  portal_system: "预报名系统",
  wechat_mp: "官方公众号",
  tuimian_column: "推免专栏",
};

function formatAdminTimestamp(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 19).replace("T", " ");
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

function pct(part: number, total: number): string {
  if (total <= 0) return "0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function AdminWorkspace() {
  const { notify } = useUserStore();

  const [authLoading, setAuthLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [principal, setPrincipal] = useState<AdminPrincipalView | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [tab, setTab] = useState<AdminTab>("overview");
  const [pendingOpenProgramId, setPendingOpenProgramId] = useState<string | null>(null);
  const [draftModal, setDraftModal] = useState<{
    feedUpdateId: string;
    title: string;
    matches: Array<{ id: string; status: string; title: string; relationKind: string }>;
  } | null>(null);
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [missingFilter, setMissingFilter] = useState<MissingFilter>("all");
  const [missingQuery, setMissingQuery] = useState("");

  // 纠错审核队列
  const [fbStatus, setFbStatus] = useState<FeedbackStatusFilter>("pending");
  const [feedbackRows, setFeedbackRows] = useState<FeedbackRow[]>([]);
  const [fbLoading, setFbLoading] = useState(false);
  const [busyFbId, setBusyFbId] = useState<string | null>(null);
  const [editDrafts, setEditDrafts] = useState<
    Record<
      string,
      {
        url: string;
        wechat: string;
        label: string;
        reason: string;
      }
    >
  >({});

  // 渠道维护
  const [channelQuery, setChannelQuery] = useState("");
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [chLoading, setChLoading] = useState(false);
  const [newChInstId, setNewChInstId] = useState("");
  const [newChKind, setNewChKind] = useState<"portal_system" | "wechat_mp" | "tuimian_column">(
    "portal_system",
  );
  const [newChLabel, setNewChLabel] = useState("");
  const [newChValue, setNewChValue] = useState("");
  const [newChNote, setNewChNote] = useState("");
  const [chSaving, setChSaving] = useState(false);

  const fetchOverview = useCallback(async () => {
    setOverviewError(null);
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setAuthenticated(false);
        return;
      }
      const data = (await res.json()) as OverviewPayload & { message?: string };
      if (!res.ok) {
        setOverviewError(data.message ?? `读取概览失败 (${res.status})`);
        return;
      }
      setOverview(data);
    } catch {
      setOverviewError("网络异常，无法读取后台概览。");
    }
  }, []);

  const fetchFeedback = useCallback(async (status: FeedbackStatusFilter) => {
    setFbLoading(true);
    try {
      const res = await fetch(`/api/admin/feedback?status=${status}`, {
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setAuthenticated(false);
        return;
      }
      const payload = (await res.json()) as { data?: FeedbackRow[] };
      if (res.ok && Array.isArray(payload.data)) {
        setFeedbackRows(payload.data);
      }
    } finally {
      setFbLoading(false);
    }
  }, []);

  const fetchChannels = useCallback(async (q = "") => {
    setChLoading(true);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      const res = await fetch(`/api/admin/channels${qs}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setAuthenticated(false);
        return;
      }
      const payload = (await res.json()) as { data?: ChannelItem[] };
      if (res.ok && Array.isArray(payload.data)) {
        setChannels(payload.data);
      }
    } finally {
      setChLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/auth", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { configured?: boolean; authenticated?: boolean; principal?: AdminPrincipalView | null }) => {
        if (cancelled) return;
        setConfigured(Boolean(data.configured));
        setAuthenticated(Boolean(data.authenticated));
        setPrincipal(data.principal ?? null);
        setAuthLoading(false);
      })
      .catch(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;

    const loadAll = async () => {
      try {
        const [ovRes, fbRes, chRes] = await Promise.all([
          fetch("/api/admin/overview", { cache: "no-store" }),
          fetch(`/api/admin/feedback?status=${fbStatus}`, { cache: "no-store" }),
          fetch("/api/admin/channels", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (ovRes.status === 401 || ovRes.status === 403) {
          setAuthenticated(false);
          return;
        }
        const [ovData, fbData, chData] = (await Promise.all([
          ovRes.json(),
          fbRes.json(),
          chRes.json(),
        ])) as [
          OverviewPayload & { message?: string },
          { data?: FeedbackRow[] },
          { data?: ChannelItem[] },
        ];
        if (cancelled) return;
        if (ovRes.ok) {
          setOverview(ovData);
          setOverviewError(null);
        } else {
          setOverviewError(ovData.message ?? `读取概览失败 (${ovRes.status})`);
        }
        if (fbRes.ok && Array.isArray(fbData.data)) {
          setFeedbackRows(fbData.data);
        }
        if (chRes.ok && Array.isArray(chData.data)) {
          setChannels(chData.data);
        }
      } catch {
        if (!cancelled) setOverviewError("网络异常，无法读取后台数据。");
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [authenticated, fbStatus]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError(null);
    setLoginBusy(true);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenInput }),
      });
      const payload = (await res.json()) as {
        authenticated?: boolean;
        principal?: AdminPrincipalView | null;
        message?: string;
      };
      if (!res.ok || !payload.authenticated) {
        setLoginError(payload.message ?? "口令验证失败。");
        return;
      }
      setTokenInput("");
      setAuthenticated(true);
      setPrincipal(payload.principal ?? null);
      notify("管理员身份已验证（HttpOnly 安全会话）");
    } catch {
      setLoginError("网络异常，验证请求失败。");
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/auth", { method: "DELETE" });
    setAuthenticated(false);
    setPrincipal(null);
    setOverview(null);
    setFeedbackRows([]);
    setChannels([]);
    notify("已退出管理员会话");
  };

  const getDraft = (row: FeedbackRow) =>
    editDrafts[row.id] ?? {
      url: row.suggestedUrl ?? "",
      wechat: row.wechatName ?? "",
      label: "",
      reason: "",
    };

  const setDraft = (
    row: FeedbackRow,
    patch: Partial<{ url: string; wechat: string; label: string; reason: string }>,
  ) => {
    setEditDrafts((prev) => ({
      ...prev,
      [row.id]: { ...getDraft(row), ...patch },
    }));
  };

  const handleReviewFeedback = async (
    row: FeedbackRow,
    action: "approve" | "approve_edited" | "reject" | "needs_verify",
  ) => {
    if (busyFbId) return;
    setBusyFbId(row.id);
    const draft = getDraft(row);
    try {
      const res = await fetch(`/api/admin/feedback/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          editedUrl: action === "approve_edited" ? draft.url : undefined,
          editedWechat: action === "approve_edited" ? draft.wechat : undefined,
          editedLabel: draft.label || undefined,
          sourceNote: draft.reason || undefined,
          reviewReason: draft.reason || undefined,
        }),
      });
      const payload = (await res.json()) as {
        status?: string;
        message?: string;
        error?: string;
        appliedTarget?: string;
        cacheCleared?: boolean;
      };
      if (!res.ok) {
        notify(payload.message ?? `操作失败 (${res.status})`);
        return;
      }
      const cacheWarn = payload.cacheCleared === false ? "（注意：缓存清理失败，将在过期后更新）" : "";
      if (action === "reject") {
        notify("已驳回该条纠错并写入审计日志");
      } else if (action === "needs_verify") {
        notify("已标记为待人工核验并写入审计日志");
      } else if (payload.appliedTarget === "official_source") {
        notify(`已审核通过并更新院系官方来源${cacheWarn}`);
      } else {
        notify(`已审核通过并写入审计日志${cacheWarn}`);
      }
      await Promise.all([fetchFeedback(fbStatus), fetchOverview(), fetchChannels(channelQuery)]);
    } catch {
      notify("网络异常，审核提交失败");
    } finally {
      setBusyFbId(null);
    }
  };

  const filteredMissingSchools = (overview?.missingChannelSchools ?? []).filter((s) => {
    if (missingFilter === "no_portal" && s.hasPortal) return false;
    if (missingFilter === "no_wechat" && s.hasWechat) return false;
    if (missingFilter === "both_missing" && (s.hasPortal || s.hasWechat)) return false;
    const q = missingQuery.trim().toLowerCase();
    if (!q) return true;
    return `${s.id} ${s.schoolName} ${s.province}`.toLowerCase().includes(q);
  });

  const exportMissingCsv = () => {
    const header = ["编号", "学校名称", "省份", "标签", "报名系统", "公众号", "研招官网"];
    const lines = [header.map(escapeCsvCell).join(",")];
    for (const s of filteredMissingSchools) {
      const label = s.moe985 ? "985" : s.moe211 ? "211" : s.doubleFirstClass ? "双一流" : "推免";
      lines.push(
        [
          s.id,
          s.schoolName,
          s.province,
          label,
          s.hasPortal ? "已收录" : "缺",
          s.hasWechat ? "已收录" : "缺",
          s.officialPortalUrl ?? "",
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}\r\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `待补官方渠道清单-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify(`已导出 ${filteredMissingSchools.length} 所待补院校 CSV`);
  };

  const handleSaveChannel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setChSaving(true);
    try {
      const res = await fetch("/api/admin/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          institutionId: newChInstId.trim(),
          channelKind: newChKind,
          label: newChLabel.trim(),
          value: newChValue.trim(),
          sourceNote: newChNote.trim() || undefined,
        }),
      });
      const payload = (await res.json()) as { message?: string };
      if (!res.ok) {
        notify(payload.message ?? "保存失败");
        return;
      }
      setNewChLabel("");
      setNewChValue("");
      setNewChNote("");
      notify("官方渠道已写入 Neon 并刷新缓存");
      await Promise.all([fetchChannels(channelQuery), fetchOverview()]);
    } catch {
      notify("网络异常，保存失败");
    } finally {
      setChSaving(false);
    }
  };

  const handleDeleteChannel = async (id: string) => {
    const res = await fetch(`/api/admin/channels?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      notify("删除失败");
      return;
    }
    notify("已删除该渠道并写入审计日志");
    await Promise.all([fetchChannels(channelQuery), fetchOverview()]);
  };

  if (authLoading) {
    return (
      <section className="page-section">
        <div className="login-gate-card">
          <p className="eyebrow">后台鉴权检查中…</p>
          <h1>正在验证管理员会话</h1>
        </div>
      </section>
    );
  }

  if (!authenticated) {
    return (
      <section className="page-section">
        <div className="login-gate-card admin-auth-card">
          <p className="eyebrow" style={{ textTransform: "none" }}>服务端鉴权保护 · HttpOnly 会话</p>
          <h1>保研信息网后台管理</h1>
          <p>
            仅用于核验官方链接纠错、维护报名系统与公众号渠道及查看巡检状态。管理员口令仅在服务端校验，不会暴露给前端。
          </p>

          {!configured ? (
            <div className="callout-warning" style={{ textAlign: "left" }}>
              <strong>服务端未配置 ADMIN_TOKEN</strong>
              <p>
                请在 Vercel Project Settings → Environment Variables（或本地{" "}
                <code>.env.local</code>）中新增服务端环境变量 <code>ADMIN_TOKEN</code>
                （请勿使用 <code>NEXT_PUBLIC_</code> 前缀），重新部署后即可在此登录。
              </p>
            </div>
          ) : (
            <form className="feedback-form" onSubmit={handleLogin}>
              <label className="field-block" style={{ textAlign: "left" }}>
                <span>管理员口令（ADMIN_TOKEN）</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="请输入服务端配置的 ADMIN_TOKEN"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                />
              </label>
              {loginError && <p className="form-error">{loginError}</p>}
              <button
                type="submit"
                className="primary-button"
                disabled={loginBusy || !tokenInput.trim()}
              >
                {loginBusy ? "校验中…" : "验证并进入后台"}
              </button>
            </form>
          )}

          <div style={{ marginTop: "18px" }}>
            <Link href="/" className="subtle-link">
              ← 返回院校导航首页
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const cov = overview?.coverage;
  const tabMeta: Record<AdminTab, { title: string; subtitle: string }> = {
    overview: {
      title: "数据运营概览",
      subtitle: "院校覆盖率、官方渠道缺口与近期巡检状态。",
    },
    updates: {
      title: "官网公告管理",
      subtitle: "搜索筛选全量公告，并排对照原始内容进行校正、归属标注、软隐藏与转项目草稿。",
    },
    programs: {
      title: "招生项目管理",
      subtitle: "左右分栏编辑草稿、关联多条公告、学生视角预览、发布与历史版本恢复。",
    },
    feedback: {
      title: "用户反馈审核",
      subtitle: "所有反馈经审核通过后才写入正式渠道，原子防重并记录 audit_log。",
    },
    channels: {
      title: "官方渠道维护",
      subtitle: "维护报名系统、推免专栏与官方微信公众号，同步刷新公开缓存。",
    },
    quality: {
      title: "数据质量中心",
      subtitle: "10 类规则异常检测、幂等对账关闭/复发重开与防注入 CSV 导出。",
    },
    monitor: {
      title: "采集监测管理",
      subtitle: "查看 GitHub Actions feed-watch 巡检最新捕获结果与受限来源。",
    },
    audit: {
      title: "操作审计与角色",
      subtitle: "筛选全部后台操作留痕，管理 viewer / editor / admin 具名权限。",
    },
  };

  return (
    <AdminSidebarShell
      items={[
        { key: "overview", label: "数据运营概览" },
        {
          key: "updates",
          label: "官网公告管理",
          badge: overview?.feedWatch.totalUpdates || undefined,
        },
        { key: "programs", label: "招生项目管理" },
        {
          key: "feedback",
          label: "用户反馈审核",
          badge: overview?.feedback.pending || undefined,
        },
        { key: "channels", label: "官方渠道维护" },
        { key: "quality", label: "数据质量中心" },
        { key: "monitor", label: "采集监测管理" },
        { key: "audit", label: "操作审计与角色" },
      ]}
      activeKey={tab}
      onSelect={(k) => setTab(k as AdminTab)}
      principal={principal}
      onRefresh={() => {
        void fetchOverview();
        void fetchFeedback(fbStatus);
        void fetchChannels(channelQuery);
        notify("已刷新实时数据");
      }}
      onLogout={() => void handleLogout()}
      pageTitle={tabMeta[tab].title}
      pageSubtitle={tabMeta[tab].subtitle}
    >
      {tab === "updates" && (
        <AdminUpdatesPanel
          role={principal?.role ?? "viewer"}
          onNotice={(msg) => notify(msg)}
          onCreateDraft={async (row) => {
            const idem = `${row.id}-${Math.floor(Date.now() / 5000)}`;
            const res = await fetch("/api/admin/programs/from-update", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ feedUpdateId: row.id, idempotencyKey: idem }),
            });
            const json = (await res.json()) as {
              needsDecision?: boolean;
              existingMatches?: Array<{ id: string; status: string; title: string; relationKind: string }>;
              programId?: string;
              message?: string;
            };
            if (!res.ok) {
              notify(json.message ?? "创建项目草稿失败");
              return;
            }
            if (json.needsDecision && json.existingMatches) {
              setDraftModal({
                feedUpdateId: row.id,
                title: row.effectiveTitle,
                matches: json.existingMatches,
              });
              return;
            }
            if (json.programId) {
              setPendingOpenProgramId(json.programId);
              setTab("programs");
              notify(`已创建项目草稿 ${json.programId}`);
            }
          }}
        />
      )}

      {tab === "quality" && (
        <AdminQualityPanel role={principal?.role ?? "viewer"} onNotice={(msg) => notify(msg)} />
      )}

      {tab === "audit" && (
        <AdminAuditAndRolesPanel
          role={principal?.role ?? "viewer"}
          onNotice={(msg) => notify(msg)}
        />
      )}

      {tab === "programs" && (
        <AdminProgramsPanel
          role={principal?.role ?? "viewer"}
          initialOpenProgramId={pendingOpenProgramId}
          onInitialOpened={() => setPendingOpenProgramId(null)}
          onNotice={(msg) => notify(msg)}
        />
      )}

      {draftModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="发现已关联项目">
          <div className="admin-modal-card">
            <h3>该公告已关联现有项目</h3>
            <p className="subtle-meta">{draftModal.title}</p>
            <div className="admin-mini-list">
              {draftModal.matches.map((m) => (
                <div key={m.id} className="admin-diff-box">
                  <p>
                    <strong>{m.title}</strong>（<code>{m.id}</code> · {m.status}）
                  </p>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={async () => {
                      const res = await fetch("/api/admin/programs/from-update", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          feedUpdateId: draftModal.feedUpdateId,
                          attachToProgramId: m.id,
                          relationKind: "supplement",
                        }),
                      });
                      if (res.ok) {
                        setDraftModal(null);
                        setPendingOpenProgramId(m.id);
                        setTab("programs");
                        notify(`已补充关联至 ${m.id}`);
                      }
                    }}
                  >
                    补充关联到此项目
                  </button>
                </div>
              ))}
            </div>
            <div className="admin-modal-actions">
              <button type="button" className="btn-ghost btn-sm" onClick={() => setDraftModal(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={async () => {
                  const res = await fetch("/api/admin/programs/from-update", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      feedUpdateId: draftModal.feedUpdateId,
                      forceNew: true,
                      idempotencyKey: `force-${Date.now()}`,
                    }),
                  });
                  const json = (await res.json()) as { programId?: string };
                  setDraftModal(null);
                  if (res.ok && json.programId) {
                    setPendingOpenProgramId(json.programId);
                    setTab("programs");
                    notify(`已新建独立项目草稿 ${json.programId}`);
                  }
                }}
              >
                仍要明确新建草稿
              </button>
            </div>
          </div>
        </div>
      )}

      {overviewError && (
        <div className="callout-warning">
          <strong>提示</strong>
          <p>{overviewError}</p>
        </div>
      )}

      {/* 模块 1：数据概览 */}
      {tab === "overview" && overview && cov && (
        <div className="admin-section-stack">
          <div className="workbench-kpi-grid">
            <div className="kpi-card">
              <span>收录高校与院所</span>
              <strong>{cov.totalSchools}</strong>
              <small>
                985: {cov.total985} · 211: {cov.total211} · 院系 {cov.totalUnits}
              </small>
            </div>
            <div className="kpi-card">
              <span>直链院系覆盖率</span>
              <strong>{pct(cov.directSchools, cov.totalSchools)}</strong>
              <small>
                直链 {cov.directSchools} 所 · 待补直链 {cov.portalOnlySchools} 所
              </small>
            </div>
            <div className="kpi-card">
              <span>官方渠道覆盖率</span>
              <strong>{pct(cov.schoolsWithChannel, cov.totalSchools)}</strong>
              <small>
                系统 {cov.schoolsWithPortal} 所 · 公众号 {cov.schoolsWithWechat} 所
              </small>
            </div>
            <div className="kpi-card">
              <span>待审核 / 待核验</span>
              <strong className={overview.feedback.pending > 0 ? "kpi-pending" : undefined}>
                {overview.feedback.pending}
              </strong>
              <small>
                待核验 {overview.feedback.needsVerify} · 已通过 {overview.feedback.approved} · 驳回 {overview.feedback.rejected}
              </small>
            </div>
            <div className="kpi-card">
              <span>官网动态监测</span>
              <strong>{overview.feedWatch.totalUpdates}</strong>
              <small>覆盖 {overview.feedWatch.monitoredSchools} 所可公开访问站点</small>
            </div>
          </div>

          <div className="overview-grid">
            <section className="overview-card">
              <div className="overview-card-head">
                <h3>优先待补充官方渠道（{filteredMissingSchools.length}）</h3>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={exportMissingCsv}
                  disabled={filteredMissingSchools.length === 0}
                >
                  导出待补 CSV
                </button>
              </div>
              <div className="pill-filter-row" style={{ marginBottom: "8px" }}>
                {(
                  [
                    ["all", "全部缺项"],
                    ["no_portal", "缺报名系统"],
                    ["no_wechat", "缺公众号"],
                    ["both_missing", "全缺"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={`pill-btn ${missingFilter === k ? "active" : ""}`}
                    onClick={() => setMissingFilter(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="toolbar-search"
                style={{ marginBottom: "10px", width: "100%" }}
                placeholder="搜学校编号、名称或省份"
                value={missingQuery}
                onChange={(e) => setMissingQuery(e.target.value)}
              />
              <ul className="overview-list">
                {filteredMissingSchools.slice(0, 15).map((s) => (
                  <li key={s.id} className="overview-row">
                    <div>
                      <strong>
                        {s.id} {s.schoolName}
                      </strong>
                      <span className="subtle-meta">
                        {s.province} · {s.moe985 ? "985" : s.moe211 ? "211" : s.doubleFirstClass ? "双一流" : "推免高校"}
                        {" · "}
                        {!s.hasPortal && !s.hasWechat
                          ? "缺系统/公众号"
                          : !s.hasPortal
                            ? "缺报名系统"
                            : "缺公众号"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => {
                        setNewChInstId(s.id);
                        setTab("channels");
                      }}
                    >
                      去补充 →
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="overview-card">
              <div className="overview-card-head">
                <h3>最近审计日志（不可覆盖）</h3>
                <span className="subtle-meta">最近 {overview.auditLogs.length} 条</span>
              </div>
              {overview.auditLogs.length === 0 ? (
                <p className="subtle-meta">暂无审计记录，审核纠错或维护渠道后会自动写入。</p>
              ) : (
                <ul className="overview-list">
                  {overview.auditLogs.slice(0, 12).map((log) => (
                    <li key={log.id} className="overview-row">
                      <div>
                        <strong>
                          {log.action} · {log.entityType}/{log.entityId.slice(0, 10)}
                        </strong>
                        <span className="subtle-meta">
                          {formatAdminTimestamp(log.createdAt)}
                          {log.reason ? ` · ${log.reason}` : ""}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 模块 2：纠错审核 */}
      {tab === "feedback" && (
        <div className="admin-section-stack">
          <div className="pill-filter-row" role="tablist" aria-label="纠错状态筛选">
            {(["pending", "needs_verify", "approved", "rejected", "all"] as const).map((st) => (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={fbStatus === st}
                className={`pill-btn ${fbStatus === st ? "active" : ""}`}
                onClick={() => setFbStatus(st)}
              >
                {st === "all" ? "全部" : STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          {fbLoading ? (
            <p className="subtle-meta">加载纠错队列中…</p>
          ) : feedbackRows.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">✓</div>
              <h3>当前筛选下暂无纠错记录</h3>
            </div>
          ) : (
            <div className="app-cards-list">
              {feedbackRows.map((row) => {
                const draft = getDraft(row);
                const isPending = row.status === "pending";
                const isReviewable = isPending || row.status === "needs_verify";
                return (
                  <article key={row.id} className="app-card">
                    <div className="app-card-head">
                      <div>
                        <div className="detail-tags">
                          <span className="tag">{row.institutionId}</span>
                          <span className="tag tag-accent">
                            {KIND_LABELS[row.kind] ?? row.kind}
                          </span>
                          <span
                            className={`tag ${isReviewable ? "tag-status-warn" : row.status === "approved" ? "tag-status-open" : ""}`}
                          >
                            {STATUS_LABELS[row.status] ?? row.status}
                          </span>
                          <span className="subtle-meta">
                            提交于 {formatAdminTimestamp(row.createdAt)}
                          </span>
                        </div>
                        <h3>
                          <Link href={`/schools/${row.institutionId}`}>
                            {row.schoolName}
                          </Link>
                          {row.unitName ? ` · ${row.unitName}` : ""}
                        </h3>
                      </div>
                    </div>

                    {/* 修改前后差异对比 */}
                    <div className="admin-diff-grid">
                      <div className="admin-diff-box">
                        <strong>修改前（当前正式数据）</strong>
                        <p className="subtle-meta">
                          研招主站：
                          {row.currentSnapshot.officialPortalUrl ? (
                            <a
                              href={row.currentSnapshot.officialPortalUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="subtle-link"
                            >
                              {row.currentSnapshot.officialPortalUrl} ↗
                            </a>
                          ) : (
                            "无"
                          )}
                        </p>
                        {row.currentSnapshot.channels.length === 0 ? (
                          <p className="subtle-meta">当前尚无已收录的报名系统或公众号。</p>
                        ) : (
                          <ul className="admin-mini-list">
                            {row.currentSnapshot.channels.map((c) => (
                              <li key={c.id}>
                                [{CHANNEL_KIND_LABELS[c.channelKind] ?? c.channelKind}]{" "}
                                {c.label}：{c.value}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="admin-diff-box admin-diff-proposed">
                        <strong>用户提交建议</strong>
                        {row.suggestedUrl && (
                          <p>
                            建议链接：{" "}
                            <a
                              href={row.suggestedUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="subtle-link"
                            >
                              {row.suggestedUrl} ↗
                            </a>
                          </p>
                        )}
                        {row.wechatName && <p>建议公众号：{row.wechatName}</p>}
                        <p className="subtle-meta">
                          补充说明：{row.note || "（无额外说明）"}
                        </p>
                      </div>
                    </div>

                    {isReviewable && (
                      <div className="tracker-panel">
                        <div className="tracker-grid">
                          <label className="field-block">
                            <span>修订后链接（修改后通过时生效）</span>
                            <input
                              type="url"
                              value={draft.url}
                              placeholder="https://..."
                              onChange={(e) => setDraft(row, { url: e.target.value })}
                            />
                          </label>
                          <label className="field-block">
                            <span>修订后公众号名（公众号类生效）</span>
                            <input
                              type="text"
                              value={draft.wechat}
                              placeholder="例如：XX大学研究生招生"
                              onChange={(e) => setDraft(row, { wechat: e.target.value })}
                            />
                          </label>
                          <label className="field-block">
                            <span>渠道展示名称（可选）</span>
                            <input
                              type="text"
                              value={draft.label}
                              placeholder="留空则按类型自动命名"
                              onChange={(e) => setDraft(row, { label: e.target.value })}
                            />
                          </label>
                        </div>
                        <label className="field-block">
                          <span>审核备注 / 审计理由</span>
                          <input
                            type="text"
                            value={draft.reason}
                            placeholder="例如：已核实官网有效 / 链接非官方域名已驳回"
                            onChange={(e) => setDraft(row, { reason: e.target.value })}
                          />
                        </label>
                        <div className="feedback-actions">
                          <button
                            type="button"
                            className="primary-button"
                            disabled={busyFbId === row.id}
                            onClick={() => void handleReviewFeedback(row, "approve")}
                          >
                            直接通过并发布
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={busyFbId === row.id}
                            onClick={() =>
                              void handleReviewFeedback(row, "approve_edited")
                            }
                          >
                            修改后通过
                          </button>
                          {isPending && (
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={busyFbId === row.id}
                              onClick={() =>
                                void handleReviewFeedback(row, "needs_verify")
                              }
                            >
                              标记待核验
                            </button>
                          )}
                          <button
                            type="button"
                            className="danger-btn outline"
                            disabled={busyFbId === row.id}
                            onClick={() => void handleReviewFeedback(row, "reject")}
                          >
                            驳回
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 模块 3：渠道维护 */}
      {tab === "channels" && (
        <div className="admin-section-stack">
          <form className="overview-card" onSubmit={handleSaveChannel}>
            <h3>手动新增 / 更新官方渠道（报名系统 / 公众号 / 推免专栏）</h3>
            <div className="tracker-grid tracker-grid-5">
              <label className="field-block">
                <span>三位院校编号 *</span>
                <input
                  type="text"
                  required
                  pattern="\d{3}"
                  placeholder="如 001 / 062"
                  value={newChInstId}
                  onChange={(e) => setNewChInstId(e.target.value)}
                />
              </label>
              <label className="field-block">
                <span>渠道类型 *</span>
                <select
                  value={newChKind}
                  onChange={(e) =>
                    setNewChKind(
                      e.target.value as
                        | "portal_system"
                        | "wechat_mp"
                        | "tuimian_column",
                    )
                  }
                >
                  <option value="portal_system">预报名系统</option>
                  <option value="wechat_mp">官方公众号</option>
                  <option value="tuimian_column">推免专栏</option>
                </select>
              </label>
              <label className="field-block">
                <span>展示名称 *</span>
                <input
                  type="text"
                  required
                  placeholder="如：北大研招预推免系统"
                  value={newChLabel}
                  onChange={(e) => setNewChLabel(e.target.value)}
                />
              </label>
              <label className="field-block">
                <span>{newChKind === "wechat_mp" ? "公众号名称 *" : "官方链接 *"}</span>
                <input
                  type={newChKind === "wechat_mp" ? "text" : "url"}
                  required
                  placeholder={newChKind === "wechat_mp" ? "公众号全称" : "https://..."}
                  value={newChValue}
                  onChange={(e) => setNewChValue(e.target.value)}
                />
              </label>
              <label className="field-block">
                <span>核验说明（可选）</span>
                <input
                  type="text"
                  placeholder="如：2026-12 官网实测有效"
                  value={newChNote}
                  onChange={(e) => setNewChNote(e.target.value)}
                />
              </label>
            </div>
            <div className="feedback-actions">
              <button type="submit" className="primary-button" disabled={chSaving}>
                {chSaving ? "保存中…" : "写入官方渠道并刷新缓存"}
              </button>
            </div>
          </form>

          <div className="toolbar-card">
            <div className="saved-actions-row">
              <input
                type="search"
                className="toolbar-search"
                placeholder="按学校编号、校名、渠道名或网址搜索"
                value={channelQuery}
                onChange={(e) => setChannelQuery(e.target.value)}
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => void fetchChannels(channelQuery)}
              >
                搜索渠道
              </button>
            </div>
          </div>

          {chLoading ? (
            <p className="subtle-meta">加载渠道中…</p>
          ) : (
            <div className="workbench-table-scroll">
              <table className="workbench-table">
                <thead>
                  <tr>
                    <th>院校</th>
                    <th>类型</th>
                    <th>名称</th>
                    <th>链接 / 公众号</th>
                    <th>核验备注</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {channels.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.institutionId}</strong> {c.schoolName}
                      </td>
                      <td>
                        <span className="tag">
                          {CHANNEL_KIND_LABELS[c.channelKind] ?? c.channelKind}
                        </span>
                      </td>
                      <td>{c.label}</td>
                      <td>
                        {c.channelKind === "wechat_mp" ? (
                          <code>{c.value}</code>
                        ) : (
                          <a
                            href={c.value}
                            target="_blank"
                            rel="noreferrer"
                            className="subtle-link"
                          >
                            {c.value} ↗
                          </a>
                        )}
                      </td>
                      <td className="subtle-meta">{c.sourceNote ?? "—"}</td>
                      <td>
                        <button
                          type="button"
                          className="danger-link"
                          onClick={() => void handleDeleteChannel(c.id)}
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 模块 4：监测管理 */}
      {tab === "monitor" && overview && (
        <div className="admin-section-stack">
          <div className="overview-banner">
            <div>
              <h2>官网公开公告巡检状态</h2>
              <p className="subtle-meta">
                累计捕获 <strong>{overview.feedWatch.totalUpdates}</strong> 条真实公告标题，覆盖{" "}
                <strong>{overview.feedWatch.monitoredSchools}</strong> 所高校。最近新公告发现时间：
                <strong>
                  {overview.feedWatch.latestSeenAt
                    ? `${overview.feedWatch.latestSeenAt.slice(0, 19).replace("T", " ")} UTC`
                    : "暂无"}
                </strong>
                。由 GitHub Actions <code>feed-watch.yml</code> 定时巡检，遇 WAF/403 站点直接跳过不绕过。
              </p>
            </div>
          </div>

          <div className="workbench-table-scroll">
            <table className="workbench-table">
              <thead>
                <tr>
                  <th>高校</th>
                  <th>最新公告标题</th>
                  <th>原文日期 / 发现时间</th>
                  <th>来源页</th>
                </tr>
              </thead>
              <tbody>
                {overview.feedWatch.recentUpdates.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.institutionId}</strong> {u.schoolName}
                    </td>
                    <td>
                      <a
                        href={u.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link"
                      >
                        {u.title} ↗
                      </a>
                    </td>
                    <td className="subtle-meta">
                      {u.publishedAtRaw ?? u.firstSeenAt.slice(0, 10)}
                    </td>
                    <td>
                      <a
                        href={u.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link"
                      >
                        来源列表 ↗
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AdminSidebarShell>
  );
}
