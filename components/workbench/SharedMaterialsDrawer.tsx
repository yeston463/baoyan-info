"use client";

import { useState } from "react";
import { CORE_SHARED_MATERIALS, useSharedMaterials } from "@/lib/shared-materials-store";
import { useUserStore } from "@/lib/user-store";
import type { FollowedCollegeItem } from "@/lib/validation";
import { isEndedStatus, isIntentStatus, MATERIAL_TEMPLATES } from "@/lib/workbench";

export function SharedMaterialsDrawer({
  items,
  onApplyTemplate,
}: {
  items: FollowedCollegeItem[];
  onApplyTemplate: (itemId: string, labels: string[]) => void;
}) {
  const { readyMap, toggleReady } = useSharedMaterials();
  const { notify } = useUserStore();
  const [open, setOpen] = useState(false);
  const [previewTplIdx, setPreviewTplIdx] = useState<number>(0);
  const [targetAppId, setTargetAppId] = useState<string>("");

  const activeFormal = items.filter(
    (i) => !isEndedStatus(i.appStatus) && !isIntentStatus(i.appStatus),
  );

  const selectedTpl = MATERIAL_TEMPLATES[previewTplIdx] ?? MATERIAL_TEMPLATES[0];
  const resolvedTargetId = targetAppId || activeFormal[0]?.id || items[0]?.id || "";

  return (
    <details
      className="shared-materials-drawer"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="shared-materials-summary">
        <strong>通用材料准备中心</strong>
        <span className="subtle-meta">
          通用底稿{" "}
          {CORE_SHARED_MATERIALS.filter((m) => readyMap[m.id]).length}/
          {CORE_SHARED_MATERIALS.length} · 点此展开核对与模板预览（无文件上传）
        </span>
      </summary>

      <div className="shared-materials-body">
        <p className="subtle-meta" style={{ margin: "0 0 10px" }}>
          严格区分三种状态：<strong>通用底稿已准备</strong>（下方勾选）≠{" "}
          <strong>单个项目已提交</strong>（在卡片内勾选）≠{" "}
          <strong>项目无需提交</strong>（在卡片内点“免”）。仅存本机浏览器，不上传任何文件。
        </p>

        <div className="shared-mat-grid">
          {CORE_SHARED_MATERIALS.map((def) => {
            const ready = Boolean(readyMap[def.id]);
            const neededCount = def.linkedKey
              ? activeFormal.filter((i) => !(i.skippedMaterials ?? []).includes(def.linkedKey!)).length
              : activeFormal.length;
            const submittedCount = def.linkedKey
              ? activeFormal.filter(
                  (i) =>
                    !(i.skippedMaterials ?? []).includes(def.linkedKey!) &&
                    Boolean(i.materials?.[def.linkedKey!]),
                ).length
              : 0;
            const skippedCount = def.linkedKey
              ? activeFormal.filter((i) => (i.skippedMaterials ?? []).includes(def.linkedKey!)).length
              : 0;

            return (
              <div key={def.id} className={`shared-mat-card ${ready ? "ready" : ""}`}>
                <label className="material-check-inner">
                  <input
                    type="checkbox"
                    checked={ready}
                    onChange={() => toggleReady(def.id)}
                  />
                  <strong>{def.label}</strong>
                </label>
                <span className="subtle-meta">{def.note}</span>
                <div className="shared-mat-stats">
                  <span className="tag">{ready ? "通用已备" : "通用未备"}</span>
                  <span className="subtle-meta">
                    {def.linkedKey
                      ? `需交 ${neededCount} · 已交 ${submittedCount} · 免交 ${skippedCount}`
                      : `参考覆盖 ${activeFormal.length} 个进行中项目`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* 模板预览后再套用 */}
        {items.length > 0 && (
          <div className="shared-tpl-preview">
            <strong>模板预览并套用至单个申请：</strong>
            <div className="shared-tpl-controls">
              <select
                value={previewTplIdx}
                onChange={(e) => setPreviewTplIdx(Number(e.target.value))}
                aria-label="选择材料模板"
              >
                {MATERIAL_TEMPLATES.map((t, idx) => (
                  <option key={t.label} value={idx}>
                    {t.label}
                  </option>
                ))}
              </select>
              <select
                value={resolvedTargetId}
                onChange={(e) => setTargetAppId(e.target.value)}
                aria-label="选择目标申请项目"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.schoolName} · {it.unitName}
                    {it.batchLabel ? `（${it.batchLabel}）` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="secondary-button compact-btn"
                disabled={!resolvedTargetId}
                onClick={() => {
                  onApplyTemplate(resolvedTargetId, selectedTpl.items);
                  notify(`已将「${selectedTpl.label}」模板（${selectedTpl.items.length} 项）套用至目标申请`);
                }}
              >
                确认套用
              </button>
            </div>
            <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
              将新增以下自定义检查项（自动跳过已存在项）：{selectedTpl.items.join("、")}
            </p>
          </div>
        )}
      </div>
    </details>
  );
}
