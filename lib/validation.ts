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

export type CustomMaterialItem = {
  id: string;
  label: string;
  done: boolean;
  skipped?: boolean;
};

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
  isTuimianColumn: boolean;
  isCustom?: boolean;
  batchLabel?: string;
  /** 稳定来源标识（例如 update:088:https://...），用于跨端防重复建申请 */
  sourceKey?: string;
  /** 关联到同一项目的补充/更正/名单公告 */
  relatedLinks?: RelatedAnnouncementRef[];
  url: string;
  note: string;
  tierTag?: FollowTierTag;
  appStatus?: AppStatus;
  personalDeadline?: string;
  /** 截止具体时刻（可选，如 17:00，留空表示全天） */
  personalDeadlineTime?: string;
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
      for (const cm of c.customMaterials.slice(0, 20)) {
        if (!cm || typeof cm !== "object") continue;
        const rec = cm as Record<string, unknown>;
        const cid = typeof rec.id === "string" ? rec.id.trim().slice(0, 48) : "";
        const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 60) : "";
        if (!cid || !label) continue;
        customMaterials.push({
          id: cid,
          label,
          done: Boolean(rec.done),
          skipped: Boolean(rec.skipped),
        });
      }
    }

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
      isTuimianColumn: Boolean(c.isTuimianColumn),
      isCustom: Boolean(c.isCustom),
      batchLabel:
        typeof c.batchLabel === "string" ? c.batchLabel.trim().slice(0, 32) : "",
      sourceKey:
        typeof c.sourceKey === "string" ? c.sourceKey.trim().slice(0, 1024) || undefined : undefined,
      relatedLinks: Array.isArray(c.relatedLinks)
        ? c.relatedLinks
            .slice(0, 20)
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
      note: typeof c.note === "string" ? c.note.slice(0, 500) : "",
      tierTag,
      appStatus,
      personalDeadline: sanitizeDateInput(c.personalDeadline),
      personalDeadlineTime:
        typeof c.personalDeadlineTime === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(c.personalDeadlineTime.trim())
          ? c.personalDeadlineTime.trim()
          : undefined,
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
