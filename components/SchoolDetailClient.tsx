"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { isLikelyHomepageUrl } from "@/lib/coverage-summary-client";
import { normalizeSearchText } from "@/lib/directory-search";
import { useFollowedColleges } from "@/lib/followed-store";
import { recordRecentSchool } from "@/lib/recent-schools-store";
import type { CoverageDetailResponse } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
import { type ChannelMetaItem, OfficialChannelsBlock } from "./OfficialChannelsBlock";
import { SchoolEmblem } from "./SchoolEmblem";
import { SchoolHistoryTimeline } from "./SchoolHistoryTimeline";

function formatGluedAnnouncementDate(raw: string): string {
  return raw.replace(
    /(^|[^\d])([0-3]\d)(20\d{2})\.(0[1-9]|1[0-2])(?=\s|$)/g,
    "$1$3.$4.$2",
  );
}

const UNIT_TYPE_LABELS: Record<string, string> = {
  all: "全部",
  college: "学院",
  department: "系",
  institute: "研究院/所",
  medical_school: "医学院/部",
  affiliated_hospital: "附属医院",
  graduate_school: "研究生院",
  campus_graduate_office: "分校区研办",
};

const UNIT_FILTER_KEYS = [
  "all",
  "college",
  "department",
  "institute",
  "medical_school",
  "affiliated_hospital",
] as const;

export function SchoolDetailClient({
  detail,
  initialChannels = [],
}: {
  detail: CoverageDetailResponse;
  initialChannels?: ChannelMetaItem[];
}) {
  const [unitFilter, setUnitFilter] = useState<string>("all");
  const [keyword, setKeyword] = useState("");
  const [channels, setChannels] = useState<ChannelMetaItem[]>(initialChannels);
  const [feedbackTarget, setFeedbackTarget] = useState<{
    unitId?: string;
    unitName?: string;
    url?: string;
    defaultKind?: "broken_link" | "portal_system" | "wechat_mp" | "tuimian_column";
  } | null>(null);
  const { isFollowed, toggleFollow, addApplication } = useFollowedColleges();
  const { notify } = useUserStore();

  const { institution } = detail;
  const displayName = institution.currentDisplayName ?? institution.canonicalName;

  useEffect(() => {
    recordRecentSchool(institution.id, displayName);
  }, [institution.id, displayName]);

  // 恢复该校URL里的 ?q= 搜索词，返回时不丢状态
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const initialQ = sp.get("q");
    if (initialQ) {
      window.setTimeout(() => setKeyword(initialQ), 0);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/channels/${encodeURIComponent(institution.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: ChannelMetaItem[] } | null) => {
        if (!cancelled && Array.isArray(payload?.data) && payload.data.length > 0) {
          setChannels(payload.data);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [institution.id]);

  // 严格区分三个核心入口：报名系统 > 研究生招生网 > 学校主页
  const portalSystemEntry = channels.find((c) => c.channelKind === "portal_system");
  const gradSchoolPortalUrl = detail.schoolPortals.find(
    (p) =>
      p.unitType === "graduate_school" || /研招|研究生/.test(p.name),
  )?.sources[0]?.url;
  const rawOfficialUrl = institution.officialPortalUrl;
  const officialIsHomepage = isLikelyHomepageUrl(rawOfficialUrl, institution.rootDomain);
  const yzbUrl = gradSchoolPortalUrl || (!officialIsHomepage ? rawOfficialUrl : undefined);
  const homepageUrl =
    officialIsHomepage
      ? rawOfficialUrl
      : institution.rootDomain
        ? `https://www.${institution.rootDomain.replace(/^www\./, "")}/`
        : undefined;

  const kw = normalizeSearchText(keyword);

  const handleKeywordChange = (next: string) => {
    setKeyword(next);
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (next.trim()) sp.set("q", next);
      else sp.delete("q");
      const qs = sp.toString();
      window.history.replaceState(
        window.history.state,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
      );
    }
  };

  const filteredTuimian = useMemo(() => {
    const list = detail.tuimianColumns ?? [];
    if (!kw) return list;
    const tokens = kw.split(" ").filter(Boolean);
    return list.filter((s) => {
      const hay = normalizeSearchText(`${s.scopeNote ?? ""} ${s.url}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [detail.tuimianColumns, kw]);

  const filteredColleges = useMemo(() => {
    const list = detail.colleges ?? [];
    const tokens = kw ? kw.split(" ").filter(Boolean) : [];
    return list.filter((u) => {
      if (unitFilter !== "all" && u.unitType !== unitFilter) return false;
      if (tokens.length === 0) return true;
      const hay = normalizeSearchText(
        [u.name, u.code ?? "", u.campusName, ...u.sources.map((s) => s.url)].join(" "),
      );
      return tokens.every((t) => hay.includes(t));
    });
  }, [detail.colleges, unitFilter, kw]);

  const unitCounts = useMemo(() => {
    const map: Record<string, number> = { all: detail.colleges.length };
    for (const u of detail.colleges) {
      map[u.unitType] = (map[u.unitType] ?? 0) + 1;
    }
    return map;
  }, [detail.colleges]);

  const handleToggle = (entry: {
    id: string;
    campusName: string;
    unitName: string;
    unitType: string;
    isTuimianColumn: boolean;
    url: string;
  }) => {
    const added = toggleFollow({
      ...entry,
      institutionId: institution.id,
      schoolName: displayName,
      moe211: institution.moe211,
      moe985: institution.moe985,
      doubleFirstClass: institution.doubleFirstClass,
      added2025: institution.added2025,
      appStatus: "待关注",
    });
    notify(
      added
        ? `已加入意向关注：${displayName} · ${entry.unitName}`
        : `已取消关注：${displayName} · ${entry.unitName}`,
    );
  };

  const handleAddApply = (entry: {
    id: string;
    campusName: string;
    unitName: string;
    unitType: string;
    isTuimianColumn: boolean;
    url: string;
  }) => {
    const res = addApplication({
      ...entry,
      institutionId: institution.id,
      schoolName: displayName,
      moe211: institution.moe211,
      moe985: institution.moe985,
      doubleFirstClass: institution.doubleFirstClass,
      added2025: institution.added2025,
      appStatus: "准备材料",
      note: "",
    });
    notify(
      res.created
        ? `已加入正式申请：${displayName} · ${entry.unitName}`
        : `已在申请列表中：${displayName} · ${entry.unitName}`,
    );
  };

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify(`已复制 ${displayName} 详情页链接`);
    } catch {
      notify("复制失败，请直接复制浏览器地址栏");
    }
  };

  const auditErrors = institution.auditErrors ?? [];

  return (
    <section className="page-section school-detail-page">
      <div className="school-detail-breadcrumb">
        <Link href="/" className="subtle-link">
          ← 返回全国院校导航
        </Link>
        <div className="school-detail-actions">
          <button
            type="button"
            className="subtle-link"
            onClick={() => void copyShareUrl()}
          >
            复制链接
          </button>
          <button
            type="button"
            className="subtle-link"
            onClick={() => setFeedbackTarget({ defaultKind: "portal_system" })}
          >
            反馈/补充入口
          </button>
        </div>
      </div>

      {/* 1. 学校身份 + 2. 三个明确主入口（报名系统优先，绝不把学校主页标成报名入口） */}
      <header className="school-detail-hero school-detail-hero-v2">
        <div className="school-identity-row">
          <SchoolEmblem
            institutionId={institution.id}
            name={displayName}
            size={56}
            priority
          />
          <div className="school-detail-hero-text">
            <div className="detail-tags">
              <span className="tag">{institution.id}</span>
              {institution.moe985 && <span className="tag tag-accent">985</span>}
              {institution.moe211 ? (
                <span className="tag">211</span>
              ) : (
                <>
                  {institution.doubleFirstClass && (
                    <span className="tag tag-accent">双一流</span>
                  )}
                  {institution.tuimianReceiverOnly ? (
                    <span className="tag">科研院所</span>
                  ) : (
                    <span className="tag">推免高校</span>
                  )}
                  {institution.added2025 && (
                    <span className="tag tag-status-open">2025新增</span>
                  )}
                </>
              )}
              {institution.needsMultiCampusCheck && (
                <span className="tag campus-tag-pill">多校区</span>
              )}
              <span className="tag">
                {institution.province} · {institution.city}
              </span>
            </div>
            <h1>{displayName}</h1>
            <p className="detail-school">
              {detail.colleges.length} 个学院或研究所 · {detail.tuimianColumns.length} 条推免专栏
              {institution.lastCheckedAt ? ` · 最近检查 ${institution.lastCheckedAt}` : ""}
              {institution.rootDomain ? ` · ${institution.rootDomain}` : ""}
            </p>
          </div>
        </div>

        <div className="school-primary-entries">
          {portalSystemEntry ? (
            <a
              href={portalSystemEntry.value}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              进入报名系统 ↗
            </a>
          ) : (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setFeedbackTarget({ defaultKind: "portal_system" })}
            >
              报名系统暂未收录 · 去补充
            </button>
          )}

          {yzbUrl && (
            <a
              href={yzbUrl}
              target="_blank"
              rel="noreferrer"
              className={portalSystemEntry ? "secondary-button" : "primary-button"}
            >
              研究生招生网 ↗
            </a>
          )}

          {homepageUrl && (
            <a
              href={homepageUrl}
              target="_blank"
              rel="noreferrer"
              className="secondary-button"
            >
              学校主页 ↗
            </a>
          )}
        </div>
      </header>

      {/* 3. 学院搜索（紧贴首屏） */}
      <div className="toolbar-card coverage-toolbar school-search-bar">
        <input
          type="search"
          className="toolbar-search"
          placeholder={`搜 ${displayName} 下属学院、研究所或推免专栏（支持全半角）`}
          value={keyword}
          onChange={(event) => handleKeywordChange(event.target.value)}
          aria-label={`筛选 ${displayName} 学院或研究所`}
        />
        <div className="pill-filter-row" role="tablist" aria-label="按单位类型筛选">
          {UNIT_FILTER_KEYS.filter(
            (k) => k === "all" || (unitCounts[k] ?? 0) > 0,
          ).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={unitFilter === key}
              className={`pill-btn ${unitFilter === key ? "active" : ""}`}
              onClick={() => setUnitFilter(key)}
            >
              {UNIT_TYPE_LABELS[key]} ({unitCounts[key] ?? 0})
            </button>
          ))}
        </div>
      </div>

      {/* 已核验官方报名系统与公众号（含反馈失效按钮） */}
      <OfficialChannelsBlock
        institutionId={institution.id}
        schoolName={displayName}
        initialItems={channels}
      />

      {filteredTuimian.length > 0 && (
        <section className="detail-block">
          <h2>推免 / 夏令营专栏（{filteredTuimian.length}）</h2>
          <ul className="college-list">
            {filteredTuimian.map((src) => {
              const cleanLabel =
                formatGluedAnnouncementDate(
                  (src.scopeNote ?? "推荐免试/夏令营专栏")
                    .replace(/^推免\/夏令营候选栏目：/, "")
                    .replace(/^推免\/夏令营官方入口：/, "")
                    .split("（来源页：")[0]
                    .split("（公开搜索核验：")[0] || "推荐免试/夏令营专栏",
                );
              const followed = isFollowed(src.id);
              return (
                <li key={src.id} className="college-row">
                  <div className="college-row-top">
                    <div className="college-row-main">
                      <span className="tag tag-accent">校级专栏</span>
                      <strong>{cleanLabel}</strong>
                    </div>
                    <div className="table-row-actions">
                      <button
                        type="button"
                        className={`follow-btn ${followed ? "active" : ""}`}
                        aria-pressed={followed}
                        onClick={() =>
                          handleToggle({
                            id: src.id,
                            campusName: "校本部",
                            unitName: cleanLabel,
                            unitType: "tuimian_column",
                            isTuimianColumn: true,
                            url: src.url,
                          })
                        }
                      >
                        {followed ? "★ 已关注" : "☆ 关注"}
                      </button>
                    </div>
                  </div>
                  <div className="college-row-links">
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link college-link"
                    >
                      打开专栏 ↗
                    </a>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() =>
                        handleAddApply({
                          id: src.id,
                          campusName: "校本部",
                          unitName: cleanLabel,
                          unitType: "tuimian_column",
                          isTuimianColumn: true,
                          url: src.url,
                        })
                      }
                    >
                      + 加入申请
                    </button>
                    <button
                      type="button"
                      className="subtle-link"
                      onClick={() =>
                        setFeedbackTarget({
                          unitId: src.id,
                          unitName: cleanLabel,
                          url: src.url,
                          defaultKind: "broken_link",
                        })
                      }
                    >
                      反馈失效
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {detail.schoolPortals.length > 0 && (
        <section className="detail-block">
          <h2>校级 / 分校区研办入口（{detail.schoolPortals.length}）</h2>
          <ul className="college-list">
            {detail.schoolPortals.map((unit) => {
              const primaryUrl = unit.sources[0]?.url ?? yzbUrl ?? homepageUrl ?? "";
              const followed = isFollowed(unit.id);
              return (
                <li key={unit.id} className="college-row">
                  <div className="college-row-top">
                    <div className="college-row-main">
                      <span className="tag">
                        {UNIT_TYPE_LABELS[unit.unitType] ?? unit.unitType}
                      </span>
                      <strong>{unit.name}</strong>
                      <span className="college-campus">{unit.campusName}</span>
                    </div>
                    {primaryUrl && (
                      <button
                        type="button"
                        className={`follow-btn ${followed ? "active" : ""}`}
                        aria-pressed={followed}
                        onClick={() =>
                          handleToggle({
                            id: unit.id,
                            campusName: unit.campusName,
                            unitName: unit.name,
                            unitType: unit.unitType,
                            isTuimianColumn: false,
                            url: primaryUrl,
                          })
                        }
                      >
                        {followed ? "★ 已关注" : "☆ 关注"}
                      </button>
                    )}
                  </div>
                  <div className="college-row-links">
                    {unit.sources.map((src) => (
                      <a
                        key={src.id}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link college-link"
                      >
                        打开入口 ↗
                      </a>
                    ))}
                    {primaryUrl && (
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() =>
                          setFeedbackTarget({
                            unitId: unit.id,
                            unitName: unit.name,
                            url: primaryUrl,
                            defaultKind: "broken_link",
                          })
                        }
                      >
                        反馈失效
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="detail-block">
        <h2>
          学院与研究所（{filteredColleges.length} / {detail.colleges.length}）
        </h2>
        {filteredColleges.length === 0 ? (
          <p className="section-note">没有匹配当前筛选条件的学院或研究所。</p>
        ) : (
          <ul className="college-list">
            {filteredColleges.map((unit) => {
              const primaryUrl = unit.sources[0]?.url ?? "";
              const followed = isFollowed(unit.id);
              return (
                <li key={unit.id} className="college-row">
                  <div className="college-row-top">
                    <div className="college-row-main">
                      <span className="tag">
                        {UNIT_TYPE_LABELS[unit.unitType] ?? unit.unitType}
                      </span>
                      {unit.code && <span className="college-code">{unit.code}</span>}
                      <strong>{unit.name}</strong>
                      <span className="college-campus">{unit.campusName}</span>
                    </div>
                    {primaryUrl && (
                      <button
                        type="button"
                        className={`follow-btn ${followed ? "active" : ""}`}
                        aria-pressed={followed}
                        onClick={() =>
                          handleToggle({
                            id: unit.id,
                            campusName: unit.campusName,
                            unitName: unit.name,
                            unitType: unit.unitType,
                            isTuimianColumn: false,
                            url: primaryUrl,
                          })
                        }
                      >
                        {followed ? "★ 已关注" : "☆ 关注"}
                      </button>
                    )}
                  </div>
                  <div className="college-row-links">
                    {primaryUrl ? (
                      <>
                        <a
                          href={primaryUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link college-link"
                        >
                          学院官网 ↗
                        </a>
                        <button
                          type="button"
                          className="subtle-link"
                          onClick={() =>
                            handleAddApply({
                              id: unit.id,
                              campusName: unit.campusName,
                              unitName: unit.name,
                              unitType: unit.unitType,
                              isTuimianColumn: false,
                              url: primaryUrl,
                            })
                          }
                        >
                          + 加入申请
                        </button>
                        <button
                          type="button"
                          className="subtle-link"
                          onClick={() =>
                            setFeedbackTarget({
                              unitId: unit.id,
                              unitName: unit.name,
                              url: primaryUrl,
                              defaultKind: "broken_link",
                            })
                          }
                        >
                          反馈失效
                        </button>
                      </>
                    ) : (
                      <span className="subtle-meta">直链暂未收录</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 可核验历史公开公告时间线（空时诚实提示“暂未收录 · 查看官网”，不画虚构趋势） */}
      <SchoolHistoryTimeline
        institutionId={institution.id}
        officialUrl={yzbUrl ?? homepageUrl}
      />

      {/* 技术说明折叠：WAF/TLS 状态码仅在展开后展示，主界面给学生可执行的备用路径 */}
      {(institution.dataSourceMode === "public_search_index" || auditErrors.length > 0) && (
        <details className="updates-meta-disclosure">
          <summary>访问受限说明与备用查找路径</summary>
          <div className="updates-disclosure-body">
            <p className="subtle-meta">
              若部分官网链接无法打开，可尝试：1）使用校园网访问；2）在微信搜一搜关注该校官方研究生招生公众号；3）从下方「学校主页」站内搜索进入。
            </p>
            {auditErrors.length > 0 && (
              <p className="subtle-meta">技术记录：{auditErrors.join("；")}</p>
            )}
          </div>
        </details>
      )}

      {feedbackTarget && (
        <FeedbackModal
          institutionId={institution.id}
          schoolName={displayName}
          unitId={feedbackTarget.unitId}
          unitName={feedbackTarget.unitName}
          defaultUrl={feedbackTarget.url}
          defaultKind={feedbackTarget.defaultKind}
          onClose={() => setFeedbackTarget(null)}
        />
      )}
    </section>
  );
}
