"use client";

import { useState } from "react";
import type { FollowedCollegeItem } from "@/lib/followed-store";
import { ALLOWED_APP_STATUSES, type AppStatus } from "@/lib/validation";
import {
  type ConflictInfo,
  getDeadlineUrgency,
  getEffectiveMaterials,
  getKanbanStage,
  KANBAN_STAGES,
  type KanbanStageKey,
} from "@/lib/workbench";
import { SchoolEmblem } from "../SchoolEmblem";

const MOBILE_STAGE_LABELS: Record<KanbanStageKey, string> = {
  intent: "意向",
  preparing: "准备",
  submitted: "等待",
  assessment: "考核",
  closed: "结束",
};

export function KanbanPanel({
  items,
  todayKey,
  conflicts,
  onChangeStatus,
  onJumpEdit,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  onChangeStatus: (id: string, status: AppStatus) => void;
  onJumpEdit: (id: string) => void;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<KanbanStageKey | null>(null);
  const [mobileStage, setMobileStage] = useState<KanbanStageKey>("preparing");

  return (
    <div className="kanban-wrapper">
      {/* 移动端阶段 Tab 切换（避免依赖横向拖拽） */}
      <div className="kanban-mobile-tabs" role="tablist" aria-label="手机端看板阶段切换">
        {KANBAN_STAGES.map((stage) => {
          const count = items.filter((i) => getKanbanStage(i.appStatus) === stage.key).length;
          return (
            <button
              key={stage.key}
              type="button"
              role="tab"
              aria-selected={mobileStage === stage.key}
              className={`pill-btn ${mobileStage === stage.key ? "active" : ""}`}
              onClick={() => setMobileStage(stage.key)}
            >
              {MOBILE_STAGE_LABELS[stage.key]} {count}
            </button>
          );
        })}
      </div>

      <div className="kanban-board" role="region" aria-label="申请进度看板">
        {KANBAN_STAGES.map((stage) => {
          const colItems = items.filter((i) => getKanbanStage(i.appStatus) === stage.key);
          const isOver = dragOverStage === stage.key;
          const hideOnMobile = mobileStage !== stage.key;
          return (
            <section
              key={stage.key}
              className={`kanban-column ${isOver ? "kanban-column-over" : ""} ${hideOnMobile ? "kanban-col-hide-mobile" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverStage !== stage.key) setDragOverStage(stage.key);
              }}
              onDragLeave={() => {
                if (dragOverStage === stage.key) setDragOverStage(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const droppedId = e.dataTransfer.getData("text/plain") || draggingId;
                setDraggingId(null);
                setDragOverStage(null);
                if (!droppedId) return;
                const target = items.find((i) => i.id === droppedId);
                if (!target) return;
                if (getKanbanStage(target.appStatus) !== stage.key) {
                  onChangeStatus(droppedId, stage.defaultStatus);
                }
              }}
            >
              <header className="kanban-col-head">
                <strong>{stage.title}</strong>
                <span className="kanban-col-count">{colItems.length}</span>
              </header>

              <div className="kanban-cards">
                {colItems.length === 0 ? (
                  <p className="kanban-empty">拖拽卡片到这里或用卡片菜单切换状态</p>
                ) : (
                  colItems.map((item) => {
                    const mat = getEffectiveMaterials(item);
                    const pct =
                      mat.total > 0 ? Math.round((mat.done / mat.total) * 100) : 0;
                    const urgency = getDeadlineUrgency(item, todayKey);
                    const cf = conflicts.get(item.id);

                    return (
                      <article
                        key={item.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggingId(item.id);
                          e.dataTransfer.setData("text/plain", item.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDragOverStage(null);
                        }}
                        className={`kanban-card ${draggingId === item.id ? "dragging" : ""} ${cf ? "kanban-card-conflict" : ""}`}
                      >
                        <div className="kanban-card-top">
                          <div className="inst-title-row compact">
                            <SchoolEmblem
                              institutionId={item.institutionId}
                              name={item.schoolName}
                              size={24}
                            />
                            <strong>{item.schoolName}</strong>
                          </div>
                          {item.tierTag && (
                            <span className={`tag tier-badge tier-badge-${item.tierTag}`}>
                              {item.tierTag}
                            </span>
                          )}
                        </div>

                        <div className="kanban-card-unit">
                          {item.unitName}
                          {item.batchLabel && (
                            <span className="subtle-meta"> · {item.batchLabel}</span>
                          )}
                        </div>

                        <div className="kanban-card-meta">
                          <span className="tag">{item.appStatus || "待关注"}</span>
                          <span className={`tag urgency-pill urgency-${urgency.tone}`}>
                            {urgency.label}
                          </span>
                          {cf && (
                            <span className="tag conflict-badge">
                              ⚠ {cf.level === "exact" ? "时间冲突" : "可能冲突"}
                            </span>
                          )}
                        </div>

                        <div className="kanban-progress-wrap">
                          <div className="kanban-progress-label">
                            <span>材料</span>
                            <span>
                              {mat.done}/{mat.total}
                            </span>
                          </div>
                          <div className="kanban-progress-bar">
                            <div
                              className="kanban-progress-fill"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        <div className="kanban-card-foot">
                          <span className="subtle-meta">
                            {item.personalDeadline
                              ? `截止 ${item.personalDeadline.slice(5)}`
                              : item.interviewDate
                                ? `面试 ${item.interviewDate.slice(5)}`
                                : "未填日期"}
                          </span>
                          <div className="kanban-foot-actions">
                            <select
                              className="kanban-status-select"
                              value={item.appStatus ?? ""}
                              onChange={(e) =>
                                onChangeStatus(item.id, e.target.value as AppStatus)
                              }
                              aria-label={`修改 ${item.schoolName} ${item.unitName} 状态`}
                            >
                              {ALLOWED_APP_STATUSES.map((st) => (
                                <option key={st || "empty"} value={st}>
                                  {st || "待关注"}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="subtle-link"
                              onClick={() => onJumpEdit(item.id)}
                            >
                              编辑
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
