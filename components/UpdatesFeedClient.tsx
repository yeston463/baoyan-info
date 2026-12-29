"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import { SchoolEmblem } from "./SchoolEmblem";

type UpdateItem = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe211: boolean;
  moe985: boolean;
  doubleFirstClass: boolean;
  sourceUrl: string;
  title: string;
  articleUrl: string;
  publishedAtRaw: string | null;
  firstSeenAt: string;
};

export function UpdatesFeedClient() {
  const { items: followedItems } = useFollowedColleges();
  const [rows, setRows] = useState<UpdateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [onlyFollowed, setOnlyFollowed] = useState(false);
  const [keyword, setKeyword] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/updates?limit=120")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: UpdateItem[] } | null) => {
        if (!cancelled) {
          setRows(payload?.data ?? []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const followedSchoolIds = useMemo(
    () => new Set(followedItems.map((i) => i.institutionId)),
    [followedItems],
  );

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (onlyFollowed && !followedSchoolIds.has(r.institutionId)) return false;
      if (tokens.length > 0) {
        const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [rows, onlyFollowed, followedSchoolIds, keyword]);

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">合规版官网更新监测 · 仅提示新标题</p>
          <h1>近期官网推免 / 研招公告动态</h1>
          <p className="section-lead">
            定时巡检允许公开访问、无拦截的高校官方研招页面，只记录新增公告标题与原文链接，<strong>绝不提取或猜测截止日期</strong>；具体时间与报考要求请点开原文核对。
          </p>
        </div>
        <Link href="/saved" className="secondary-button">
          我的申请台账 →
        </Link>
      </div>

      <div className="callout-warning">
        <strong>诚实边界说明</strong>
        <p>
          部分高校官网启用 WAF（403/412）或仅通过微信公众号发布通知，未纳入自动监测（绝不绕过限制）；建议搭配各校「官方微信公众号」置顶关注。
        </p>
      </div>

      <div className="toolbar-card coverage-toolbar">
        <div className="saved-actions-row">
          <input
            type="search"
            className="toolbar-search"
            placeholder="搜学校或公告关键词（如：夏令营、推免、直博、北大）"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="筛选官网更新动态"
          />
          <button
            type="button"
            className={`toggle-chip ${onlyFollowed ? "active" : ""}`}
            aria-pressed={onlyFollowed}
            onClick={() => setOnlyFollowed((v) => !v)}
          >
            仅看我关注的学校 ({followedSchoolIds.size})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="drawer-skeleton" aria-busy="true">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
          <div className="skeleton-line" />
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">—</div>
          <h3>{onlyFollowed ? "你关注的学校暂无新监测到的公开公告" : "暂无匹配的官网动态"}</h3>
          <p>
            可取消「仅看我关注的学校」浏览全部监测高校，或直接前往院校导航进入官网查看。
          </p>
          <div className="empty-actions">
            {onlyFollowed && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => setOnlyFollowed(false)}
              >
                查看全部动态
              </button>
            )}
            <Link href="/" className="primary-button">
              返回院校导航 →
            </Link>
          </div>
        </div>
      ) : (
        <ul className="updates-feed-list">
          {visible.map((item) => (
            <li key={item.id} className="update-feed-card">
              <div className="update-feed-head">
                <div className="inst-title-row compact">
                  <SchoolEmblem
                    institutionId={item.institutionId}
                    name={item.schoolName}
                    size={28}
                  />
                  <Link href={`/schools/${item.institutionId}`} className="update-school-link">
                    <strong>
                      {item.institutionId} {item.schoolName}
                    </strong>
                  </Link>
                  {item.moe985 && <span className="tag tag-accent">985</span>}
                  {!item.moe985 && item.moe211 && <span className="tag">211</span>}
                  {!item.moe211 && item.doubleFirstClass && (
                    <span className="tag tag-accent">双一流</span>
                  )}
                </div>
                <span className="subtle-meta">
                  {item.publishedAtRaw
                    ? `原文标注 ${item.publishedAtRaw}`
                    : `首次发现 ${item.firstSeenAt.slice(0, 10)}`}
                </span>
              </div>
              <a
                href={item.articleUrl}
                target="_blank"
                rel="noreferrer"
                className="update-title-link"
              >
                {item.title} ↗
              </a>
              <div className="update-feed-meta">
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="subtle-link"
                >
                  来源列表页 ↗
                </a>
                <Link href={`/schools/${item.institutionId}`} className="subtle-link">
                  本校全部院系 →
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
