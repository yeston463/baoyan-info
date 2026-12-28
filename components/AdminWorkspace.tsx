"use client";

import Link from "next/link";
import { useState } from "react";
import { BASELINE_STATS, institutions } from "@/lib/institutions";
import { useUserStore } from "@/lib/user-store";

type AdminTab = "queue" | "sources" | "reports" | "audit";

type DemoReviewItem = {
  id: string;
  priority: "P0 紧急" | "P1 常规";
  reasonCode: string;
  reasonLabel: string;
  school: string;
  unit: string;
  title: string;
  affectedBatches: number;
  currentText: string;
  candidateText: string;
  evidenceUrl: string;
  noticeId?: string;
  status: "pending" | "resolved_approve" | "resolved_merge" | "resolved_reject";
};

type DemoSourceRow = {
  id: string;
  institutionId: string;
  school: string;
  unit: string;
  url: string;
  kind: "html_list" | "pdf_attachment" | "js_rendered" | "manual";
  enabled: boolean;
  lastCheck: string;
  note: string;
};

type DemoAuditEntry = {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string;
  reason: string;
};

const INITIAL_QUEUE: DemoReviewItem[] = [
  {
    id: "rev-qh-conflict",
    priority: "P0 紧急",
    reasonCode: "deadline_conflict",
    reasonLabel: "日期冲突",
    school: "清河大学",
    unit: "软件学院",
    title: "软件学院接收推荐免试研究生办法",
    affectedBatches: 1,
    currentText: "当前状态：时间待核实（已暂停临期提醒）",
    candidateText: "校级汇总页写“9月15日”，院系 PDF 附件写“9月18日”，两处归属未唯一确认。",
    evidenceUrl: "https://example.edu.cn/admission/qinghe-software-formal",
    noticeId: "qinghe-software-formal-2027",
    status: "pending",
  },
  {
    id: "rev-by-reuse-url",
    priority: "P1 常规",
    reasonCode: "url_reused_across_years",
    reasonLabel: "跨年复用 URL",
    school: "北原大学",
    unit: "人工智能研究院",
    title: "人工智能研究院预推免报名通知",
    affectedBatches: 1,
    currentText: "往年记录：2027 入学年度（保留历史版本，禁止直接覆盖）",
    candidateText: "同一网址正文出现“面向 2028 届本科生”，请核实后新建独立年度机会。",
    evidenceUrl: "https://example.edu.cn/admission/beiyuan-ai-pre-bj",
    noticeId: "beiyuan-ai-pre-2027",
    status: "pending",
  },
  {
    id: "rev-yx-shadow",
    priority: "P1 常规",
    reasonCode: "shadow_mode_candidate",
    reasonLabel: "shadow mode 候选",
    school: "云岫大学",
    unit: "计算机学院",
    title: "第二批人工智能专项夏令营补充说明（回放样例）",
    affectedBatches: 1,
    currentText: "现行截止：2027-06-11 17:00（版本 v3）",
    candidateText: "模拟回放提取出“纸质材料须于 6 月 14 日前寄达”，不影响网上报名截止。",
    evidenceUrl: "https://example.edu.cn/admission/yunxiu-cs-summer-extend",
    noticeId: "yunxiu-cs-summer-2027",
    status: "pending",
  },
];

const INITIAL_SOURCES: DemoSourceRow[] = [
  {
    id: "src-demo-01",
    institutionId: "003",
    school: "清华大学",
    unit: "研究生院（模板观察样例）",
    url: "https://yz.tsinghua.edu.cn/zsxx/sszs/tjms.htm",
    kind: "html_list",
    enabled: false,
    lastCheck: "未启用自动检查",
    note: "仅登记为覆盖观察样例，待完成回放与双次成功验证后启用。",
  },
  {
    id: "src-demo-02",
    institutionId: "023",
    school: "华北电力大学",
    unit: "保定校区研究生院（模板观察样例）",
    url: "https://gs.ncepu.edu.cn/zsxx/tjms/index.htm",
    kind: "html_list",
    enabled: false,
    lastCheck: "未启用自动检查",
    note: "须与北京校部入口分别验收。",
  },
];

type LiveReviewTask = {
  id: string;
  taskKind: string;
  opportunityId: string | null;
  reasonCode: string;
  priority: number;
  status: string;
  titleRaw?: string | null;
  sourceUrl?: string | null;
  publishedAtRaw?: string | null;
  schoolName?: string | null;
  institutionId?: string | null;
  campusName?: string | null;
  unitName?: string | null;
  dateCandidates?: Array<{ purpose?: string; raw_text?: string }>;
};

type LiveSourceRow = {
  id: string;
  institutionId: string;
  schoolName: string;
  campusName: string;
  unitName: string;
  unitType: string;
  url: string;
  sourceKind: string;
  scopeNote: string | null;
  checkPolicy: string;
  enabled: boolean;
};

type LiveSourcePage = {
  data: LiveSourceRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  enabledCount: number;
};

const STATUS_LABEL: Record<DemoReviewItem["status"], string> = {
  pending: "待复核",
  resolved_approve: "已批准记录",
  resolved_merge: "已合并出处",
  resolved_reject: "已驳回",
};

export function AdminWorkspace() {
  const { bugReports, notify } = useUserStore();
  const [tab, setTab] = useState<AdminTab>("queue");
  const [queue, setQueue] = useState<DemoReviewItem[]>(INITIAL_QUEUE);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [sources, setSources] = useState<DemoSourceRow[]>(INITIAL_SOURCES);
  const [audit, setAudit] = useState<DemoAuditEntry[]>([
    {
      id: "aud-init",
      at: "2027-06-07 09:50",
      actor: "system:crawler_pipeline",
      action: "crawler.queue_review",
      target: "rev-qh-conflict",
      reason: "检测到校级与院系附件截止时间不一致，自动暂停临期提醒并入队。",
    },
  ]);

  const [newInstId, setNewInstId] = useState("075");
  const [newUnit, setNewUnit] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newKind, setNewKind] = useState<DemoSourceRow["kind"]>("html_list");
  const [sourceError, setSourceError] = useState<string | null>(null);

  const [operatorToken, setOperatorToken] = useState("");
  const [liveQuery, setLiveQuery] = useState("");
  const [liveEnabled, setLiveEnabled] = useState<"all" | "false" | "true">("all");
  const [livePage, setLivePage] = useState<LiveSourcePage | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveTasks, setLiveTasks] = useState<LiveReviewTask[] | null>(null);
  const [liveTasksLoading, setLiveTasksLoading] = useState(false);
  const [liveTasksError, setLiveTasksError] = useState<string | null>(null);

  const loadLiveReviewTasks = async () => {
    const token = operatorToken.trim();
    if (!token) {
      setLiveTasksError("请先填写后端 operator / admin 访问令牌（仅保存在页面内存中）。");
      return;
    }
    setLiveTasksLoading(true);
    setLiveTasksError(null);
    try {
      const res = await fetch("/api/admin/review-tasks", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = (await res.json()) as {
        data?: LiveReviewTask[];
        error?: { message?: string };
        message?: string;
      };
      if (!res.ok) {
        if (res.status === 401) throw new Error("令牌无效或已过期（401）。");
        if (res.status === 403) throw new Error("权限不足：仅 operator / admin 可访问审核队列（403）。");
        throw new Error(body.error?.message || body.message || `请求失败（${res.status}）。`);
      }
      setLiveTasks(body.data ?? []);
    } catch (err: unknown) {
      setLiveTasks(null);
      setLiveTasksError(err instanceof Error ? err.message : "读取真实审核队列失败。");
    } finally {
      setLiveTasksLoading(false);
    }
  };

  const loadLiveSources = async (page = 1) => {
    const token = operatorToken.trim();
    if (!token) {
      setLiveError("请先填写后端 operator / admin 访问令牌（仅保存在当前页面内存中，不写入 localStorage）。");
      return;
    }
    setLiveLoading(true);
    setLiveError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "20",
      enabled: liveEnabled,
    });
    if (liveQuery.trim()) params.set("q", liveQuery.trim());
    try {
      const res = await fetch(`/api/admin/sources?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = (await res.json()) as LiveSourcePage & {
        error?: { message?: string };
        message?: string;
      };
      if (!res.ok) {
        if (res.status === 401) throw new Error("令牌无效或已过期（401）。");
        if (res.status === 403) throw new Error("权限不足：仅 operator / admin 可访问来源管理接口（403）。");
        throw new Error(body.error?.message || body.message || `请求失败（${res.status}）。`);
      }
      setLivePage(body);
    } catch (err: unknown) {
      setLivePage(null);
      setLiveError(err instanceof Error ? err.message : "读取实时来源台账失败。");
    } finally {
      setLiveLoading(false);
    }
  };

  const pendingCount = queue.filter((q) => q.status === "pending").length;

  const resolveItem = (
    item: DemoReviewItem,
    decision: "approve" | "merge" | "reject",
  ) => {
    const reason = (reasons[item.id] ?? "").trim();
    if (!reason) {
      notify("请先填写复核理由（依据原文位置或核实结论）");
      return;
    }
    const nextStatus: DemoReviewItem["status"] =
      decision === "approve"
        ? "resolved_approve"
        : decision === "merge"
          ? "resolved_merge"
          : "resolved_reject";
    setQueue((prev) =>
      prev.map((row) => (row.id === item.id ? { ...row, status: nextStatus } : row)),
    );
    setAudit((prev) => [
      {
        id: `aud-${Date.now()}`,
        at: "2027-06-07 10:05",
        actor: "operator:demo",
        action: `review.${decision}`,
        target: item.id,
        reason,
      },
      ...prev,
    ]);
    notify(`已记录操作：${STATUS_LABEL[nextStatus]}`);
  };

  const addSource = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedUrl = newUrl.trim();
    if (!newUnit.trim()) {
      setSourceError("请填写对应的校区或招生院系名称。");
      return;
    }
    if (!/^https?:\/\/[^\s]+$/.test(trimmedUrl)) {
      setSourceError("请填写合法的 http/https 官方栏目地址。");
      return;
    }
    if (sources.some((s) => s.url.replace(/\/+$/, "") === trimmedUrl.replace(/\/+$/, ""))) {
      setSourceError("该 URL 已在来源台账中。");
      return;
    }
    const inst = institutions.find((i) => i.id === newInstId);
    const id = `src-${Date.now()}`;
    setSources((prev) => [
      {
        id,
        institutionId: newInstId,
        school: inst?.canonicalName ?? newInstId,
        unit: newUnit.trim(),
        url: trimmedUrl,
        kind: newKind,
        enabled: false,
        lastCheck: "未启用自动检查",
        note: "新登记来源默认禁用，核验回放通过后方可启用。",
      },
      ...prev,
    ]);
    setAudit((prev) => [
      {
        id: `aud-${Date.now()}`,
        at: "2027-06-07 10:06",
        actor: "operator:demo",
        action: "source.create",
        target: id,
        reason: `登记 ${inst?.canonicalName ?? newInstId} · ${newUnit.trim()}（enabled=false）`,
      },
      ...prev,
    ]);
    setNewUnit("");
    setNewUrl("");
    setSourceError(null);
    notify("来源已登记（默认禁用自动采集）");
  };

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">运营工作台 · 本地演示视图</p>
          <h1>复核队列与来源台账</h1>
          <p className="section-lead">
            仅供内容运营与管理员核验官方依据。本工作台不展示、不查询任何学生的私人备注、成绩或申请结果；生产环境中普通学生访问后端接口返回 403。
          </p>
        </div>
        <Link href="/coverage" className="secondary-button">
          查看公开覆盖页
        </Link>
      </div>

      <div className="coverage-kpi-grid">
        <div className="kpi-card">
          <span>待复核任务</span>
          <strong className={pendingCount > 0 ? "kpi-pending" : undefined}>{pendingCount}</strong>
          <small>优先处理冲突、撤销与 PII</small>
        </div>
        <div className="kpi-card">
          <span>基线高校数</span>
          <strong>{BASELINE_STATS.total211}</strong>
          <small>含 {BASELINE_STATS.total985} 所 985</small>
        </div>
        <div className="kpi-card">
          <span>台账观察样例</span>
          <strong>{sources.length}</strong>
          <small>已启用自动采集：0（待核验）</small>
        </div>
        <div className="kpi-card">
          <span>待核实学生报错</span>
          <strong>{bugReports.length}</strong>
          <small>来自详情页本地报错</small>
        </div>
      </div>

      <div className="tabs me-tabs" role="tablist" aria-label="运营工作区">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "queue"}
          className={tab === "queue" ? "active" : undefined}
          onClick={() => setTab("queue")}
        >
          审核队列 <span>{pendingCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "sources"}
          className={tab === "sources" ? "active" : undefined}
          onClick={() => setTab("sources")}
        >
          来源台账 <span>{sources.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "reports"}
          className={tab === "reports" ? "active" : undefined}
          onClick={() => setTab("reports")}
        >
          学生报错 <span>{bugReports.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          className={tab === "audit" ? "active" : undefined}
          onClick={() => setTab("audit")}
        >
          审计日志 <span>{audit.length}</span>
        </button>
      </div>

      {tab === "queue" && (
        <div className="app-cards-list">
          <div className="settings-card admin-live-sources">
            <div className="admin-live-head">
              <div>
                <h2>真实官网 Shadow Mode 审核队列（PostgreSQL 16）</h2>
                <p className="section-note">
                  连接受 RBAC 保护的 <code>/api/v1/admin/review-tasks</code> 查看试跑抓取的真实候选通知与日期证据。
                </p>
              </div>
              {liveTasks && (
                <span className="tag tag-status-open">共 {liveTasks.length} 条真实任务</span>
              )}
            </div>
            <div className="app-controls-grid">
              <label className="field-block">
                <span>Operator 访问令牌</span>
                <input
                  type="password"
                  placeholder="粘贴后端签发的 Bearer Token"
                  value={operatorToken}
                  onChange={(e) => setOperatorToken(e.target.value)}
                />
              </label>
            </div>
            <div className="settings-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => void loadLiveReviewTasks()}
                disabled={liveTasksLoading}
              >
                {liveTasksLoading ? "读取中…" : "加载真实审核队列"}
              </button>
            </div>
            {liveTasksError && (
              <p className="field-error" role="alert">
                {liveTasksError}
              </p>
            )}
            {liveTasks && liveTasks.length > 0 && (
              <div className="app-cards-list admin-source-list">
                {liveTasks.map((task) => (
                  <article key={task.id} className="saved-row">
                    <div>
                      <div className="detail-tags">
                        <span className="tag tag-status-warn">P{task.priority}</span>
                        <span className="tag">{task.reasonCode}</span>
                        <span className="tag">{task.status}</span>
                      </div>
                      <h3>
                        {task.schoolName ? `${task.institutionId ?? ""} ${task.schoolName} · ` : ""}
                        {task.titleRaw || task.id}
                      </h3>
                      {task.sourceUrl && (
                        <p className="notice-location college-link">
                          <span>{task.sourceUrl}</span>
                        </p>
                      )}
                      {task.dateCandidates && task.dateCandidates.length > 0 && (
                        <p className="section-note compact-note">
                          日期线索：
                          {task.dateCandidates
                            .slice(0, 3)
                            .map((d) => `${d.purpose ?? "时间"}：${d.raw_text ?? ""}`)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                    {task.sourceUrl && (
                      <a
                        href={task.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link"
                      >
                        原文 ↗
                      </a>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          {queue.map((item) => (
            <article key={item.id} className="app-card">
              <div className="app-card-head">
                <div>
                  <div className="detail-tags">
                    <span className={`tag ${item.priority.startsWith("P0") ? "tag-status-warn" : ""}`}>
                      {item.priority}
                    </span>
                    <span className="tag">{item.reasonLabel}</span>
                    <span className="tag">影响 {item.affectedBatches} 个批次</span>
                    <span className={`tag ${item.status === "pending" ? "tag-status-upcoming" : "tag-status-open"}`}>
                      {STATUS_LABEL[item.status]}
                    </span>
                  </div>
                  <h3>
                    {item.school} · {item.unit} — {item.title}
                  </h3>
                </div>
                <div className="app-head-actions">
                  {item.noticeId && (
                    <Link href={`/notices/${item.noticeId}`} className="subtle-link">
                      查看通知 →
                    </Link>
                  )}
                  <a href={item.evidenceUrl} target="_blank" rel="noreferrer" className="subtle-link">
                    原文 ↗
                  </a>
                </div>
              </div>

              <div className="admin-compare-grid">
                <div className="compare-box">
                  <span>当前线上版本</span>
                  <p>{item.currentText}</p>
                </div>
                <div className="compare-box candidate">
                  <span>候选提取 / 证据片段</span>
                  <p>{item.candidateText}</p>
                </div>
              </div>

              {item.status === "pending" && (
                <div className="admin-decision-bar">
                  <input
                    type="text"
                    className="toolbar-search admin-reason-input"
                    placeholder="填写核实理由（必填，例如：已对照学院官网 PDF 附件第 2 页）"
                    value={reasons[item.id] ?? ""}
                    onChange={(event) =>
                      setReasons((prev) => ({ ...prev, [item.id]: event.target.value }))
                    }
                    aria-label={`填写 ${item.id} 的复核理由`}
                  />
                  <div className="action-pair compact">
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => resolveItem(item, "approve")}
                    >
                      批准记录
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => resolveItem(item, "merge")}
                    >
                      合并出处
                    </button>
                    <button
                      type="button"
                      className="danger-btn outline"
                      onClick={() => resolveItem(item, "reject")}
                    >
                      驳回
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {tab === "sources" && (
        <div className="tab-panel">
          <div className="settings-card admin-live-sources">
            <div className="admin-live-head">
              <div>
                <h2>连接实时来源台账（PostgreSQL 16 分页检索）</h2>
                <p className="section-note">
                  通过严格 RBAC 保护的 <code>/api/v1/admin/sources</code> 查询全部已入库候选来源（无需登录即可浏览公开版{" "}
                  <Link href="/coverage" className="subtle-link">
                    /coverage 院校与院系清册 →
                  </Link>
                  ）。
                </p>
              </div>
              {livePage && (
                <span className="tag tag-status-open">
                  已加载 {livePage.total.toLocaleString("zh-CN")} 条 · 启用 {livePage.enabledCount}
                </span>
              )}
            </div>

            <div className="app-controls-grid">
              <label className="field-block">
                <span>Operator 访问令牌</span>
                <input
                  type="password"
                  placeholder="粘贴后端签发的 Bearer Token"
                  value={operatorToken}
                  onChange={(e) => setOperatorToken(e.target.value)}
                />
              </label>
              <label className="field-block">
                <span>关键词（学校 / 学院 / URL）</span>
                <input
                  type="search"
                  placeholder="例如：清华、计算机、tjms"
                  value={liveQuery}
                  onChange={(e) => setLiveQuery(e.target.value)}
                />
              </label>
              <label className="field-block">
                <span>启用状态</span>
                <select
                  value={liveEnabled}
                  onChange={(e) =>
                    setLiveEnabled(e.target.value as "all" | "false" | "true")
                  }
                >
                  <option value="all">全部状态</option>
                  <option value="false">已禁用 · 待核验</option>
                  <option value="true">已启用</option>
                </select>
              </label>
            </div>

            <div className="settings-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => void loadLiveSources(1)}
                disabled={liveLoading}
              >
                {liveLoading ? "查询中…" : "查询实时台账"}
              </button>
            </div>

            {liveError && (
              <p className="field-error" role="alert">
                {liveError}
              </p>
            )}

            {livePage && (
              <>
                <div className="app-cards-list admin-source-list">
                  {livePage.data.map((src) => (
                    <article key={src.id} className="saved-row">
                      <div>
                        <div className="detail-tags">
                          <span className="tag">{src.institutionId}</span>
                          <span className="tag">{src.campusName}</span>
                          <span className="tag">{src.sourceKind}</span>
                          <span className={`tag ${src.enabled ? "tag-status-open" : "tag-status-warn"}`}>
                            {src.enabled ? "已启用" : "已禁用 · 待核验"}
                          </span>
                        </div>
                        <h3>
                          {src.schoolName} · {src.unitName}
                        </h3>
                        <p className="notice-location college-link">
                          <span>{src.url}</span>
                        </p>
                        {src.scopeNote && (
                          <p className="section-note compact-note">{src.scopeNote}</p>
                        )}
                      </div>
                      <a href={src.url} target="_blank" rel="noreferrer" className="subtle-link">
                        查看入口 ↗
                      </a>
                    </article>
                  ))}
                </div>

                <div className="pagination-bar">
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={liveLoading || livePage.page <= 1}
                    onClick={() => void loadLiveSources(livePage.page - 1)}
                  >
                    上一页
                  </button>
                  <span>
                    第 {livePage.page} / {livePage.totalPages} 页（共{" "}
                    {livePage.total.toLocaleString("zh-CN")} 条）
                  </span>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={liveLoading || livePage.page >= livePage.totalPages}
                    onClick={() => void loadLiveSources(livePage.page + 1)}
                  >
                    下一页
                  </button>
                </div>
              </>
            )}
          </div>

          <form className="settings-card admin-source-form" onSubmit={addSource}>
            <h2>登记候选官方来源（本地演示表单 · 默认禁用）</h2>
            <p className="section-note">
              新来源仅登记台账，需经脱敏回放和连续两次成功检查验收后方可启用采集。
            </p>
            <div className="app-controls-grid">
              <label className="field-block">
                <span>所属基线高校</span>
                <select value={newInstId} onChange={(e) => setNewInstId(e.target.value)}>
                  {institutions.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.id} {inst.canonicalName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-block">
                <span>校区与院系 / 栏目名</span>
                <input
                  type="text"
                  placeholder="例如：武汉校区 · 计算机学院招生信息"
                  value={newUnit}
                  onChange={(e) => {
                    setNewUnit(e.target.value);
                    setSourceError(null);
                  }}
                />
              </label>
              <label className="field-block">
                <span>适配器类型</span>
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as DemoSourceRow["kind"])}
                >
                  <option value="html_list">HTML 列表详情</option>
                  <option value="pdf_attachment">PDF 附件</option>
                  <option value="js_rendered">JS 渲染</option>
                  <option value="manual">人工跟踪</option>
                </select>
              </label>
            </div>
            <label className="field-block note-block">
              <span>官方栏目 URL</span>
              <input
                type="url"
                placeholder="https://example.edu.cn/zsxx/tjms"
                value={newUrl}
                onChange={(e) => {
                  setNewUrl(e.target.value);
                  setSourceError(null);
                }}
              />
            </label>
            {sourceError && (
              <p className="field-error" role="alert">
                {sourceError}
              </p>
            )}
            <div className="settings-actions">
              <button type="submit" className="primary-button">
                登记来源（保持禁用）
              </button>
            </div>
          </form>

          <div className="app-cards-list admin-source-list">
            {sources.map((src) => (
              <article key={src.id} className="saved-row">
                <div>
                  <div className="detail-tags">
                    <span className="tag">{src.institutionId}</span>
                    <span className="tag">{src.kind}</span>
                    <span className="tag tag-status-warn">
                      {src.enabled ? "已启用" : "已禁用 · 待核验"}
                    </span>
                  </div>
                  <h3>
                    {src.school} · {src.unit}
                  </h3>
                  <p className="notice-location">
                    <span>{src.url}</span>
                    <span>{src.lastCheck}</span>
                  </p>
                  <p className="section-note compact-note">{src.note}</p>
                </div>
                <a href={src.url} target="_blank" rel="noreferrer" className="subtle-link">
                  查看入口 ↗
                </a>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === "reports" && (
        <div className="tab-panel">
          <p className="section-note">
            报错记录仅供定位官方原文问题，不能直接改写线上日期或状态。
          </p>
          {bugReports.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">—</div>
              <h3>暂无本地报错记录</h3>
              <p>可在任意通知详情页点击“发现时间或链接有误？报错”提交测试记录，提交后会同步显示在此处。</p>
            </div>
          ) : (
            <div className="app-cards-list">
              {bugReports.map((rpt) => (
                <article key={rpt.id} className="app-card">
                  <div className="detail-tags">
                    <span className="tag tag-status-warn">待核实</span>
                    <span className="tag">{rpt.reason}</span>
                    <span className="tag">{rpt.createdAt}</span>
                  </div>
                  <h3>
                    <Link href={`/notices/${rpt.noticeId}`} className="notice-title-link">
                      通知：{rpt.noticeId}
                    </Link>
                  </h3>
                  <p className="section-note compact-note">
                    {rpt.detail || "（无补充说明）"}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "audit" && (
        <ul className="message-list">
          {audit.map((entry) => (
            <li key={entry.id} className="message-card">
              <div className="message-top">
                <span className="tag">{entry.action}</span>
                <span>{entry.at}</span>
                <span>{entry.actor}</span>
                <span>目标：{entry.target}</span>
              </div>
              <p>{entry.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
