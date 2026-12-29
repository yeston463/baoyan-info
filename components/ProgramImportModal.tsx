"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CuratedProgram } from "@/lib/curated-programs";
import { useFollowedColleges } from "@/lib/followed-store";
import {
  applyImportSelection,
  buildImportPreview,
  type ImportMode,
} from "@/lib/program-import";
import { REQUIREMENT_LEVEL_META } from "@/lib/program-materials";
import { computeProgramStatus } from "@/lib/program-status";
import { useUserStore } from "@/lib/user-store";
import {
  CUSTOM_MATERIALS_MAX,
  detectFollowedItemLimitIssues,
  type TrackedDateField,
} from "@/lib/validation";
import { SchoolEmblem } from "./SchoolEmblem";

function defaultTargetYearForTemplate(originYear: string): string {
  const n = Number.parseInt(originYear, 10);
  return Number.isFinite(n) ? String(n + 1) : "";
}

export function ProgramImportModal({
  program,
  initialMode,
  triggerRef,
  onClose,
}: {
  program: CuratedProgram;
  initialMode?: ImportMode;
  triggerRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { findAllByProgramId, upsertImportedApplication } = useFollowedColleges();
  const { notify } = useUserStore();

  const existingInstances = useMemo(
    () => findAllByProgramId(program.id),
    [findAllByProgramId, program.id],
  );
  const nowSnapshot = useMemo(() => new Date(), []);
  const status = useMemo(
    () => computeProgramStatus(program, nowSnapshot),
    [program, nowSnapshot],
  );

  const resolvedInitialMode: ImportMode = useMemo(() => {
    if (initialMode) return initialMode;
    if (existingInstances.length > 0) return "supplement";
    if (status.isHistorical) return "reference";
    return "apply";
  }, [initialMode, existingInstances.length, status.isHistorical]);

  const [mode, setMode] = useState<ImportMode>(resolvedInitialMode);
  const [selectedTargetId, setSelectedTargetId] = useState<string>(
    existingInstances[0]?.id ?? "",
  );
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [targetAdmissionYear, setTargetAdmissionYear] = useState<string>(() =>
    defaultTargetYearForTemplate(program.admissionYear),
  );
  const [targetCohort, setTargetCohort] = useState<string>(() => {
    const next = defaultTargetYearForTemplate(program.admissionYear);
    return next ? `${next}届` : "";
  });
  const [batchLabelOverride, setBatchLabelOverride] = useState<string>("");
  const [includeImportedNote, setIncludeImportedNote] = useState<boolean>(true);
  const [savedResult, setSavedResult] = useState<{
    id: string;
    created: boolean;
    addedMaterials: number;
    updatedDates: number;
  } | null>(null);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const activeExisting = useMemo(
    () =>
      mode === "supplement"
        ? (existingInstances.find((i) => i.id === selectedTargetId) ??
          existingInstances[0] ??
          null)
        : null,
    [mode, existingInstances, selectedTargetId],
  );

  const plan = useMemo(
    () =>
      buildImportPreview(program, {
        mode,
        nowOrDateKey: nowSnapshot,
        existingItem: activeExisting,
        selectedBatchId: selectedBatchId || null,
        targetAdmissionYear,
        targetCohort,
      }),
    [
      program,
      mode,
      nowSnapshot,
      activeExisting,
      selectedBatchId,
      targetAdmissionYear,
      targetCohort,
    ],
  );

  const [checkedDateFields, setCheckedDateFields] = useState<Set<TrackedDateField>>(
    () =>
      new Set(
        plan.dates.filter((d) => d.defaultSelected).map((d) => d.field),
      ),
  );
  const [checkedMaterialKeys, setCheckedMaterialKeys] = useState<Set<string>>(
    () =>
      new Set(
        plan.materials.filter((m) => m.defaultSelected).map((m) => m.key),
      ),
  );

  // 当切换模式、目标实例或批次时同步默认勾选项（避免历史/跨批次日期误带入）
  const syncKey = `${mode}|${selectedTargetId}|${selectedBatchId}`;
  const prevSyncKeyRef = useRef(syncKey);
  useEffect(() => {
    if (prevSyncKeyRef.current === syncKey) return;
    prevSyncKeyRef.current = syncKey;
    const timer = window.setTimeout(() => {
      setCheckedDateFields(
        new Set(plan.dates.filter((d) => d.defaultSelected).map((d) => d.field)),
      );
      setCheckedMaterialKeys(
        new Set(plan.materials.filter((m) => m.defaultSelected).map((m) => m.key)),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [syncKey, plan.dates, plan.materials]);

  // ESC 关闭 + 焦点管理与恢复
  useEffect(() => {
    const prevActive = (document.activeElement as HTMLElement | null) ?? null;
    const restoreTo = triggerRef?.current ?? prevActive;
    dialogRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (restoreTo && typeof restoreTo.focus === "function") {
        window.setTimeout(() => restoreTo.focus(), 0);
      }
    };
  }, [onClose, triggerRef]);

  const prospectiveCustomMaterials = useMemo(() => {
    const base = mode === "supplement" ? (activeExisting?.customMaterials ?? []) : [];
    const additions = plan.materials
      .filter((m) => checkedMaterialKeys.has(m.key) && m.willAddAsCustom)
      .map((m) => ({ label: m.label }));
    return [...base, ...additions];
  }, [mode, activeExisting, plan.materials, checkedMaterialKeys]);

  const liveLimitIssues = useMemo(
    () =>
      detectFollowedItemLimitIssues({
        customMaterials: prospectiveCustomMaterials,
        note: activeExisting?.note ?? "",
        importedNote: includeImportedNote ? plan.importedNotePreview : "",
        relatedLinks: activeExisting?.relatedLinks,
      }),
    [
      prospectiveCustomMaterials,
      activeExisting,
      includeImportedNote,
      plan.importedNotePreview,
    ],
  );

  const toggleDate = (field: TrackedDateField) => {
    setCheckedDateFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  };

  const toggleMaterial = (key: string) => {
    setCheckedMaterialKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const canConfirm =
    !plan.requiresBatchSelection &&
    liveLimitIssues.length === 0 &&
    (mode !== "template" || /^\d{4}$/.test(targetAdmissionYear.trim()));

  const confirmLabel =
    mode === "reference"
      ? "确认收藏作参考"
      : mode === "template"
        ? "确认创建新届模板"
        : mode === "supplement"
          ? "确认补充到已有记录"
          : mode === "new_batch"
            ? "确认新增独立批次"
            : "确认加入申请";

  const handleConfirm = () => {
    if (!canConfirm || submittingRef.current) return;
    submittingRef.current = true;
    try {
      const applied = applyImportSelection(
        program,
        plan,
        {
          mode,
          selectedBatchId: selectedBatchId || null,
          selectedDateFields: Array.from(checkedDateFields),
          selectedMaterialKeys: Array.from(checkedMaterialKeys),
          includeImportedNote,
          targetAdmissionYear: mode === "template" ? targetAdmissionYear.trim() : undefined,
          targetCohort: mode === "template" ? targetCohort.trim() : undefined,
          batchLabelOverride: batchLabelOverride.trim() || undefined,
          nowOrDateKey: nowSnapshot,
        },
        activeExisting,
      );
      if (applied.limitIssues.length > 0) {
        notify(applied.limitIssues[0]);
        submittingRef.current = false;
        return;
      }
      const saved = upsertImportedApplication(applied.nextItem);
      setSavedResult({
        id: saved.id,
        created: saved.created,
        addedMaterials: applied.addedMaterials,
        updatedDates: applied.updatedDates.length,
      });
      notify(
        mode === "reference"
          ? `已收藏作参考：${program.schoolName}（未创建过期任务）`
          : mode === "template"
            ? `已创建 ${targetAdmissionYear} 级模板：${program.schoolName}`
            : saved.created
              ? `已导入申请：${program.schoolName}（新增 ${applied.addedMaterials} 项材料）`
              : `已更新申请：${program.schoolName}（新增 ${applied.addedMaterials} 项材料）`,
      );
    } finally {
      window.setTimeout(() => {
        submittingRef.current = false;
      }, 300);
    }
  };

  return (
    <div
      className="modal-backdrop modal-center import-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="import-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`导入项目：${program.schoolName} ${program.collegeName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <div className="import-head-identity">
            <SchoolEmblem
              institutionId={program.institutionId}
              name={program.schoolName}
              size={36}
            />
            <div>
              <p className="eyebrow">
                {program.institutionId} {program.schoolName} · {program.collegeName}
                {" · "}
                {program.level === "college" ? "学院级" : "校级"}
              </p>
              <h3>{program.title}</h3>
            </div>
          </div>
          <button
            type="button"
            className="close-button"
            onClick={onClose}
            aria-label="关闭导入预览"
          >
            ×
          </button>
        </div>

        <div className="import-source-strip">
          <span className={`tag ${status.badgeClass}`}>{status.label}</span>
          <span className="tag">原公告 {program.admissionYear} 级</span>
          <span className="subtle-meta nowrap-date">核验 {program.verifiedAt}</span>
          {program.announcementUrl ? (
            <a
              href={program.announcementUrl}
              target="_blank"
              rel="noreferrer"
              className="subtle-link"
            >
              查看官方原文 ↗
            </a>
          ) : (
            <span className="tag tag-status-warn">原文待补</span>
          )}
        </div>

        {savedResult ? (
          <div className="import-done-panel">
            <h4>
              {mode === "reference"
                ? "已收藏作参考"
                : mode === "template"
                  ? "已生成新届申请模板"
                  : savedResult.created
                    ? "已加入申请工作台"
                    : "已补充到已有申请"}
            </h4>
            <p className="subtle-meta">
              新增材料 <strong>{savedResult.addedMaterials}</strong> 项 · 写入日期{" "}
              <strong>{savedResult.updatedDates}</strong> 项。
              {mode === "reference" && "（未产生过期任务、日历事件或提醒。）"}
            </p>
            <div className="import-modal-actions">
              <button type="button" className="secondary-button" onClick={onClose}>
                留在本页
              </button>
              <Link
                href={`/saved?focus=${encodeURIComponent(savedResult.id)}`}
                className="primary-button"
                onClick={onClose}
              >
                查看申请 →
              </Link>
            </div>
          </div>
        ) : (
          <div className="import-modal-body">
            {/* 模式切换 */}
            <div className="pill-filter-row" role="tablist" aria-label="导入方式">
              {existingInstances.length > 0 && (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "supplement"}
                    className={`pill-btn ${mode === "supplement" ? "active" : ""}`}
                    onClick={() => setMode("supplement")}
                  >
                    补充到已有 ({existingInstances.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "new_batch"}
                    className={`pill-btn ${mode === "new_batch" ? "active" : ""}`}
                    onClick={() => setMode("new_batch")}
                  >
                    新增批次
                  </button>
                </>
              )}
              {existingInstances.length === 0 && (
                <>
                  {status.isHistorical ? (
                    <>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "reference"}
                        className={`pill-btn ${mode === "reference" ? "active" : ""}`}
                        onClick={() => setMode("reference")}
                      >
                        收藏作参考
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "template"}
                        className={`pill-btn ${mode === "template" ? "active" : ""}`}
                        onClick={() => setMode("template")}
                      >
                        用作新申请模板
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "apply"}
                        className={`pill-btn ${mode === "apply" ? "active" : ""}`}
                        onClick={() => setMode("apply")}
                      >
                        加入申请
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "reference"}
                        className={`pill-btn ${mode === "reference" ? "active" : ""}`}
                        onClick={() => setMode("reference")}
                      >
                        仅收藏作参考
                      </button>
                    </>
                  )}
                </>
              )}
              {existingInstances.length > 0 && status.isHistorical && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "template"}
                  className={`pill-btn ${mode === "template" ? "active" : ""}`}
                  onClick={() => setMode("template")}
                >
                  用作新申请模板
                </button>
              )}
            </div>

            {mode === "supplement" && existingInstances.length > 1 && (
              <label className="field-block">
                <span>选择要补充的已有申请实例</span>
                <select
                  value={selectedTargetId}
                  onChange={(e) => setSelectedTargetId(e.target.value)}
                >
                  {existingInstances.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.batchLabel || "未命名批次"} · {inst.admissionYear ?? "年份未填"}级 ·{" "}
                      {inst.appStatus || "待关注"}（材料 {inst.customMaterials?.length ?? 0} 项自定义）
                    </option>
                  ))}
                </select>
              </label>
            )}

            {mode === "new_batch" && (
              <label className="field-block">
                <span>新批次名称</span>
                <input
                  type="text"
                  placeholder="例如：预推免第二批 / 直博专项"
                  value={batchLabelOverride}
                  onChange={(e) => setBatchLabelOverride(e.target.value)}
                />
              </label>
            )}

            {mode === "template" && (
              <div className="import-template-box">
                <p className="subtle-meta" style={{ margin: "0 0 8px" }}>
                  原项目为 <strong>{program.admissionYear} 级</strong>，模板保留出处，绝不自动推算下一年日期。请明确选择目标届别：
                </p>
                <div className="import-two-col">
                  <label className="field-block">
                    <span>目标入学年份 *</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="例如：2028"
                      value={targetAdmissionYear}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^0-9]/g, "").slice(0, 4);
                        setTargetAdmissionYear(v);
                        if (v.length === 4) setTargetCohort(`${v}届`);
                      }}
                    />
                  </label>
                  <label className="field-block">
                    <span>面向毕业届别</span>
                    <input
                      type="text"
                      placeholder="例如：2028届"
                      value={targetCohort}
                      onChange={(e) => setTargetCohort(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            )}

            {plan.batches.length > 0 && (
              <fieldset className="import-section">
                <legend>1. 选择批次（多批次必须先选）</legend>
                <div className="import-batch-list">
                  {plan.batches.map((b) => (
                    <label key={b.id} className="import-radio-row">
                      <input
                        type="radio"
                        name={`batch-${program.id}`}
                        checked={selectedBatchId === b.id}
                        onChange={() => setSelectedBatchId(b.id)}
                      />
                      <span>
                        <strong>{b.label}</strong>
                        <span className="subtle-meta">
                          {" "}
                          · 材料截止 {b.materialDeadlineDate ?? "未明确"} · 面试{" "}
                          {b.interviewDate ?? "未明确"}
                          {b.note ? `（${b.note}）` : ""}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                {plan.requiresBatchSelection && (
                  <p className="form-error" style={{ margin: "6px 0 0" }}>
                    请先选择一个具体批次后再确认导入，避免把其他批次日期误套用到本申请。
                  </p>
                )}
              </fieldset>
            )}

            {/* 日期预览 */}
            <fieldset className="import-section">
              <legend>时间节点（报名 / 材料 / 面试分开）</legend>
              {plan.requiresBatchSelection ? (
                <p className="subtle-meta">选择批次后显示对应时间节点。</p>
              ) : (
                <div className="import-check-list">
                  {plan.dates.map((d) => {
                    const checked = checkedDateFields.has(d.field);
                    const disabled = !d.incomingDate;
                    return (
                      <label
                        key={d.field}
                        className={`import-check-row ${disabled ? "disabled" : ""}`}
                      >
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked && !disabled}
                          onChange={() => toggleDate(d.field)}
                        />
                        <div className="import-check-text">
                          <div>
                            <strong>{d.label}</strong>：{d.displayText}
                            {d.isHistorical && (
                              <span className="tag" style={{ marginLeft: 6 }}>
                                历史日期默认不导入
                              </span>
                            )}
                            {d.diffKind === "conflict" && (
                              <span className="tag tag-status-warn" style={{ marginLeft: 6 }}>
                                保留既有 {d.existingDate}
                                {d.existingTime ? ` ${d.existingTime}` : ""}
                              </span>
                            )}
                            {d.diffKind === "same" && (
                              <span className="tag" style={{ marginLeft: 6 }}>
                                与现有相同
                              </span>
                            )}
                          </div>
                          {d.note && <div className="subtle-meta">{d.note}</div>}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              {status.isHistorical && mode === "reference" && (
                <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
                  收藏作参考默认不创建任何过期任务、日历事件或提醒。
                </p>
              )}
            </fieldset>

            {/* 材料预览 */}
            <fieldset className="import-section">
              <legend>
                申请材料（共 {plan.materials.length} 条可勾选项
                {mode === "supplement" && activeExisting
                  ? `，当前已有 ${activeExisting.customMaterials?.length ?? 0} 项自定义`
                  : ""}
                ）
              </legend>
              {plan.materialNotice && (
                <p className="program-material-notice subtle-meta" style={{ margin: "0 0 8px" }}>
                  <strong>核验提示：</strong>
                  {plan.materialNotice}
                </p>
              )}
              {plan.materials.length === 0 ? (
                <p className="subtle-meta" style={{ margin: 0 }}>
                  当前通知仅提供查阅原文提示，无虚构必交项，不计入材料完成分母。
                </p>
              ) : (
                <div className="import-check-list">
                  {plan.materials.map((m) => {
                    const meta = REQUIREMENT_LEVEL_META[m.requirement];
                    const checked = checkedMaterialKeys.has(m.key);
                    const disabled = !m.willAddAsCustom;
                    return (
                      <label
                        key={m.key}
                        className={`import-check-row ${disabled ? "disabled" : ""}`}
                      >
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked && !disabled}
                          onChange={() => toggleMaterial(m.key)}
                        />
                        <div className="import-check-text">
                          <div>
                            <span className={`tag ${meta.badgeClass}`} style={{ marginRight: 6 }}>
                              {meta.label}
                            </span>
                            <span>{m.label}</span>
                          </div>
                          <div className="subtle-meta">
                            {m.existingMatch === "exact_custom" && "已存在同名自定义材料，自动跳过"}
                            {m.existingMatch === "exact_builtin" &&
                              `已对应通用内置项「${m.mappedBuiltinLabel}」，不重复创建`}
                            {m.existingMatch === "ambiguous_builtin" &&
                              `涉及内置项「${m.mappedBuiltinLabel}」，勾选后作为细则条目保留份数/职称/签章`}
                            {m.existingMatch === "ambiguous_custom" &&
                              `与现有「${m.matchedLabel}」相近，请确认是否另行保留`}
                            {m.existingMatch === "none" && "作为自定义细则材料导入（保留原文）"}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>

            {/* 导入备注 */}
            <fieldset className="import-section">
              <legend>导入备注（与私人备注严格分开）</legend>
              <label className="import-check-row">
                <input
                  type="checkbox"
                  checked={includeImportedNote}
                  onChange={(e) => setIncludeImportedNote(e.target.checked)}
                />
                <div className="import-check-text">
                  <div className="subtle-meta">{plan.importedNotePreview}</div>
                  {activeExisting?.note && (
                    <div className="subtle-meta" style={{ marginTop: 4 }}>
                      既有私人备注将被原样保留，绝不覆盖或重复追加。
                    </div>
                  )}
                </div>
              </label>
            </fieldset>

            {liveLimitIssues.length > 0 && (
              <div className="import-warning-box" role="alert">
                <strong>保存前提醒（严禁静默截断，当前上限 {CUSTOM_MATERIALS_MAX} 项）：</strong>
                <ul>
                  {liveLimitIssues.map((msg) => (
                    <li key={msg}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="import-modal-actions">
              <button type="button" className="secondary-button" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={!canConfirm}
                onClick={handleConfirm}
              >
                {confirmLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
