"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  institutions as staticInstitutions,
  OBSERVED_SAMPLES,
} from "@/lib/institutions";
import type { CoverageStats, Institution } from "@/lib/types";
import { CoverageDrawer } from "./CoverageDrawer";

type TierKey =
  | "all"
  | "985"
  | "only211"
  | "withTuimian"
  | "manualReview"
  | "multiCampus"
  | "renamed";

const AUDIT_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  discovered: { text: "已发现候选", tone: "tag-status-open" },
  partial: { text: "部分发现", tone: "tag-status-upcoming" },
  manual_review: { text: "待人工核查", tone: "tag-status-warn" },
};

export function CoverageWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [allInstitutions, setAllInstitutions] = useState<Institution[]>(staticInstitutions);
  const [liveStats, setLiveStats] = useState<CoverageStats | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [activeInst, setActiveInst] = useState<Institution | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/coverage", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("coverage api failed");
        return (await res.json()) as {
          data?: Institution[];
          stats?: CoverageStats;
          meta?: { live?: boolean };
        };
      })
      .then((payload) => {
        if (cancelled || !payload.data?.length) return;
        setAllInstitutions(payload.data);
        if (payload.stats) setLiveStats(payload.stats);
        setIsLive(Boolean(payload.meta?.live));
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const keyword = searchParams.get("q") ?? "";
  const rawTier = searchParams.get("tier") ?? "all";
  const allowedTiers: TierKey[] = [
    "all",
    "985",
    "only211",
    "withTuimian",
    "manualReview",
    "multiCampus",
    "renamed",
  ];
  const tier: TierKey = allowedTiers.includes(rawTier as TierKey)
    ? (rawTier as TierKey)
    : "all";
  const province = searchParams.get("province") ?? "全部";

  const provinces = useMemo(() => ["全部", ...getProvinceOptions()], []);

  const tierFilters = useMemo(() => {
    const base: Array<{ key: TierKey; label: string }> = [
      { key: "all", label: `全部 (${liveStats?.total211 ?? BASELINE_STATS.total211})` },
      { key: "985", label: `985 子集 (${liveStats?.total985 ?? BASELINE_STATS.total985})` },
      {
        key: "only211",
        label: `仅 211 非 985 (${liveStats?.only211 ?? BASELINE_STATS.only211})`,
      },
    ];
    if (isLive && liveStats) {
      base.push(
        {
          key: "withTuimian",
          label: `有推免专栏 (${liveStats.institutionsWithTuimian ?? 0})`,
        },
        {
          key: "manualReview",
          label: `待人工核查 (${liveStats.institutionsNeedingManualReview ?? 0})`,
        },
      );
    }
    base.push(
      {
        key: "multiCampus",
        label: `多校区重点核对 (${liveStats?.multiCampusFlagged ?? BASELINE_STATS.multiCampusFlagged})`,
      },
      {
        key: "renamed",
        label: `历史校名对照 (${liveStats?.renameFlagged ?? BASELINE_STATS.renameFlagged})`,
      },
    );
    return base;
  }, [isLive, liveStats]);

  const filtered = useMemo(() => {
    if (!isLive) {
      if (tier === "withTuimian") return [];
      const fallbackTier = tier === "manualReview" ? "all" : tier;
      return filterInstitutions({ keyword, tier: fallbackTier, province });
    }
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allInstitutions.filter((inst) => {
      if (tier === "985" && !inst.moe985) return false;
      if (tier === "only211" && inst.moe985) return false;
      if (tier === "multiCampus" && !inst.needsMultiCampusCheck) return false;
      if (tier === "renamed" && !inst.renameNote) return false;
      if (tier === "withTuimian" && (inst.tuimianCount ?? 0) === 0) return false;
      if (tier === "manualReview" && (inst.candidateCollegeCount ?? 0) >= 8) return false;
      if (province !== "全部" && !inst.province.includes(province)) return false;
      if (tokens.length > 0) {
        const hay = [
          inst.id,
          inst.canonicalName,
          inst.currentDisplayName ?? "",
          inst.province,
          inst.city,
          inst.rootDomain ?? "",
          ...inst.aliases,
          ...(inst.campusNotes?.map((c) => c.name) ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [allInstitutions, isLive, keyword, tier, province]);

  const multiCampusList = useMemo(
    () => allInstitutions.filter((item) => item.needsMultiCampusCheck),
    [allInstitutions],
  );

  const manualReviewList = useMemo(
    () =>
      isLive
        ? allInstitutions.filter((item) => (item.candidateCollegeCount ?? 0) < 8)
        : [],
    [allInstitutions, isLive],
  );

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all" || v === "全部") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    router.replace(qs ? `/coverage?${qs}` : "/coverage", { scroll: false });
  };

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">
            {isLive
              ? "院校覆盖范围 · 已连接实时 PostgreSQL 16 台账"
              : "院校覆盖范围 · 教育部两份历史名单基线"}
          </p>
          <h1>211 / 985 名单与二级学院清册</h1>
          <p className="section-lead">
            {isLive && liveStats
              ? `已录入 ${liveStats.total211} 所基线高校的 ${liveStats.totalCampuses ?? 0} 个校区、${(liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN")} 个候选二级学术单元与 ${liveStats.totalTuimianColumns ?? 0} 条推免/夏令营专栏（全部待人工核验，自动采集禁用）。`
              : "首版覆盖全部 211 / 985 高校的校级、招生院系和独立发布校区入口。当前未连接实时数据库时仅展示静态 112 校名基线，不展示虚构院系或 100%。"}
          </p>
        </div>
        <Link href="/" className="secondary-button">
          返回通知检索
        </Link>
      </div>

      {isLive && liveStats ? (
        <div className="live-ledger-banner" role="status">
          <span className="tag tag-status-open">实时数据库已接入</span>
          <span>
            共 <strong>{liveStats.totalUnits?.toLocaleString("zh-CN")}</strong> 个单元、
            <strong>{liveStats.totalSources?.toLocaleString("zh-CN")}</strong> 条候选来源，当前
            <strong> {liveStats.enabledSourceCount ?? 0} </strong>
            条启用自动采集。点击任意学校卡片可浏览其全部二级学院与官方直链。
          </span>
        </div>
      ) : (
        <div className="live-ledger-banner offline" role="status">
          <span className="tag tag-status-warn">静态基线模式</span>
          <span>
            {loadFailed
              ? "未能连接后端 API，暂仅展示 112 个教育部历史校名基线。"
              : "正在检查实时后端数据库…"}
          </span>
        </div>
      )}

      <div className="coverage-kpi-grid" aria-label="覆盖验收口径">
        <div className="kpi-card">
          <span>历史校名基线</span>
          <strong>{liveStats?.total211 ?? BASELINE_STATS.total211}</strong>
          <small>含 {liveStats?.total985 ?? BASELINE_STATS.total985} 个 985（去重）</small>
        </div>
        <div className="kpi-card">
          <span>候选二级学术单元</span>
          <strong className={isLive ? undefined : "kpi-pending"}>
            {isLive && liveStats
              ? (liveStats.totalCandidateColleges ?? 0).toLocaleString("zh-CN")
              : "待核定"}
          </strong>
          <small>
            {isLive && liveStats
              ? `${liveStats.institutionsWithGe1Unit ?? 0} 所已发现 · ${liveStats.totalTuimianColumns ?? 0} 条推免专栏`
              : "按校区、学院、研究院展开"}
          </small>
        </div>
        <div className="kpi-card">
          <span>已验收并启用来源</span>
          <strong className="kpi-pending">
            {liveStats?.enabledSourceCount ?? 0} / 待核定
          </strong>
          <small>
            {isLive && liveStats
              ? `共 ${(liveStats.totalSources ?? 0).toLocaleString("zh-CN")} 条候选来源 · 禁虚标 100%`
              : "禁止用 0/0 显示 100%"}
          </small>
        </div>
        <div className="kpi-card">
          <span>受限 / 待人工核查高校</span>
          <strong className={isLive ? undefined : "kpi-pending"}>
            {isLive && liveStats
              ? liveStats.institutionsNeedingManualReview ?? 0
              : "待核实"}
          </strong>
          <small>
            {isLive ? (
              <button
                type="button"
                className="text-button inline-kpi-btn"
                onClick={() => updateParams({ tier: "manualReview" })}
              >
                筛选查看受限高校 →
              </button>
            ) : (
              "全量核验完前阻断上线验收"
            )}
          </small>
        </div>
      </div>

      <div className="coverage-split-callout">
        <div>
          <h2>为什么“未搜到通知”不等于“没有招生”？</h2>
          <p>
            只有当某校院系目录和所有必需发布栏目都通过核验后，无匹配才表示“已核对，暂无通知”。在此之前，列表一律标记为“候选待核验 / 来源尚待核对”。
          </p>
        </div>
        <div className="coverage-source-links">
          <a
            href="https://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html"
            target="_blank"
            rel="noreferrer"
            className="subtle-link"
          >
            教育部“211 工程”名单 ↗
          </a>
          <a
            href="https://www.moe.gov.cn/srcsite/A22/s7065/200612/t20061206_128833.html"
            target="_blank"
            rel="noreferrer"
            className="subtle-link"
          >
            教育部“985 工程”名单 ↗
          </a>
        </div>
      </div>

      <section className="baseline-section">
        <div className="toolbar-card coverage-toolbar">
          <div className="pill-filter-row" role="tablist" aria-label="名单筛选">
            {tierFilters.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={tier === opt.key}
                className={`pill-btn ${tier === opt.key ? "active" : ""}`}
                onClick={() => updateParams({ tier: opt.key })}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="toolbar-filters">
            <label className="filter-select">
              <span>地区</span>
              <select
                value={province}
                onChange={(event) => updateParams({ province: event.target.value })}
              >
                {provinces.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <span className="select-arrow" aria-hidden>
                ⌄
              </span>
            </label>

            <input
              type="search"
              className="toolbar-search"
              placeholder="搜校名、简称、编号、域名或校区（如：003、tsinghua、哈工大）"
              value={keyword}
              onChange={(event) => updateParams({ q: event.target.value || null })}
              aria-label="搜索教育部 112 基线院校"
            />
          </div>
        </div>

        <p className="results-count-line">
          当前筛选命中 <strong>{filtered.length}</strong> /{" "}
          {liveStats?.total211 ?? BASELINE_STATS.total211} 个历史校名
        </p>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-mark">—</div>
            <h3>没有匹配的基线院校</h3>
            <p>试试更换省份、清空搜索词或切换筛选标签。</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => router.replace("/coverage", { scroll: false })}
            >
              清空筛选
            </button>
          </div>
        ) : (
          <div className="institution-grid">
            {filtered.map((inst) => {
              const statusMeta = inst.auditStatus
                ? AUDIT_STATUS_LABEL[inst.auditStatus]
                : null;
              return (
                <article key={inst.id} className="institution-card interactive-inst-card">
                  <div className="inst-head">
                    <span className="inst-id">{inst.id}</span>
                    <div className="inst-badges">
                      {inst.moe985 && <span className="tag tag-accent">985</span>}
                      <span className="tag">211</span>
                      <span className={`tag ${statusMeta ? statusMeta.tone : "tag-status-warn"}`}>
                        {statusMeta ? statusMeta.text : inst.coverageStatus}
                      </span>
                    </div>
                  </div>
                  <h3>{inst.currentDisplayName ?? inst.canonicalName}</h3>
                  <p className="inst-meta">
                    {inst.province} · {inst.rootDomain ?? inst.aliases.join(" / ")}
                  </p>
                  {isLive && (
                    <div className="inst-metrics-row">
                      <span>
                        候选院系 <strong>{inst.candidateCollegeCount ?? 0}</strong>
                      </span>
                      <span>
                        推免专栏 <strong>{inst.tuimianCount ?? 0}</strong>
                      </span>
                      <span>
                        来源 <strong>{inst.sourceCount ?? 0}</strong>
                      </span>
                    </div>
                  )}
                  {inst.renameNote && <p className="inst-note">{inst.renameNote}</p>}
                  {isLive &&
                    inst.auditStatus !== "discovered" &&
                    (inst.auditErrors?.length ?? 0) > 0 && (
                      <p className="inst-note">
                        访问受限：{inst.auditErrors?.[0]}
                      </p>
                    )}
                  {inst.campusNotes && inst.campusNotes.length > 0 && (
                    <ul className="campus-notes">
                      {inst.campusNotes.slice(0, 3).map((c) => (
                        <li key={c.name}>
                          <strong>{c.name}</strong>（{c.city}）
                        </li>
                      ))}
                      {inst.campusNotes.length > 3 && (
                        <li>另有 {inst.campusNotes.length - 3} 个校区…</li>
                      )}
                    </ul>
                  )}
                  {isLive && (
                    <div className="inst-card-footer">
                      <button
                        type="button"
                        className="text-button inst-open-btn"
                        onClick={() => setActiveInst(inst)}
                      >
                        查看院系与入口 →
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {isLive && manualReviewList.length > 0 && (
        <section className="detail-block">
          <h2>待人工 / 浏览器核查高校（{manualReviewList.length} 所）</h2>
          <p className="section-note">
            因 WAF（412/403）、TLS 证书链异常、超时或 JS 渲染等原因未自动采齐二级院系，未绕过任何限制，须逐校人工核实。
          </p>
          <div className="expansion-summary-grid">
            {manualReviewList.map((inst) => (
              <button
                key={inst.id}
                type="button"
                className="expansion-card expansion-btn"
                onClick={() => setActiveInst(inst)}
              >
                <strong>
                  {inst.id} {inst.currentDisplayName ?? inst.canonicalName}
                </strong>
                <p>
                  候选院系 {inst.candidateCollegeCount ?? 0} · 推免专栏 {inst.tuimianCount ?? 0}
                  {inst.auditErrors?.[0] ? ` · ${inst.auditErrors[0].split(":").pop()}` : " · JS/特殊结构"}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="detail-block">
        <h2>多校区与独立招生单位展开示例</h2>
        <p className="section-note">
          下列为易遗漏情形示例；其余高校同样必须逐校核对研究生院、独立校区、学院、研究所与附属医院入口。
        </p>
        <div className="expansion-summary-grid">
          {multiCampusList.map((inst) => (
            <div key={inst.id} className="expansion-card">
              <strong>
                {inst.id} {inst.canonicalName}
              </strong>
              <p>{inst.campusNotes?.map((c) => c.name).join(" · ")}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="detail-block">
        <h2>已观察官网样例（不计作已接入来源）</h2>
        <p className="section-note">记录于 2026-12-27，用于验证采集架构与去重设计要求。</p>
        <div className="observed-list">
          {OBSERVED_SAMPLES.map((sample) => (
            <article key={sample.url} className="observed-card">
              <div>
                <h3>{sample.school}</h3>
                <p>{sample.finding}</p>
              </div>
              <a href={sample.url} target="_blank" rel="noreferrer" className="text-button">
                参考页面 ↗
              </a>
            </article>
          ))}
        </div>
      </section>

      {activeInst && (
        <CoverageDrawer
          institution={activeInst}
          onClose={() => setActiveInst(null)}
        />
      )}
    </section>
  );
}
