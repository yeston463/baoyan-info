export const ALLOWED_FEEDBACK_KINDS = [
  "broken_link",
  "better_url",
  "tuimian_column",
  "portal_system",
  "wechat_mp",
  "other",
] as const;

export type FeedbackKind = (typeof ALLOWED_FEEDBACK_KINDS)[number];

export const ALLOWED_APP_STATUSES = [
  "",
  "待关注",
  "准备材料",
  "已投递",
  "入营",
  "待面试",
  "优营",
  "候补",
  "拟录取",
  "未通过",
  "已放弃",
] as const;

export type AppStatus = (typeof ALLOWED_APP_STATUSES)[number];

export const MATERIAL_KEYS = [
  "transcript",
  "rankProof",
  "english",
  "recommendLetters",
  "stampSeal",
  "submitted",
] as const;

export type MaterialKey = (typeof MATERIAL_KEYS)[number];

export const MATERIAL_LABELS: Record<MaterialKey, string> = {
  transcript: "成绩单",
  rankProof: "排名证明",
  english: "四六级/外语",
  recommendLetters: "专家推荐信",
  stampSeal: "政审/盖章",
  submitted: "系统提交/邮寄",
};

export const CUSTOM_MATERIALS_MAX = 100;
export const CUSTOM_MATERIAL_ID_MAX = 80;
export const CUSTOM_MATERIAL_LABEL_MAX = 200;
export const NOTE_MAX_LEN = 1000;
export const IMPORTED_NOTE_MAX_LEN = 1200;
export const RELATED_LINKS_MAX = 40;

export type CustomMaterialRequirement = "required" | "optional" | "conditional" | "verify";

export type CustomMaterialItem = {
  id: string;
  label: string;
  done: boolean;
  skipped?: boolean;
  /** 条件性材料是否对当前学生适用（未确认时为 undefined，不计入官方必交分母） */
  applicable?: boolean;
  requirement?: CustomMaterialRequirement;
  condition?: string;
  originalText?: string;
  source?: "imported" | "manual";
};

export type MaterialMode = "legacy_default" | "explicit_official" | "general_template";

export type ImportedBatchSnapshot = {
  id: string;
  label: string;
  applyEndDate: string | null;
  applyEndTime?: string | null;
  materialDeadlineDate?: string | null;
  interviewDate: string | null;
};

/** 用户上次从项目库导入时的官方字段快照（用于精确变更检测与逐项确认） */
export type ImportedOfficialSnapshot = {
  verifiedAt?: string;
  announcementUrl?: string | null;
  portalUrl?: string | null;
  applyEndDate?: string | null;
  applyEndTime?: string | null;
  applyWindowText?: string;
  materialDeadlineDate?: string | null;
  interviewDate?: string | null;
  batches?: ImportedBatchSnapshot[];
  englishRequirement?: string;
  rankingRequirement?: string;
  requiredMaterials?: string[];
};

export type FieldSourceKind = "manual" | "imported";
export type TrackedDateField =
  | "personalDeadline"
  | "materialDeadlineDate"
  | "examDate"
  | "interviewDate";

export type FollowTierTag = "" | "冲刺" | "稳妥" | "保底";

export type RelatedAnnouncementRef = {
  title: string;
  url: string;
  addedAt: string;
};

export type FollowedCollegeItem = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe211?: boolean;
  moe985: boolean;
  doubleFirstClass?: boolean;
  added2025?: boolean;
  campusName: string;
  unitName: string;
  unitType: string;
  /** 院系目录稳定 ID（用于 /updates 学院/科研院所级精准关注，与申请实例 id 独立） */
  collegeUnitId?: string;
  isTuimianColumn: boolean;
  isCustom?: boolean;
  batchLabel?: string;
  /** 稳定来源标识（例如 update:088:https://... 或 program:prog-003-2027-tm），用于防重复建申请 */
  sourceKey?: string;
  /** 结构化来源项目 ID（独立于申请实例 id） */
  sourceProgramId?: string;
  sourceProgramTitle?: string;
  sourceAnnouncementUrl?: string;
  sourceBatchId?: string;
  sourceBatchLabel?: string;
  sourceVerifiedAt?: string;
  importedAt?: string;
  importedFields?: string[];
  /** 上次导入时的官方字段快照，用于变更前后对比 */
  importedSnapshot?: ImportedOfficialSnapshot;
  /** 从官方项目导入的参考备注，与用户私人 note 严格分离 */
  importedNote?: string;
  /** 历史项目作为新届模板时保留出处与原年份 */
  isTemplate?: boolean;
  templateSourceYear?: string;
  /** 仅收藏作参考的历史项目：不生成过期任务、日历事件或提醒 */
  isReferenceOnly?: boolean;
  /** 材料统计模式：legacy_default 兼容历史记录；explicit_official 仅统计官方明确要求与用户自建；general_template 用户主动启用通用模板 */
  materialMode?: MaterialMode;
  /** 是否由用户主动采用 6 项通用建议材料模板 */
  generalTemplateEnabled?: boolean;
  /** 最近本地修改时间，用于双端冲突识别 */
  updatedAt?: string;
  /** 各日期字段来源标记（手填 vs 导入） */
  fieldSources?: Partial<Record<TrackedDateField, FieldSourceKind>>;
  /** 关联到同一项目的补充/更正/名单公告 */
  relatedLinks?: RelatedAnnouncementRef[];
  url: string;
  note: string;
  tierTag?: FollowTierTag;
  appStatus?: AppStatus;
  personalDeadline?: string;
  /** 截止具体时刻（可选，如 17:00，留空表示全天，绝不默填 23:59） */
  personalDeadlineTime?: string;
  /** 材料提交截止日期（与报名截止 personalDeadline、面试日期分开） */
  materialDeadlineDate?: string;
  /** 四个独立年份/届别维度（可分别填写，互不混淆） */
  announcementYear?: string;
  activityYear?: string;
  admissionYear?: string;
  graduationCohort?: string;
  examDate?: string;
  interviewDate?: string;
  interviewTime?: string;
  portalNote?: string;
  materials?: Partial<Record<MaterialKey, boolean>>;
  skippedMaterials?: MaterialKey[];
  customMaterials?: CustomMaterialItem[];
  lastCheckedDate: string | null;
  savedAt: string;
};

export const SYNC_CODE_REGEX =
  /^BY-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

export function normalizeSyncCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function isValidHttpUrl(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 8 || s.length > 1000) return false;
  try {
    const parsed = new URL(s);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function sanitizeDateInput(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
}

export function sanitizeTimeRangeInput(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().replace("：", ":");
  if (/^([01]\d|2[0-3]):[0-5]\d(-([01]\d|2[0-3]):[0-5]\d)?$/.test(s)) {
    return s;
  }
  return undefined;
}

function sanitizeYearInput(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  return /^20\d{2}$/.test(s) ? s : undefined;
}

const ALLOWED_MAT_REQUIREMENTS = new Set<CustomMaterialRequirement>([
  "required",
  "optional",
  "conditional",
  "verify",
]);

const TRACKED_DATE_FIELDS: TrackedDateField[] = [
  "personalDeadline",
  "materialDeadlineDate",
  "examDate",
  "interviewDate",
];

/**
 * 保存前检测是否超出存储上限（严禁静默截断）。
 */
export function detectFollowedItemLimitIssues(input: {
  customMaterials?: ReadonlyArray<{ id?: string; label?: string }>;
  note?: string;
  importedNote?: string;
  relatedLinks?: ReadonlyArray<unknown>;
}): string[] {
  const issues: string[] = [];
  const cms = input.customMaterials ?? [];
  if (cms.length > CUSTOM_MATERIALS_MAX) {
    issues.push(
      `自定义材料数量为 ${cms.length} 项，超过当前上限 ${CUSTOM_MATERIALS_MAX} 项，请精简后再保存。`,
    );
  }
  const overLabel = cms.filter(
    (cm) => (cm.label ?? "").trim().length > CUSTOM_MATERIAL_LABEL_MAX,
  );
  if (overLabel.length > 0) {
    issues.push(
      `有 ${overLabel.length} 项材料名称超过 ${CUSTOM_MATERIAL_LABEL_MAX} 字，保存前请精简。`,
    );
  }
  if ((input.note ?? "").length > NOTE_MAX_LEN) {
    issues.push(`私人备注超过 ${NOTE_MAX_LEN} 字上限，请适当精简。`);
  }
  if ((input.importedNote ?? "").length > IMPORTED_NOTE_MAX_LEN) {
    issues.push(`导入备注超过 ${IMPORTED_NOTE_MAX_LEN} 字上限。`);
  }
  if ((input.relatedLinks ?? []).length > RELATED_LINKS_MAX) {
    issues.push(`关联公告超过 ${RELATED_LINKS_MAX} 条上限。`);
  }
  return issues;
}

function sanitizeImportedSnapshot(raw: unknown): ImportedOfficialSnapshot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const snap: ImportedOfficialSnapshot = {};
  const vAt = sanitizeDateInput(r.verifiedAt);
  if (vAt) snap.verifiedAt = vAt;
  if (r.announcementUrl === null) snap.announcementUrl = null;
  else if (typeof r.announcementUrl === "string" && isValidHttpUrl(r.announcementUrl)) {
    snap.announcementUrl = r.announcementUrl.trim();
  }
  if (r.portalUrl === null) snap.portalUrl = null;
  else if (typeof r.portalUrl === "string" && isValidHttpUrl(r.portalUrl)) {
    snap.portalUrl = r.portalUrl.trim();
  }
  if (r.applyEndDate === null) snap.applyEndDate = null;
  else {
    const d = sanitizeDateInput(r.applyEndDate);
    if (d) snap.applyEndDate = d;
  }
  if (r.applyEndTime === null) snap.applyEndTime = null;
  else if (typeof r.applyEndTime === "string") {
    const t = r.applyEndTime.trim();
    if (/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(t)) snap.applyEndTime = t;
  }
  if (typeof r.applyWindowText === "string" && r.applyWindowText.trim()) {
    snap.applyWindowText = r.applyWindowText.trim().slice(0, 300);
  }
  if (r.materialDeadlineDate === null) snap.materialDeadlineDate = null;
  else {
    const md = sanitizeDateInput(r.materialDeadlineDate);
    if (md) snap.materialDeadlineDate = md;
  }
  if (r.interviewDate === null) snap.interviewDate = null;
  else {
    const idate = sanitizeDateInput(r.interviewDate);
    if (idate) snap.interviewDate = idate;
  }
  if (Array.isArray(r.batches)) {
    const batches: ImportedBatchSnapshot[] = [];
    for (const b of r.batches.slice(0, 20)) {
      if (!b || typeof b !== "object") continue;
      const br = b as Record<string, unknown>;
      const bid = typeof br.id === "string" ? br.id.trim().slice(0, 64) : "";
      const blabel = typeof br.label === "string" ? br.label.trim().slice(0, 64) : "";
      if (!bid || !blabel) continue;
      batches.push({
        id: bid,
        label: blabel,
        applyEndDate: sanitizeDateInput(br.applyEndDate) ?? null,
        applyEndTime:
          typeof br.applyEndTime === "string" &&
          /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(br.applyEndTime.trim())
            ? br.applyEndTime.trim()
            : null,
        materialDeadlineDate: sanitizeDateInput(br.materialDeadlineDate) ?? null,
        interviewDate: sanitizeDateInput(br.interviewDate) ?? null,
      });
    }
    if (batches.length > 0) snap.batches = batches;
  }
  if (typeof r.englishRequirement === "string" && r.englishRequirement.trim()) {
    snap.englishRequirement = r.englishRequirement.trim().slice(0, 300);
  }
  if (typeof r.rankingRequirement === "string" && r.rankingRequirement.trim()) {
    snap.rankingRequirement = r.rankingRequirement.trim().slice(0, 300);
  }
  if (Array.isArray(r.requiredMaterials)) {
    snap.requiredMaterials = r.requiredMaterials
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim().slice(0, CUSTOM_MATERIAL_LABEL_MAX))
      .slice(0, CUSTOM_MATERIALS_MAX);
  }
  return Object.keys(snap).length > 0 ? snap : undefined;
}

export function sanitizeFollowedList(rawList: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rawList)) return [];
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  for (const item of rawList.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const id = typeof c.id === "string" ? c.id.trim().slice(0, 100) : "";
    const institutionId =
      typeof c.institutionId === "string" ? c.institutionId.trim().slice(0, 16) : "";
    const schoolName =
      typeof c.schoolName === "string" ? c.schoolName.trim().slice(0, 160) : "";
    const unitName =
      typeof c.unitName === "string" ? c.unitName.trim().slice(0, 200) : "";
    const url = typeof c.url === "string" ? c.url.trim() : "";

    if (!id || !institutionId || !schoolName || !unitName || !isValidHttpUrl(url)) {
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);

    const tierTag =
      c.tierTag === "冲刺" || c.tierTag === "稳妥" || c.tierTag === "保底"
        ? c.tierTag
        : "";
    const appStatus = ALLOWED_APP_STATUSES.includes(c.appStatus as AppStatus)
      ? (c.appStatus as AppStatus)
      : "";

    const rawMat =
      c.materials && typeof c.materials === "object"
        ? (c.materials as Record<string, unknown>)
        : {};
    const materials: Record<string, boolean> = {};
    for (const key of MATERIAL_KEYS) {
      if (rawMat[key]) materials[key] = true;
    }

    const skippedMaterials: MaterialKey[] = Array.isArray(c.skippedMaterials)
      ? c.skippedMaterials.filter((k): k is MaterialKey =>
          MATERIAL_KEYS.includes(k as MaterialKey),
        )
      : [];

    const customMaterials: CustomMaterialItem[] = [];
    if (Array.isArray(c.customMaterials)) {
      for (const cm of c.customMaterials.slice(0, CUSTOM_MATERIALS_MAX)) {
        if (!cm || typeof cm !== "object") continue;
        const rec = cm as Record<string, unknown>;
        const cid =
          typeof rec.id === "string"
            ? rec.id.trim().slice(0, CUSTOM_MATERIAL_ID_MAX)
            : "";
        const label =
          typeof rec.label === "string"
            ? rec.label.trim().slice(0, CUSTOM_MATERIAL_LABEL_MAX)
            : "";
        if (!cid || !label) continue;
        const requirement = ALLOWED_MAT_REQUIREMENTS.has(
          rec.requirement as CustomMaterialRequirement,
        )
          ? (rec.requirement as CustomMaterialRequirement)
          : undefined;
        const condition =
          typeof rec.condition === "string"
            ? rec.condition.trim().slice(0, 200) || undefined
            : undefined;
        const originalText =
          typeof rec.originalText === "string"
            ? rec.originalText.trim().slice(0, 300) || undefined
            : undefined;
        const source =
          rec.source === "imported" || rec.source === "manual"
            ? rec.source
            : undefined;
        const itemObj: CustomMaterialItem = {
          id: cid,
          label,
          done: Boolean(rec.done),
          skipped: Boolean(rec.skipped),
        };
        if (typeof rec.applicable === "boolean") itemObj.applicable = rec.applicable;
        if (requirement) itemObj.requirement = requirement;
        if (condition) itemObj.condition = condition;
        if (originalText) itemObj.originalText = originalText;
        if (source) itemObj.source = source;
        customMaterials.push(itemObj);
      }
    }

    const fieldSourcesRaw =
      c.fieldSources && typeof c.fieldSources === "object"
        ? (c.fieldSources as Record<string, unknown>)
        : null;
    const fieldSources: Partial<Record<TrackedDateField, FieldSourceKind>> = {};
    if (fieldSourcesRaw) {
      for (const f of TRACKED_DATE_FIELDS) {
        const v = fieldSourcesRaw[f];
        if (v === "manual" || v === "imported") fieldSources[f] = v;
      }
    }

    const importedFields = Array.isArray(c.importedFields)
      ? c.importedFields
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 48))
          .slice(0, 40)
      : undefined;

    out.push({
      id,
      institutionId,
      schoolName,
      moe211: typeof c.moe211 === "boolean" ? c.moe211 : undefined,
      moe985: Boolean(c.moe985),
      doubleFirstClass:
        typeof c.doubleFirstClass === "boolean" ? c.doubleFirstClass : undefined,
      added2025: typeof c.added2025 === "boolean" ? c.added2025 : undefined,
      campusName:
        typeof c.campusName === "string" ? c.campusName.trim().slice(0, 100) : "校本部",
      unitName,
      unitType:
        typeof c.unitType === "string" ? c.unitType.trim().slice(0, 40) : "college",
      collegeUnitId:
        typeof c.collegeUnitId === "string" && c.collegeUnitId.trim()
          ? c.collegeUnitId.trim().slice(0, 80)
          : undefined,
      isTuimianColumn: Boolean(c.isTuimianColumn),
      isCustom: Boolean(c.isCustom),
      batchLabel:
        typeof c.batchLabel === "string" ? c.batchLabel.trim().slice(0, 32) : "",
      sourceKey:
        typeof c.sourceKey === "string" ? c.sourceKey.trim().slice(0, 1024) || undefined : undefined,
      sourceProgramId:
        typeof c.sourceProgramId === "string"
          ? c.sourceProgramId.trim().slice(0, 100) || undefined
          : undefined,
      sourceProgramTitle:
        typeof c.sourceProgramTitle === "string"
          ? c.sourceProgramTitle.trim().slice(0, 200) || undefined
          : undefined,
      sourceAnnouncementUrl:
        typeof c.sourceAnnouncementUrl === "string" && isValidHttpUrl(c.sourceAnnouncementUrl)
          ? c.sourceAnnouncementUrl.trim()
          : undefined,
      sourceBatchId:
        typeof c.sourceBatchId === "string"
          ? c.sourceBatchId.trim().slice(0, 64) || undefined
          : undefined,
      sourceBatchLabel:
        typeof c.sourceBatchLabel === "string"
          ? c.sourceBatchLabel.trim().slice(0, 64) || undefined
          : undefined,
      sourceVerifiedAt: sanitizeDateInput(c.sourceVerifiedAt),
      importedAt:
        typeof c.importedAt === "string" ? c.importedAt.slice(0, 64) || undefined : undefined,
      importedFields:
        importedFields && importedFields.length > 0 ? importedFields : undefined,
      importedSnapshot: sanitizeImportedSnapshot(c.importedSnapshot),
      importedNote:
        typeof c.importedNote === "string"
          ? c.importedNote.slice(0, IMPORTED_NOTE_MAX_LEN) || undefined
          : undefined,
      isTemplate: c.isTemplate === true ? true : undefined,
      templateSourceYear: sanitizeYearInput(c.templateSourceYear),
      isReferenceOnly: c.isReferenceOnly === true ? true : undefined,
      materialMode:
        c.materialMode === "legacy_default" ||
        c.materialMode === "explicit_official" ||
        c.materialMode === "general_template"
          ? c.materialMode
          : undefined,
      generalTemplateEnabled:
        typeof c.generalTemplateEnabled === "boolean"
          ? c.generalTemplateEnabled
          : undefined,
      updatedAt:
        typeof c.updatedAt === "string" ? c.updatedAt.slice(0, 64) || undefined : undefined,
      fieldSources: Object.keys(fieldSources).length > 0 ? fieldSources : undefined,
      relatedLinks: Array.isArray(c.relatedLinks)
        ? c.relatedLinks
            .slice(0, RELATED_LINKS_MAX)
            .filter(
              (rl): rl is Record<string, unknown> =>
                Boolean(rl) &&
                typeof rl === "object" &&
                typeof (rl as Record<string, unknown>).url === "string" &&
                isValidHttpUrl(String((rl as Record<string, unknown>).url)),
            )
            .map((rl) => ({
              title: typeof rl.title === "string" ? rl.title.trim().slice(0, 200) : "相关公告",
              url: String(rl.url).trim(),
              addedAt:
                typeof rl.addedAt === "string"
                  ? rl.addedAt.slice(0, 64)
                  : new Date().toISOString(),
            }))
        : undefined,
      url,
      note: typeof c.note === "string" ? c.note.slice(0, NOTE_MAX_LEN) : "",
      tierTag,
      appStatus,
      personalDeadline: sanitizeDateInput(c.personalDeadline),
      personalDeadlineTime:
        typeof c.personalDeadlineTime === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(c.personalDeadlineTime.trim())
          ? c.personalDeadlineTime.trim()
          : undefined,
      materialDeadlineDate: sanitizeDateInput(c.materialDeadlineDate),
      announcementYear: sanitizeYearInput(c.announcementYear),
      activityYear: sanitizeYearInput(c.activityYear),
      admissionYear: sanitizeYearInput(c.admissionYear),
      graduationCohort:
        typeof c.graduationCohort === "string"
          ? c.graduationCohort.trim().slice(0, 20) || undefined
          : undefined,
      examDate: sanitizeDateInput(c.examDate),
      interviewDate: sanitizeDateInput(c.interviewDate),
      interviewTime: sanitizeTimeRangeInput(c.interviewTime),
      portalNote: typeof c.portalNote === "string" ? c.portalNote.slice(0, 300) : "",
      materials,
      skippedMaterials,
      customMaterials,
      lastCheckedDate: sanitizeDateInput(c.lastCheckedDate) ?? null,
      savedAt:
        typeof c.savedAt === "string" ? c.savedAt.slice(0, 64) : new Date().toISOString(),
    });
  }
  return out;
}
