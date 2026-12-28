"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  computeBatchOfficialStatus,
  DEMO_NOW,
  formatDeadlineHint,
  formatDeadlineShort,
  statusVisualTone,
} from "@/lib/domain";
import type { Notice } from "@/lib/types";
import { NoticeActions } from "./NoticeActions";

function NoticeDrawerContent({
  notice,
  onClose,
}: {
  notice: Notice;
  onClose: () => void;
}) {
  const [batchId, setBatchId] = useState(notice.batches[0]?.id ?? "");
  const activeBatch = notice.batches.find((b) => b.id === batchId) ?? notice.batches[0];
  const status = computeBatchOfficialStatus(activeBatch, DEMO_NOW);
  const tone = statusVisualTone(status);
  const batchChanges = notice.changeRecords.filter(
    (c) => !c.batchId || c.batchId === activeBatch.id,
  );

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="detail-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`${notice.title} 详情预览`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">通知预览 · 演示数据</p>
            <Link href={`/notices/${notice.id}`} className="text-button" onClick={onClose}>
              打开独立详情页 →
            </Link>
          </div>
          <button type="button" className="close-button" onClick={onClose} aria-label="关闭详情">
            ×
          </button>
        </div>

        <div className="panel-content">
          <div className="detail-tags">
            <span className={`tag tag-status-${tone}`}>{status}</span>
            <span className="tag">{notice.phase}</span>
            <span className="tag">{notice.tier}</span>
            {notice.isReferenceOnly && <span className="tag">参考公告</span>}
          </div>

          <h2>{notice.title}</h2>
          <p className="detail-school">
            {notice.school} · {notice.campus} · {notice.unit} · {notice.city}
          </p>

          {notice.batches.length > 1 && (
            <div className="batch-switcher" role="tablist" aria-label="选择报名批次">
              {notice.batches.map((batch) => (
                <button
                  key={batch.id}
                  type="button"
                  role="tab"
                  aria-selected={batch.id === activeBatch.id}
                  className={batch.id === activeBatch.id ? "active" : undefined}
                  onClick={() => setBatchId(batch.id)}
                >
                  {batch.label}
                </button>
              ))}
            </div>
          )}

          {notice.sourceWarning && (
            <div className="callout-warning">
              <strong>来源待核实提示</strong>
              <p>{notice.sourceWarning}</p>
            </div>
          )}

          {batchChanges.length > 0 && (
            <div className="callout-change">
              <strong>
                {batchChanges[0].kind} · {batchChanges[0].changedAt}
              </strong>
              <p>
                {batchChanges[0].fieldLabel}：{batchChanges[0].oldValue} →{" "}
                <b>{batchChanges[0].newValue}</b>
              </p>
              <small>{batchChanges[0].summary}</small>
            </div>
          )}

          <div className={`deadline-callout tone-${tone}`}>
            <span>网上报名截止 · 北京时间</span>
            <strong>{formatDeadlineShort(activeBatch, DEMO_NOW)}</strong>
            <small>{formatDeadlineHint(activeBatch, DEMO_NOW)}</small>
            <small className="raw-phrase">原文：{activeBatch.deadlineRaw}</small>
          </div>

          <NoticeActions noticeId={notice.id} batchId={activeBatch.id} />

          <dl className="detail-list">
            <div>
              <dt>年份信息</dt>
              <dd>
                公告 {notice.announcementYear} 年 · 活动 {notice.activityYear} 年 · 入学{" "}
                {notice.admissionYear ? `${notice.admissionYear} 年` : "原文未说明"}
              </dd>
            </div>
            <div>
              <dt>培养类型</dt>
              <dd>{activeBatch.cultivationTypes.join(" / ")}</dd>
            </div>
            <div>
              <dt>适用专业</dt>
              <dd>{activeBatch.majorScopeNote ?? activeBatch.majors.join("、")}</dd>
            </div>
            <div>
              <dt>项目说明</dt>
              <dd>{notice.summary}</dd>
            </div>
            <div>
              <dt>来源单位</dt>
              <dd>{notice.source}</dd>
            </div>
            <div>
              <dt>最后核对</dt>
              <dd>
                {notice.verifiedAt} · 首次发布 {notice.postedAt}
              </dd>
            </div>
          </dl>

          <div className="panel-links-row">
            <a className="secondary-button" href={notice.sourceUrl} target="_blank" rel="noreferrer">
              官方原文 ↗
            </a>
            {activeBatch.applyUrl && !activeBatch.cancelled && (
              <a className="secondary-button" href={activeBatch.applyUrl} target="_blank" rel="noreferrer">
                去官网报名 ↗
              </a>
            )}
            <Link href={`/notices/${notice.id}`} className="primary-button" onClick={onClose}>
              完整详情与变更
            </Link>
          </div>

          <p className="panel-note">
            本站仅整理公开官方信息并提供提醒，不代替学生向高校提交申请。当前为虚构演示数据，官方链接将在采集功能上线后替换。
          </p>
        </div>
      </aside>
    </div>
  );
}

export function NoticeDrawer({
  notice,
  onClose,
}: {
  notice: Notice | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!notice) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notice, onClose]);

  if (!notice) return null;
  return <NoticeDrawerContent key={notice.id} notice={notice} onClose={onClose} />;
}
