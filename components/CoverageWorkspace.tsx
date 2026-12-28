"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import {
  BASELINE_STATS,
  filterInstitutions,
  getProvinceOptions,
  institutions,
  OBSERVED_SAMPLES,
} from "@/lib/institutions";

const TIER_FILTERS = [
  { key: "all", label: `全部 (${BASELINE_STATS.total211})` },
  { key: "985", label: `985 子集 (${BASELINE_STATS.total985})` },
  { key: "only211", label: `仅 211 非 985 (${BASELINE_STATS.only211})` },
  { key: "multiCampus", label: `多校区重点核对 (${BASELINE_STATS.multiCampusFlagged})` },
  { key: "renamed", label: `历史校名对照 (${BASELINE_STATS.renameFlagged})` },
] as const;

type TierKey = (typeof TIER_FILTERS)[number]["key"];

export function CoverageWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const keyword = searchParams.get("q") ?? "";
  const rawTier = searchParams.get("tier") ?? "all";
  const tier: TierKey = TIER_FILTERS.some((t) => t.key === rawTier) ? (rawTier as TierKey) : "all";
  const province = searchParams.get("province") ?? "全部";

  const provinces = useMemo(() => ["全部", ...getProvinceOptions()], []);

  const filtered = useMemo(
    () => filterInstitutions({ keyword, tier, province }),
    [keyword, tier, province],
  );

  const multiCampusList = useMemo(
    () => institutions.filter((item) => item.needsMultiCampusCheck),
    [],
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
          <p className="eyebrow">院校覆盖范围 · 教育部两份历史名单基线</p>
          <h1>211 / 985 名单与核验口径</h1>
          <p className="section-lead">
            首版覆盖全部 211 / 985 高校的校级、招生院系和独立发布校区入口。当前已完成历史名单对照，实际招生单位与官方来源台账尚待逐校核定，不展示虚构 100%。
          </p>
        </div>
        <Link href="/" className="secondary-button">
          返回通知检索
        </Link>
      </div>

      <div className="coverage-kpi-grid" aria-label="覆盖验收口径">
        <div className="kpi-card">
          <span>历史校名基线</span>
          <strong>{BASELINE_STATS.total211}</strong>
          <small>含 {BASELINE_STATS.total985} 个 985（去重）</small>
        </div>
        <div className="kpi-card">
          <span>当年招生单位映射</span>
          <strong className="kpi-pending">待核定</strong>
          <small>按校区、学院、研究院展开</small>
        </div>
        <div className="kpi-card">
          <span>已验收来源数</span>
          <strong className="kpi-pending">0 / 待核定</strong>
          <small>禁止用 0/0 显示 100%</small>
        </div>
        <div className="kpi-card">
          <span>待核实缺口</span>
          <strong className="kpi-pending">待核实</strong>
          <small>全量核验完前阻断上线验收</small>
        </div>
      </div>

      <div className="coverage-split-callout">
        <div>
          <h2>为什么“未搜到通知”不等于“没有招生”？</h2>
          <p>
            只有当某校院系目录和所有必需发布栏目都通过核验后，无匹配才表示“已核对，暂无通知”。在此之前，列表一律标记为“来源尚待核对”。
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
            {TIER_FILTERS.map((opt) => (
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
              placeholder="搜校名、简称、编号或校区（如：075、地质、哈工大）"
              value={keyword}
              onChange={(event) => updateParams({ q: event.target.value || null })}
              aria-label="搜索教育部 112 基线院校"
            />
          </div>
        </div>

        <p className="results-count-line">
          当前筛选命中 <strong>{filtered.length}</strong> / {BASELINE_STATS.total211} 个历史校名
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
            {filtered.map((inst) => (
              <article key={inst.id} className="institution-card">
                <div className="inst-head">
                  <span className="inst-id">{inst.id}</span>
                  <div className="inst-badges">
                    {inst.moe985 && <span className="tag tag-accent">985</span>}
                    <span className="tag">211</span>
                    <span className="tag tag-status-warn">{inst.coverageStatus}</span>
                  </div>
                </div>
                <h3>{inst.currentDisplayName ?? inst.canonicalName}</h3>
                <p className="inst-meta">
                  {inst.province} · 常见简称：{inst.aliases.join(" / ")}
                </p>
                {inst.renameNote && <p className="inst-note">{inst.renameNote}</p>}
                {inst.campusNotes && (
                  <ul className="campus-notes">
                    {inst.campusNotes.map((c) => (
                      <li key={c.name}>
                        <strong>{c.name}</strong>（{c.city}）：{c.note}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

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
    </section>
  );
}
