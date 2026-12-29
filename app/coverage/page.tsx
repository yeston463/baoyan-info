import type { Metadata } from "next";
import Link from "next/link";
import { buildStaticCoverageSummary } from "@/lib/coverage-summary";
import { CONFIGURED_MONITOR_SCHOOL_COUNT } from "@/lib/updates-query";

export const metadata: Metadata = {
  title: "数据说明与渠道覆盖｜保研信息网",
  description: "保研信息网收录范围、已核验报名系统与公众号覆盖率、数据来源与核验边界说明。",
};

function pct(part: number, total: number): string {
  if (total <= 0) return "0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

export default function CoveragePage() {
  const { summary, stats, coverageUpdatedAt } = buildStaticCoverageSummary();
  const total = summary.totalSchools;
  const directCount = stats?.institutionsWithDirectColleges ?? 0;
  const portalOnlyCount = stats?.institutionsSearchIndexOnly ?? 0;
  const milestone60Pct = Math.min(100, Math.round((summary.schoolsWithChannel / 60) * 100));
  const milestone150Pct = Math.min(100, Math.round((summary.schoolsWithChannel / 150) * 100));

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <h1>数据说明与收录覆盖</h1>
          <p className="section-lead">
            所有数字均按独立学校去重计算，来自当前仓内静态快照与已核验渠道；未收录不代表高校未发布，双一流标签按真实名单标注，不从 211 推断。
          </p>
        </div>
        <div className="school-detail-actions">
          <Link href="/" className="primary-button">
            返回院校导航 →
          </Link>
          <Link href="/?tier=schoolPortalOnly" className="secondary-button">
            待补直链清单 ({portalOnlyCount})
          </Link>
        </div>
      </div>

      {/* 分项去重统计（明确分母与来源） */}
      <div className="coverage-kpi-grid" aria-label="官方渠道分项覆盖">
        <div className="kpi-card">
          <span>至少一条已核验渠道</span>
          <strong>
            {summary.schoolsWithChannel} / {total}
          </strong>
          <small>覆盖率 {pct(summary.schoolsWithChannel, total)}（独立学校去重）</small>
        </div>
        <div className="kpi-card">
          <span>已收录报名系统</span>
          <strong>
            {summary.schoolsWithPortal} / {total}
          </strong>
          <small>覆盖率 {pct(summary.schoolsWithPortal, total)}</small>
        </div>
        <div className="kpi-card">
          <span>已收录官方公众号</span>
          <strong>
            {summary.schoolsWithWechat} / {total}
          </strong>
          <small>覆盖率 {pct(summary.schoolsWithWechat, total)}</small>
        </div>
        <div className="kpi-card">
          <span>学院官网直链覆盖</span>
          <strong>
            {directCount} / {total}
          </strong>
          <small>待补直链（仅校级入口）{portalOnlyCount} 所</small>
        </div>
      </div>

      <section className="overview-card" style={{ marginBottom: "16px" }}>
        <div className="overview-card-head">
          <h2>官方渠道建设里程碑</h2>
          <span className="subtle-meta">
            快照更新：{(summary.updatedAt ?? coverageUpdatedAt ?? "未知").slice(0, 10)} · 来源：已核验公开官方页面
          </span>
        </div>
        <p className="subtle-meta" style={{ margin: 0 }}>
          第一阶段目标 <strong>60 所</strong> 已核验渠道（当前 <strong>{summary.schoolsWithChannel} 所</strong>，进度 {milestone60Pct}%）；第二阶段目标 <strong>150 所</strong>（当前进度 {milestone150Pct}%）。
          覆盖分层：院校收录 <strong>{total}</strong> 所 ≠ 配置自动公告监测 <strong>{CONFIGURED_MONITOR_SCHOOL_COUNT}</strong> 所 ≠ 已核验报名系统/公众号 <strong>{summary.schoolsWithChannel}</strong> 所。仅按真实核验来源累计，不做虚填。
        </p>
        <div className="kanban-progress-bar" aria-hidden="true">
          <div className="kanban-progress-fill" style={{ width: `${milestone150Pct}%` }} />
        </div>
      </section>

      <section className="overview-card" style={{ marginBottom: "16px" }}>
        <h2>优先待补充官方渠道（{summary.pendingTopSchools.length} 所）</h2>
        <div className="pending-channels-grid">
          {summary.pendingTopSchools.map((s) => (
            <div key={s.id} className="pending-channel-item">
              <div>
                <Link href={`/schools/${s.id}`} className="update-school-link">
                  <strong>
                    {s.id} {s.schoolName}
                  </strong>
                </Link>
                <span className="subtle-meta">
                  {" "}
                  · {s.province} {s.moe985 ? "985" : s.moe211 ? "211" : s.doubleFirstClass ? "双一流" : "推免"}
                </span>
              </div>
              <Link href={`/schools/${s.id}`} className="subtle-link">
                去补充 →
              </Link>
            </div>
          ))}
        </div>
      </section>

      <details className="updates-meta-disclosure">
        <summary>收录原则与访问限制技术说明</summary>
        <div className="updates-disclosure-body">
          <p className="subtle-meta">
            1. 基线范围：{stats?.total211 ?? 112} 所 211（含 {stats?.total985 ?? 39} 所 985）+ 非 211 推免高校、2025 新增备案 {stats?.totalAdded2025 ?? 67} 所及国科大与中科院院属研究所，共 {total} 所院校与科研院所、{(stats?.totalCandidateColleges ?? 0).toLocaleString("zh-CN")} 个学院或研究所、{stats?.totalTuimianColumns ?? 0} 条推免专栏。
          </p>
          <p className="subtle-meta">
            2. 访问限制：部分高校官网启用防火墙或校内访问限制（HTTP 403/412、TLS 校验受限等），本站绝不绕过限制。遇打不开时建议使用校园网、官方公众号或从学校主页站内搜索进入。
          </p>
          <p className="subtle-meta">
            3. 时间说明：官网公告发布日期、本站首次发现时间、最近检查时间与学生个人填写的截止日期相互独立；本站不自动猜测截止时间、招生人数或录取概率。
          </p>
        </div>
      </details>
    </section>
  );
}
