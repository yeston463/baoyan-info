"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  computeBatchOfficialStatus,
  computeFutureReminderSchedule,
  DEMO_NOW,
  formatDeadlineHint,
  formatDeadlineShort,
  getResultOptionsForPhase,
  statusVisualTone,
} from "@/lib/domain";
import { getNoticeAndBatch } from "@/lib/notices";
import type { UserProgress, UserResult } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";

type MeTab = "applications" | "saved" | "messages" | "settings";

const PROGRESS_OPTIONS: UserProgress[] = [
  "准备中",
  "已提交",
  "待考核",
  "已考核",
  "已结束",
  "已放弃",
];

export function MeWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    email,
    applications,
    savedItems,
    messages,
    unreadCount,
    preference,
    bugReports,
    openLogin,
    signOut,
    deleteAccountData,
    updateApplication,
    removeApplication,
    toggleSave,
    addApplication,
    markMessageRead,
    markAllMessagesRead,
    updatePreference,
    seedDemoSampleIfEmpty,
  } = useUserStore();

  const rawTab = searchParams.get("tab") ?? "applications";
  const tab: MeTab =
    rawTab === "applications" || rawTab === "saved" || rawTab === "messages" || rawTab === "settings"
      ? rawTab
      : "applications";

  const [progressFilter, setProgressFilter] = useState<string>("全部");
  const [confirmRemoveBatchId, setConfirmRemoveBatchId] = useState<string | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  const setTab = (next: MeTab) => {
    router.replace(next === "applications" ? "/me" : `/me?tab=${next}`, { scroll: false });
  };

  if (!email) {
    return (
      <section className="page-section">
        <div className="login-gate-card">
          <p className="eyebrow">我的申请 · 本地演示</p>
          <h1>登录后管理申请清单、收藏与提醒</h1>
          <p>
            使用邮箱验证码即可创建本地演示账号，记录跨页面同步。站内操作不代表已向高校提交申请，且不会发送真实邮件。
          </p>
          <div className="empty-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => openLogin("登录演示账号以进入“我的申请”。")}
            >
              邮箱验证码登录
            </button>
            <Link href="/" className="secondary-button">
              先去检索通知
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const visibleApps = applications.filter(
    (app) => progressFilter === "全部" || app.progress === progressFilter,
  );

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">个人工作台 · 本地演示账号</p>
          <h1>我的申请</h1>
          <p className="section-lead">
            当前账号：<strong>{email}</strong>。官方报名状态与你的申请进度、结果严格分离，不会互相覆盖。
          </p>
        </div>
        {applications.length === 0 && (
          <button type="button" className="secondary-button" onClick={seedDemoSampleIfEmpty}>
            载入演示样例（含延期变更）
          </button>
        )}
      </div>

      <div className="tabs me-tabs" role="tablist" aria-label="个人中心页签">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "applications"}
          className={tab === "applications" ? "active" : undefined}
          onClick={() => setTab("applications")}
        >
          申请清单 <span>{applications.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "saved"}
          className={tab === "saved" ? "active" : undefined}
          onClick={() => setTab("saved")}
        >
          收藏 <span>{savedItems.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "messages"}
          className={tab === "messages" ? "active" : undefined}
          onClick={() => setTab("messages")}
        >
          消息 {unreadCount > 0 ? <span className="pill-count">{unreadCount}</span> : <span>{messages.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "settings"}
          className={tab === "settings" ? "active" : undefined}
          onClick={() => setTab("settings")}
        >
          设置
        </button>
      </div>

      {tab === "applications" && (
        <div className="tab-panel">
          <div className="filter-strip-inline">
            <label className="filter-select">
              <span>进度筛选</span>
              <select
                value={progressFilter}
                onChange={(event) => setProgressFilter(event.target.value)}
              >
                <option value="全部">全部</option>
                {PROGRESS_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <span className="select-arrow" aria-hidden>
                ⌄
              </span>
            </label>
            <Link href="/calendar" className="subtle-link">
              在截止日历中查看 →
            </Link>
          </div>

          {visibleApps.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">—</div>
              <h3>{applications.length === 0 ? "申请清单还是空的" : "该进度下没有项目"}</h3>
              <p>去通知检索或详情页将目标批次加入申请清单，或载入一组演示样例体验延期消息与提醒排期。</p>
              <div className="empty-actions">
                <Link href="/" className="primary-button">
                  去检索通知
                </Link>
                {applications.length === 0 && (
                  <button type="button" className="secondary-button" onClick={seedDemoSampleIfEmpty}>
                    载入演示样例
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="app-cards-list">
              {visibleApps.map((app) => {
                const resolved = getNoticeAndBatch(app.noticeId, app.batchId);
                if (!resolved) return null;
                const { notice, batch } = resolved;
                const officialStatus = computeBatchOfficialStatus(batch, DEMO_NOW);
                const tone = statusVisualTone(officialStatus);
                const futureReminders = computeFutureReminderSchedule(
                  batch,
                  app.progress,
                  app.remindEnabled,
                  preference,
                  DEMO_NOW,
                );
                const resultOptions = getResultOptionsForPhase(notice.phase);
                const confirming = confirmRemoveBatchId === app.batchId;

                return (
                  <article key={app.batchId} className="app-card">
                    <div className="app-card-head">
                      <div>
                        <div className="detail-tags">
                          <span className={`tag tag-status-${tone}`}>官方：{officialStatus}</span>
                          <span className="tag">{notice.phase}</span>
                          <span className="tag">{batch.label}</span>
                        </div>
                        <h3>
                          <Link
                            href={`/notices/${notice.id}?batch=${encodeURIComponent(batch.id)}`}
                            className="notice-title-link"
                          >
                            {notice.school} · {notice.title}
                          </Link>
                        </h3>
                        <p className="notice-location">
                          <span>{notice.campus}</span>
                          <span>{notice.unit}</span>
                          <span>截止：{formatDeadlineShort(batch, DEMO_NOW)}（{formatDeadlineHint(batch, DEMO_NOW)}）</span>
                        </p>
                      </div>

                      <div className="app-head-actions">
                        <a href={notice.sourceUrl} target="_blank" rel="noreferrer" className="subtle-link">
                          官方原文 ↗
                        </a>
                        {!confirming ? (
                          <button
                            type="button"
                            className="danger-link"
                            onClick={() => setConfirmRemoveBatchId(app.batchId)}
                          >
                            移除
                          </button>
                        ) : (
                          <span className="confirm-inline">
                            <span>移除会清除本项记录并停提醒（收藏保留）</span>
                            <button
                              type="button"
                              className="danger-btn"
                              onClick={() => {
                                removeApplication(app.batchId);
                                setConfirmRemoveBatchId(null);
                              }}
                            >
                              确认移除
                            </button>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => setConfirmRemoveBatchId(null)}
                            >
                              取消
                            </button>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="app-controls-grid">
                      <label className="field-block">
                        <span>我的进度（手动维护）</span>
                        <select
                          value={app.progress}
                          onChange={(event) =>
                            updateApplication(app.batchId, {
                              progress: event.target.value as UserProgress,
                            })
                          }
                        >
                          {PROGRESS_OPTIONS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field-block">
                        <span>我的结果（与进度独立）</span>
                        <select
                          value={app.result}
                          onChange={(event) =>
                            updateApplication(app.batchId, {
                              result: event.target.value as UserResult,
                            })
                          }
                        >
                          {resultOptions.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="checkbox-chip self-end">
                        <input
                          type="checkbox"
                          checked={app.remindEnabled}
                          onChange={(event) =>
                            updateApplication(app.batchId, { remindEnabled: event.target.checked })
                          }
                        />
                        <span>开启本批次站内提醒</span>
                      </label>
                    </div>

                    <label className="field-block note-block">
                      <span>私人备注（仅本地演示账号可见，绝不写入邮件）</span>
                      <textarea
                        rows={2}
                        value={app.note}
                        placeholder="记录材料准备情况、推荐信进度等"
                        onChange={(event) =>
                          updateApplication(app.batchId, { note: event.target.value })
                        }
                      />
                    </label>

                    <div className="reminder-preview-bar">
                      {futureReminders.length > 0 ? (
                        <span>
                          未来临期提醒（北京时间）：
                          {futureReminders.map((pt) => pt.label).join("；")}
                        </span>
                      ) : app.progress !== "准备中" ? (
                        <span>当前状态为“{app.progress}”，已停止报名临期提醒；仍接收已核实的重要变更。</span>
                      ) : !app.remindEnabled ? (
                        <span>本批次已关闭提醒。</span>
                      ) : (
                        <span>暂无未来临期提醒点（可能已过提醒时刻、无固定截止或处于待核实状态）。</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "saved" && (
        <div className="tab-panel">
          {savedItems.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">—</div>
              <h3>暂无收藏</h3>
              <p>收藏仅用于备选对比，不会触发临期提醒或变更通知。</p>
              <Link href="/" className="primary-button">
                浏览通知
              </Link>
            </div>
          ) : (
            <div className="saved-list">
              {savedItems.map((item) => {
                const resolved = getNoticeAndBatch(item.noticeId, item.batchId);
                if (!resolved) return null;
                const { notice, batch } = resolved;
                const officialStatus = computeBatchOfficialStatus(batch, DEMO_NOW);
                const inApps = applications.some((a) => a.batchId === batch.id);
                return (
                  <article key={item.batchId} className="saved-row">
                    <div>
                      <div className="detail-tags">
                        <span className={`tag tag-status-${statusVisualTone(officialStatus)}`}>
                          {officialStatus}
                        </span>
                        <span className="tag">{notice.phase}</span>
                        <span className="tag">{batch.label}</span>
                      </div>
                      <h3>
                        <Link
                          href={`/notices/${notice.id}?batch=${encodeURIComponent(batch.id)}`}
                          className="notice-title-link"
                        >
                          {notice.school} · {notice.title}
                        </Link>
                      </h3>
                      <p className="notice-location">
                        <span>{notice.unit}</span>
                        <span>截止：{formatDeadlineShort(batch, DEMO_NOW)}</span>
                      </p>
                    </div>
                    <div className="action-pair compact">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => toggleSave(notice.id, batch.id)}
                      >
                        取消收藏
                      </button>
                      {inApps ? (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => setTab("applications")}
                        >
                          查看申请
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => addApplication(notice.id, batch.id)}
                        >
                          加入申请清单
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "messages" && (
        <div className="tab-panel">
          <div className="filter-strip-inline">
            <span className="update-note">
              按“用户 + 批次 + 事件/版本 + 提醒点”幂等去重；不包含私人备注或申请结果。
            </span>
            {messages.length > 0 && (
              <button type="button" className="subtle-link" onClick={markAllMessagesRead}>
                全部标为已读
              </button>
            )}
          </div>

          {messages.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">—</div>
              <h3>暂无站内消息</h3>
              <p>加入申请清单后，确认延期、撤销、时间待核实与未来临期提醒计划会出现在这里。</p>
            </div>
          ) : (
            <ul className="message-list">
              {messages.map((msg) => (
                <li
                  key={msg.eventKey}
                  className={`message-card ${msg.readAt ? "is-read" : ""} kind-${msg.kind === "时间待核实" ? "warn" : msg.kind === "已撤销" ? "cancel" : "normal"}`}
                >
                  <div className="message-top">
                    <span className="tag">{msg.kind}</span>
                    <span>{msg.createdAt}</span>
                    {!msg.readAt && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => markMessageRead(msg.eventKey)}
                      >
                        标为已读
                      </button>
                    )}
                  </div>
                  <h3>{msg.title}</h3>
                  {msg.oldValue && msg.newValue && (
                    <p className="message-diff">
                      旧值：{msg.oldValue} → 新值：<strong>{msg.newValue}</strong>
                    </p>
                  )}
                  <p>{msg.body}</p>
                  <div className="message-links">
                    <Link
                      href={`/notices/${msg.noticeId}?batch=${encodeURIComponent(msg.batchId)}`}
                      className="subtle-link"
                    >
                      查看通知 →
                    </Link>
                    <a href={msg.sourceUrl} target="_blank" rel="noreferrer" className="subtle-link">
                      官方原文 ↗
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "settings" && (
        <div className="tab-panel settings-grid">
          <section className="settings-card">
            <h2>提醒偏好</h2>
            <p className="section-note">
              站内提醒默认开启；邮件订阅默认关闭，且与登录验证码完全分离。当前演示模式不发送真实邮件。
            </p>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={preference.emailEnabled}
                onChange={(event) => updatePreference({ emailEnabled: event.target.checked })}
              />
              <span>全局开启邮件提醒（正式上线后生效）</span>
            </label>

            <div className="days-row">
              <span>提前提醒天数（北京时间 09:00）：</span>
              {[7, 3, 1].map((day) => {
                const active = preference.daysBefore.includes(day);
                return (
                  <label key={day} className="checkbox-chip">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => {
                        const next = active
                          ? preference.daysBefore.filter((d) => d !== day)
                          : [...preference.daysBefore, day].sort((a, b) => b - a);
                        updatePreference({ daysBefore: next });
                      }}
                    />
                    <span>提前 {day} 天</span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="settings-card">
            <h2>账号与本地记录</h2>
            <p className="section-note">
              演示账号：{email} · 已提交报错 {bugReports.length} 条（保存在本地浏览器）。
            </p>
            <div className="settings-actions">
              <button type="button" className="secondary-button" onClick={signOut}>
                退出当前账号
              </button>
              {!confirmDeleteAccount ? (
                <button
                  type="button"
                  className="danger-btn outline"
                  onClick={() => setConfirmDeleteAccount(true)}
                >
                  注销演示账号并清空数据
                </button>
              ) : (
                <span className="confirm-inline">
                  <span>确认清空本地收藏、清单、备注与报错？</span>
                  <button
                    type="button"
                    className="danger-btn"
                    onClick={() => {
                      deleteAccountData();
                      setConfirmDeleteAccount(false);
                    }}
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setConfirmDeleteAccount(false)}
                  >
                    取消
                  </button>
                </span>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
