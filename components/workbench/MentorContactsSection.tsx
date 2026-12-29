"use client";

import { useState } from "react";
import {
  MENTOR_REPLY_STATUSES,
  type MentorReplyStatus,
  useMentorContacts,
} from "@/lib/mentor-contacts-store";
import { useUserStore } from "@/lib/user-store";
import { isValidHttpUrl } from "@/lib/validation";

export function MentorContactsSection({
  applicationId,
}: {
  applicationId: string;
}) {
  const { allContacts, addContact, updateContact, removeContact } = useMentorContacts();
  const { notify } = useUserStore();
  const rows = allContacts.filter((c) => c.applicationId === applicationId);

  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [researchArea, setResearchArea] = useState("");
  const [homepageUrl, setHomepageUrl] = useState("");
  const [contactedAt, setContactedAt] = useState("");
  const [replyStatus, setReplyStatus] = useState<MentorReplyStatus>("未联系");
  const [nextFollowUpDate, setNextFollowUpDate] = useState("");
  const [note, setNote] = useState("");

  const handleAdd = () => {
    if (!name.trim()) {
      notify("请填写导师姓名");
      return;
    }
    if (homepageUrl.trim() && !isValidHttpUrl(homepageUrl.trim())) {
      notify("导师主页链接须以 http:// 或 https:// 开头");
      return;
    }
    const ok = addContact(applicationId, {
      name: name.trim(),
      researchArea: researchArea.trim(),
      homepageUrl: homepageUrl.trim(),
      contactedAt,
      replyStatus,
      nextFollowUpDate,
      note: note.trim(),
    });
    if (ok) {
      setName("");
      setResearchArea("");
      setHomepageUrl("");
      setContactedAt("");
      setReplyStatus("未联系");
      setNextFollowUpDate("");
      setNote("");
      setAdding(false);
      notify("已保存导师联系记录（仅存本机，不会进入云同步或公开页）");
    }
  };

  return (
    <section className="mentor-section" aria-label="导师联系记录">
      <div className="material-head-row">
        <span className="quick-search-label">
          导师联系记录（{rows.length}）· 仅存本机，默认不随备份/云同步/ICS/CSV 导出
        </span>
        <button
          type="button"
          className="toggle-chip"
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? "收起表单" : "+ 添加导师"}
        </button>
      </div>

      {adding && (
        <div className="mentor-form">
          <div className="tracker-grid tracker-grid-4">
            <label className="field-block">
              <span>姓名 *</span>
              <input
                type="text"
                placeholder="例如：张教授"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>研究方向</span>
              <input
                type="text"
                placeholder="如：自然语言处理"
                value={researchArea}
                onChange={(e) => setResearchArea(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>联系时间</span>
              <input
                type="date"
                value={contactedAt}
                onChange={(e) => setContactedAt(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>回复状态</span>
              <select
                value={replyStatus}
                onChange={(e) => setReplyStatus(e.target.value as MentorReplyStatus)}
              >
                {MENTOR_REPLY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="tracker-grid" style={{ gridTemplateColumns: "2fr 1fr 2fr" }}>
            <label className="field-block">
              <span>公开主页链接（选填）</span>
              <input
                type="url"
                placeholder="https://..."
                value={homepageUrl}
                onChange={(e) => setHomepageUrl(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>下次跟进</span>
              <input
                type="date"
                value={nextFollowUpDate}
                onChange={(e) => setNextFollowUpDate(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>备注（请勿填写隐私证件号）</span>
              <input
                type="text"
                placeholder="如：组会风格、需附论文链接"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>

          <div className="feedback-actions">
            <button
              type="button"
              className="primary-button compact-btn"
              onClick={handleAdd}
            >
              保存至本机
            </button>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="mentor-list">
          {rows.map((c) => (
            <li key={c.id} className="mentor-row">
              <div className="mentor-row-main">
                <strong>{c.name}</strong>
                {c.researchArea && <span className="subtle-meta"> · {c.researchArea}</span>}
                <div className="detail-tags" style={{ marginTop: "4px" }}>
                  <select
                    className="kanban-status-select"
                    value={c.replyStatus}
                    onChange={(e) =>
                      updateContact(c.id, {
                        replyStatus: e.target.value as MentorReplyStatus,
                      })
                    }
                    aria-label={`更新 ${c.name} 回复状态`}
                  >
                    {MENTOR_REPLY_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {c.contactedAt && (
                    <span className="subtle-meta">联系：{c.contactedAt}</span>
                  )}
                  {c.nextFollowUpDate && (
                    <span className="subtle-meta">跟进：{c.nextFollowUpDate}</span>
                  )}
                  {c.homepageUrl && (
                    <a
                      href={c.homepageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link"
                    >
                      主页 ↗
                    </a>
                  )}
                </div>
                {c.note && <p className="subtle-meta" style={{ margin: "4px 0 0" }}>{c.note}</p>}
              </div>
              <button
                type="button"
                className="subtle-link"
                onClick={() => {
                  removeContact(c.id);
                  notify(`已删除导师记录：${c.name}`);
                }}
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
