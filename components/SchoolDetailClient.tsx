"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { normalizeSearchText } from "@/lib/directory-search";
import { useFollowedColleges } from "@/lib/followed-store";
import { recordRecentSchool } from "@/lib/recent-schools-store";
import type { CoverageDetailResponse } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
import { type ChannelMetaItem, OfficialChannelsBlock } from "./OfficialChannelsBlock";
import { SchoolEmblem } from "./SchoolEmblem";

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
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const { isFollowed, toggleFollow } = useFollowedColleges();
  const { notify } = useUserStore();

  const { institution } = detail;
  const displayName = institution.currentDisplayName ?? institution.canonicalName;

  useEffect(() => {
    recordRecentSchool(institution.id, displayName);
  }, [institution.id, displayName]);
  const auditErrors = institution.auditErrors ?? [];
  const portalUrl =
    institution.officialPortalUrl ?? detail.schoolPortals[0]?.sources[0]?.url;

  const kw = normalizeSearchText(keyword);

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
    });
    notify(
      added
        ? `已加入关注院系：${displayName} · ${entry.unitName}`
        : `已取消关注：${displayName} · ${entry.unitName}`,
    );
  };

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify(`已复制 ${displayName} 导航页链接`);
    } catch {
      notify("复制失败，请直接复制浏览器地址栏");
    }
  };

  return (
    <section className="page-section school-detail-page">
      <div className="school-detail-breadcrumb">
        <Link href="/" className="subtle-link">
          ← 返回全国院校导航
        </Link>
        <div className="school-detail-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => setFeedbackOpen(true)}
          >
            报错 / 补直链
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void copyShareUrl()}
          >
            复制分享链接
          </button>
          {portalUrl && (
            <a
              href={portalUrl}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              校级官方入口 ↗
            </a>
          )}
        </div>
      </div>

      <header className="school-detail-hero">
        <SchoolEmblem
          institutionId={institution.id}
          name={displayName}
          size={64}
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
            官方域名：{institution.rootDomain ?? "待核"}
            {institution.aliases.length > 0
              ? ` · 简称：${institution.aliases.join(" / ")}`
              : ""}
            {institution.renameNote ? ` · ${institution.renameNote}` : ""}
          </p>
        </div>
      </header>

      <div className="coverage-kpi-grid" aria-label="本校收录统计">
        <div className="kpi-card">
          <span>候选二级单元</span>
          <strong>{detail.colleges.length}</strong>
          <small>学院 / 研究院 / 附属医院</small>
        </div>
        <div className="kpi-card">
          <span>推免 / 夏令营专栏</span>
          <strong>{detail.tuimianColumns.length}</strong>
          <small>官方招生与预报名入口</small>
        </div>
        <div className="kpi-card">
          <span>校级 / 校区入口</span>
          <strong>{detail.schoolPortals.length}</strong>
          <small>研招网与分校区研办</small>
        </div>
        <div className="kpi-card">
          <span>校区记录</span>
          <strong>{institution.campusNotes?.length ?? 1}</strong>
          <small>
            {institution.dataSourceMode === "public_search_index"
              ? "含公开搜索补录项"
              : "官方页面直采"}
          </small>
        </div>
      </div>

      <OfficialChannelsBlock
        institutionId={institution.id}
        initialItems={initialChannels}
      />

      {institution.dataSourceMode === "public_search_index" && (
        <div className="callout-warning">
          <strong>
            {auditErrors.length > 0
              ? "原直采受限（已通过公开搜索索引补录名录与核验直链）"
              : "公开搜索索引补录"}
          </strong>
          <p>
            未绕过 WAF、403/412 或 TLS 校验限制；部分已核验直链可直接跳转，仍指向校级主页的条目请从官网导航进入。
            {auditErrors.length > 0 ? `原始记录：${auditErrors.join("；")}` : ""}
          </p>
        </div>
      )}

      <div className="toolbar-card coverage-toolbar">
        <input
          type="search"
          className="toolbar-search"
          placeholder={`搜 ${displayName} 下属学院、研究院、推免专栏或 URL`}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label={`筛选 ${displayName} 二级学院与专栏`}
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

      {filteredTuimian.length > 0 && (
        <section className="detail-block">
          <h2>推免 / 夏令营专栏入口（{filteredTuimian.length}）</h2>
          <ul className="college-list">
            {filteredTuimian.map((src) => {
              const cleanLabel =
                (src.scopeNote ?? "推荐免试/夏令营专栏")
                  .replace(/^推免\/夏令营候选栏目：/, "")
                  .replace(/^推免\/夏令营官方入口：/, "")
                  .split("（来源页：")[0]
                  .split("（公开搜索核验：")[0] || "推荐免试/夏令营专栏";
              const followed = isFollowed(src.id);
              return (
                <li key={src.id} className="college-row">
                  <div className="college-row-top">
                    <div className="college-row-main">
                      <span className="tag tag-accent">推免专栏</span>
                      <strong>{cleanLabel}</strong>
                    </div>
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
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="subtle-link college-link"
                  >
                    {src.url} ↗
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {detail.schoolPortals.length > 0 && (
        <section className="detail-block">
          <h2>校级 / 分校区 / 独立医学院入口（{detail.schoolPortals.length}）</h2>
          <ul className="college-list">
            {detail.schoolPortals.map((unit) => {
              const primaryUrl = unit.sources[0]?.url ?? portalUrl ?? "";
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
                  {unit.sources.map((src) => (
                    <a
                      key={src.id}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link college-link"
                    >
                      {src.url} ↗
                    </a>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="detail-block">
        <h2>
          二级学院 / 系 / 研究院 / 附属医院（{filteredColleges.length} /{" "}
          {detail.colleges.length}）
        </h2>
        {filteredColleges.length === 0 ? (
          <p className="section-note">没有匹配当前筛选条件的二级单位。</p>
        ) : (
          <ul className="college-list">
            {filteredColleges.map((unit) => {
              const primaryUrl = unit.sources[0]?.url ?? portalUrl ?? "";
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
                    {unit.sources.length > 0 ? (
                      unit.sources.map((src) => (
                        <a
                          key={src.id}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="subtle-link college-link"
                        >
                          {src.url} ↗
                        </a>
                      ))
                    ) : (
                      <span className="subtle-meta">暂无直链</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {feedbackOpen && (
        <FeedbackModal
          institutionId={institution.id}
          schoolName={displayName}
          onClose={() => setFeedbackOpen(false)}
        />
      )}
    </section>
  );
}
