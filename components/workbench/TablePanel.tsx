"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { FollowTierTag, FollowedCollegeItem } from "@/lib/followed-store";
import { ALLOWED_APP_STATUSES, type AppStatus } from "@/lib/validation";
import {
  type ConflictInfo,
  diffDaysBeijing,
  getEffectiveMaterials,
} from "@/lib/workbench";
import { SchoolEmblem } from "../SchoolEmblem";

type SortKey = "savedAt" | "deadline" | "interview" | "school";

export function TablePanel({
  items,
  todayKey,
  conflicts,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onUpdateTier,
  onUpdateTracker,
  onDuplicateBatch,
  onOpenDetail,
  onRemove,
  onBatchStatus,
  onBatchRemove,
  onOpenCompare,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (ids: string[]) => void;
  onUpdateTier: (id: string, tier: FollowTierTag) => void;
  onUpdateTracker: (
    id: string,
    patch: Partial<
      Pick<FollowedCollegeItem, "appStatus" | "personalDeadline" | "interviewDate">
    >,
  ) => void;
  onDuplicateBatch: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onRemove: (id: string) => void;
  onBatchStatus: (ids: string[], status: AppStatus) => void;
  onBatchRemove: (ids: string[]) => void;
  onOpenCompare: () => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("savedAt");
  const [batchStatusVal, setBatchStatusVal] = useState<AppStatus>("已投递");

  const sorted = useMemo(() => {
    const arr = [...items];
    arr.sort((a, b) => {
      if (sortKey === "deadline") {
        return (a.personalDeadline || "9999-99-99").localeCompare(
          b.personalDeadline || "9999-99-99",
        );
      }
      if (sortKey === "interview") {
        return (a.interviewDate || "9999-99-99").localeCompare(
          b.interviewDate || "9999-99-99",
        );
      }
      if (sortKey === "school") {
        return a.institutionId.localeCompare(b.institutionId);
      }
      return b.savedAt.localeCompare(a.savedAt);
    });
    return arr;
  }, [items, sortKey]);

  const allVisibleIds = useMemo(() => sorted.map((i) => i.id), [sorted]);
  const allSelected =
    allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedIds.has(id));
  const selectedArr = Array.from(selectedIds);

  return (
    <div className="table-panel-wrap">
      <div className="table-toolbar">
        <div className="table-sort-group">
          <span className="quick-search-label">排序：</span>
          {(
            [
              ["savedAt", "最近添加"],
              ["deadline", "最近截止"],
              ["interview", "面试日期"],
              ["school", "院校编号"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`toggle-chip ${sortKey === k ? "active" : ""}`}
              onClick={() => setSortKey(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {selectedArr.length > 0 && (
          <div className="table-batch-bar">
            <span className="subtle-meta">已选 {selectedArr.length} 项</span>
            <button
              type="button"
              className="secondary-button"
              disabled={selectedArr.length < 2 || selectedArr.length > 5}
              onClick={onOpenCompare}
              title="勾选 2 至 5 个院系可并排对比"
            >
              横向对比 ({selectedArr.length}/5)
            </button>
            <select
              className="tier-select"
              value={batchStatusVal}
              onChange={(e) => setBatchStatusVal(e.target.value as AppStatus)}
              aria-label="批量修改申请状态"
            >
              {ALLOWED_APP_STATUSES.filter(Boolean).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary-button"
              onClick={() => onBatchStatus(selectedArr, batchStatusVal)}
            >
              批量改状态
            </button>
            <button
              type="button"
              className="subtle-link"
              onClick={() => onBatchRemove(selectedArr)}
            >
              移除选中
            </button>
          </div>
        )}
      </div>

      <div className="workbench-table-scroll">
        <table className="workbench-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => onToggleSelectAll(allVisibleIds)}
                  aria-label="全选当前列表"
                />
              </th>
              <th>院校与学院</th>
              <th>梯队</th>
              <th>申请状态</th>
              <th>截止(自填)</th>
              <th>面试(自填)</th>
              <th>材料</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((item) => {
              const mat = getEffectiveMaterials(item);
              const daysLeft = item.personalDeadline
                ? diffDaysBeijing(item.personalDeadline, todayKey)
                : null;
              const cf = conflicts.get(item.id);
              return (
                <tr key={item.id} className={cf ? "table-row-conflict" : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(item.id)}
                      onChange={() => onToggleSelect(item.id)}
                      aria-label={`选择 ${item.schoolName} ${item.unitName}`}
                    />
                  </td>
                  <td>
                    <div className="inst-title-row compact">
                      <SchoolEmblem
                        institutionId={item.institutionId}
                        name={item.schoolName}
                        size={26}
                      />
                      <div>
                        <div className="table-school-name">
                          {item.institutionId !== "custom" ? (
                            <Link href={`/schools/${item.institutionId}`}>
                              <strong>{item.schoolName}</strong>
                            </Link>
                          ) : (
                            <strong>{item.schoolName}</strong>
                          )}{" "}
                          · {item.unitName}
                          {item.batchLabel && (
                            <span className="tag" style={{ marginLeft: "6px" }}>
                              {item.batchLabel}
                            </span>
                          )}
                        </div>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link table-url-mini"
                        >
                          官网入口 ↗
                        </a>
                      </div>
                    </div>
                  </td>
                  <td>
                    <select
                      className="tier-select compact-select"
                      value={item.tierTag ?? ""}
                      onChange={(e) =>
                        onUpdateTier(item.id, e.target.value as FollowTierTag)
                      }
                      aria-label={`${item.schoolName} 梯队`}
                    >
                      <option value="">未分级</option>
                      <option value="冲刺">冲刺</option>
                      <option value="稳妥">稳妥</option>
                      <option value="保底">保底</option>
                    </select>
                  </td>
                  <td>
                    <select
                      className="tier-select compact-select"
                      value={item.appStatus ?? ""}
                      onChange={(e) =>
                        onUpdateTracker(item.id, {
                          appStatus: e.target.value as AppStatus,
                        })
                      }
                      aria-label={`${item.schoolName} 状态`}
                    >
                      {ALLOWED_APP_STATUSES.map((st) => (
                        <option key={st || "empty"} value={st}>
                          {st || "未设置"}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="date"
                      className="table-date-input"
                      value={item.personalDeadline ?? ""}
                      onChange={(e) =>
                        onUpdateTracker(item.id, {
                          personalDeadline: e.target.value || undefined,
                        })
                      }
                      aria-label={`${item.schoolName} 截止日期`}
                    />
                    {daysLeft !== null && (
                      <div className="table-date-hint">
                        {daysLeft < 0
                          ? `已过 ${Math.abs(daysLeft)} 天`
                          : daysLeft === 0
                            ? "今日截止"
                            : `剩 ${daysLeft} 天`}
                      </div>
                    )}
                  </td>
                  <td>
                    <input
                      type="date"
                      className="table-date-input"
                      value={item.interviewDate ?? ""}
                      onChange={(e) =>
                        onUpdateTracker(item.id, {
                          interviewDate: e.target.value || undefined,
                        })
                      }
                      aria-label={`${item.schoolName} 面试日期`}
                    />
                    {cf && (
                      <div className="table-conflict-hint">
                        ⚠ {cf.exactTimeOverlap ? "时段冲突" : "同日撞车"}
                      </div>
                    )}
                  </td>
                  <td>
                    <span
                      className={`tag ${mat.done === mat.total && mat.total > 0 ? "tag-status-open" : ""}`}
                    >
                      {mat.done}/{mat.total}
                    </span>
                  </td>
                  <td>
                    <div className="table-row-actions">
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() => onOpenDetail(item.id)}
                      >
                        详情
                      </button>
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() => onDuplicateBatch(item.id)}
                        title="为同一学院新增另一批次（如预推免/九推）"
                      >
                        +批次
                      </button>
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() => onRemove(item.id)}
                      >
                        删
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
