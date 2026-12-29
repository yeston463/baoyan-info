"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import type { CoverageDetailResponse, Institution } from "@/lib/types";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
import { OfficialChannelsBlock } from "./OfficialChannelsBlock";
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

export function CoverageDrawer({
  institution,
  onClose,
}: {
  institution: Institution;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<CoverageDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unitFilter, setUnitFilter] = useState<string>("all");
  const [keyword, setKeyword] = useState("");
  const [feedbackTarget, setFeedbackTarget] = useState<{
    unitId?: string;
    unitName?: string;
    url?: string;
  } | null>(null);
  const { isFollowed, toggleFollow } = useFollowedColleges();
  const { notify } = useUserStore();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const loadDetail = async () => {
      if (process.env.NEXT_PUBLIC_DATA_MODE === "live") {
        try {
          const res = await fetch(`/api/coverage/${encodeURIComponent(institution.id)}`, {
            cache: "no-store",
          });
          if (res.ok) {
            const payload = (await res.json()) as { data?: CoverageDetailResponse };
            if (payload.data) return payload.data;
          }
        } catch {
          // 无后端时平滑回退到静态快照
        }
      }
      const staticRes = await fetch(`/data/schools/${encodeURIComponent(institution.id)}.json`);
      if (!staticRes.ok) {
        throw new Error("暂无法读取该校院系明细。");
      }
      const staticPayload = (await staticRes.json()) as { data?: CoverageDetailResponse };
      if (!staticPayload.data) throw new Error("院系快照格式异常。");
      return staticPayload.data;
    };

    loadDetail()
      .then((data) => {
        if (!cancelled) {
          setDetail(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载失败，请稍后重试。");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [institution.id]);

  const kw = keyword.trim().toLowerCase();

  const filteredTuimian = useMemo(() => {
    const list = detail?.tuimianColumns ?? [];
    if (!kw) return list;
    return list.filter(
      (s) =>
        (s.scopeNote ?? "").toLowerCase().includes(kw) || s.url.toLowerCase().includes(kw),
    );
  }, [detail, kw]);

  const filteredColleges = useMemo(() => {
    const list = detail?.colleges ?? [];
    return list.filter((u) => {
      if (unitFilter !== "all" && u.unitType !== unitFilter) return false;
      if (!kw) return true;
      const hay = [u.name, u.code ?? "", u.campusName, ...u.sources.map((s) => s.url)]
        .join(" ")
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [detail, unitFilter, kw]);

  const unitCounts = useMemo(() => {
    const map: Record<string, number> = { all: detail?.colleges.length ?? 0 };
    for (const u of detail?.colleges ?? []) {
      map[u.unitType] = (map[u.unitType] ?? 0) + 1;
    }
    return map;
  }, [detail]);

  const displayName = institution.currentDisplayName ?? institution.canonicalName;
  const auditErrors = detail?.institution.auditErrors ?? institution.auditErrors ?? [];
  const portalUrl =
    detail?.institution.officialPortalUrl ??
    institution.officialPortalUrl ??
    detail?.schoolPortals[0]?.sources[0]?.url;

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

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="detail-panel coverage-detail-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} 院系与官方入口清册`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <div>
            <p className="eyebrow">
              {institution.id} · {institution.province} · {institution.rootDomain ?? "官方域名待核"}
            </p>
            <div className="drawer-panel-links">
              {portalUrl ? (
                <a href={portalUrl} target="_blank" rel="noreferrer" className="text-button">
                  打开校级研招入口 ↗
                </a>
              ) : (
                <span className="subtle-meta">校级入口待核定</span>
              )}
              <Link href={`/schools/${institution.id}`} className="subtle-link">
                独立详情页 / 分享 →
              </Link>
              <button
                type="button"
                className="subtle-link"
                onClick={() => setFeedbackTarget({})}
              >
                报错/补直链
              </button>
            </div>
          </div>
          <button type="button" className="close-button" onClick={onClose} aria-label="关闭详情">
            ×
          </button>
        </div>

        <div className="panel-content">
          <div className="detail-tags">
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
            <span className="tag">官方直链</span>
          </div>

          <div className="drawer-title-row">
            <SchoolEmblem institutionId={institution.id} name={displayName} size={48} priority />
            <h2>{displayName}</h2>
          </div>
          <p className="detail-school">
            点击任意院系或推免专栏的「☆ 关注」，即可加入顶部「关注院系」方便日常巡检官网。具体通知与截止时间请以各校官网为准。
          </p>

          <OfficialChannelsBlock institutionId={institution.id} />

          {auditErrors.length > 0 && (
            <div className="callout-warning">
              <strong>
                {detail?.institution.dataSourceMode === "public_search_index"
                  ? "原直采受限（已通过公开搜索索引补录院系名录）"
                  : "访问受限 / 需人工补查"}
              </strong>
              <p>
                {detail?.institution.dataSourceMode === "public_search_index"
                  ? `未绕过 WAF、403/412 或 TLS 校验限制；当前院系名录经公开搜索索引补录，未逐个直连核验的子站请从校级官网导航核对。原始记录：${auditErrors.join("；")}`
                  : `未绕过 WAF、403/412 或 TLS 校验限制。原始记录：${auditErrors.join("；")}`}
              </p>
            </div>
          )}
          {auditErrors.length === 0 &&
            detail?.institution.dataSourceMode === "public_search_index" && (
              <div className="callout-warning">
                <strong>公开搜索索引补录</strong>
                <p>
                  因学校官网采用动态渲染或未直接公开静态目录页，以下院系名录经公开搜索引擎索引补录；未逐个直连核验的子站请从校级官网核对。
                </p>
              </div>
            )}

          {loading ? (
            <div className="drawer-skeleton" aria-busy="true">
              <div className="skeleton-line wide" />
              <div className="skeleton-line" />
              <div className="skeleton-line" />
            </div>
          ) : errorMsg ? (
            <div className="callout-warning">
              <strong>暂未读取到院系明细</strong>
              <p>{errorMsg}</p>
            </div>
          ) : detail ? (
            <>
              <div className="coverage-drawer-summary">
                <div>
                  <span>候选二级单元</span>
                  <strong>{detail.institution.candidateCollegeCount ?? 0}</strong>
                </div>
                <div>
                  <span>推免/夏令营专栏</span>
                  <strong>{detail.tuimianColumns.length}</strong>
                </div>
                <div>
                  <span>校级/校区入口</span>
                  <strong>{detail.schoolPortals.length}</strong>
                </div>
                <div>
                  <span>校区记录</span>
                  <strong>{detail.institution.campusNotes?.length ?? 1}</strong>
                </div>
              </div>

              <div className="coverage-drawer-controls">
                <input
                  type="search"
                  className="toolbar-search"
                  placeholder="搜学院名称、代码或 URL（如：计算机、医学、tjms）"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  aria-label="筛选该校二级学院与专栏"
                />
                <div className="pill-filter-row" role="tablist" aria-label="按单位类型筛选">
                  {UNIT_FILTER_KEYS.filter((k) => k === "all" || (unitCounts[k] ?? 0) > 0).map(
                    (key) => (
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
                    ),
                  )}
                </div>
              </div>

              {filteredTuimian.length > 0 && (
                <section className="drawer-section">
                  <h3>推免 / 夏令营专栏入口（{filteredTuimian.length}）</h3>
                  <ul className="college-list">
                    {filteredTuimian.map((src) => {
                      const cleanLabel =
                        src.scopeNote?.replace(/^推免\/夏令营候选栏目：/, "").split("（来源页：")[0] ||
                        "推荐免试/夏令营专栏";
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
                <section className="drawer-section">
                  <h3>校级 / 分校区 / 独立医学院入口（{detail.schoolPortals.length}）</h3>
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

              <section className="drawer-section">
                <h3>
                  二级学院 / 系 / 研究院 / 附属医院（{filteredColleges.length} /{" "}
                  {detail.colleges.length}）
                </h3>
                {filteredColleges.length === 0 ? (
                  <p className="section-note">
                    {detail.colleges.length === 0
                      ? "暂未自动发现该校二级学院静态链接，请参考上方访问受限提示并通过校级入口人工核查。"
                      : "没有匹配当前筛选条件的二级单位。"}
                  </p>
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
            </>
          ) : null}
        </div>
      </aside>
      {feedbackTarget && (
        <FeedbackModal
          institutionId={institution.id}
          schoolName={displayName}
          unitId={feedbackTarget.unitId}
          unitName={feedbackTarget.unitName}
          defaultUrl={feedbackTarget.url}
          onClose={() => setFeedbackTarget(null)}
        />
      )}
    </div>
  );
}
