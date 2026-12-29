"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import {
  buildAnnouncementSourceKey,
  useFollowedColleges,
} from "@/lib/followed-store";
import {
  classifyUpdateDates,
  sortUpdates,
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

type PrimaryScope = "all" | "followed" | "unread" | "sinceLast";
type TimeFilter = "all" | "publishedToday" | "published7d" | "collectedToday" | "unknownDate";
type TypeFilter = "all" | "tuimian" | "camp";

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
  const {
    baselineInitialized,
    initBaselineIfNeeded,
    lastVisitAt,
    touchLastVisit,
    isUnread,
    markRead,
    markAllRead,
  } = useReadUpdates();
  const { notify } = useUserStore();

  const [rows, setRows] = useState<UpdateItem[]>([]);
  const [totalInDb, setTotalInDb] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [scope, setScope] = useState<PrimaryScope>("all");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [sortMode, setSortMode] = useState<UpdateSortMode>("official");
  const [keyword, setKeyword] = useState("");
  const [channelSummary, setChannelSummary] = useState<ChannelSummary | null>(null);
  const [feedbackSchool, setFeedbackSchool] = useState<{
    id: string;
    name: string;
  } | null>(null);
  // 保存本次进页面前的上次访问时间（避免 effect 更新后丢失比较基准）
  const [visitCutoff] = useState<string>(() => lastVisitAt);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [updRes, chRes] = await Promise.all([
        fetch("/api/updates?limit=200", { cache: "no-store" }),
        fetch("/api/channels/summary"),
      ]);
      if (!updRes.ok) {
        setLoadFailed(true);
        setLoading(false);
        return;
      }
      const updPayload = (await updRes.json()) as {
        data?: UpdateItem[];
        totalInDb?: number;
      };
      const list = updPayload.data ?? [];
      setRows(list);
      setTotalInDb(updPayload.totalInDb ?? list.length);
      // 首次访问建立历史基线，避免把全部历史公告当成未读提醒
      initBaselineIfNeeded(list.map((d) => d.id));
      touchLastVisit();

      if (chRes.ok) {
        const chPayload = (await chRes.json()) as ChannelSummary;
        setChannelSummary(chPayload);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [initBaselineIfNeeded, touchLastVisit]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const [updRes, chRes] = await Promise.all([
          fetch("/api/updates?limit=200", { cache: "no-store" }),
          fetch("/api/channels/summary"),
        ]);
        if (cancelled) return;
        if (!updRes.ok) {
          setLoadFailed(true);
          setLoading(false);
          return;
        }
        const updPayload = (await updRes.json()) as {
          data?: UpdateItem[];
          totalInDb?: number;
        };
        const list = updPayload.data ?? [];
        setRows(list);
        setTotalInDb(updPayload.totalInDb ?? list.length);
        initBaselineIfNeeded(list.map((d) => d.id));
        touchLastVisit();
        if (chRes.ok) {
          setChannelSummary((await chRes.json()) as ChannelSummary);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [initBaselineIfNeeded, touchLastVisit]);

  const followedSchoolIds = useMemo(
    () => new Set(followedItems.map((i) => i.institutionId)),
    [followedItems],
  );

  const monitoredSchoolIds = useMemo(
    () => new Set(rows.map((r) => r.institutionId)),
    [rows],
  );

  // 检查是否关注了未纳入自动动态监测的学校（用于区分“无新动态”与“来源未覆盖”）
  const unmonitoredFollowed = useMemo(
    () =>
      Array.from(followedSchoolIds).filter(
        (id) => /^\d{3}$/.test(id) && !monitoredSchoolIds.has(id),
      ),
    [followedSchoolIds, monitoredSchoolIds],
  );

  const normalizedRows = useMemo(() => {
    const cutoffMs = visitCutoff ? Date.parse(visitCutoff) : Number.NaN;
    return rows.map((r) => {
      const flags = classifyUpdateDates(
        {
          publishedAtRaw: r.publishedAtRaw,
          publishedDateKey: r.publishedDateKey,
          firstSeenAt: r.firstSeenAt,
        },
        todayKey,
      );
      const seenMs = Date.parse(r.firstSeenAt);
      const isSinceLast =
        !Number.isNaN(cutoffMs) && !Number.isNaN(seenMs) && seenMs > cutoffMs;
      return {
        ...r,
        publishedDateKey: flags.publishedDateKey,
        collectedDateKey: flags.collectedDateKey,
        isPublishedToday: flags.isPublishedToday,
        isPublished7d: flags.isPublished7d,
        isCollectedToday: flags.isCollectedToday,
        isHistorical: flags.isHistorical,
        isDateUnknown: flags.isDateUnknown,
        isSinceLast,
      };
    });
  }, [rows, todayKey, visitCutoff]);

  const counts = useMemo(() => {
    let followed = 0;
    let unread = 0;
    let sinceLast = 0;
    let publishedToday = 0;
    let published7d = 0;
    let collectedToday = 0;
    let unknownDate = 0;
    for (const r of normalizedRows) {
      if (followedSchoolIds.has(r.institutionId)) followed += 1;
      if (isUnread(r.id)) unread += 1;
      if (r.isSinceLast) sinceLast += 1;
      if (r.isPublishedToday) publishedToday += 1;
      if (r.isPublished7d) published7d += 1;
      if (r.isCollectedToday) collectedToday += 1;
      if (r.isDateUnknown) unknownDate += 1;
    }
    return {
      followed,
      unread,
      sinceLast,
      publishedToday,
      published7d,
      collectedToday,
      unknownDate,
    };
  }, [normalizedRows, followedSchoolIds, isUnread]);

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = normalizedRows.filter((r) => {
      if (scope === "followed" && !followedSchoolIds.has(r.institutionId)) return false;
      if (scope === "unread" && !isUnread(r.id)) return false;
      if (scope === "sinceLast" && !r.isSinceLast) return false;
      if (timeFilter === "publishedToday" && !r.isPublishedToday) return false;
      if (timeFilter === "published7d" && !r.isPublished7d) return false;
      if (timeFilter === "collectedToday" && !r.isCollectedToday) return false;
      if (timeFilter === "unknownDate" && !r.isDateUnknown) return false;
      if (typeFilter === "tuimian" && !TUIMIAN_RE.test(r.title)) return false;
      if (typeFilter === "camp" && !CAMP_RE.test(r.title)) return false;
      if (tokens.length > 0) {
        const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    return sortUpdates(filtered, sortMode);
  }, [normalizedRows, scope, followedSchoolIds, isUnread, timeFilter, typeFilter, keyword, sortMode]);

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
      campusName: "官方公告",
      unitName: "校级研招公告",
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
      notify(`已加入意向关注：${item.schoolName}（截止日期请以原文为准）`);
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  const resetFilters = () => {
    setScope("all");
    setTimeFilter("all");
    setTypeFilter("all");
    setKeyword("");
  };

  const channelPct =
    channelSummary && channelSummary.totalSchools > 0
      ? ((channelSummary.schoolsWithChannel / channelSummary.totalSchools) * 100).toFixed(1)
      : null;

  return (
    <section className="page-section updates-compact-page">
      {/* 紧凑页头：390×844 第一屏直出公告 */}
      <div className="updates-head-compact">
        <h1>官网动态</h1>
        {counts.unread > 0 && (
          <button
            type="button"
            className="secondary-button compact-btn"
            onClick={() => {
              markAllRead(visible.map((r) => r.id));
              notify(`已将当前筛选的 ${visible.filter((r) => isUnread(r.id)).length} 条标为已读`);
            }}
          >
            当前标为已读 ({visible.filter((r) => isUnread(r.id)).length})
          </button>
        )}
      </div>

      {/* 紧凑筛选工具栏：整行搜索 + 关注/全部/未读 + 时间/类型/排序 */}
      <div className="toolbar-card updates-toolbar-compact">
        <input
          type="search"
          className="toolbar-search"
          placeholder="搜学校或公告关键词（如：夏令营、推免、浙大）"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label="筛选官网更新动态"
        />

        <div className="pill-filter-row" role="tablist" aria-label="动态范围">
          <button
            type="button"
            role="tab"
            aria-selected={scope === "followed"}
            className={`pill-btn ${scope === "followed" ? "active" : ""}`}
            onClick={() => setScope("followed")}
          >
            我的关注 ({counts.followed})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "all"}
            className={`pill-btn ${scope === "all" ? "active" : ""}`}
            onClick={() => setScope("all")}
          >
            全部 ({normalizedRows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "unread"}
            className={`pill-btn ${scope === "unread" ? "active" : ""}`}
            onClick={() => setScope("unread")}
          >
            未读 ({counts.unread})
          </button>
          {visitCutoff && (
            <button
              type="button"
              role="tab"
              aria-selected={scope === "sinceLast"}
              className={`pill-btn ${scope === "sinceLast" ? "active" : ""}`}
              onClick={() => setScope("sinceLast")}
            >
              上次后新增 ({counts.sinceLast})
            </button>
          )}
        </div>

        <div className="updates-select-row">
          <select
            className="compact-filter-select"
            value={timeFilter}
            onChange={(e) => setTimeFilter(e.target.value as TimeFilter)}
            aria-label="按时间筛选"
          >
            <option value="all">时间：全部</option>
            <option value="publishedToday">今日发布 ({counts.publishedToday})</option>
            <option value="published7d">近7天发布 ({counts.published7d})</option>
            <option value="collectedToday">本站今日收录 ({counts.collectedToday})</option>
            <option value="unknownDate">日期未明确 ({counts.unknownDate})</option>
          </select>

          <select
            className="compact-filter-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            aria-label="按公告类型筛选"
          >
            <option value="all">类型：全部</option>
            <option value="tuimian">推免 / 预推免</option>
            <option value="camp">夏令营 / 暑校</option>
          </select>

          <select
            className="compact-filter-select"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as UpdateSortMode)}
            aria-label="公告排序方式"
          >
            <option value="official">官网发布日期 ↓</option>
            <option value="collected">本站新收录 ↓</option>
          </select>

          {(scope !== "all" || timeFilter !== "all" || typeFilter !== "all" || keyword.trim()) && (
            <button type="button" className="subtle-link" onClick={resetFilters}>
              清空
            </button>
          )}
        </div>
      </div>

      {/* 公告列表（首屏立即可见） */}
      {loading ? (
        <div className="drawer-skeleton" aria-busy="true">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
          <div className="skeleton-line" />
        </div>
      ) : loadFailed ? (
        <div className="empty-state">
          <div className="empty-mark">!</div>
          <h3>公告加载失败</h3>
          <p>请检查网络后重试，或直接从「院校导航」进入学校官网查看。</p>
          <div className="empty-actions">
            <button type="button" className="primary-button" onClick={() => void loadData()}>
              重试加载
            </button>
            <Link href="/" className="secondary-button">
              前往院校导航 →
            </Link>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">—</div>
          <h3>
            {scope === "followed" && unmonitoredFollowed.length > 0 && counts.followed === 0
              ? "你关注的学校暂未纳入自动动态监测"
              : scope === "unread" && baselineInitialized
                ? "暂无新的未读公告"
                : timeFilter === "publishedToday"
                  ? "今日暂无确认当天发布的新公告"
                  : "当前筛选条件下没有公告"}
          </h3>
          <p>
            {scope === "followed" && unmonitoredFollowed.length > 0
              ? "部分学校官网限制自动访问或仅通过公众号发布，未收录不代表高校未发布。请直接打开学校官网或关注官微。"
              : "未收录不代表高校未发布；你可以切换筛选条件或直接前往学校官网核对。"}
          </p>
          <div className="empty-actions">
            {scope === "followed" && unmonitoredFollowed.length > 0 && (
              <Link href={`/schools/${unmonitoredFollowed[0]}`} className="primary-button">
                查看关注学校官网 →
              </Link>
            )}
            <button type="button" className="secondary-button" onClick={resetFilters}>
              查看全部公告
            </button>
          </div>
        </div>
      ) : (
        <ul className="updates-feed-list">
          {visible.map((item) => {
            const unread = isUnread(item.id);
            const isFollowedSchool = followedSchoolIds.has(item.institutionId);
            const sourceKey = buildAnnouncementSourceKey(item.institutionId, item.articleUrl);
            const existing = findBySource(item.institutionId, item.articleUrl, sourceKey);
            const sameSchoolApps = followedItems.filter(
              (f) => f.institutionId === item.institutionId && f.id !== existing?.id,
            );
            return (
              <li
                key={item.id}
                className={`update-feed-card ${unread ? "update-feed-unread" : "update-feed-read"}`}
              >
                <div className="update-feed-head">
                  <div className="inst-title-row compact">
                    <SchoolEmblem
                      institutionId={item.institutionId}
                      name={item.schoolName}
                      size={24}
                    />
                    <Link
                      href={`/schools/${item.institutionId}`}
                      className="update-school-link"
                    >
                      <strong>{item.schoolName}</strong>
                    </Link>
                    <span className="tag">校级公告</span>
                    {isFollowedSchool && (
                      <span className="tag tag-status-open">已关注学校</span>
                    )}
                    {item.isHistorical && <span className="tag">历史参考</span>}
                    {item.isDateUnknown && <span className="tag">日期未明确</span>}
                    {unread && <span className="tag tag-status-warn">新</span>}
                  </div>
                  <div className="update-date-stack subtle-meta">
                    <span>
                      官网：<strong>{item.publishedDateKey ?? item.publishedAtRaw ?? "未明确"}</strong>
                    </span>
                    <span>
                      · 收录：{item.collectedDateKey ?? item.firstSeenAt.slice(0, 10)}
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
                  <a
                    href={item.articleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="subtle-link"
                    onClick={() => markRead(item.id)}
                  >
                    查看原文 ↗
                  </a>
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
                  {unread && (
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => markRead(item.id)}
                    >
                      已读
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 折叠区：统计范围、官方渠道完整度与技术说明（置于公告列表下方） */}
      <details className="updates-meta-disclosure">
        <summary>
          收录说明与待补充渠道
          {channelSummary
            ? `（已收录 ${channelSummary.schoolsWithChannel}/${channelSummary.totalSchools} 所报名系统或公众号 · 统计 ${totalInDb} 条公告）`
            : ""}
        </summary>

        <div className="updates-disclosure-body">
          <p className="subtle-meta">
            统计范围：全库已收录 {totalInDb} 条公开公告（北京时间 {todayKey}）。首次打开仅将当前历史公告建立为已读基线，后续新收录且命中你关注学校的公告才会在导航显示红点。<strong>未收录不代表高校未发布。</strong>
          </p>

          {channelSummary && (
            <div className="channel-completeness-inner">
              <div className="channel-completeness-head">
                <strong>
                  官方报名系统与公众号覆盖：{channelSummary.schoolsWithChannel} /{" "}
                  {channelSummary.totalSchools} 所（{channelPct}%）
                </strong>
                <span className="subtle-meta">
                  报名系统 {channelSummary.schoolsWithPortal} 所 · 公众号{" "}
                  {channelSummary.schoolsWithWechat} 所
                </span>
              </div>
              <div className="kanban-progress-bar" aria-hidden="true">
                <div
                  className="kanban-progress-fill"
                  style={{ width: `${Math.min(100, Number(channelPct ?? 0))}%` }}
                />
              </div>

              <div className="pending-channels-grid">
                {channelSummary.pendingTopSchools.map((s) => (
                  <div key={s.id} className="pending-channel-item">
                    <div>
                      <Link href={`/schools/${s.id}`} className="update-school-link">
                        <strong>
                          {s.id} {s.schoolName}
                        </strong>
                      </Link>
                      <span className="subtle-meta"> · {s.province}</span>
                    </div>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() => setFeedbackSchool({ id: s.id, name: s.schoolName })}
                    >
                      + 补充入口
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="subtle-meta">
            技术说明：仅检查允许公开访问的研招页面；部分站点开启防火墙拦截（如 403/412 或 TLS 校验受限）或仅通过微信公众号发布，本站不绕过访问限制。具体报考要求与截止时间请以原文为准。
          </p>
        </div>
      </details>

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
