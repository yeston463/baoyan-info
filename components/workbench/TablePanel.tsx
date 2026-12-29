"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ALLOWED_APP_STATUSES,
  type AppStatus,
  type FollowTierTag,
  type FollowedCollegeItem,
} from "@/lib/validation";
import {
  type ConflictInfo,
  diffDaysBeijing,
  getEffectiveMaterials,
  isIntentStatus,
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
  onStartApplication,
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
  onStartApplication: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onRemove: (id: string) => void;
  onBatchStatus: (ids: string[], status: AppStatus) => void;
  onBatchRemove: (ids: string[]) => void;
  onOpenCompare: () => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("savedAt");
  const [batchStatusVal, setBatchStatusVal] = useState<AppStatus>("已投递");
  const [forceFullTableMobile, setForceFullTableMobile] = useState(false);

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
          <button
            type="button"
            className="toggle-chip mobile-table-toggle"
            onClick={() => setForceFullTableMobile((v) => !v)}
          >
            {forceFullTableMobile ? "切回精简卡" : "切换完整表格"}
          </button>
        </div>

        {selectedArr.length > 0 && (
          <div className="table-batch-bar">
            <span className="subtle-meta">已选 {selectedArr.length} 项</span>
            <button
              type="button"
              className="secondary-button compact-btn"
              disabled={selectedArr.length < 2 || selectedArr.length > 5}
              onClick={onOpenCompare}
              title="勾选 2 至 5 个院系可并排对比"
            >
              对比 ({selectedArr.length}/5)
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
              className="secondary-button compact-btn"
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

      {/* 手机默认精简申请卡（无需横滑即可完成编辑、填日期与勾选对比） */}
      {!forceFullTableMobile && (
        <ul className="mobile-compact-list">
          {sorted.map((item) => {
            const mat = getEffectiveMaterials(item);
            const daysLeft = item.personalDeadline
              ? diffDaysBeijing(item.personalDeadline, todayKey)
              : null;
            const cf = conflicts.get(item.id);
            return (
              <li
                key={`mc-${item.id}`}
                className={`mobile-compact-card ${cf ? "table-row-conflict" : ""}`}
              >
                <div className="mobile-compact-top">
                  <label className="mobile-compact-title">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(item.id)}
                      onChange={() => onToggleSelect(item.id)}
                      aria-label={`选择 ${item.schoolName} ${item.unitName}`}
                    />
                    <SchoolEmblem
                      institutionId={item.institutionId}
                      name={item.schoolName}
                      size={24}
                    />
                    <span>
                      <strong>{item.schoolName}</strong> · {item.unitName}
                    </span>
                  </label>
                  <button
                    type="button"
                    className="secondary-button compact-btn"
                    onClick={() => onOpenDetail(item.id)}
                  >
                    编辑
                  </button>
                </div>

                <div className="detail-tags">
                  {item.batchLabel && <span className="tag tag-accent">{item.batchLabel}</span>}
                  <span className="tag">{item.appStatus || "待关注"}</span>
                  {item.tierTag && <span className="tag">{item.tierTag}</span>}
                  <span className="tag" title={mat.displayText}>
                    材料 {mat.shortText}
                  </span>
                  {cf && (
                    <span className="tag conflict-badge">
                      {cf.level === "exact" ? "时间冲突" : "可能冲突"}
                    </span>
                  )}
                </div>

                <div className="mobile-compact-dates">
                  <label className="mobile-date-field">
                    <span>截止</span>
                    <input
                      type="date"
                      className="table-date-input"
                      value={item.personalDeadline ?? ""}
                      onChange={(e) =>
                        onUpdateTracker(item.id, {
                          personalDeadline: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                  <label className="mobile-date-field">
                    <span>面试</span>
                    <input
                      type="date"
                      className="table-date-input"
                      value={item.interviewDate ?? ""}
                      onChange={(e) =>
                        onUpdateTracker(item.id, {
                          interviewDate: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                </div>

                <div className="mobile-compact-foot">
                  <span className="subtle-meta">
                    {daysLeft !== null
                      ? daysLeft < 0
                        ? `已过期 ${Math.abs(daysLeft)} 天`
                        : daysLeft === 0
                          ? "今天截止"
                          : `剩 ${daysLeft} 天`
                      : "未填截止"}
                  </span>
                  <div className="table-row-actions">
                    {isIntentStatus(item.appStatus) && (
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() => onStartApplication(item.id)}
                      >
                        开始申请
                      </button>
                    )}
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => onDuplicateBatch(item.id)}
                    >
                      +批次
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link"
                    >
                      官网 ↗
                    </a>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 桌面完整表格（手机切换「完整表格」时显示并固定首列） */}
      <div
        className={`desktop-table-wrap ${forceFullTableMobile ? "show-on-mobile" : ""}`}
      >
        {forceFullTableMobile && (
          <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
            提示：表格可左右滑动查看全部列。
          </p>
        )}
        <div className="workbench-table-scroll">
          <table className="workbench-table workbench-table-sticky">
            <thead>
              <tr>
                <th className="sticky-col">
                  <label className="table-head-check">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => onToggleSelectAll(allVisibleIds)}
                      aria-label="全选当前列表"
                    />
                    <span>院校与学院</span>
                  </label>
                </th>
                <th>梯队</th>
                <th>状态</th>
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
                  <tr
                    key={item.id}
                    className={`clickable-row ${cf ? "table-row-conflict" : ""}`}
                    onClick={() => onOpenDetail(item.id)}
                  >
                    <td className="sticky-col">
                      <div className="inst-title-row compact">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(item.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onToggleSelect(item.id)}
                          aria-label={`选择 ${item.schoolName} ${item.unitName}`}
                        />
                        <SchoolEmblem
                          institutionId={item.institutionId}
                          name={item.schoolName}
                          size={26}
                        />
                        <div>
                          <div className="table-school-name">
                            {item.institutionId !== "custom" ? (
                              <Link
                                href={`/schools/${item.institutionId}`}
                                onClick={(e) => e.stopPropagation()}
                              >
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
                            onClick={(e) => e.stopPropagation()}
                          >
                            查看官网 ↗
                          </a>
                        </div>
                      </div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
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
                    <td onClick={(e) => e.stopPropagation()}>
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
                            {st || "待关注"}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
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
                              ? "今天截止"
                              : `剩 ${daysLeft} 天`}
                          {item.personalDeadlineTime ? ` ${item.personalDeadlineTime}` : ""}
                        </div>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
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
                          {cf.level === "exact" ? "时间冲突" : "可能冲突"}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`tag ${mat.isComplete ? "tag-status-open" : ""}`}
                        title={mat.displayText}
                      >
                        {mat.shortText}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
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
    </div>
  );
}
