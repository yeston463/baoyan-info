"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import { useFollowedColleges } from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";
import { SchoolEmblem } from "./SchoolEmblem";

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
  const { items, toggleCheckedToday, updateNote, removeFollow, clearAll } =
    useFollowedColleges();
  const { notify } = useUserStore();
  const [filterMode, setFilterMode] = useState<"all" | "unchecked">("all");
  const [keyword, setKeyword] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  const checkedCount = useMemo(
    () => items.filter((item) => item.lastCheckedDate === todayKey).length,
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
      if (tokens.length > 0) {
        const hay = [
          item.institutionId,
          item.schoolName,
          item.unitName,
          item.campusName,
          item.url,
          item.note,
        ]
          .join(" ")
          .toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [items, filterMode, keyword, todayKey]);

  const exportMarkdown = async () => {
    const lines = [
      `# 我的关注院系清单（导出日期：${todayKey}）`,
      "",
      ...items.map(
        (item) =>
          `- [${item.lastCheckedDate === todayKey ? "x" : " "}] **${item.institutionId} ${item.schoolName} · ${item.unitName}**（${item.campusName}） — ${item.url}${item.note ? `\n  - 备注：${item.note}` : ""}`,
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
          <span>数据保存方式</span>
          <strong>本地</strong>
          <small>可随时导出 Markdown 备份</small>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">☆</div>
          <h3>还没有关注任何院系或推免专栏</h3>
          <p>
            前往首页「院校导航」搜索学校或学院（如“清华 计算机”“复旦 医学院”），点「☆ 关注」即可加入这里。
          </p>
          <div className="empty-actions">
            <Link href="/" className="primary-button">
              去院校导航收藏院系 →
            </Link>
            <Link href="/?tier=withTuimian" className="secondary-button">
              浏览有推免专栏的 54 所高校
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="toolbar-card coverage-toolbar">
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
            </div>

            <div className="toolbar-filters">
              <input
                type="search"
                className="toolbar-search"
                placeholder="筛选已关注学校、学院或备注"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                aria-label="筛选已关注院系"
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => void exportMarkdown()}
              >
                复制 Markdown 清单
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
                  setKeyword("");
                }}
              >
                查看全部关注项
              </button>
            </div>
          ) : (
            <div className="app-cards-list">
              {visible.map((item) => {
                const checkedToday = item.lastCheckedDate === todayKey;
                return (
                  <article key={item.id} className="app-card followed-card">
                    <div className="app-card-head">
                      <div>
                        <div className="detail-tags">
                          <span className="tag">{item.institutionId}</span>
                          {item.moe985 && <span className="tag tag-accent">985</span>}
                          {item.moe211 === false ? (
                            <>
                              {item.doubleFirstClass && (
                                <span className="tag tag-accent">双一流</span>
                              )}
                              {item.added2025 && (
                                <span className="tag tag-status-open">2025新增</span>
                              )}
                            </>
                          ) : null}
                          <span className={`tag ${item.isTuimianColumn ? "tag-accent" : ""}`}>
                            {UNIT_TYPE_LABELS[item.unitType] ?? item.unitType}
                          </span>
                          <span className="tag">{item.campusName}</span>
                          {checkedToday && (
                            <span className="tag tag-status-open">今日已巡检</span>
                          )}
                        </div>
                        <div className="inst-title-row compact">
                          <SchoolEmblem
                            institutionId={item.institutionId}
                            name={item.schoolName}
                            size={34}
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
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
