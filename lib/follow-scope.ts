export type FollowScopeKind = "school" | "college" | "institute";

export type FollowScopeItemInput = {
  id: string;
  institutionId: string;
  unitType: string;
  unitName: string;
  collegeUnitId?: string | null;
};

export const FOLLOW_SCOPE_LABEL: Record<FollowScopeKind, string> = {
  school: "整校关注",
  college: "学院精准",
  institute: "科研院所",
};

const SCHOOL_WIDE_NAME_RE = /校本部|各院系|研究生院|校级|官方公告|研招办|学院待定/;

/**
 * 严格区分三类关注范围（避免科研院所或具体学院被意外放大成整校）：
 * 1. institute：科研院所独立关注（unitType === "institute"，或国科大 113 下非校级单位）。
 * 2. school：整校关注（研究生院/分校区研办/校级推免专栏/无明确院系）。
 * 3. college：学院精准关注（二级学院/系/医学院/附属医院等）。
 */
export function classifyFollowScope(item: FollowScopeItemInput): {
  kind: FollowScopeKind;
  label: string;
  targetTokens: string[];
} {
  const iid = item.institutionId.trim();
  const unitType = (item.unitType ?? "").trim();
  const cleanName = (item.unitName ?? "").trim();

  const isValidSchoolId = /^\d{3}$/.test(iid);
  const isCasInstitute =
    iid === "113" &&
    unitType !== "graduate_school" &&
    unitType !== "campus_graduate_office" &&
    unitType !== "tuimian_column" &&
    cleanName.length > 0 &&
    !/^(各院系|校本部|中国科学院大学)/.test(cleanName);

  const buildUnitTokens = (): string[] => {
    if (!isValidSchoolId) return [];
    const tokens = new Set<string>();
    const cleanInstanceId = item.id.split("::b-")[0].split("::tpl-")[0].replace(/^prog-/, "");
    if (item.collegeUnitId && item.collegeUnitId.trim()) {
      tokens.add(`${iid}:u:${item.collegeUnitId.trim()}`);
    }
    if (cleanInstanceId && cleanInstanceId !== item.collegeUnitId) {
      tokens.add(`${iid}:u:${cleanInstanceId}`);
    }
    if (cleanName) {
      tokens.add(`${iid}:n:${cleanName}`);
    }
    return Array.from(tokens);
  };

  if (unitType === "institute" || isCasInstitute) {
    return {
      kind: "institute",
      label: FOLLOW_SCOPE_LABEL.institute,
      targetTokens: buildUnitTokens(),
    };
  }

  if (
    unitType === "graduate_school" ||
    unitType === "campus_graduate_office" ||
    unitType === "tuimian_column" ||
    !cleanName ||
    SCHOOL_WIDE_NAME_RE.test(cleanName)
  ) {
    return {
      kind: "school",
      label: FOLLOW_SCOPE_LABEL.school,
      targetTokens: isValidSchoolId ? [`${iid}:*`] : [],
    };
  }

  return {
    kind: "college",
    label: FOLLOW_SCOPE_LABEL.college,
    targetTokens: buildUnitTokens(),
  };
}

export function buildFollowTargetsSummary(items: readonly FollowScopeItemInput[]) {
  const targets = new Set<string>();
  const schools = new Set<string>();
  const schoolWideKeys = new Set<string>();
  const collegeKeys = new Set<string>();
  const instituteKeys = new Set<string>();

  for (const item of items) {
    if (!/^\d{3}$/.test(item.institutionId)) continue;
    schools.add(item.institutionId);
    const scope = classifyFollowScope(item);
    for (const tok of scope.targetTokens) targets.add(tok);
    if (scope.kind === "school") {
      schoolWideKeys.add(item.institutionId);
    } else if (scope.kind === "institute") {
      instituteKeys.add(`${item.institutionId}:${item.unitName.trim()}`);
    } else {
      collegeKeys.add(`${item.institutionId}:${item.unitName.trim()}`);
    }
  }

  return {
    followTargets: Array.from(targets).sort(),
    followedSchoolIds: Array.from(schools).sort(),
    schoolWideCount: schoolWideKeys.size,
    collegeCount: collegeKeys.size,
    instituteCount: instituteKeys.size,
    preciseCount: collegeKeys.size + instituteKeys.size,
  };
}

/**
 * 构造跳转到 /updates 的精准关注/筛选链接，用于 /saved、/programs/[id] 与 /schools/[id] 联动。
 */
export function buildScopedUpdatesHref(item: FollowScopeItemInput): string {
  const iid = item.institutionId.trim();
  if (!/^\d{3}$/.test(iid)) return "/updates";
  const scope = classifyFollowScope(item);
  const sp = new URLSearchParams();
  sp.set("inst", iid);
  if (scope.kind !== "school") {
    sp.set("scope", "followed");
    const uid = item.collegeUnitId?.trim() || item.id.split("::b-")[0].split("::tpl-")[0];
    if (uid) sp.set("unitId", uid);
    if (item.unitName.trim()) sp.set("college", item.unitName.trim());
    sp.set("kind", scope.kind);
  }
  return `/updates?${sp.toString()}`;
}
