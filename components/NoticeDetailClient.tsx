"use client";

import Link from "next/link";
import { useState } from "react";
import {
  computeBatchOfficialStatus,
  DEMO_NOW,
  formatBeijingDateTime,
  formatDeadlineHint,
  formatDeadlineShort,
  statusVisualTone,
} from "@/lib/domain";
import type { Notice } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { NoticeActions } from "./NoticeActions";

const REPORT_REASONS = [
  "截止时间与官网不一致",
  "原文链接无法访问",
  "院系或校区归属错误",
  "疑似重复或已撤销",
  "其他问题",
];

export function NoticeDetailClient({
  notice,
  initialBatchId,
}: {
  notice: Notice;
  initialBatchId?: string;
}) {
  const { submitBugReport } = useUserStore();
  const [selectedBatchId, setSelectedBatchId] = useState(
    notice.batches.some((b) => b.id === initialBatchId)
      ? (initialBatchId as string)
      : notice.batches[0].id,
  );
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState("");

  const activeBatch = notice.batches.find((b) => b.id === selectedBatchId) ?? notice.batches[0];
  const status = computeBatchOfficialStatus(activeBatch, DEMO_NOW);
  const tone = statusVisualTone(status);
  const relevantChanges = notice.changeRecords.filter(
    (item) => !item.batchId || item.batchId === activeBatch.id,
  );

  const handleReportSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    submitBugReport(notice.id, activeBatch.id, reportReason, reportDetail.trim());
    setReportDetail("");
    setReportOpen(false);
  };

  return (
    <article className="detail-page">
      <div className="breadcrumb-row">
        <Link href="/" className="subtle-link">
          ← 返回通知检索
        </Link>
        <span className="breadcrumb-meta">
          演示数据 · 版本 v{notice.dataVersion} · 最后核对 {notice.verifiedAt}
        </span>
      </div>

      <header className="detail-page-header">
        <div className="detail-tags">
          <span className={`tag tag-status-${tone}`}>{status}</span>
          <span className="tag">{notice.phase}</span>
          <span className="tag">{notice.tier}</span>
          {notice.isReferenceOnly && <span className="tag">参考公告</span>}
        </div>
        <h1>{notice.title}</h1>
        <p className="detail-school-large">
          <strong>{notice.school}</strong> · {notice.campus} · {notice.unit} · {notice.province}
          {notice.city !== notice.province ? ` ${notice.city}` : ""}
        </p>
      </header>

      {notice.sourceWarning && (
        <div className="callout-warning">
          <strong>来源核实提示</strong>
          <p>{notice.sourceWarning}</p>
        </div>
      )}

      {relevantChanges.length > 0 && (
        <section className="callout-change" aria-label="重要变更提示">
          <strong>
            {relevantChanges[0].verified ? "已核实变更" : "待复核变更"} · {relevantChanges[0].kind}（
            {relevantChanges[0].changedAt}）
          </strong>
          <p>
            {relevantChanges[0].fieldLabel}：{relevantChanges[0].oldValue} →{" "}
            <b>{relevantChanges[0].newValue}</b>
          </p>
          <small>{relevantChanges[0].summary}</small>
        </section>
      )}

      <div className="detail-layout">
        <div className="detail-main-col">
          {notice.batches.length > 1 && (
            <section className="detail-block">
              <h2>选择报名批次</h2>
              <p className="section-note">
                本通知含多个可独立报名的批次，收藏、申请进度与提醒均绑定当前所选批次。
              </p>
              <div className="batch-switcher large" role="tablist" aria-label="报名批次">
                {notice.batches.map((batch) => {
                  const bStatus = computeBatchOfficialStatus(batch, DEMO_NOW);
                  const active = batch.id === activeBatch.id;
                  return (
                    <button
                      key={batch.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={active ? "active" : undefined}
                      onClick={() => setSelectedBatchId(batch.id)}
                    >
                      <span>{batch.label}</span>
                      <small>
                        {bStatus} · {formatDeadlineShort(batch, DEMO_NOW)}
                      </small>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="detail-block">
            <h2>资格、培养类型与专业范围</h2>
            <dl className="detail-list">
              <div>
                <dt>年份信息</dt>
                <dd>
                  公告年份 {notice.announcementYear} · 活动年份 {notice.activityYear} · 入学年份{" "}
                  {notice.admissionYear ?? "原文未说明"}
                </dd>
              </div>
              <div>
                <dt>培养类型</dt>
                <dd>{activeBatch.cultivationTypes.join(" / ")}</dd>
              </div>
              <div>
                <dt>适用专业</dt>
                <dd>
                  {activeBatch.majorScopeNote ?? activeBatch.majors.join("、")}
                  {notice.majorCodes && notice.majorCodes.length > 0 && (
                    <span className="muted-inline">（代码：{notice.majorCodes.join("、")}）</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>申请条件</dt>
                <dd>{notice.eligibility}</dd>
              </div>
              <div>
                <dt>申请材料</dt>
                <dd>{notice.materials}</dd>
              </div>
            </dl>
          </section>

          <section className="detail-block">
            <h2>时间节点拆分</h2>
            <p className="section-note">
              截止日历与临期提醒仅取“网上报名”截止日期；邮寄材料、面试考核与系统确认单独展示。
            </p>
            {activeBatch.events.length > 0 ? (
              <ol className="timeline-list">
                {activeBatch.events.map((ev) => (
                  <li key={ev.id} className={ev.type === "网上报名" ? "primary-event" : undefined}>
                    <div className="timeline-meta">
                      <span className="tag">{ev.type}</span>
                      <span>
                        {ev.endsAt
                          ? formatBeijingDateTime(ev.endsAt)
                          : ev.startsAt
                            ? formatBeijingDateTime(ev.startsAt)
                            : "时间见原文"}
                      </span>
                    </div>
                    <p>{ev.rawText}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty-inline">原文暂无明确分项时间节点，请以官方原文或后续复核结果为准。</p>
            )}
          </section>

          {notice.changeRecords.length > 0 && (
            <section className="detail-block">
              <h2>变更与版本记录</h2>
              <ul className="change-history-list">
                {notice.changeRecords.map((record) => (
                  <li key={record.id}>
                    <div className="change-history-top">
                      <span className="tag">{record.kind}</span>
                      <span>{record.changedAt}</span>
                      <span>{record.verified ? "已核实" : "待人工复核"}</span>
                    </div>
                    <p>
                      {record.fieldLabel}：{record.oldValue} → <strong>{record.newValue}</strong>
                    </p>
                    <small>{record.summary}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {notice.relatedAnnouncements.length > 0 && (
            <section className="detail-block">
              <h2>相关公告与来源关系</h2>
              <ul className="related-list">
                {notice.relatedAnnouncements.map((item) => (
                  <li key={item.id}>
                    <div>
                      <span className="tag">{item.relation}</span>
                      <strong>{item.title}</strong>
                      <small>
                        {item.source} · {item.postedAt}
                        {item.note ? ` · ${item.note}` : ""}
                      </small>
                    </div>
                    <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-button">
                      原文 ↗
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="detail-side-col">
          <div className="side-card sticky-card">
            <div className={`deadline-callout tone-${tone} compact-top`}>
              <span>{activeBatch.label} · 北京时间</span>
              <strong>{formatDeadlineShort(activeBatch, DEMO_NOW)}</strong>
              <small>{formatDeadlineHint(activeBatch, DEMO_NOW)}</small>
              <small className="raw-phrase">原文：{activeBatch.deadlineRaw}</small>
            </div>

            <NoticeActions noticeId={notice.id} batchId={activeBatch.id} />

            <div className="side-divider" />

            <div className="external-links-stack">
              <a className="secondary-button" href={notice.sourceUrl} target="_blank" rel="noreferrer">
                查看官方原文 ↗
              </a>
              {activeBatch.applyUrl && !activeBatch.cancelled && (
                <a className="secondary-button" href={activeBatch.applyUrl} target="_blank" rel="noreferrer">
                  去官网报名 ↗
                </a>
              )}
            </div>

            <p className="panel-note">
              点击“去官网报名”不会自动修改你的申请进度。本站不代收材料、不代替提交申请。
            </p>

            <div className="side-divider" />

            <div className="source-meta">
              <p>
                <strong>来源单位：</strong>
                {notice.source}
              </p>
              <p>
                <strong>首次收录：</strong>
                {formatBeijingDateTime(notice.firstSeenAt)}
              </p>
              <p>
                <strong>原文发布：</strong>
                {notice.postedAt}
              </p>
            </div>

            <button
              type="button"
              className="subtle-link report-toggle"
              onClick={() => setReportOpen((prev) => !prev)}
            >
              {reportOpen ? "收起报错表单" : "发现时间或链接有误？报错"}
            </button>

            {reportOpen && (
              <form className="report-form" onSubmit={handleReportSubmit}>
                <label className="field-block">
                  <span>问题类型</span>
                  <select
                    value={reportReason}
                    onChange={(event) => setReportReason(event.target.value)}
                  >
                    {REPORT_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-block">
                  <span>补充说明（可选）</span>
                  <textarea
                    rows={3}
                    placeholder="请附上官网依据或需要核对的原文位置（本地演示仅保存在浏览器）"
                    value={reportDetail}
                    onChange={(event) => setReportDetail(event.target.value)}
                  />
                </label>
                <button type="submit" className="primary-button">
                  提交报错记录
                </button>
              </form>
            )}
          </div>
        </aside>
      </div>
    </article>
  );
}
