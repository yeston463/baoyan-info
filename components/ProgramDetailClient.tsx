"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildProgramSourceKey } from "@/lib/application-match";
import type { CuratedProgram } from "@/lib/curated-programs";
import { toBeijingDateKey } from "@/lib/domain";
import { buildScopedUpdatesHref } from "@/lib/follow-scope";
import { useFollowedColleges } from "@/lib/followed-store";
import type { ImportMode } from "@/lib/program-import";
import { resolveProgramMaterials, REQUIREMENT_LEVEL_META } from "@/lib/program-materials";
import { buildImportedOfficialSnapshot } from "@/lib/sync-merge";
import { computeProgramStatus, formatDeadlineDisplay } from "@/lib/program-status";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";
import { ProgramImportModal } from "./ProgramImportModal";
import { SchoolEmblem } from "./SchoolEmblem";

export function ProgramDetailClient({
  program,
  siblings,
  previewMode = false,
}: {
  program: CuratedProgram;
  siblings: CuratedProgram[];
  previewMode?: boolean;
}) {
  const router = useRouter();
  const { addApplication, findBySource } = useFollowedColleges();
  const { notify } = useUserStore();
  const [showFeedback, setShowFeedback] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const importTriggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    let baseH = vv.height;
    const onResize = () => {
      if (vv.height > baseH) baseH = vv.height;
      setKeyboardOpen(baseH - vv.height > 150);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);
  const status = useMemo(() => computeProgramStatus(program, todayKey), [program, todayKey]);
  const resolvedMaterials = useMemo(() => resolveProgramMaterials(program), [program]);

  const sourceKey = buildProgramSourceKey(program.id);
  const entryId = `prog-${program.id}`;
  const targetUrl = program.announcementUrl || program.portalUrl || program.officialUrl;
  const existing = findBySource(program.institutionId, targetUrl, sourceKey, entryId);

  const openImport = (triggerEl: HTMLElement | null, mode: ImportMode) => {
    if (previewMode) {
      notify("预览模式：不会写入任何个人申请记录。");
      return;
    }
    importTriggerRef.current = triggerEl;
    setImportMode(mode);
  };

  const handleQuickReference = () => {
    if (previewMode) {
      notify("预览模式：不会写入任何个人申请或收藏。");
      return;
    }
    if (existing) {
      router.push(`/saved?focus=${encodeURIComponent(existing.id)}`);
      return;
    }
    const res = addApplication({
      id: entryId,
      institutionId: program.institutionId,
      schoolName: program.schoolName,
      moe985: program.tags.includes("985"),
      moe211: program.tags.includes("211"),
      doubleFirstClass: program.tags.includes("双一流"),
      campusName: program.collegeName,
      unitName: program.collegeName,
      unitType:
        program.level === "college"
          ? program.institutionId === "113"
            ? "institute"
            : "college"
          : "tuimian_column",
      collegeUnitId: program.collegeUnitId ?? undefined,
      isTuimianColumn: true,
      batchLabel: program.programType || "预推免",
      sourceKey,
      sourceProgramId: program.id,
      sourceProgramTitle: program.announcementTitle || program.title,
      sourceAnnouncementUrl: program.announcementUrl ?? undefined,
      sourceVerifiedAt: program.verifiedAt,
      importedSnapshot: buildImportedOfficialSnapshot(program, null),
      materialMode: "explicit_official",
      generalTemplateEnabled: false,
      isReferenceOnly: status.isHistorical ? true : undefined,
      url: targetUrl,
      tierTag: "",
      appStatus: "待关注",
      announcementYear: program.publishedAt ? program.publishedAt.slice(0, 4) : program.activityYear,
      activityYear: program.activityYear,
      admissionYear: program.admissionYear,
      graduationCohort: program.cohort,
      importedNote: `来源：${program.announcementTitle || program.title}；官方窗口参考：${program.applyWindowText}；核验日期：${program.verifiedAt}`,
      note: "",
      materials: {},
    });
    if (res.created) {
      notify(
        status.isHistorical
          ? `已收藏作参考：${program.schoolName}（不产生过期任务或日历事件）`
          : `已仅收藏为意向：${program.schoolName}`,
      );
    } else {
      router.push(`/saved?focus=${encodeURIComponent(res.id)}`);
    }
  };

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify("已复制项目详情页链接");
    } catch {
      notify("复制失败，请直接复制浏览器地址栏");
    }
  };

  return (
    <section className="page-section program-detail-page">
      <div className="school-detail-breadcrumb">
        <Link href="/programs" className="subtle-link">
          ← 返回招生项目库
        </Link>
        <div className="school-detail-actions">
          <button type="button" className="subtle-link" onClick={() => void copyShareUrl()}>
            复制链接
          </button>
          <button type="button" className="subtle-link" onClick={() => setShowFeedback(true)}>
            信息纠错
          </button>
        </div>
      </div>

      <header className="school-detail-hero school-detail-hero-v2">
        <div className="school-identity-row">
          <SchoolEmblem
            institutionId={program.institutionId}
            name={program.schoolName}
            size={56}
            priority
          />
          <div className="school-detail-hero-text">
            <div className="detail-tags">
              <span className="tag">{program.institutionId}</span>
              {program.tags.map((t) => (
                <span key={t} className="tag tag-accent">
                  {t}
                </span>
              ))}
              <span className="tag">{program.level === "college" ? "学院级" : "校级"}</span>
              <span className="tag">{program.admissionYear}入学</span>
              <span className="tag">{program.programType}</span>
              <span className={`tag ${status.badgeClass}`}>{status.label}</span>
            </div>
            <h1>{program.title}</h1>
            <p className="detail-school program-hero-meta">
              <Link href={`/schools/${program.institutionId}`} className="update-school-link">
                <strong>{program.schoolName}</strong>
              </Link>
              <span>{program.collegeName}</span>
              {program.province && (
                <span>
                  {program.province}
                  {program.city && program.city !== program.province ? ` ${program.city}` : ""}
                </span>
              )}
              {program.publishedAt && (
                <span className="nowrap-date">公告发布 {program.publishedAt}</span>
              )}
              <span className="nowrap-date">核验 {program.verifiedAt}</span>
            </p>
          </div>
        </div>

        <div className="school-primary-entries">
          {program.announcementUrl ? (
            <a
              href={program.announcementUrl}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              查看官方原文 ↗
            </a>
          ) : (
            <span className="tag tag-status-warn program-pending-link-pill">原文待补</span>
          )}
          {program.portalUrl && (
            <a
              href={program.portalUrl}
              target="_blank"
              rel="noreferrer"
              className={program.announcementUrl ? "secondary-button" : "primary-button"}
            >
              进入报名系统 ↗
            </a>
          )}
          <a
            href={program.officialUrl}
            target="_blank"
            rel="noreferrer"
            className="secondary-button"
          >
            研招官网 ↗
          </a>
          <button
            type="button"
            className={`follow-btn ${existing ? "active" : ""}`}
            onClick={(e) =>
              status.isHistorical && !existing
                ? handleQuickReference()
                : openImport(e.currentTarget, existing ? "supplement" : "apply")
            }
          >
            {existing
              ? "✓ 已在工作台 · 补充"
              : status.isHistorical
                ? "收藏作参考"
                : "+ 导入申请"}
          </button>
          {!existing && (
            <button
              type="button"
              className="secondary-button"
              onClick={(e) =>
                openImport(e.currentTarget, status.isHistorical ? "template" : "apply")
              }
            >
              {status.isHistorical ? "用作新申请模板" : "预览导入"}
            </button>
          )}
          {existing && (
            <Link
              href={`/saved?focus=${encodeURIComponent(existing.id)}`}
              className="secondary-button"
            >
              查看申请 →
            </Link>
          )}
        </div>
      </header>

      <div className="program-detail-grid">
        <section className="program-detail-card">
          <h2>时间安排与状态</h2>
          <dl className="program-meta-dl">
            <div>
              <dt>当前状态</dt>
              <dd>
                <span className={`tag ${status.badgeClass}`}>{status.label}</span>
                {status.hint && <span className="subtle-meta"> · {status.hint}</span>}
              </dd>
            </div>
            <div>
              <dt>报名窗口</dt>
              <dd>{program.applyWindowText}</dd>
            </div>
            <div>
              <dt>开始时间</dt>
              <dd>
                {program.applyStartDate
                  ? `${program.applyStartDate}${program.applyStartTime ? ` ${program.applyStartTime}（北京时间）` : ""}`
                  : "未明确"}
              </dd>
            </div>
            <div>
              <dt>截止时间</dt>
              <dd>
                {program.applyEndDate
                  ? formatDeadlineDisplay(program)
                  : "未明确（各学院/批次自定或非单一日期）"}
              </dd>
            </div>
            {program.stageLabel && (
              <div>
                <dt>所属阶段</dt>
                <dd>{program.stageLabel}</dd>
              </div>
            )}
            <div>
              <dt>入学 / 届别</dt>
              <dd>
                {program.admissionYear} 级入学（{program.activityYear} 年开展 · 面向 {program.cohort}）
              </dd>
            </div>
          </dl>
        </section>

        <section className="program-detail-card">
          <h2>申请条件与考核</h2>
          <dl className="program-meta-dl">
            <div>
              <dt>英语要求</dt>
              <dd>{program.englishRequirement}</dd>
            </div>
            <div>
              <dt>排名要求</dt>
              <dd>{program.rankingRequirement}</dd>
            </div>
            <div>
              <dt>考核方式</dt>
              <dd>{program.assessmentMode}</dd>
            </div>
            <div>
              <dt>招生范围</dt>
              <dd>{program.majors.join("；")}</dd>
            </div>
          </dl>
        </section>

        <section className="program-detail-card">
          <h2>主要申请材料</h2>
          {resolvedMaterials.items.length > 0 ? (
            <ul className="program-materials-list">
              {resolvedMaterials.items.map((m) => {
                const meta = REQUIREMENT_LEVEL_META[m.requirement];
                return (
                  <li key={m.label}>
                    <span className={`tag ${meta.badgeClass}`} style={{ marginRight: 6 }}>
                      {meta.label}
                    </span>
                    <span>{m.label}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="subtle-meta" style={{ margin: "0 0 8px" }}>
              当前通知尚未拆解出可勾选的具体材料项，请直接查阅官方原文及附件，切勿以说明文字充当必交项。
            </p>
          )}
          {resolvedMaterials.notice && (
            <p className="program-material-notice subtle-meta" style={{ margin: "10px 0 0" }}>
              <strong>核验提示：</strong>
              {resolvedMaterials.notice}
            </p>
          )}
        </section>

        <section className="program-detail-card">
          <h2>信息层级与来源追溯</h2>
          <dl className="program-meta-dl">
            <div>
              <dt>信息层级</dt>
              <dd>
                {program.level === "college"
                  ? `学院级项目（以该学院细则优先 · ${program.collegeUnitId ? "已关联院系目录" : "待关联院系目录"}）`
                  : "校级总办法（最终以目标二级学院通知为准）"}
              </dd>
            </div>
            <div>
              <dt>官方通知</dt>
              <dd>
                {program.announcementUrl ? (
                  <a
                    href={program.announcementUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="update-school-link"
                  >
                    {program.announcementTitle ?? "查看原文"} ↗
                  </a>
                ) : (
                  program.announcementTitle ?? "直链待补"
                )}
              </dd>
            </div>
            <div>
              <dt>核验层级</dt>
              <dd>
                {!program.announcementUrl
                  ? "原文待补（仅保留研招官网入口，不以 HTTP 200 代替内容核验）"
                  : program.contentVerification === "verified_content"
                    ? "内容已核验（已人工核对公告原文关键字段）"
                    : "正文可读（已存直链，部分细则见附件/系统原文）"}
              </dd>
            </div>
            <div>
              <dt>核验日期</dt>
              <dd className="nowrap-date">{program.verifiedAt}</dd>
            </div>
            <div>
              <dt>核验说明</dt>
              <dd>{program.sourceNote}</dd>
            </div>
          </dl>
          {program.level === "college" && program.schoolReferenceId && (
            <p className="subtle-meta" style={{ margin: "10px 0 0" }}>
              上级校级参考：
              <Link href={`/programs/${program.schoolReferenceId}`} className="subtle-link">
                查看校级总办法 →
              </Link>
            </p>
          )}
        </section>
      </div>

      {program.batches && program.batches.length > 0 && (
        <section className="program-detail-card" style={{ marginTop: 14 }}>
          <h2>分批次时间安排（{program.batches.length} 批）</h2>
          <div className="programs-table-wrap">
            <table className="programs-table">
              <thead>
                <tr>
                  <th>批次</th>
                  <th>报名截止</th>
                  <th>材料截止</th>
                  <th>考核/面试日期</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {program.batches.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.label}</strong></td>
                    <td className="nowrap-date">
                      {b.applyEndDate
                        ? `${b.applyEndDate}${b.applyEndTime ? ` ${b.applyEndTime}` : ""}`
                        : "未明确"}
                    </td>
                    <td className="nowrap-date">{b.materialDeadlineDate ?? "未明确"}</td>
                    <td className="nowrap-date">{b.interviewDate ?? "未明确"}</td>
                    <td>{b.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="subtle-meta" style={{ margin: "8px 0 0" }}>
            多批次项目彼此独立，请仅按实际报考批次参考日期，切勿将最后一批日期套用于所有批次。
          </p>
        </section>
      )}

      {program.relatedLinks && program.relatedLinks.length > 0 && (
        <section className="program-detail-card" style={{ marginTop: 14 }}>
          <h2>后续补充通知</h2>
          <ul className="program-materials-list">
            {program.relatedLinks.map((rl) => (
              <li key={rl.url}>
                <a href={rl.url} target="_blank" rel="noreferrer" className="update-school-link">
                  {rl.title} ↗
                </a>
                {rl.publishedAt && <span className="subtle-meta nowrap-date">（{rl.publishedAt}）</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {siblings.length > 0 && (
        <section className="program-detail-card" style={{ marginTop: 14 }}>
          <h2>同校其他结构化项目（{siblings.length}）</h2>
          <ul className="program-materials-list">
            {siblings.map((sb) => (
              <li key={sb.id}>
                <Link href={`/programs/${sb.id}`} className="update-school-link">
                  {sb.collegeName} · {sb.programType}（{sb.admissionYear}入学）
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="program-detail-card" style={{ marginTop: 14 }}>
        <h2>查看更多官方信息</h2>
        <div className="school-detail-actions">
          <Link href={`/schools/${program.institutionId}`} className="secondary-button">
            浏览 {program.schoolName} 全部二级学院 →
          </Link>
          {program.level === "college" && (
            <Link
              href={buildScopedUpdatesHref({
                id: program.id,
                institutionId: program.institutionId,
                unitType: program.institutionId === "113" ? "institute" : "college",
                unitName: program.collegeName,
                collegeUnitId: program.collegeUnitId,
              })}
              className="secondary-button"
            >
              {program.institutionId === "113" ? "查看该研究所动态 →" : "查看该学院动态 →"}
            </Link>
          )}
          <Link href={`/updates?inst=${encodeURIComponent(program.institutionId)}`} className="secondary-button">
            查看该校官网动态 →
          </Link>
        </div>
      </section>

      {!keyboardOpen && (
        <div
          className="program-detail-mobile-bar"
          role="region"
          aria-label="项目快捷操作"
        >
          {program.announcementUrl ? (
            <a
              href={program.announcementUrl}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              官方原文 ↗
            </a>
          ) : program.portalUrl ? (
            <a
              href={program.portalUrl}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              报名系统 ↗
            </a>
          ) : (
            <a
              href={program.officialUrl}
              target="_blank"
              rel="noreferrer"
              className="primary-button"
            >
              研招官网 ↗
            </a>
          )}
          <button
            type="button"
            className={existing ? "secondary-button" : "follow-btn"}
            onClick={(e) =>
              status.isHistorical && !existing
                ? handleQuickReference()
                : openImport(e.currentTarget, existing ? "supplement" : "apply")
            }
          >
            {existing
              ? "查看/补充申请"
              : status.isHistorical
                ? "收藏作参考"
                : "+ 导入申请"}
          </button>
        </div>
      )}

      {showFeedback && (
        <FeedbackModal
          institutionId={program.institutionId}
          schoolName={program.schoolName}
          unitName={program.collegeName}
          defaultUrl={program.announcementUrl ?? program.officialUrl}
          defaultKind="better_url"
          onClose={() => setShowFeedback(false)}
        />
      )}
      {importMode && (
        <ProgramImportModal
          program={program}
          initialMode={importMode}
          triggerRef={importTriggerRef}
          onClose={() => setImportMode(null)}
        />
      )}
    </section>
  );
}
