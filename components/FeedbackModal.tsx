"use client";

import { type FormEvent, useEffect, useState } from "react";
import { useUserStore } from "@/lib/user-store";
import type { FeedbackKind } from "@/lib/validation";

const FEEDBACK_OPTIONS: Array<{ value: FeedbackKind; label: string; hint: string }> = [
  { value: "broken_link", label: "链接失效 / 打不开", hint: "可附上你找到的新官方链接（选填）" },
  { value: "better_url", label: "补充院系直链", hint: "粘贴该学院官方网站 .edu.cn 地址" },
  { value: "tuimian_column", label: "补充推免 / 夏令营专栏", hint: "粘贴官网通知列表页链接" },
  { value: "portal_system", label: "补充预报名系统", hint: "粘贴官方报名系统登录页链接" },
  { value: "wechat_mp", label: "补充官方微信公众号", hint: "填写微信可搜到的官方公众号全称" },
  { value: "other", label: "其他纠错 / 建议", hint: "如学校更名、多校区说明等" },
];

export function FeedbackModal({
  institutionId,
  schoolName,
  unitId,
  unitName,
  defaultUrl,
  defaultKind,
  onClose,
}: {
  institutionId: string;
  schoolName: string;
  unitId?: string;
  unitName?: string;
  defaultUrl?: string;
  defaultKind?: FeedbackKind;
  onClose: () => void;
}) {
  const { notify } = useUserStore();
  const [kind, setKind] = useState<FeedbackKind>(
    defaultKind ?? (unitId ? "broken_link" : "tuimian_column"),
  );
  const [suggestedUrl, setSuggestedUrl] = useState(
    unitId && defaultUrl ? defaultUrl : "",
  );
  const [wechatName, setWechatName] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const prevActive = (document.activeElement as HTMLElement | null) ?? null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (prevActive && typeof prevActive.focus === "function") {
        window.setTimeout(() => prevActive.focus(), 0);
      }
    };
  }, [onClose]);

  const currentOpt = FEEDBACK_OPTIONS.find((o) => o.value === kind) ?? FEEDBACK_OPTIONS[0];

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          institutionId,
          unitId: unitId ?? null,
          unitName: unitName ?? null,
          kind,
          suggestedUrl: kind === "wechat_mp" ? "" : suggestedUrl.trim(),
          wechatName: kind === "wechat_mp" ? wechatName.trim() : "",
          note: note.trim(),
        }),
      });
      const payload = (await res.json()) as { message?: string };
      if (!res.ok) {
        setErrorMsg(payload.message ?? "提交失败，请检查填写内容。");
        return;
      }
      setDone(true);
      notify("感谢反馈，核验后将更新全站目录");
    } catch {
      setErrorMsg("网络异常，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop feedback-backdrop" role="presentation" onClick={onClose}>
      <div
        className="feedback-modal"
        role="dialog"
        aria-modal="true"
        aria-label="报错或补充官方入口"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">
              {institutionId} {schoolName}
              {unitName ? ` · ${unitName}` : ""}
            </p>
            <h3>报错 / 补充官方入口</h3>
          </div>
          <button
            type="button"
            className="close-button"
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            ×
          </button>
        </div>

        {done ? (
          <div className="feedback-done">
            <strong>已收到你的反馈</strong>
            <p>记录已写入待核验队列，确认属于官方公开信息后将同步更新全站。</p>
            <button type="button" className="primary-button" onClick={onClose}>
              完成
            </button>
          </div>
        ) : (
          <form className="feedback-form" onSubmit={(event) => void handleSubmit(event)}>
            <label className="field-block">
              <span>反馈类型</span>
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value as FeedbackKind)}
              >
                {FEEDBACK_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {kind === "wechat_mp" ? (
              <label className="field-block">
                <span>官方微信公众号名称 *</span>
                <input
                  type="text"
                  required
                  placeholder="例如：清华研招"
                  value={wechatName}
                  onChange={(event) => setWechatName(event.target.value)}
                />
              </label>
            ) : (
              <label className="field-block">
                <span>
                  官方链接{["better_url", "tuimian_column", "portal_system"].includes(kind) ? " *" : "（选填）"}
                </span>
                <input
                  type="url"
                  required={["better_url", "tuimian_column", "portal_system"].includes(kind)}
                  placeholder="https://..."
                  value={suggestedUrl}
                  onChange={(event) => setSuggestedUrl(event.target.value)}
                />
              </label>
            )}

            <label className="field-block">
              <span>补充说明{kind === "other" ? " *" : "（选填）"}</span>
              <textarea
                rows={3}
                required={kind === "other"}
                placeholder={currentOpt.hint}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>

            {errorMsg && <p className="form-error">{errorMsg}</p>}

            <div className="feedback-actions">
              <button type="button" className="secondary-button" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="primary-button" disabled={submitting}>
                {submitting ? "提交中…" : "提交反馈"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
