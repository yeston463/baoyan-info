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
          <form className="settings-card admin-source-form" onSubmit={addSource}>
            <h2>登记候选官方来源（默认禁用）</h2>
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
