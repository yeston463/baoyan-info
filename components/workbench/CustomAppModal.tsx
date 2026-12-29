"use client";

import { type FormEvent, useEffect, useState } from "react";
import type { FollowTierTag, FollowedCollegeItem } from "@/lib/followed-store";
import { isValidHttpUrl } from "@/lib/validation";
import { MATERIAL_TEMPLATES } from "@/lib/workbench";

const BATCH_PRESETS = ["夏令营", "预推免", "九推", "直博", "导师联系"];

export function CustomAppModal({
  onSubmit,
  onClose,
}: {
  onSubmit: (
    entry: Omit<FollowedCollegeItem, "lastCheckedDate" | "savedAt">,
  ) => void;
  onClose: () => void;
}) {
  const [schoolName, setSchoolName] = useState("");
  const [unitName, setUnitName] = useState("");
  const [batchLabel, setBatchLabel] = useState("夏令营");
  const [url, setUrl] = useState("");
  const [tierTag, setTierTag] = useState<FollowTierTag>("稳妥");
  const [personalDeadline, setPersonalDeadline] = useState("");
  const [interviewDate, setInterviewDate] = useState("");
  const [interviewTime, setInterviewTime] = useState("");
  const [templateIdx, setTemplateIdx] = useState<number>(-1);
  const [note, setNote] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg(null);
    if (!schoolName.trim() || !unitName.trim()) {
      setErrorMsg("请填写院校名称与学院/项目名称。");
      return;
    }
    if (!isValidHttpUrl(url)) {
      setErrorMsg("请填写以 https:// 或 http:// 开头的官方链接。");
      return;
    }
    const tpl = templateIdx >= 0 ? MATERIAL_TEMPLATES[templateIdx] : null;
    onSubmit({
      id: `custom-${Date.now().toString(36)}`,
      institutionId: "custom",
      schoolName: schoolName.trim(),
      moe985: false,
      campusName: "自定义",
      unitName: unitName.trim(),
      unitType: "college",
      isTuimianColumn: false,
      isCustom: true,
      batchLabel: batchLabel.trim(),
      url: url.trim(),
      tierTag,
      appStatus: "准备材料",
      personalDeadline: personalDeadline || undefined,
      interviewDate: interviewDate || undefined,
      interviewTime: interviewTime.trim() || undefined,
      note: note.trim(),
      materials: {},
      customMaterials: tpl
        ? tpl.items.map((label, idx) => ({
            id: `tpl-${Date.now().toString(36)}-${idx}`,
            label,
            done: false,
          }))
        : [],
    });
    onClose();
  };

  return (
    <div
      className="modal-backdrop feedback-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="feedback-modal"
        role="dialog"
        aria-modal="true"
        aria-label="自定义添加申请项目"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">自定义申请目标</p>
            <h3>添加任意院校 / 课题组 / 专项批次</h3>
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

        <form className="feedback-form" onSubmit={handleSubmit}>
          <label className="field-block">
            <span>院校 / 科研机构名称 *</span>
            <input
              type="text"
              required
              placeholder="例如：上海人工智能实验室 / 某大学"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
            />
          </label>

          <label className="field-block">
            <span>学院 / 项目名称 *</span>
            <input
              type="text"
              required
              placeholder="例如：计算机学院联培直博"
              value={unitName}
              onChange={(e) => setUnitName(e.target.value)}
            />
          </label>

          <div className="tracker-grid">
            <label className="field-block">
              <span>申请批次</span>
              <input
                type="text"
                list="batch-presets"
                value={batchLabel}
                onChange={(e) => setBatchLabel(e.target.value)}
              />
              <datalist id="batch-presets">
                {BATCH_PRESETS.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
            <label className="field-block">
              <span>目标梯队</span>
              <select
                value={tierTag}
                onChange={(e) => setTierTag(e.target.value as FollowTierTag)}
              >
                <option value="">未分级</option>
                <option value="冲刺">冲刺</option>
                <option value="稳妥">稳妥</option>
                <option value="保底">保底</option>
              </select>
            </label>
            <label className="field-block">
              <span>材料模板</span>
              <select
                value={templateIdx}
                onChange={(e) => setTemplateIdx(Number(e.target.value))}
              >
                <option value={-1}>仅基础 6 项</option>
                {MATERIAL_TEMPLATES.map((t, idx) => (
                  <option key={t.label} value={idx}>
                    +{t.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field-block">
            <span>官方通知 / 报名系统链接 *</span>
            <input
              type="url"
              required
              placeholder="https://..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>

          <div className="tracker-grid">
            <label className="field-block">
              <span>截止日期(自填)</span>
              <input
                type="date"
                value={personalDeadline}
                onChange={(e) => setPersonalDeadline(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>面试日期(自填)</span>
              <input
                type="date"
                value={interviewDate}
                onChange={(e) => setInterviewDate(e.target.value)}
              />
            </label>
            <label className="field-block">
              <span>面试时段</span>
              <input
                type="text"
                placeholder="09:00-11:00"
                value={interviewTime}
                onChange={(e) => setInterviewTime(e.target.value)}
              />
            </label>
          </div>

          <label className="field-block">
            <span>备注</span>
            <input
              type="text"
              placeholder="例如：需提前邮件联系导师"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {errorMsg && <p className="form-error">{errorMsg}</p>}

          <div className="feedback-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="primary-button">
              加入申请工作台
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
