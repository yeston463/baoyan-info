"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import { useFollowedColleges } from "@/lib/followed-store";
import { useReadUpdates } from "@/lib/updates-read-store";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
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

type ChannelSummary = {
  totalSchools: number;
  schoolsWithChannel: number;
  schoolsWithPortal: number;
  schoolsWithWechat: number;
  totalChannels: number;
  pendingTopSchools: Array<{
    id: string;
    schoolName: string;
    province: string;
    moe985: boolean;
    moe211: boolean;
    doubleFirstClass: boolean;
  }>;
};

type FeedTab = "all" | "followed" | "today" | "7d" | "unread" | "tuimian" | "camp";

const TUIMIAN_RE = /推免|推荐免试|接收.*免试|预推免/;
const CAMP_RE = /夏令营|暑期学校|暑期研学|开放日/;

function inferBatchLabelFromTitle(title: string): string {
  if (/夏令营/.test(title)) return "夏令营";
  if (/预推免/.test(title)) return "预推免";
  if (/直博/.test(title)) return "直博";
  if (/推免|推荐免试/.test(title)) return "九推/推免";
  return "";
}

export function UpdatesFeedClient() {
  const { items: followedItems, addApplication } = useFollowedColleges();
  const { readIds, markRead, markAllRead } = useReadUpdates();
  const { notify } = useUserStore();

  const [rows, setRows] = useState<UpdateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<FeedTab>("all");
  const [keyword, setKeyword] = useState("");
  const [channelSummary, setChannelSummary] = useState<ChannelSummary | null>(null);
  const [showPendingSchools, setShowPendingSchools] = useState(false);
  const [feedbackSchool, setFeedbackSchool] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);
  const sevenDaysAgoMs = useMemo(() => {
    const startOfToday = Date.parse(`${todayKey}T00:00:00+08:00`);
    return Number.isNaN(startOfToday) ? 0 : startOfToday - 6 * 86_400_000;
  }, [todayKey]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/updates?limit=120").then((res) => (res.ok ? res.json() : null)),
      fetch("/api/channels/summary").then((res) => (res.ok ? res.json() : null)),
    ])
      .then(([updPayload, chPayload]) => {
        if (cancelled) return;
        const list = (updPayload as { data?: UpdateItem[] } | null)?.data ?? [];
        setRows(list);
        if (chPayload && typeof chPayload === "object") {
          setChannelSummary(chPayload as ChannelSummary);
        }
        setLoading(false);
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

  const counts = useMemo(() => {
    let followed = 0;
    let today = 0;
    let week = 0;
    let unread = 0;
    let tuimian = 0;
    let camp = 0;
    for (const r of rows) {
      if (followedSchoolIds.has(r.institutionId)) followed += 1;
      const seenDate = toBeijingDateKey(new Date(r.firstSeenAt));
      if (seenDate === todayKey || r.publishedAtRaw === todayKey) today += 1;
      const ts = Date.parse(r.firstSeenAt);
      if (!Number.isNaN(ts) && ts >= sevenDaysAgoMs) week += 1;
      if (!readIds.has(r.id)) unread += 1;
      if (TUIMIAN_RE.test(r.title)) tuimian += 1;
      if (CAMP_RE.test(r.title)) camp += 1;
    }
    return { followed, today, week, unread, tuimian, camp };
  }, [rows, followedSchoolIds, todayKey, sevenDaysAgoMs, readIds]);

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (activeTab === "followed" && !followedSchoolIds.has(r.institutionId)) {
        return false;
      }
      if (activeTab === "today") {
        const seenDate = toBeijingDateKey(new Date(r.firstSeenAt));
        if (seenDate !== todayKey && r.publishedAtRaw !== todayKey) return false;
      }
      if (activeTab === "7d") {
        const ts = Date.parse(r.firstSeenAt);
        if (Number.isNaN(ts) || ts < sevenDaysAgoMs) return false;
      }
      if (activeTab === "unread" && readIds.has(r.id)) {
        return false;
      }
      if (activeTab === "tuimian" && !TUIMIAN_RE.test(r.title)) {
        return false;
      }
      if (activeTab === "camp" && !CAMP_RE.test(r.title)) {
        return false;
      }
      if (tokens.length > 0) {
        const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [rows, activeTab, followedSchoolIds, todayKey, sevenDaysAgoMs, readIds, keyword]);

  const handleAddFromUpdate = (item: UpdateItem) => {
    const batch = inferBatchLabelFromTitle(item.title);
    addApplication({
      id: `upd-${item.institutionId}-${item.id.slice(0, 10)}`,
      institutionId: item.institutionId,
      schoolName: item.schoolName,
      moe211: item.moe211,
      moe985: item.moe985,
      doubleFirstClass: item.doubleFirstClass,
      campusName: "官方动态",
      unitName: "研招官方公告",
      unitType: "tuimian_column",
      isTuimianColumn: true,
      batchLabel: batch || undefined,
      url: item.articleUrl,
      tierTag: "",
      appStatus: "待关注",
      note: `来自官网动态：${item.title}（请核对原文后自填截止日期）`,
      materials: {},
    });
    markRead(item.id);
    notify(
      `已加入「我的申请工作台」：${item.schoolName}（截止日期请以原文为准后自行填写）`,
    );
  };

  const channelPct =
    channelSummary && channelSummary.totalSchools > 0
      ? ((channelSummary.schoolsWithChannel / channelSummary.totalSchools) * 100).toFixed(1)
      : null;

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">合规版官网更新监测 · 与我的关注实时联动</p>
          <h1>近期官网推免 / 研招公告动态</h1>
          <p className="section-lead">
            定时巡检允许公开访问的高校官方研招页面，只记录新增公告标题与原文链接，<strong>绝不提取或猜测截止日期</strong>；发现匹配项目后可一键加入「申请工作台」并自行填报时间节点。
          </p>
        </div>
        <div className="school-detail-actions">
          {counts.unread > 0 && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                markAllRead(rows.map((r) => r.id));
                notify(`已将全部 ${counts.unread} 条动态标为已读`);
              }}
            >
              全部标为已读 ({counts.unread})
            </button>
          )}
          <Link href="/saved" className="primary-button">
            我的申请工作台 →
          </Link>
        </div>
      </div>

      {/* 官方渠道完整度统计与待补充入口 */}
      {channelSummary && (
        <section className="channel-completeness-card" aria-label="官方渠道完整度">
          <div className="channel-completeness-head">
            <div>
              <strong>
                官方预报名系统与公众号完整度：{channelSummary.schoolsWithChannel} /{" "}
                {channelSummary.totalSchools} 所（{channelPct}%）
              </strong>
              <p className="subtle-meta">
                已核验收录 {channelSummary.totalChannels} 条渠道（预报名系统{" "}
                {channelSummary.schoolsWithPortal} 所 · 官方公众号{" "}
                {channelSummary.schoolsWithWechat} 所）。部分校级官网开启 WAF 拦截，建议优先补充目标校的官方公众号与报名系统。
              </p>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setShowPendingSchools((v) => !v)}
            >
              {showPendingSchools
                ? "收起待补充清单 ▲"
                : `查看热门待补充学校 (${channelSummary.pendingTopSchools.length}) ▼`}
            </button>
          </div>
          <div className="kanban-progress-bar" aria-hidden="true">
            <div
              className="kanban-progress-fill"
              style={{ width: `${Math.min(100, Number(channelPct ?? 0))}%` }}
            />
          </div>

          {showPendingSchools && (
            <div className="pending-channels-grid">
              {channelSummary.pendingTopSchools.map((s) => (
                <div key={s.id} className="pending-channel-item">
                  <div>
                    <Link href={`/schools/${s.id}`} className="update-school-link">
                      <strong>
                        {s.id} {s.schoolName}
                      </strong>
                    </Link>
                    <span className="subtle-meta">
                      {" "}
                      · {s.province} {s.moe985 ? "985" : s.moe211 ? "211" : "双一流"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="subtle-link"
                    onClick={() => setFeedbackSchool({ id: s.id, name: s.schoolName })}
                  >
                    + 补充系统/公众号
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="callout-warning">
        <strong>诚实边界说明</strong>
        <p>
          部分高校官网启用 WAF（403/412）或仅通过微信公众号发布通知，未纳入自动监测（绝不绕过限制）；所有公告均链接至官方原文，不自动推断截止日期。
        </p>
      </div>

      {/* 多维筛选标签 + 搜索 */}
      <div className="toolbar-card coverage-toolbar">
        <div className="pill-filter-row" role="tablist" aria-label="官网动态分类">
          {(
            [
              ["all", `全部动态 (${rows.length})`],
              ["followed", `我的关注 (${counts.followed})`],
              ["unread", `未读动态 (${counts.unread})`],
              ["today", `今日更新 (${counts.today})`],
              ["7d", `最近 7 天 (${counts.week})`],
              ["tuimian", `推免相关 (${counts.tuimian})`],
              ["camp", `夏令营相关 (${counts.camp})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              className={`pill-btn ${activeTab === key ? "active" : ""}`}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="saved-actions-row" style={{ marginTop: "10px" }}>
          <input
            type="search"
            className="toolbar-search"
            placeholder="搜学校或公告关键词（如：夏令营、推免、直博、北大、浙大）"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="筛选官网更新动态"
          />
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
          <h3>
            {activeTab === "followed"
              ? "你关注的学校近期暂未监测到新公开公告"
              : activeTab === "unread"
                ? "所有动态均已阅读"
                : "暂无匹配的官网动态"}
          </h3>
          <p>
            可切换回「全部动态」浏览已监测高校，或直接前往院校导航与目标校公众号查看最新公告。
          </p>
          <div className="empty-actions">
            {activeTab !== "all" && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => setActiveTab("all")}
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
          {visible.map((item) => {
            const isUnread = !readIds.has(item.id);
            const isFollowedSchool = followedSchoolIds.has(item.institutionId);
            return (
              <li
                key={item.id}
                className={`update-feed-card ${isUnread ? "update-feed-unread" : "update-feed-read"}`}
              >
                <div className="update-feed-head">
                  <div className="inst-title-row compact">
                    <SchoolEmblem
                      institutionId={item.institutionId}
                      name={item.schoolName}
                      size={28}
                    />
                    <Link
                      href={`/schools/${item.institutionId}`}
                      className="update-school-link"
                    >
                      <strong>
                        {item.institutionId} {item.schoolName}
                      </strong>
                    </Link>
                    {item.moe985 && <span className="tag tag-accent">985</span>}
                    {!item.moe985 && item.moe211 && <span className="tag">211</span>}
                    {!item.moe211 && item.doubleFirstClass && (
                      <span className="tag tag-accent">双一流</span>
                    )}
                    {isFollowedSchool && (
                      <span className="tag tag-status-open">已关注学校</span>
                    )}
                    {isUnread && <span className="tag tag-status-warn">未读</span>}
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
                  onClick={() => markRead(item.id)}
                >
                  {item.title} ↗
                </a>
                <div className="update-feed-meta">
                  <button
                    type="button"
                    className="follow-btn"
                    onClick={() => handleAddFromUpdate(item)}
                  >
                    + 加入申请工作台
                  </button>
                  {isUnread && (
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => markRead(item.id)}
                    >
                      标为已读
                    </button>
                  )}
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
            );
          })}
        </ul>
      )}

      {feedbackSchool && (
        <FeedbackModal
          institutionId={feedbackSchool.id}
          schoolName={feedbackSchool.name}
          onClose={() => setFeedbackSchool(null)}
        />
      )}
    </section>
  );
}
