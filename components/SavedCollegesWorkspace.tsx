"use client";

import Link from "next/link";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import {
  type FollowTierTag,
  type FollowedCollegeItem,
  useFollowedColleges,
} from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";
import { SchoolEmblem } from "./SchoolEmblem";

const TIER_TAGS: Array<{ value: FollowTierTag; label: string }> = [
  { value: "", label: "未分级" },
  { value: "冲刺", label: "冲刺" },
  { value: "稳妥", label: "稳妥" },
  { value: "保底", label: "保底" },
];

function daysSinceDateKey(dateKey: string | null, todayKey: string): number | null {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const a = Date.parse(`${dateKey}T00:00:00+08:00`);
  const b = Date.parse(`${todayKey}T00:00:00+08:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

const UNIT_TYPE_LABELS: Record<string, string> = {
  tuimian_column: "推免专栏",
  college: "学院",
  department: "系",
  institute: "研究院/所",
  medical_school: "医学院/部",
  affiliated_hospital: "附属医院",
  graduate_school: "研究生院",
  campus_graduate_office: "分校区研办",
};

export function SavedCollegesWorkspace() {
  const {
    items,
    toggleCheckedToday,
    updateNote,
    updateTierTag,
    importItems,
    removeFollow,
    clearAll,
  } = useFollowedColleges();
  const { notify } = useUserStore();
  const [filterMode, setFilterMode] = useState<"all" | "unchecked" | "stale">("all");
  const [tierFilter, setTierFilter] = useState<"all" | FollowTierTag>("all");
  const [groupBySchool, setGroupBySchool] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  const checkedCount = useMemo(
    () => items.filter((item) => item.lastCheckedDate === todayKey).length,
    [items, todayKey],
  );
  const staleCount = useMemo(
    () =>
      items.filter((item) => {
        const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
        return diff === null || diff >= 3;
      }).length,
    [items, todayKey],
  );
  const schoolCount = useMemo(
    () => new Set(items.map((item) => item.institutionId)).size,
    [items],
  );

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      if (filterMode === "unchecked" && item.lastCheckedDate === todayKey) {
        return false;
      }
      if (filterMode === "stale") {
        const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
        if (diff !== null && diff < 3) return false;
      }
      if (tierFilter !== "all" && (item.tierTag ?? "") !== tierFilter) {
        return false;
      }
      if (tokens.length > 0) {
        const hay = [
          item.institutionId,
          item.schoolName,
          item.unitName,
          item.campusName,
          item.url,
          item.note,
          item.tierTag ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [items, filterMode, tierFilter, keyword, todayKey]);

  const groupedVisible = useMemo(() => {
    if (!groupBySchool) return null;
    const map = new Map<
      string,
      { institutionId: string; schoolName: string; rows: FollowedCollegeItem[] }
    >();
    for (const item of visible) {
      const existing = map.get(item.institutionId);
      if (existing) existing.rows.push(item);
      else
        map.set(item.institutionId, {
          institutionId: item.institutionId,
          schoolName: item.schoolName,
          rows: [item],
        });
    }
    return Array.from(map.values()).sort((a, b) =>
      a.institutionId.localeCompare(b.institutionId),
    );
  }, [groupBySchool, visible]);

  const exportMarkdown = async () => {
    const lines = [
      `# 我的关注院系清单（导出日期：${todayKey}）`,
      "",
      ...items.map(
        (item) =>
          `- [${item.lastCheckedDate === todayKey ? "x" : " "}] ${item.tierTag ? `[${item.tierTag}] ` : ""}**${item.institutionId} ${item.schoolName} · ${item.unitName}**（${item.campusName}） — ${item.url}${item.note ? `\n  - 备注：${item.note}` : ""}`,
      ),
      "",
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("已复制 Markdown 关注清单到剪贴板");
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const copyUncheckedUrls = async () => {
    const urls = items
      .filter((item) => item.lastCheckedDate !== todayKey)
      .map((item) => item.url);
    if (urls.length === 0) {
      notify("今日待巡检已全部完成");
      return;
    }
    try {
      await navigator.clipboard.writeText(urls.join("\n"));
      notify(`已复制 ${urls.length} 条今日待巡检官网链接`);
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const exportJsonBackup = () => {
    const payload = {
      version: 1,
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
    notify(`已导出 JSON 备份（${items.length} 项）`);
  };

  const handleImportJson = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown }).items;
      const res = importItems(list);
      notify(`导入完成：新增 ${res.added} 项，跳过重复或无效 ${res.skipped} 项`);
    } catch {
      notify("JSON 文件格式无效，请选择本网站导出的备份文件");
    }
  };

  const renderCard = (item: FollowedCollegeItem) => {
    const checkedToday = item.lastCheckedDate === todayKey;
    const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
    const isStale = diff === null || diff >= 3;
    return (
      <article
        key={item.id}
        className={`app-card followed-card ${!checkedToday && isStale ? "followed-card-stale" : ""}`}
      >
        <div className="app-card-head">
          <div>
            <div className="detail-tags">
              <span className="tag">{item.institutionId}</span>
              {item.moe985 && <span className="tag tag-accent">985</span>}
              {item.moe211 === false ? (
                <>
                  {item.doubleFirstClass && <span className="tag tag-accent">双一流</span>}
                  {item.added2025 && <span className="tag tag-status-open">2025新增</span>}
                </>
              ) : null}
              <span className={`tag ${item.isTuimianColumn ? "tag-accent" : ""}`}>
                {UNIT_TYPE_LABELS[item.unitType] ?? item.unitType}
              </span>
              <span className="tag">{item.campusName}</span>
              {item.tierTag && (
                <span
                  className={`tag tier-badge tier-badge-${item.tierTag}`}
                >
                  {item.tierTag}
                </span>
              )}
              {checkedToday ? (
                <span className="tag tag-status-open">今日已巡检</span>
              ) : diff === null ? (
                <span className="tag stale-badge">尚未巡检</span>
              ) : diff >= 3 ? (
                <span className="tag stale-badge">已 {diff} 天未巡检</span>
              ) : (
                <span className="tag">{diff} 天前巡检</span>
              )}
            </div>
            <div className="inst-title-row compact">
              <SchoolEmblem
                institutionId={item.institutionId}
                name={item.schoolName}
                size={34}
                priority
              />
              <h3>
                {item.schoolName} · {item.unitName}
              </h3>
            </div>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="subtle-link college-link"
            >
              {item.url} ↗
            </a>
          </div>

          <div className="app-head-actions">
            <label className="tier-select-wrap">
              <span className="sr-only">选择院校梯队</span>
              <select
                className="tier-select"
                value={item.tierTag ?? ""}
                onChange={(event) =>
                  updateTierTag(item.id, event.target.value as FollowTierTag)
                }
                aria-label={`${item.schoolName} ${item.unitName} 梯队标签`}
              >
                {TIER_TAGS.map((t) => (
                  <option key={t.value || "none"} value={t.value}>
                    梯队：{t.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={checkedToday ? "secondary-button" : "primary-button"}
              onClick={() => toggleCheckedToday(item.id)}
            >
              {checkedToday ? "✓ 今日已巡检" : "标为今日已巡检"}
            </button>
            <button
              type="button"
              className="subtle-link"
              onClick={() => {
                removeFollow(item.id);
                notify(`已取消关注：${item.schoolName} · ${item.unitName}`);
              }}
            >
              取消关注
            </button>
          </div>
        </div>

        <label className="field-block note-block">
          <span>个人巡检备注</span>
          <input
            type="text"
            placeholder="例如：往年 6 月上旬发夏令营通知，重点看导师名单"
            value={item.note}
            onChange={(event) => updateNote(item.id, event.target.value)}
          />
        </label>
      </article>
    );
  };

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">关注院系 · 保存在当前浏览器</p>
          <h1>我的目标学院与官方入口</h1>
          <p className="section-lead">
            把要重点跟踪的推免专栏和二级学院收藏在这里，每天顺手点开官网巡检一次，再勾选「今日已巡检」。无需登录，数据仅保存在你的浏览器本地。
          </p>
        </div>
        <Link href="/" className="secondary-button">
          ← 返回院校导航
        </Link>
      </div>

      <div className="coverage-kpi-grid" aria-label="关注统计">
        <div className="kpi-card">
          <span>已关注院系 / 专栏</span>
          <strong>{items.length}</strong>
          <small>覆盖 {schoolCount} 所高校</small>
        </div>
        <div className="kpi-card">
          <span>今日已巡检</span>
          <strong>{checkedCount}</strong>
          <small>北京时间 {todayKey}</small>
        </div>
        <div className="kpi-card">
          <span>今日待巡检</span>
          <strong className={items.length - checkedCount > 0 ? "kpi-pending" : undefined}>
            {Math.max(0, items.length - checkedCount)}
          </strong>
          <small>点击直链前往官网核对</small>
        </div>
        <div className="kpi-card">
          <span>超过 3 天 / 未巡检</span>
          <strong className={staleCount > 0 ? "kpi-pending" : undefined}>
            {staleCount}
          </strong>
          <small>支持 JSON 导出与导入备份</small>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={(event) => void handleImportJson(event)}
      />

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">☆</div>
          <h3>还没有关注任何院系或推免专栏</h3>
          <p>
            前往首页「院校导航」搜索学校或学院（如“国科大 计算所”“清华 计算机”），点「☆ 关注」即可加入这里。也可导入此前导出的 JSON 备份。
          </p>
          <div className="empty-actions">
            <Link href="/" className="primary-button">
              去院校导航收藏院系 →
            </Link>
            <button
              type="button"
              className="secondary-button"
              onClick={() => fileInputRef.current?.click()}
            >
              导入 JSON 备份
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="toolbar-card coverage-toolbar">
            <div className="navigator-filter-bar">
              <div className="pill-filter-row" role="tablist" aria-label="关注筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "all"}
                  className={`pill-btn ${filterMode === "all" ? "active" : ""}`}
                  onClick={() => setFilterMode("all")}
                >
                  全部 ({items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "unchecked"}
                  className={`pill-btn ${filterMode === "unchecked" ? "active" : ""}`}
                  onClick={() => setFilterMode("unchecked")}
                >
                  今日待巡检 ({Math.max(0, items.length - checkedCount)})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "stale"}
                  className={`pill-btn ${filterMode === "stale" ? "active" : ""}`}
                  onClick={() => setFilterMode("stale")}
                >
                  需重点巡检 ({staleCount})
                </button>
              </div>

              <div className="pill-filter-row" aria-label="梯队筛选">
                <button
                  type="button"
                  className={`toggle-chip ${tierFilter === "all" ? "active" : ""}`}
                  onClick={() => setTierFilter("all")}
                >
                  全部梯队
                </button>
                {TIER_TAGS.map((t) => (
                  <button
                    key={t.value || "none"}
                    type="button"
                    className={`toggle-chip ${tierFilter === t.value ? "active" : ""}`}
                    onClick={() => setTierFilter(t.value)}
                  >
                    {t.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`toggle-chip ${groupBySchool ? "active" : ""}`}
                  onClick={() => setGroupBySchool((v) => !v)}
                >
                  按学校分组
                </button>
              </div>
            </div>

            <div className="toolbar-filters saved-actions-row">
              <input
                type="search"
                className="toolbar-search"
                placeholder="筛选已关注学校、学院、梯队或备注"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                aria-label="筛选已关注院系"
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => void copyUncheckedUrls()}
              >
                复制待巡检链接
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void exportMarkdown()}
              >
                复制 Markdown
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={exportJsonBackup}
              >
                导出 JSON
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => fileInputRef.current?.click()}
              >
                导入 JSON
              </button>
              {confirmClear ? (
                <button
                  type="button"
                  className="danger-btn outline"
                  onClick={() => {
                    clearAll();
                    setConfirmClear(false);
                    notify("已清空全部关注院系");
                  }}
                >
                  确认清空
                </button>
              ) : (
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setConfirmClear(true)}
                >
                  清空清单
                </button>
              )}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">✓</div>
              <h3>
                {filterMode === "unchecked"
                  ? "今日待巡检已全部完成"
                  : "没有匹配的关注项"}
              </h3>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setFilterMode("all");
                  setTierFilter("all");
                  setKeyword("");
                }}
              >
                查看全部关注项
              </button>
            </div>
          ) : groupedVisible ? (
            <div className="grouped-schools-wrap">
              {groupedVisible.map((grp) => (
                <section key={grp.institutionId} className="group-school-block">
                  <div className="group-school-head">
                    <SchoolEmblem
                      institutionId={grp.institutionId}
                      name={grp.schoolName}
                      size={28}
                      priority
                    />
                    <strong>
                      {grp.institutionId} {grp.schoolName}
                    </strong>
                    <span className="subtle-meta">{grp.rows.length} 项</span>
                  </div>
                  <div className="app-cards-list">{grp.rows.map(renderCard)}</div>
                </section>
              ))}
            </div>
          ) : (
            <div className="app-cards-list">{visible.map(renderCard)}</div>
          )}
        </>
      )}
    </section>
  );
}
