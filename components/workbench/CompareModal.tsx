"use client";

import { useEffect, useState } from "react";
import type { FollowedCollegeItem } from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";
import {
  type ConflictInfo,
  diffDaysBeijing,
  getEffectiveMaterials,
} from "@/lib/workbench";
import type { ChannelMetaItem } from "../OfficialChannelsBlock";
import { SchoolEmblem } from "../SchoolEmblem";

export function CompareModal({
  items,
  todayKey,
  conflicts,
  onClose,
}: {
  items: FollowedCollegeItem[];
  todayKey: string;
  conflicts: Map<string, ConflictInfo>;
  onClose: () => void;
}) {
  const { notify } = useUserStore();
  const [channelsByInst, setChannelsByInst] = useState<
    Record<string, ChannelMetaItem[]>
  >({});
  // 手机端默认并排对比前两项，超过 2 项可通过下拉切换
  const [mobLeftId, setMobLeftId] = useState(items[0]?.id ?? "");
  const [mobRightId, setMobRightId] = useState(items[1]?.id ?? items[0]?.id ?? "");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const uniqueInsts = Array.from(
      new Set(items.map((i) => i.institutionId).filter((id) => /^\d{3}$/.test(id))),
    );
    Promise.all(
      uniqueInsts.map(async (iid) => {
        try {
          const res = await fetch(`/api/channels/${encodeURIComponent(iid)}`);
          if (!res.ok) return [iid, []] as const;
          const payload = (await res.json()) as { data?: ChannelMetaItem[] };
          return [iid, payload.data ?? []] as const;
        } catch {
          return [iid, []] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) {
        setChannelsByInst(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [items]);

  const upcomingDays = items
    .map((i) =>
      i.personalDeadline ? diffDaysBeijing(i.personalDeadline, todayKey) : null,
    )
    .filter((d): d is number => d !== null && d >= 0);
  const minUpcoming = upcomingDays.length > 0 ? Math.min(...upcomingDays) : null;

  const mobLeftItem = items.find((i) => i.id === mobLeftId) ?? items[0];
  const mobRightItem = items.find((i) => i.id === mobRightId) ?? items[1] ?? items[0];
  const mobilePair =
    mobLeftItem && mobRightItem && mobLeftItem.id !== mobRightItem.id
      ? [mobLeftItem, mobRightItem]
      : items.slice(0, 2);

  const renderRows = (cols: FollowedCollegeItem[]) => (
    <tbody>
      {/* 关键差异置顶：截止日期 / 面试冲突 / 材料进度 */}
      <tr>
        <th>报名截止(自填)</th>
        {cols.map((item) => {
          const d = item.personalDeadline
            ? diffDaysBeijing(item.personalDeadline, todayKey)
            : null;
          const isEarliest = minUpcoming !== null && d !== null && d === minUpcoming;
          return (
            <td key={item.id} className={isEarliest ? "compare-cell-warn" : undefined}>
              {item.personalDeadline
                ? `${item.personalDeadline}${item.personalDeadlineTime ? ` ${item.personalDeadlineTime}` : ""}`
                : "未填写"}
              {isEarliest && <div className="table-date-hint">★ 最近截止</div>}
            </td>
          );
        })}
      </tr>
      <tr>
        <th>面试时间与冲突</th>
        {cols.map((item) => {
          const cf = conflicts.get(item.id);
          return (
            <td key={item.id} className={cf ? "compare-cell-danger" : undefined}>
              {item.interviewDate
                ? `${item.interviewDate}${item.interviewTime ? ` ${item.interviewTime}` : ""}`
                : "未填写"}
              {cf && (
                <div className="table-conflict-hint">
                  ⚠ {cf.level === "exact" ? "时间冲突" : "可能冲突"}
                </div>
              )}
            </td>
          );
        })}
      </tr>
      <tr>
        <th>材料进度</th>
        {cols.map((item) => {
          const mat = getEffectiveMaterials(item);
          const incomplete = mat.missingLabels.length > 0;
          return (
            <td key={item.id} className={incomplete ? "compare-cell-warn" : undefined}>
              <strong>{mat.displayText}</strong>
              {incomplete && (
                <div className="subtle-meta">
                  缺：{mat.missingLabels.slice(0, 3).join("、")}
                </div>
              )}
              {!mat.usesGeneralTemplate && mat.generalPrepared.done > 0 && (
                <div className="subtle-meta">
                  通用已备 {mat.generalPrepared.done}/{mat.generalPrepared.total} ·{" "}
                  {mat.isSubmitted ? "已标记提交" : "项目未提交"}
                </div>
              )}
            </td>
          );
        })}
      </tr>
      <tr>
        <th>梯队 / 状态</th>
        {cols.map((item) => (
          <td key={item.id}>
            {item.tierTag || "未分级"} / {item.appStatus || "待关注"}
          </td>
        ))}
      </tr>
      <tr>
        <th>院校标签</th>
        {cols.map((item) => (
          <td key={item.id}>
            {item.moe985
              ? "985 / 211"
              : item.moe211
                ? "211"
                : item.doubleFirstClass
                  ? "双一流"
                  : item.isCustom
                    ? "自定义"
                    : "非211推免"}
          </td>
        ))}
      </tr>
      <tr>
        <th>校区与批次</th>
        {cols.map((item) => (
          <td key={item.id}>
            {item.campusName}
            {item.batchLabel ? ` · ${item.batchLabel}` : ""}
          </td>
        ))}
      </tr>
      <tr>
        <th>官方入口</th>
        {cols.map((item) => (
          <td key={item.id}>
            <a href={item.url} target="_blank" rel="noreferrer" className="subtle-link">
              打开直链 ↗
            </a>
          </td>
        ))}
      </tr>
      <tr>
        <th>官方报名系统</th>
        {cols.map((item) => {
          const list = (channelsByInst[item.institutionId] ?? []).filter(
            (c) => c.channelKind === "portal_system",
          );
          return (
            <td key={item.id}>
              {list.length > 0 ? (
                <a
                  href={list[0].value}
                  target="_blank"
                  rel="noreferrer"
                  className="subtle-link"
                >
                  {list[0].label} ↗
                </a>
              ) : (
                <span className="subtle-meta">待补充</span>
              )}
            </td>
          );
        })}
      </tr>
      <tr>
        <th>官方公众号</th>
        {cols.map((item) => {
          const list = (channelsByInst[item.institutionId] ?? []).filter(
            (c) => c.channelKind === "wechat_mp",
          );
          return (
            <td key={item.id}>
              {list.length > 0 ? (
                <button
                  type="button"
                  className="subtle-link"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(list[0].value);
                      notify(`已复制公众号「${list[0].value}」`);
                    } catch {
                      notify(`公众号：${list[0].value}`);
                    }
                  }}
                >
                  复制「{list[0].value}」
                </button>
              ) : (
                <span className="subtle-meta">待补充</span>
              )}
            </td>
          );
        })}
      </tr>
      <tr>
        <th>个人备注</th>
        {cols.map((item) => (
          <td key={item.id}>{item.note || "—"}</td>
        ))}
      </tr>
    </tbody>
  );

  return (
    <div
      className="modal-backdrop feedback-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="compare-modal"
        role="dialog"
        aria-modal="true"
        aria-label="多院系横向对比"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">多院系横向对比（{items.length} 项）</p>
            <h3>截止日期、冲突与材料已置顶</h3>
          </div>
          <button
            type="button"
            className="close-button"
            onClick={onClose}
            aria-label="关闭对比弹窗"
          >
            ×
          </button>
        </div>

        {/* 桌面端：完整 2–5 列横向表格 */}
        <div className="workbench-table-scroll compare-desktop-only" style={{ marginTop: "14px" }}>
          <table className="workbench-table compare-table">
            <thead>
              <tr>
                <th>对比维度</th>
                {items.map((item) => (
                  <th key={item.id}>
                    <div className="inst-title-row compact">
                      <SchoolEmblem
                        institutionId={item.institutionId}
                        name={item.schoolName}
                        size={26}
                      />
                      <div>
                        <strong>{item.schoolName}</strong>
                        <div className="subtle-meta">{item.unitName}</div>
                      </div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            {renderRows(items)}
          </table>
        </div>

        {/* 手机端：固定两列并排，超过 2 项时顶部下拉自由切换 */}
        <div className="compare-mobile-only" style={{ marginTop: "12px" }}>
          {items.length > 2 && (
            <div className="compare-mobile-selectors">
              <select
                value={mobLeftItem?.id ?? ""}
                onChange={(e) => setMobLeftId(e.target.value)}
                aria-label="选择左侧对比院系"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    左：{i.schoolName}·{i.unitName}
                  </option>
                ))}
              </select>
              <select
                value={mobRightItem?.id ?? ""}
                onChange={(e) => setMobRightId(e.target.value)}
                aria-label="选择右侧对比院系"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    右：{i.schoolName}·{i.unitName}
                  </option>
                ))}
              </select>
            </div>
          )}
          <table className="workbench-table compare-table compare-mobile-table">
            <thead>
              <tr>
                <th>维度</th>
                {mobilePair.map((item) => (
                  <th key={item.id}>
                    <strong>{item.schoolName}</strong>
                    <div className="subtle-meta">{item.unitName}</div>
                  </th>
                ))}
              </tr>
            </thead>
            {renderRows(mobilePair)}
          </table>
        </div>
      </div>
    </div>
  );
}
