"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { CuratedProgram } from "@/lib/curated-programs";
import { useFollowedColleges } from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";
import { SchoolEmblem } from "./SchoolEmblem";

function getProgramSourceKey(programId: string): string {
  return `program:${programId}`;
}

export function ProgramsClient({
  programs,
  pilotScope,
  updatedAt,
}: {
  programs: CuratedProgram[];
  pilotScope: string;
  updatedAt: string;
}) {
  const router = useRouter();
  const { addApplication, findBySource } = useFollowedColleges();
  const { notify } = useUserStore();

  const [keyword, setKeyword] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return programs.filter((p) => {
      if (tierFilter !== "all" && !p.tags.includes(tierFilter)) return false;
      if (tokens.length === 0) return true;
      const hay = [
        p.institutionId,
        p.schoolName,
        p.collegeName,
        p.title,
        p.programType,
        p.majors.join(" "),
        p.englishRequirement,
        p.sourceNote,
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [programs, keyword, tierFilter]);

  const handleAddOrView = (p: CuratedProgram) => {
    const sourceKey = getProgramSourceKey(p.id);
    const existing = findBySource(p.institutionId, p.officialUrl, sourceKey);
    if (existing) {
      router.push(`/saved?focus=${encodeURIComponent(existing.id)}`);
      return;
    }
    const res = addApplication({
      id: `prog-${p.id}`,
      institutionId: p.institutionId,
      schoolName: p.schoolName,
      moe985: p.tags.includes("985"),
      moe211: p.tags.includes("211"),
      doubleFirstClass: p.tags.includes("双一流"),
      campusName: p.collegeName,
      unitName: p.collegeName,
      unitType: "tuimian_column",
      isTuimianColumn: true,
      batchLabel: "预推免",
      sourceKey,
      url: p.officialUrl,
      tierTag: "",
      appStatus: "待关注",
      announcementYear: p.activityYear,
      activityYear: p.activityYear,
      admissionYear: p.admissionYear,
      graduationCohort: p.cohort,
      note: `${p.title}；官方窗口参考：${p.applyWindowText}`,
      materials: {},
    });
    if (res.created) {
      notify(`已加入意向关注：${p.schoolName}（具体截止请核对当年学院通知）`);
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  return (
    <section className="page-section programs-page">
      <div className="page-intro-row">
        <div>
          <h1>精选结构化招生项目（试点）</h1>
          <p className="section-lead">
            {pilotScope} 更新核验：<strong>{updatedAt}</strong>。未在总通知明确的字段统一标「未明确」，往期截止仅供下届时间节点参考，不标注「正在报名」。
          </p>
        </div>
        <Link href="/updates" className="secondary-button">
          查看全库官网动态 →
        </Link>
      </div>

      <div className="toolbar-card coverage-toolbar">
        <input
          type="search"
          className="toolbar-search"
          placeholder="搜学校、专业方向、英语要求（如：直博、CET-6、国科大、清华）"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          aria-label="检索精选结构化招生项目"
        />
        <div className="pill-filter-row" role="tablist" aria-label="层次筛选">
          {[
            ["all", `全部 (${programs.length})`],
            ["985", "985"],
            ["科研院所", "科研院所"],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tierFilter === k}
              className={`pill-btn ${tierFilter === k ? "active" : ""}`}
              onClick={() => setTierFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="programs-grid">
        {visible.map((p) => {
          const sourceKey = getProgramSourceKey(p.id);
          const existing = findBySource(p.institutionId, p.officialUrl, sourceKey);
          const isOpen = expandedId === p.id;
          return (
            <article key={p.id} className="program-card">
              <div className="program-card-head">
                <div className="inst-title-row compact">
                  <SchoolEmblem
                    institutionId={p.institutionId}
                    name={p.schoolName}
                    size={36}
                    priority
                  />
                  <div>
                    <div className="detail-tags">
                      <span className="tag">{p.institutionId}</span>
                      {p.tags.slice(0, 2).map((t) => (
                        <span key={t} className="tag tag-accent">
                          {t}
                        </span>
                      ))}
                      <span className="tag">{p.admissionYear}入学</span>
                      <span className="tag">时间参考</span>
                    </div>
                    <h2>
                      <Link href={`/schools/${p.institutionId}`} className="update-school-link">
                        {p.schoolName}
                      </Link>
                      <span className="subtle-meta" style={{ fontWeight: 400 }}>
                        {" "}
                        · {p.collegeName}
                      </span>
                    </h2>
                  </div>
                </div>
              </div>

              <dl className="program-meta-dl">
                <div>
                  <dt>报名窗口</dt>
                  <dd>{p.applyWindowText}</dd>
                </div>
                <div>
                  <dt>英语要求</dt>
                  <dd>{p.englishRequirement}</dd>
                </div>
                <div>
                  <dt>排名要求</dt>
                  <dd>{p.rankingRequirement}</dd>
                </div>
                <div>
                  <dt>考核方式</dt>
                  <dd>{p.assessmentMode}</dd>
                </div>
              </dl>

              {isOpen && (
                <div className="program-expand-body">
                  <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                    <strong>招生范围：</strong>
                    {p.majors.join("；")}
                  </p>
                  <p className="subtle-meta" style={{ margin: "0 0 6px" }}>
                    <strong>主要材料（核对学院细则）：</strong>
                    {p.materials.join("、")}
                  </p>
                  <p className="subtle-meta" style={{ margin: 0 }}>
                    <strong>核验说明（{p.verifiedAt}）：</strong>
                    {p.sourceNote}
                  </p>
                </div>
              )}

              <div className="program-card-foot">
                <div className="school-detail-actions">
                  <button
                    type="button"
                    className={`follow-btn ${existing ? "active" : ""}`}
                    onClick={() => handleAddOrView(p)}
                  >
                    {existing ? "✓ 已加入 · 查看" : "+ 加入申请"}
                  </button>
                  <button
                    type="button"
                    className="subtle-link"
                    onClick={() => setExpandedId(isOpen ? null : p.id)}
                  >
                    {isOpen ? "收起材料 ▲" : "材料清单 ▼"}
                  </button>
                </div>
                <div className="school-detail-actions">
                  {p.portalUrl && (
                    <a
                      href={p.portalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="subtle-link"
                    >
                      报名系统 ↗
                    </a>
                  )}
                  <a
                    href={p.officialUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="subtle-link"
                  >
                    官方研招 ↗
                  </a>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
