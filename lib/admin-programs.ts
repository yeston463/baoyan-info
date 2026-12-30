import type {
  CuratedProgram,
  CuratedProgramLevel,
  ProgramBatchOption,
  ProgramMaterialItem,
} from "./curated-programs";
import { buildFieldDiff, type FieldDiffEntry } from "./admin-audit";
import { parseOfficialDateKey } from "./updates-date";

export type ProgramDbStatus =
  | "draft"
  | "pending_review"
  | "published"
  | "unpublished"
  | "archived";

export type AnnouncementRelationKind =
  | "primary"
  | "extension"
  | "supplement"
  | "roster"
  | "assessment"
  | "admission_result";

export type LinkedAnnouncementInput = {
  feedUpdateId?: string | null;
  articleUrl: string;
  articleTitle?: string | null;
  publishedDate?: string | null;
  relationKind: AnnouncementRelationKind;
};

export const RELATION_KIND_LABELS: Record<AnnouncementRelationKind, string> = {
  primary: "主通知",
  extension: "延期通知",
  supplement: "补充说明",
  roster: "入营/复试名单",
  assessment: "考核安排",
  admission_result: "拟录取结果",
};

export const PROGRAM_DB_STATUS_LABELS: Record<ProgramDbStatus, string> = {
  draft: "草稿",
  pending_review: "待审核",
  published: "已发布",
  unpublished: "已下架",
  archived: "已归档",
};

const TIME_HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * 从一条官网公告安全预填新项目草稿（未知字段严格留空 / “未明确”，绝不猜测截止日期）。
 */
export function buildDraftPayloadFromUpdate(input: {
  id: string;
  institutionId: string;
  schoolName: string;
  collegeUnitId?: string | null;
  collegeName?: string | null;
  attributionLevel?: "school" | "college" | "institute" | "unknown" | null;
  title: string;
  articleUrl: string;
  sourceUrl: string;
  publishedDate?: string | null;
  tags?: string[];
  province?: string;
  city?: string;
  todayDateKey: string;
}): {
  program: CuratedProgram;
  links: LinkedAnnouncementInput[];
} {
  const isCollegeOrInst =
    input.attributionLevel === "college" || input.attributionLevel === "institute";
  const level: CuratedProgramLevel = isCollegeOrInst ? "college" : "school";
  const cleanYear = input.publishedDate?.slice(0, 4);
  const titleYearMatch = input.title.match(/(20\d{2})\s*(?:年|级|届)/);
  const inferredAdmissionYear = titleYearMatch ? titleYearMatch[1] : "";
  const inferredActivityYear =
    cleanYear && /^\d{4}$/.test(cleanYear) ? cleanYear : "";
  const slugSuffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`;
  const programId = `prog-${input.institutionId}-draft-${slugSuffix}`;

  const program: CuratedProgram = {
    id: programId,
    institutionId: input.institutionId,
    schoolName: input.schoolName,
    collegeUnitId: isCollegeOrInst ? input.collegeUnitId ?? null : null,
    collegeName: isCollegeOrInst
      ? input.collegeName ?? "待确认院系/所"
      : input.attributionLevel === "school"
        ? "校级通用"
        : "归属待确认",
    level,
    schoolReferenceId: null,
    title: input.title,
    programType: /夏令营|暑期/.test(input.title)
      ? "夏令营"
      : /直博/.test(input.title)
        ? "直博"
        : "预推免/推免",
    tags: input.tags ?? [],
    province: input.province ?? "",
    city: input.city ?? "",
    majors: [],
    admissionYear: inferredAdmissionYear,
    activityYear: inferredActivityYear,
    cohort: inferredAdmissionYear ? `${inferredAdmissionYear}届` : "",
    timezone: "Asia/Shanghai",
    applyStartDate: null,
    applyStartTime: null,
    applyWindowText: "未明确",
    applyEndDate: null,
    applyEndTime: null,
    stageLabel: null,
    batches: [],
    englishRequirement: "未明确",
    rankingRequirement: "未明确",
    assessmentMode: "未明确",
    materials: [],
    materialItems: [],
    materialNotice: null,
    officialUrl: input.sourceUrl || input.articleUrl,
    announcementUrl: input.articleUrl,
    announcementTitle: input.title,
    publishedAt: parseOfficialDateKey(input.publishedDate ?? null),
    portalUrl: null,
    verifiedAt: input.todayDateKey,
    sourceStatus: "needs_verify",
    contentVerification: "link_readable",
    sourceNote: `由官网公告（${input.id}）创建草稿，请核对原文后补充时间、材料与要求。`,
    relatedLinks: [],
  };

  return {
    program,
    links: [
      {
        feedUpdateId: input.id,
        articleUrl: input.articleUrl,
        articleTitle: input.title,
        publishedDate: parseOfficialDateKey(input.publishedDate ?? null),
        relationKind: "primary",
      },
    ],
  };
}

/**
 * 复制现有项目为新草稿：生成全新 ID，清除旧发布状态、过期日期、核验结论。
 */
export function cloneProgramAsNewDraft(
  source: CuratedProgram,
  newId?: string,
): CuratedProgram {
  const suffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`;
  const id = newId?.trim() || `${source.id}-copy-${suffix}`;
  return {
    ...source,
    id,
    title: `${source.title}（新草稿）`,
    applyStartDate: null,
    applyStartTime: null,
    applyEndDate: null,
    applyEndTime: null,
    applyWindowText: "未明确",
    batches: (source.batches ?? []).map((b, idx) => ({
      id: `${id}-b${idx + 1}`,
      label: b.label,
      applyEndDate: null,
      applyEndTime: null,
      materialDeadlineDate: null,
      interviewDate: null,
      note: b.note ?? null,
    })),
    publishedAt: null,
    verifiedAt: "",
    sourceStatus: "needs_verify",
    contentVerification: "link_readable",
    sourceNote: `复制自 ${source.id}，已清空历史日期与核验结论，请按新通知重新核验。`,
    relatedLinks: [],
  };
}

export type ValidationIssue = {
  code: string;
  severity: "error" | "warning";
  field: string;
  message: string;
};

/**
 * 校验结构化项目草稿与发布前合规项。
 * - error：阻止保存或发布（如无效 URL、开始晚于结束、缺失学校/标题）
 * - warning：发布前提示确认（如仅 URL 可读未内容核验、未明确报名日期、归属待确认），绝不逼迫编造未知字段！
 */
export function validateProgramDraft(
  program: Partial<CuratedProgram>,
  links: LinkedAnnouncementInput[] = [],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!program.institutionId || !/^\d{3}$/.test(program.institutionId)) {
    issues.push({
      code: "INVALID_INSTITUTION",
      severity: "error",
      field: "institutionId",
      message: "请填写有效的 3 位院校编号。",
    });
  }
  if (!program.title?.trim()) {
    issues.push({
      code: "MISSING_TITLE",
      severity: "error",
      field: "title",
      message: "项目标题不能为空。",
    });
  }
  const checkUrl = (val: string | null | undefined, field: string, label: string) => {
    if (!val) return;
    if (!/^https?:\/\//i.test(val.trim())) {
      issues.push({
        code: "INVALID_URL",
        severity: "error",
        field,
        message: `${label}必须以 http:// 或 https:// 开头。`,
      });
    }
  };
  checkUrl(program.officialUrl, "officialUrl", "官方网址");
  checkUrl(program.announcementUrl, "announcementUrl", "官方原文网址");
  checkUrl(program.portalUrl, "portalUrl", "报名系统网址");

  const start = parseOfficialDateKey(program.applyStartDate ?? null);
  const end = parseOfficialDateKey(program.applyEndDate ?? null);
  if (program.applyStartDate && !start) {
    issues.push({
      code: "INVALID_START_DATE",
      severity: "error",
      field: "applyStartDate",
      message: "报名开始日期须为 YYYY-MM-DD。",
    });
  }
  if (program.applyEndDate && !end) {
    issues.push({
      code: "INVALID_END_DATE",
      severity: "error",
      field: "applyEndDate",
      message: "报名截止日期须为 YYYY-MM-DD。",
    });
  }
  if (program.applyStartTime && !TIME_HM_RE.test(program.applyStartTime.trim())) {
    issues.push({
      code: "INVALID_START_TIME",
      severity: "error",
      field: "applyStartTime",
      message: "开始时刻须为 HH:mm（24 小时制北京时间）。",
    });
  }
  if (
    program.applyEndTime &&
    program.applyEndTime.trim() !== "24:00" &&
    !TIME_HM_RE.test(program.applyEndTime.trim())
  ) {
    issues.push({
      code: "INVALID_END_TIME",
      severity: "error",
      field: "applyEndTime",
      message: "截止时刻须为 HH:mm（北京时间）。",
    });
  }
  if (start && end) {
    if (start > end) {
      issues.push({
        code: "DATE_ORDER_INVALID",
        severity: "error",
        field: "applyEndDate",
        message: "报名截止日期早于开始日期。",
      });
    } else if (
      start === end &&
      program.applyStartTime &&
      program.applyEndTime &&
      program.applyStartTime.trim() > program.applyEndTime.trim()
    ) {
      issues.push({
        code: "TIME_ORDER_INVALID",
        severity: "error",
        field: "applyEndTime",
        message: "同日报名截止时刻早于开始时刻。",
      });
    }
  }

  for (const b of (program.batches ?? []) as ProgramBatchOption[]) {
    if (b.applyEndDate && !parseOfficialDateKey(b.applyEndDate)) {
      issues.push({
        code: "INVALID_BATCH_DATE",
        severity: "error",
        field: "batches",
        message: `批次「${b.label}」截止日期格式无效。`,
      });
    }
    if (
      b.materialDeadlineDate &&
      b.applyEndDate &&
      b.materialDeadlineDate < "2000-01-01"
    ) {
      issues.push({
        code: "INVALID_BATCH_MATERIAL_DATE",
        severity: "error",
        field: "batches",
        message: `批次「${b.label}」材料截止日期无效。`,
      });
    }
  }

  // 发布前质量提醒（警告而非硬阻断，避免强迫运营编造未知字段）
  if (!program.announcementUrl && links.length === 0) {
    issues.push({
      code: "MISSING_SOURCE_URL",
      severity: "warning",
      field: "announcementUrl",
      message: "尚未填写官方公告原文链接或关联公告。",
    });
  }
  if (program.contentVerification !== "verified_content") {
    issues.push({
      code: "CONTENT_NOT_VERIFIED",
      severity: "warning",
      field: "contentVerification",
      message: "当前仅为链接可读/待核验（URL 可访问不等于正文已核验）。",
    });
  }
  if (!program.admissionYear || !/^\d{4}$/.test(program.admissionYear)) {
    issues.push({
      code: "MISSING_ADMISSION_YEAR",
      severity: "warning",
      field: "admissionYear",
      message: "入学年份暂未明确（前台将诚实标注未明确）。",
    });
  }
  if (program.level === "college" && (!program.collegeName || program.collegeName.includes("待确认"))) {
    issues.push({
      code: "COLLEGE_UNCONFIRMED",
      severity: "warning",
      field: "collegeName",
      message: "院系/研究所归属待确认，请核对原文。",
    });
  }
  if (program.publishedAt && program.admissionYear && /^\d{4}$/.test(program.admissionYear)) {
    const pubY = Number(program.publishedAt.slice(0, 4));
    const admY = Number(program.admissionYear);
    if (admY < pubY || admY > pubY + 2) {
      issues.push({
        code: "YEAR_CONFLICT",
        severity: "warning",
        field: "admissionYear",
        message: `入学年份（${admY}）与原文发布年份（${pubY}）跨度异常，请核对。`,
      });
    }
  }
  for (const m of (program.materialItems ?? []) as ProgramMaterialItem[]) {
    if (!m.label?.trim()) {
      issues.push({
        code: "EMPTY_MATERIAL_LABEL",
        severity: "error",
        field: "materialItems",
        message: "存在空白名称的材料项。",
      });
    }
  }
  return issues;
}

export function buildProgramPublishDiff(
  publishedPayload: Record<string, unknown> | null,
  draftPayload: Record<string, unknown>,
  publishedLinks: LinkedAnnouncementInput[] = [],
  draftLinks: LinkedAnnouncementInput[] = [],
): FieldDiffEntry[] {
  const before = publishedPayload
    ? { ...publishedPayload, _linkedAnnouncements: publishedLinks }
    : null;
  const after = { ...draftPayload, _linkedAnnouncements: draftLinks };
  return buildFieldDiff(before, after, new Set(["verifiedAt", "updatedAt"]));
}
