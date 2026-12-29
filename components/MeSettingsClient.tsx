"use client";

import Link from "next/link";
import { type ChangeEvent, useRef, useState, useSyncExternalStore } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import {
  readStoredSyncCode,
  readStoredSyncVersion,
  useFollowedColleges,
} from "@/lib/followed-store";
import { useMentorContacts } from "@/lib/mentor-contacts-store";
import { useUserPreferences } from "@/lib/preferences-store";
import { useRecentSchools } from "@/lib/recent-schools-store";
import { useReadUpdates } from "@/lib/updates-read-store";
import { useUserStore } from "@/lib/user-store";

export function MeSettingsClient() {
  const { items, importItems } = useFollowedColleges();
  const { allContacts, clearAllContacts } = useMentorContacts();
  const { recent, clearRecent } = useRecentSchools();
  const { prefs, toggleReminderDay, setAllDayReminderTime, setHideEndedInCalendar, restoreDismissedTasks } =
    useUserPreferences();
  const { readIds } = useReadUpdates();
  const { notify } = useUserStore();
  const [includeMentors, setIncludeMentors] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const syncCode = useSyncExternalStore(
    () => () => undefined,
    () => readStoredSyncCode(),
    () => "",
  );
  const syncVersion = useSyncExternalStore(
    () => () => undefined,
    () => readStoredSyncVersion(),
    () => null,
  );

  const todayKey = toBeijingDateKey(new Date());

  const exportBackup = () => {
    const payload = includeMentors
      ? {
          version: 4,
          exportedAt: new Date().toISOString(),
          items,
          mentorContacts: allContacts,
        }
      : {
          version: 3,
          exportedAt: new Date().toISOString(),
          items,
        };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `baoyan-followed-${todayKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(
      includeMentors
        ? `已导出 JSON 备份（${items.length} 条申请 + ${allContacts.length} 条导师记录）`
        : `已导出 JSON 备份（${items.length} 条记录，不含导师联系记录）`,
    );
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown }).items;
      const res = importItems(list);
      notify(`导入完成：新增 ${res.added} 项，跳过重复或无效 ${res.skipped} 项`);
    } catch {
      notify("JSON 备份格式无效");
    }
  };

  return (
    <section className="page-section me-page">
      <div className="page-intro-row">
        <div>
          <h1>我的与本地设置</h1>
          <p className="section-lead">
            免注册、本地优先。所有个人申请进度、浏览记录和提醒偏好默认仅保存在当前浏览器。
          </p>
        </div>
        <Link href="/saved" className="primary-button">
          进入我的申请 ({items.length}) →
        </Link>
      </div>

      <div className="me-grid">
        <section className="overview-card">
          <h2>数据备份与跨端云同步</h2>
          <p className="subtle-meta">
            当前保存 <strong>{items.length}</strong> 条申请/关注记录；同步状态：
            <strong>
              {syncCode
                ? ` 已绑定同步码 ${syncCode}${syncVersion ? ` (v${syncVersion})` : ""}`
                : " 仅本机保存"}
            </strong>
            。
          </p>
          <div className="me-actions-row">
            <label className="material-check-inner" style={{ width: "100%" }}>
              <input
                type="checkbox"
                checked={includeMentors}
                onChange={(e) => setIncludeMentors(e.target.checked)}
              />
              <span>导出备份时包含本机导师联系记录（{allContacts.length} 条，默认不含）</span>
            </label>
            <button type="button" className="secondary-button" onClick={exportBackup}>
              导出 JSON 备份
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => fileRef.current?.click()}
            >
              导入 JSON 恢复
            </button>
            {allContacts.length > 0 && (
              <button
                type="button"
                className="subtle-link"
                onClick={() => {
                  clearAllContacts();
                  notify("已清空本机导师联系记录");
                }}
              >
                清空导师记录
              </button>
            )}
            <Link href="/saved" className="subtle-link">
              管理同步码 / 轮换 / 删云端 →
            </Link>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => void handleImport(e)}
          />
        </section>

        <section className="overview-card">
          <h2>日程提醒偏好（导出 .ics 与站内提示）</h2>
          <div className="me-pref-group">
            <span className="subtle-meta">默认提前提醒天数：</span>
            <div className="pill-filter-row">
              {[7, 3, 1].map((d) => {
                const active = prefs.reminderDaysBefore.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    className={`toggle-chip ${active ? "active" : ""}`}
                    onClick={() => {
                      toggleReminderDay(d);
                      notify(active ? `已关闭提前 ${d} 天提醒` : `已开启提前 ${d} 天提醒`);
                    }}
                  >
                    提前 {d} 天
                  </button>
                );
              })}
            </div>
          </div>

          <div className="me-pref-row">
            <label className="field-block" style={{ maxWidth: "200px" }}>
              <span>全天事件默认提醒时刻（预览）</span>
              <input
                type="time"
                value={prefs.allDayReminderTime}
                onChange={(e) => setAllDayReminderTime(e.target.value)}
              />
            </label>
            <label className="material-check-inner" style={{ alignSelf: "flex-end", paddingBottom: "8px" }}>
              <input
                type="checkbox"
                checked={prefs.hideEndedInCalendar}
                onChange={(e) => setHideEndedInCalendar(e.target.checked)}
              />
              <span>日历默认隐藏已结束申请</span>
            </label>
          </div>
          <p className="subtle-meta" style={{ margin: 0 }}>
            注意：.ics 为静态导出文件，改期后需重新导出导入系统日历；动态自动订阅因需独立鉴权与撤销机制暂未开放。
          </p>
        </section>

        <section className="overview-card">
          <h2>浏览记录与反馈入口</h2>
          <p className="subtle-meta">
            最近查看 <strong>{recent.length}</strong> 所院校 · 已读动态{" "}
            <strong>{readIds.size}</strong> 条 · 已忽略任务{" "}
            <strong>{prefs.dismissedTaskKeys.length}</strong> 项。
          </p>
          <div className="me-actions-row">
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                clearRecent();
                notify("已清空最近查看院校");
              }}
            >
              清空最近浏览
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                restoreDismissedTasks();
                notify("已恢复全部被忽略的提醒任务");
              }}
            >
              恢复忽略提醒
            </button>
            <Link href="/coverage" className="subtle-link">
              数据说明与待补清单 →
            </Link>
            <Link href="/?tier=schoolPortalOnly" className="subtle-link">
              去帮助补充官方直链 →
            </Link>
          </div>
        </section>

        <section className="overview-card">
          <h2>隐私保护与数据原则</h2>
          <ul className="admin-mini-list">
            <li>不强制注册、不收集手机号、邮箱、学号或身份证信息。</li>
            <li>请勿在备注或报名提示中填写任何网站真实密码。</li>
            <li>导师联系记录（如启用）默认仅存本机，不进入公开页或默认导出。</li>
            <li>本站不猜测截止时间、招生人数或录取概率，一切以各高校官方公告为准。</li>
          </ul>
        </section>
      </div>
    </section>
  );
}
