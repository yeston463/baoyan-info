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

export const SYNC_CODE_REGEX = /^BY-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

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

export function sanitizeFollowedList(rawList: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rawList)) return [];
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  for (const item of rawList.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const id = typeof c.id === "string" ? c.id.trim().slice(0, 80) : "";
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
      url,
      note: typeof c.note === "string" ? c.note.slice(0, 500) : "",
      tierTag,
      appStatus,
      personalDeadline: sanitizeDateInput(c.personalDeadline),
      interviewDate: sanitizeDateInput(c.interviewDate),
      portalNote: typeof c.portalNote === "string" ? c.portalNote.slice(0, 300) : "",
      materials,
      lastCheckedDate: sanitizeDateInput(c.lastCheckedDate) ?? null,
      savedAt:
        typeof c.savedAt === "string" ? c.savedAt.slice(0, 64) : new Date().toISOString(),
    });
  }
  return out;
}
