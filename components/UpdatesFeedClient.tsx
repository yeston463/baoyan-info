"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import {
  buildAnnouncementSourceKey,
  useFollowedColleges,
} from "@/lib/followed-store";
import {
  classifyUpdateDates,
  sortUpdates,
  type UpdateFilterTab,
  type UpdateSortMode,
} from "@/lib/updates-date";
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
  publishedDateKey?: string | null;
  firstSeenAt: string;
  lastCheckedAt?: string;
  isPublishedToday?: boolean;
  isPublished7d?: boolean;
  isCollectedToday?: boolean;
  isHistorical?: boolean;
  isDateUnknown?: boolean;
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
  const router = useRouter();
  const {
    items: followedItems,
    addApplication,
    attachRelatedAnnouncement,
    findBySource,
  } = useFollowedColleges();
  const { readIds, markRead, markAllRead } = useReadUpdates();
  const { notify } = useUserStore();

  const [rows, setRows] = useState<UpdateItem[]>([]);
  const [totalInDb, setTotalInDb] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<UpdateFilterTab>("all");
  const [sortMode, setSortMode] = useState<UpdateSortMode>("official");
  const [keyword, setKeyword] = useState("");
  const [channelSummary, setChannelSummary] = useState<ChannelSummary | null>(null);
  const [showPendingSchools, setShowPendingSchools] = useState(false);
  const [feedbackSchool, setFeedbackSchool] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/updates?limit=200").then((res) => (res.ok ? res.json() : null)),
      fetch("/api/channels/summary").then((res) => (res.ok ? res.json() : null)),
    ])
      .then(([updPayload, chPayload]) => {
        if (cancelled) return;
        const p = updPayload as { data?: UpdateItem[]; totalInDb?: number } | null;
        const list = p?.data ?? [];
        setRows(list);
        setTotalInDb(p?.totalInDb ?? list.length);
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

  // 统一基于「官网发布日期」与「本站首次发现」两套独立维度计算标志
  const normalizedRows = useMemo(() => {
    return rows.map((r) => {
      const flags = classifyUpdateDates(
        {
          publishedAtRaw: r.publishedAtRaw,
          publishedDateKey: r.publishedDateKey,
          firstSeenAt: r.firstSeenAt,
        },
        todayKey,
      );
      return {
        ...r,
        publishedDateKey: flags.publishedDateKey,
        collectedDateKey: flags.collectedDateKey,
        isPublishedToday: flags.isPublishedToday,
        isPublished7d: flags.isPublished7d,
        isCollectedToday: flags.isCollectedToday,
        isHistorical: flags.isHistorical,
        isDateUnknown: flags.isDateUnknown,
      };
    });
  }, [rows, todayKey]);

  const counts = useMemo(() => {
    let followed = 0;
    let publishedToday = 0;
    let published7d = 0;
    let collectedToday = 0;
    let unread = 0;
    let tuimian = 0;
    let camp = 0;
    let unknownDate = 0;
    for (const r of normalizedRows) {
      if (followedSchoolIds.has(r.institutionId)) followed += 1;
      if (r.isPublishedToday) publishedToday += 1;
      if (r.isPublished7d) published7d += 1;
      if (r.isCollectedToday) collectedToday += 1;
      if (!readIds.has(r.id)) unread += 1;
      if (TUIMIAN_RE.test(r.title)) tuimian += 1;
      if (CAMP_RE.test(r.title)) camp += 1;
      if (r.isDateUnknown) unknownDate += 1;
    }
    return {
      followed,
      publishedToday,
      published7d,
      collectedToday,
      unread,
      tuimian,
      camp,
      unknownDate,
    };
  }, [normalizedRows, followedSchoolIds, readIds]);

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = normalizedRows.filter((r) => {
      if (activeTab === "followed" && !followedSchoolIds.has(r.institutionId)) {
        return false;
      }
      if (activeTab === "publishedToday" && !r.isPublishedToday) return false;
      if (activeTab === "published7d" && !r.isPublished7d) return false;
      if (activeTab === "collectedToday" && !r.isCollectedToday) return false;
      if (activeTab === "unread" && readIds.has(r.id)) return false;
      if (activeTab === "tuimian" && !TUIMIAN_RE.test(r.title)) return false;
      if (activeTab === "camp" && !CAMP_RE.test(r.title)) return false;
      if (activeTab === "unknownDate" && !r.isDateUnknown) return false;
      if (tokens.length > 0) {
        const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    return sortUpdates(filtered, sortMode);
  }, [normalizedRows, activeTab, followedSchoolIds, readIds, keyword, sortMode]);

  const handleAddOrView = (item: (typeof normalizedRows)[number]) => {
    const sourceKey = buildAnnouncementSourceKey(item.institutionId, item.articleUrl);
    const existing = findBySource(item.institutionId, item.articleUrl, sourceKey);
    if (existing) {
      markRead(item.id);
      router.push(`/saved?focus=${encodeURIComponent(existing.id)}`);
      return;
    }
    const batch = inferBatchLabelFromTitle(item.title);
    const res = addApplication({
      id: `upd-${item.institutionId}-${item.id.slice(0, 12)}`,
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
      sourceKey,
      url: item.articleUrl,
      tierTag: "",
      appStatus: "待关注",
      note: `来自官网动态：${item.title}（请核对原文后自填截止日期）`,
      materials: {},
    });
    markRead(item.id);
    if (res.created) {
      notify(`已加入意向关注：${item.schoolName}（截止日期请以原文为准后自填）`);
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  const channelPct =
    channelSummary && channelSummary.totalSchools > 0
      ? ((channelSummary.schoolsWithChannel / channelSummary.totalSchools) * 100).toFixed(1)
      : null;

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">合规版官网动态 · 分清「官网发布日」与「本站收录日」</p>
          <h1>近期官网推免 / 研招公告动态</h1>
          <p className="section-lead">
            定时检查允许公开访问的高校研招页面，只记录公告标题、原文链接与官网自带日期，<strong>绝不提取或猜测截止日期</strong>；旧公告仅作历史参考，不据此标注“正在报名”。
          </p>
        </div>
        <div className="school-detail-actions">
          {counts.unread > 0 && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                markAllRead(normalizedRows.map((r) => r.id));
                notify(`已将当前 ${counts.unread} 条动态标为已读`);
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

      {/* 多维筛选标签 + 排序 + 搜索 */}
      <div className="toolbar-card coverage-toolbar">
        <div className="pill-filter-row" role="tablist" aria-label="官网动态分类">
          {(
            [
              ["all", `全部动态 (${normalizedRows.length})`],
              ["followed", `我的关注 (${counts.followed})`],
              ["unread", `未读动态 (${counts.unread})`],
              ["publishedToday", `今日发布 (${counts.publishedToday})`],
              ["published7d", `近7天发布 (${counts.published7d})`],
              ["collectedToday", `本站今日收录 (${counts.collectedToday})`],
              ["tuimian", `推免相关 (${counts.tuimian})`],
              ["camp", `夏令营相关 (${counts.camp})`],
              ["unknownDate", `日期未明确 (${counts.unknownDate})`],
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
          <select
            className="tier-select"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as UpdateSortMode)}
            aria-label="公告排序方式"
          >
            <option value="official">排序：按官网发布日期（未知置后）</option>
            <option value="collected">排序：按本站新收录</option>
          </select>
        </div>
        <p className="subtle-meta" style={{ margin: "8px 0 0" }}>
          统计范围：全库已收录 {totalInDb} 条公开公告（当前加载 {normalizedRows.length} 条 · 北京时间 {todayKey}）。未收录不代表高校未发布。
        </p>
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
            {activeTab === "publishedToday"
              ? "今日暂无可确认官网当天发布的新公告"
              : activeTab === "published7d"
                ? "近 7 天内暂无可确认官网发布的公开公告"
                : activeTab === "followed"
                  ? "你关注的学校近期暂未监测到新公开公告"
                  : activeTab === "unread"
                    ? "当前列表均已阅读"
                    : "暂无匹配的官网动态"}
          </h3>
          <p>
            可切换至「全部动态」或「本站今日收录」查看已收录历史公告，或直接访问目标校官网核对。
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
            const sourceKey = buildAnnouncementSourceKey(item.institutionId, item.articleUrl);
            const existing = findBySource(item.institutionId, item.articleUrl, sourceKey);
            const sameSchoolApps = followedItems.filter(
              (f) => f.institutionId === item.institutionId && f.id !== existing?.id,
            );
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
                    {item.isHistorical && (
                      <span className="tag">历史通知</span>
                    )}
                    {item.isDateUnknown && (
                      <span className="tag">日期未明确</span>
                    )}
                    {isUnread && <span className="tag tag-status-warn">未读</span>}
                  </div>
                  <div className="update-date-stack subtle-meta">
                    <span>
                      官网发布：
                      <strong>{item.publishedDateKey ?? item.publishedAtRaw ?? "未明确"}</strong>
                    </span>
                    <span>
                      · 本站收录：{item.collectedDateKey ?? item.firstSeenAt.slice(0, 10)}
                    </span>
                  </div>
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
                    className={`follow-btn ${existing ? "active" : ""}`}
                    onClick={() => handleAddOrView(item)}
                  >
                    {existing ? "✓ 已加入 · 查看申请" : "+ 加入申请"}
                  </button>
                  {sameSchoolApps.length > 0 && !existing && (
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => {
                        const target = sameSchoolApps[0];
                        const ok = attachRelatedAnnouncement(target.id, {
                          title: item.title,
                          url: item.articleUrl,
                        });
                        markRead(item.id);
                        notify(
                          ok
                            ? `已作为补充公告关联至「${target.schoolName}·${target.unitName}」`
                            : "该公告已关联",
                        );
                      }}
                    >
                      关联到「{sameSchoolApps[0].unitName}」
                    </button>
                  )}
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
