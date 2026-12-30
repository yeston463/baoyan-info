import { buildProgramSourceKey } from "./application-match";
import type { CuratedProgram, MaterialRequirementLevel, ProgramBatchOption } from "./curated-programs";
import { resolveProgramMaterials } from "./program-materials";
import { mapMaterialToBuiltinKey } from "./program-materials";
import { computeProgramStatus } from "./program-status";
import { buildImportedOfficialSnapshot } from "./sync-merge";
import {
  CUSTOM_MATERIAL_LABEL_MAX,
  type CustomMaterialItem,
  detectFollowedItemLimitIssues,
  type FieldSourceKind,
  type FollowedCollegeItem,
  MATERIAL_LABELS,
  type MaterialKey,
  sanitizeTimeRangeInput,
  type TrackedDateField,
} from "./validation";

export type ImportMode = "reference" | "template" | "apply" | "supplement" | "new_batch";

export type DatePreviewDiffKind =
  | "new"
  | "same"
  | "conflict"
  | "unknown"
  | "historical_blocked";

export type DatePreviewItem = {
  field: TrackedDateField;
  label: string;
  incomingDate: string | null;
  incomingTime: string | null;
  displayText: string;
  existingDate: string | null;
  existingTime: string | null;
  diffKind: DatePreviewDiffKind;
  isHistorical: boolean;
  defaultSelected: boolean;
  note?: string;
};

export type MaterialExistingMatch =
  | "none"
  | "exact_custom"
  | "exact_builtin"
  | "ambiguous_custom"
  | "ambiguous_builtin";

export type MaterialPreviewItem = {
  key: string;
  label: string;
  requirement: MaterialRequirementLevel;
  condition: string | null;
  originalText: string | null;
  mappedBuiltinKey: MaterialKey | null;
  mappedBuiltinLabel: string | null;
  existingMatch: MaterialExistingMatch;
  matchedLabel: string | null;
  defaultSelected: boolean;
  willAddAsCustom: boolean;
};

export type ImportPreviewPlan = {
  mode: ImportMode;
  isHistorical: boolean;
  requiresVerificationWarning: boolean;
  requiresBatchSelection: boolean;
  batches: ProgramBatchOption[];
  selectedBatch: ProgramBatchOption | null;
  admissionYear: string;
  cohort: string;
  templateSourceYear: string | null;
  dates: DatePreviewItem[];
  materials: MaterialPreviewItem[];
  materialNotice: string | null;
  importedNotePreview: string;
  hasExistingImportedNoteDiff: boolean;
  limitIssues: string[];
};

const VALID_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeLabelForMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s，,。.;；:：（）()【】[\]·\-_/]+/g, "");
}

function hasExtraMaterialDetail(label: string): boolean {
  return /[0-9一二两三四]|份|封|页|副教授|教授|签章|盖章|校内生免|直博|跨专业|（|\(|邮寄|扫描|原件|首页注明|发教育处/.test(
    label,
  );
}

function buildDateDisplay(date: string | null, time: string | null, rawEndTime?: string | null): string {
  if (!date) return "未明确（留空）";
  if (time) return `${date} ${time}（北京时间）`;
  if (rawEndTime === "24:00") return `${date}（原文标注 24:00，不改写为 23:59）`;
  return `${date}（仅日期，不补具体时刻）`;
}

export function buildImportedNoteText(
  program: CuratedProgram,
  selectedBatch: ProgramBatchOption | null,
  options?: { isTemplate?: boolean; targetAdmissionYear?: string },
): string {
  const parts: string[] = [];
  parts.push(`来源：${program.announcementTitle || program.title}`);
  if (selectedBatch) {
    parts.push(`所选批次：${selectedBatch.label}${selectedBatch.note ? `（${selectedBatch.note}）` : ""}`);
  } else if (program.applyWindowText) {
    parts.push(`官方窗口原文：${program.applyWindowText}`);
  }
  if (options?.isTemplate) {
    parts.push(
      `模板出处：原 ${program.admissionYear} 级项目（目标 ${options.targetAdmissionYear ?? "待选"} 级，未自动推算日期）`,
    );
  }
  parts.push(`核验日期：${program.verifiedAt}`);
  return parts.join("；");
}

function makeDatePreviewItem(params: {
  field: TrackedDateField;
  label: string;
  incomingDate: string | null;
  incomingRawTime?: string | null;
  existingItem: FollowedCollegeItem | null;
  allowDefaultSelect: boolean;
  isHistoricalBlocked: boolean;
  note?: string;
}): DatePreviewItem {
  const {
    field,
    label,
    incomingDate,
    incomingRawTime,
    existingItem,
    allowDefaultSelect,
    isHistoricalBlocked,
    note,
  } = params;

  const cleanTime =
    field === "personalDeadline" &&
    incomingRawTime &&
    VALID_HHMM_RE.test(incomingRawTime.trim())
      ? incomingRawTime.trim()
      : null;

  const existingDate =
    existingItem && typeof existingItem[field] === "string"
      ? (existingItem[field] as string)
      : null;
  const existingTime =
    field === "personalDeadline"
      ? (existingItem?.personalDeadlineTime ?? null)
      : field === "interviewDate"
        ? (existingItem?.interviewTime ?? null)
        : null;

  if (!incomingDate) {
    return {
      field,
      label,
      incomingDate: null,
      incomingTime: null,
      displayText: "未明确（留空）",
      existingDate,
      existingTime,
      diffKind: "unknown",
      isHistorical: false,
      defaultSelected: false,
      note,
    };
  }

  let diffKind: DatePreviewDiffKind;
  if (existingDate) {
    diffKind =
      existingDate === incomingDate && (existingTime ?? null) === (cleanTime ?? null)
        ? "same"
        : "conflict";
  } else if (isHistoricalBlocked) {
    diffKind = "historical_blocked";
  } else {
    diffKind = "new";
  }

  const defaultSelected =
    allowDefaultSelect && !isHistoricalBlocked && diffKind === "new";

  return {
    field,
    label,
    incomingDate,
    incomingTime: cleanTime,
    displayText: buildDateDisplay(incomingDate, cleanTime, incomingRawTime),
    existingDate,
    existingTime,
    diffKind,
    isHistorical: isHistoricalBlocked,
    defaultSelected,
    note,
  };
}

export function buildImportPreview(
  program: CuratedProgram,
  options: {
    mode: ImportMode;
    nowOrDateKey?: string | Date;
    existingItem?: FollowedCollegeItem | null;
    selectedBatchId?: string | null;
    targetAdmissionYear?: string;
    targetCohort?: string;
  },
): ImportPreviewPlan {
  const { mode } = options;
  const nowRef = options.nowOrDateKey ?? new Date();
  const status = computeProgramStatus(program, nowRef);
  const existingItem = mode === "supplement" ? (options.existingItem ?? null) : null;
  const batches = program.batches ?? [];
  const selectedBatch =
    batches.length > 0 && options.selectedBatchId
      ? (batches.find((b) => b.id === options.selectedBatchId) ?? null)
      : null;
  const requiresBatchSelection = batches.length > 0 && !selectedBatch;

  const isHistorical = status.isHistorical;
  const requiresVerificationWarning =
    program.sourceStatus === "needs_verify" ||
    program.sourceStatus === "conflict" ||
    !program.announcementUrl;

  const isRefOrTemplate = mode === "reference" || mode === "template";
  const allowDateDefault =
    !isRefOrTemplate &&
    !isHistorical &&
    !requiresVerificationWarning &&
    !requiresBatchSelection;
  const isHistoricalBlocked = isRefOrTemplate || isHistorical;

  const dates: DatePreviewItem[] = [];
  if (!requiresBatchSelection) {
    if (selectedBatch) {
      dates.push(
        makeDatePreviewItem({
          field: "personalDeadline",
          label: "报名截止",
          incomingDate: selectedBatch.applyEndDate ?? null,
          incomingRawTime: selectedBatch.applyEndTime ?? null,
          existingItem,
          allowDefaultSelect: allowDateDefault,
          isHistoricalBlocked,
          note: selectedBatch.applyEndDate ? undefined : "该批次公告未单独给出网申截止日",
        }),
        makeDatePreviewItem({
          field: "materialDeadlineDate",
          label: "材料提交截止",
          incomingDate: selectedBatch.materialDeadlineDate ?? null,
          existingItem,
          allowDefaultSelect: allowDateDefault,
          isHistoricalBlocked,
          note: selectedBatch.materialDeadlineDate
            ? "与报名截止、面试日期分开记录"
            : "该批次未明确材料截止日",
        }),
        makeDatePreviewItem({
          field: "interviewDate",
          label: "考核 / 面试日期",
          incomingDate: selectedBatch.interviewDate ?? null,
          existingItem,
          allowDefaultSelect: allowDateDefault,
          isHistoricalBlocked,
          note: selectedBatch.note ?? undefined,
        }),
      );
    } else {
      dates.push(
        makeDatePreviewItem({
          field: "personalDeadline",
          label: "报名截止",
          incomingDate: program.applyEndDate ?? null,
          incomingRawTime: program.applyEndTime ?? null,
          existingItem,
          allowDefaultSelect: allowDateDefault,
          isHistoricalBlocked,
          note:
            program.applyEndTime === "24:00"
              ? "原文标注 24:00，保留日期文本，不虚构 23:59"
              : undefined,
        }),
      );
    }
  }

  const resolvedMats = resolveProgramMaterials(program);
  const existingCustom = existingItem?.customMaterials ?? [];
  const existingCustomNormMap = new Map<string, CustomMaterialItem>();
  for (const cm of existingCustom) {
    existingCustomNormMap.set(normalizeLabelForMatch(cm.label), cm);
  }

  const materials: MaterialPreviewItem[] = resolvedMats.items.map((mi, idx) => {
    const norm = normalizeLabelForMatch(mi.label);
    const exactCustom = existingCustomNormMap.get(norm);
    const mappedBuiltin = mapMaterialToBuiltinKey(mi.label);
    const detailed = hasExtraMaterialDetail(mi.label);

    let existingMatch: MaterialExistingMatch = "none";
    let matchedLabel: string | null = null;
    let willAddAsCustom = true;

    if (exactCustom) {
      existingMatch = "exact_custom";
      matchedLabel = exactCustom.label;
      willAddAsCustom = false;
    } else {
      const fuzzyCustom = existingCustom.find((cm) => {
        const cmNorm = normalizeLabelForMatch(cm.label);
        if (cmNorm.length < 2 || norm.length < 2) return false;
        return cmNorm.includes(norm) || norm.includes(cmNorm);
      });
      if (fuzzyCustom) {
        existingMatch = "ambiguous_custom";
        matchedLabel = fuzzyCustom.label;
        willAddAsCustom = true;
      } else if (mappedBuiltin && mappedBuiltin !== "submitted") {
        if (!detailed) {
          existingMatch = "exact_builtin";
          matchedLabel = MATERIAL_LABELS[mappedBuiltin];
          willAddAsCustom = false;
        } else {
          existingMatch = "ambiguous_builtin";
          matchedLabel = MATERIAL_LABELS[mappedBuiltin];
          willAddAsCustom = true;
        }
      }
    }

    const defaultSelected =
      mode === "reference"
        ? false
        : existingMatch === "none" || existingMatch === "ambiguous_builtin";

    return {
      key: `mat-${idx}-${norm.slice(0, 16)}`,
      label: mi.label,
      requirement: mi.requirement,
      condition: mi.condition ?? null,
      originalText: mi.originalText ?? mi.label,
      mappedBuiltinKey: mappedBuiltin,
      mappedBuiltinLabel: mappedBuiltin ? MATERIAL_LABELS[mappedBuiltin] : null,
      existingMatch,
      matchedLabel,
      defaultSelected,
      willAddAsCustom,
    };
  });

  const importedNotePreview = buildImportedNoteText(program, selectedBatch, {
    isTemplate: mode === "template",
    targetAdmissionYear: options.targetAdmissionYear,
  });

  const targetAdmissionYear =
    mode === "template"
      ? (options.targetAdmissionYear?.trim() || "")
      : program.admissionYear;
  const targetCohort =
    mode === "template"
      ? (options.targetCohort?.trim() || (targetAdmissionYear ? `${targetAdmissionYear}届` : ""))
      : program.cohort;

  const prospectiveCustomCount =
    existingCustom.length +
    materials.filter((m) => m.defaultSelected && m.willAddAsCustom).length;
  const simulatedMaterials: Array<{ label: string }> = [
    ...existingCustom,
    ...materials
      .filter((m) => m.defaultSelected && m.willAddAsCustom)
      .map((m) => ({ label: m.label })),
  ];
  const limitIssues = detectFollowedItemLimitIssues({
    customMaterials:
      simulatedMaterials.length === prospectiveCustomCount
        ? simulatedMaterials
        : existingCustom,
    note: existingItem?.note ?? "",
    importedNote: importedNotePreview,
    relatedLinks: existingItem?.relatedLinks,
  });

  return {
    mode,
    isHistorical,
    requiresVerificationWarning,
    requiresBatchSelection,
    batches,
    selectedBatch,
    admissionYear: targetAdmissionYear,
    cohort: targetCohort,
    templateSourceYear: mode === "template" ? program.admissionYear : null,
    dates,
    materials,
    materialNotice: resolvedMats.notice,
    importedNotePreview,
    hasExistingImportedNoteDiff: Boolean(
      existingItem?.importedNote && existingItem.importedNote !== importedNotePreview,
    ),
    limitIssues,
  };
}

export type ImportSelection = {
  mode: ImportMode;
  selectedBatchId?: string | null;
  selectedDateFields: TrackedDateField[];
  selectedMaterialKeys: string[];
  includeImportedNote: boolean;
  targetAdmissionYear?: string;
  targetCohort?: string;
  batchLabelOverride?: string;
  nowOrDateKey?: string | Date;
};

/**
 * 执行幂等导入/合并：
 * - 绝不静默截断自定义材料（如 19+3=22 项全部无损保留）
 * - 绝不覆盖未勾选的既有手填日期、私人备注、已完成/免交状态
 * - 绝不将材料说明文字计入清单，绝不把通用准备当作已提交
 */
export function applyImportSelection(
  program: CuratedProgram,
  plan: ImportPreviewPlan,
  selection: ImportSelection,
  existingItem?: FollowedCollegeItem | null,
): {
  nextItem: FollowedCollegeItem;
  created: boolean;
  addedMaterials: number;
  updatedDates: TrackedDateField[];
  limitIssues: string[];
} {
  const nowIso =
    selection.nowOrDateKey instanceof Date
      ? selection.nowOrDateKey.toISOString()
      : new Date().toISOString();

  const sourceKey = buildProgramSourceKey(program.id);
  const targetUrl = program.announcementUrl || program.portalUrl || program.officialUrl;
  const isSupplement = selection.mode === "supplement" && Boolean(existingItem);
  const isNewBatch = selection.mode === "new_batch";
  const isTemplate = selection.mode === "template";
  const isReference = selection.mode === "reference";

  const baseId = `prog-${program.id}`;
  const instanceId = isSupplement
    ? existingItem!.id
    : isNewBatch
      ? `${baseId}::b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
      : isTemplate
        ? `${baseId}::tpl-${(selection.targetAdmissionYear || "next").replace(/[^0-9]/g, "")}-${Date.now().toString(36)}`
        : baseId;

  const prevCustom: CustomMaterialItem[] = isSupplement
    ? [...(existingItem!.customMaterials ?? [])]
    : [];
  const prevCustomNorms = new Set(prevCustom.map((c) => normalizeLabelForMatch(c.label)));
  const selectedMatSet = new Set(selection.selectedMaterialKeys);

  let addedMaterials = 0;
  for (const mi of plan.materials) {
    if (!selectedMatSet.has(mi.key)) continue;
    if (!mi.willAddAsCustom) continue;
    const norm = normalizeLabelForMatch(mi.label);
    if (prevCustomNorms.has(norm)) continue; // 精确重复项幂等合并
    prevCustomNorms.add(norm);
    prevCustom.push({
      id: `imp-${program.id.slice(-16)}-${Date.now().toString(36).slice(-4)}-${prevCustom.length}`,
      label: mi.label.trim().slice(0, CUSTOM_MATERIAL_LABEL_MAX),
      done: false,
      skipped: false,
      requirement: mi.requirement,
      condition: mi.condition ?? undefined,
      originalText: mi.originalText ?? mi.label,
      source: "imported",
    });
    addedMaterials += 1;
  }

  const nextFieldSources: Partial<Record<TrackedDateField, FieldSourceKind>> = {
    ...(isSupplement ? existingItem?.fieldSources : undefined),
  };
  const selectedDateSet = new Set(selection.selectedDateFields);
  const updatedDates: TrackedDateField[] = [];

  let personalDeadline = isSupplement ? existingItem!.personalDeadline : undefined;
  let personalDeadlineTime = isSupplement ? existingItem!.personalDeadlineTime : undefined;
  let materialDeadlineDate = isSupplement ? existingItem!.materialDeadlineDate : undefined;
  let examDate = isSupplement ? existingItem!.examDate : undefined;
  let interviewDate = isSupplement ? existingItem!.interviewDate : undefined;
  let interviewTime = isSupplement ? existingItem!.interviewTime : undefined;

  for (const d of plan.dates) {
    if (!selectedDateSet.has(d.field) || !d.incomingDate) continue;
    // 即使在 template/reference 下，也只有用户显式勾选且非历史日期才写入；历史日期在 UI/caller 不应默认勾选
    if (d.field === "personalDeadline") {
      personalDeadline = d.incomingDate;
      personalDeadlineTime = d.incomingTime ?? undefined;
      nextFieldSources.personalDeadline = "imported";
      updatedDates.push("personalDeadline");
    } else if (d.field === "materialDeadlineDate") {
      materialDeadlineDate = d.incomingDate;
      nextFieldSources.materialDeadlineDate = "imported";
      updatedDates.push("materialDeadlineDate");
    } else if (d.field === "examDate") {
      examDate = d.incomingDate;
      nextFieldSources.examDate = "imported";
      updatedDates.push("examDate");
    } else if (d.field === "interviewDate") {
      interviewDate = d.incomingDate;
      interviewTime = sanitizeTimeRangeInput(existingItem?.interviewTime);
      nextFieldSources.interviewDate = "imported";
      updatedDates.push("interviewDate");
    }
  }

  const importedFieldsSet = new Set<string>(isSupplement ? (existingItem?.importedFields ?? []) : []);
  if (updatedDates.length > 0) updatedDates.forEach((f) => importedFieldsSet.add(f));
  if (addedMaterials > 0) importedFieldsSet.add("customMaterials");
  if (selection.includeImportedNote) importedFieldsSet.add("importedNote");

  const nextImportedNote = selection.includeImportedNote
    ? plan.importedNotePreview
    : isSupplement
      ? existingItem?.importedNote
      : undefined;

  const nextItem: FollowedCollegeItem = {
    ...(isSupplement
      ? existingItem!
      : {
          id: instanceId,
          institutionId: program.institutionId,
          schoolName: program.schoolName,
          moe985: program.tags.includes("985"),
          moe211: program.tags.includes("211"),
          doubleFirstClass: program.tags.includes("双一流"),
          campusName: program.collegeName,
          unitName: program.collegeName,
          unitType: program.level === "college" ? "college" : "tuimian_column",
          collegeUnitId: program.collegeUnitId ?? undefined,
          isTuimianColumn: true,
          url: targetUrl,
          note: "",
          tierTag: "",
          appStatus: isReference ? "待关注" : isTemplate ? "待关注" : "待关注",
          materials: {},
          skippedMaterials: [],
          lastCheckedDate: null,
          savedAt: nowIso,
        }),
    batchLabel:
      selection.batchLabelOverride?.trim() ||
      plan.selectedBatch?.label ||
      (isSupplement ? existingItem!.batchLabel : program.programType || "预推免"),
    sourceKey: isSupplement ? (existingItem!.sourceKey ?? sourceKey) : isNewBatch || isTemplate ? sourceKey : sourceKey,
    sourceProgramId: program.id,
    collegeUnitId:
      program.collegeUnitId ??
      (isSupplement ? existingItem!.collegeUnitId : undefined),
    sourceProgramTitle: program.announcementTitle || program.title,
    sourceAnnouncementUrl: program.announcementUrl ?? undefined,
    sourceBatchId: plan.selectedBatch?.id ?? (isSupplement ? existingItem!.sourceBatchId : undefined),
    sourceBatchLabel:
      plan.selectedBatch?.label ?? (isSupplement ? existingItem!.sourceBatchLabel : undefined),
    sourceVerifiedAt: program.verifiedAt,
    importedAt: nowIso,
    importedFields: Array.from(importedFieldsSet),
    importedSnapshot: buildImportedOfficialSnapshot(program, plan.selectedBatch),
    importedNote: nextImportedNote,
    materialMode: isSupplement
      ? (existingItem!.materialMode ?? (existingItem!.generalTemplateEnabled ? "general_template" : "explicit_official"))
      : "explicit_official",
    generalTemplateEnabled: isSupplement ? existingItem!.generalTemplateEnabled : false,
    isTemplate: isTemplate ? true : isSupplement ? existingItem!.isTemplate : undefined,
    templateSourceYear: isTemplate
      ? program.admissionYear
      : isSupplement
        ? existingItem!.templateSourceYear
        : undefined,
    isReferenceOnly: isReference
      ? true
      : isSupplement
        ? updatedDates.length > 0
          ? undefined
          : existingItem!.isReferenceOnly
        : undefined,
    announcementYear:
      isSupplement && existingItem!.announcementYear
        ? existingItem!.announcementYear
        : program.publishedAt
          ? program.publishedAt.slice(0, 4)
          : program.activityYear,
    activityYear: isSupplement && existingItem!.activityYear ? existingItem!.activityYear : program.activityYear,
    admissionYear: isTemplate
      ? selection.targetAdmissionYear?.trim() || existingItem?.admissionYear
      : isSupplement && existingItem!.admissionYear
        ? existingItem!.admissionYear
        : program.admissionYear,
    graduationCohort: isTemplate
      ? selection.targetCohort?.trim() ||
        (selection.targetAdmissionYear ? `${selection.targetAdmissionYear}届` : undefined)
      : isSupplement && existingItem!.graduationCohort
        ? existingItem!.graduationCohort
        : program.cohort,
    personalDeadline,
    personalDeadlineTime,
    materialDeadlineDate,
    examDate,
    interviewDate,
    interviewTime,
    fieldSources: Object.keys(nextFieldSources).length > 0 ? nextFieldSources : undefined,
    customMaterials: prevCustom,
    // 严格保留用户既有私人备注，永不被导入覆盖
    note: isSupplement ? existingItem!.note : "",
    updatedAt: nowIso,
  };

  const limitIssues = detectFollowedItemLimitIssues({
    customMaterials: nextItem.customMaterials,
    note: nextItem.note,
    importedNote: nextItem.importedNote,
    relatedLinks: nextItem.relatedLinks,
  });

  return {
    nextItem,
    created: !isSupplement,
    addedMaterials,
    updatedDates,
    limitIssues,
  };
}
