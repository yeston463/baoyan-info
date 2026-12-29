import type { CuratedProgram } from "./curated-programs";
import type { FollowedCollegeItem } from "./validation";

export type ProgramCatalogSnapshot = {
  id: string;
  title: string;
  verifiedAt: string;
  announcementUrl: string | null;
  applyEndDate: string | null;
  applyEndTime?: string | null;
  applyWindowText: string;
  admissionYear: string;
};

export function toCatalogSnapshots(
  programs: readonly CuratedProgram[],
): Record<string, ProgramCatalogSnapshot> {
  const out: Record<string, ProgramCatalogSnapshot> = {};
  for (const p of programs) {
    out[p.id] = {
      id: p.id,
      title: p.announcementTitle || p.title,
      verifiedAt: p.verifiedAt,
      announcementUrl: p.announcementUrl,
      applyEndDate: p.applyEndDate,
      applyEndTime: p.applyEndTime ?? null,
      applyWindowText: p.applyWindowText,
      admissionYear: p.admissionYear,
    };
  }
  return out;
}

/**
 * 对比用户已导入记录与最新项目库快照；仅返回差异提示，绝不静默改写用户记录。
 */
export function detectCatalogDiff(
  item: FollowedCollegeItem,
  catalogMap?: Record<string, ProgramCatalogSnapshot>,
): string[] {
  if (!item.sourceProgramId || !catalogMap) return [];
  const latest = catalogMap[item.sourceProgramId];
  if (!latest) return [];

  const diffs: string[] = [];
  if (item.sourceVerifiedAt && latest.verifiedAt > item.sourceVerifiedAt) {
    diffs.push(`项目库核验日期已更新（${item.sourceVerifiedAt} → ${latest.verifiedAt}）`);
  }
  if (
    latest.announcementUrl &&
    item.sourceAnnouncementUrl &&
    latest.announcementUrl !== item.sourceAnnouncementUrl
  ) {
    diffs.push("官方原文直链已更新，请核对最新公告");
  } else if (latest.announcementUrl && !item.sourceAnnouncementUrl) {
    diffs.push("项目库已补齐官方原文直链");
  }
  if (
    item.personalDeadline &&
    latest.applyEndDate &&
    item.personalDeadline !== latest.applyEndDate &&
    item.fieldSources?.personalDeadline === "imported"
  ) {
    diffs.push(`项目库截止日为 ${latest.applyEndDate}（当前记录为 ${item.personalDeadline}）`);
  }
  return diffs;
}

export type SyncConflictItem = {
  id: string;
  label: string;
  local: FollowedCollegeItem;
  remote: FollowedCollegeItem;
  changedFields: string[];
};

export type SyncAnalysisResult = {
  onlyLocal: FollowedCollegeItem[];
  onlyRemote: FollowedCollegeItem[];
  identical: FollowedCollegeItem[];
  conflicts: SyncConflictItem[];
};

function compareSignature(item: FollowedCollegeItem): string {
  return JSON.stringify({
    appStatus: item.appStatus ?? "",
    tierTag: item.tierTag ?? "",
    batchLabel: item.batchLabel ?? "",
    personalDeadline: item.personalDeadline ?? "",
    personalDeadlineTime: item.personalDeadlineTime ?? "",
    materialDeadlineDate: item.materialDeadlineDate ?? "",
    examDate: item.examDate ?? "",
    interviewDate: item.interviewDate ?? "",
    interviewTime: item.interviewTime ?? "",
    note: item.note ?? "",
    importedNote: item.importedNote ?? "",
    portalNote: item.portalNote ?? "",
    admissionYear: item.admissionYear ?? "",
    graduationCohort: item.graduationCohort ?? "",
    materials: item.materials ?? {},
    skippedMaterials: [...(item.skippedMaterials ?? [])].sort(),
    customMaterials: (item.customMaterials ?? []).map((cm) => ({
      id: cm.id,
      label: cm.label,
      done: Boolean(cm.done),
      skipped: Boolean(cm.skipped),
    })),
    isReferenceOnly: Boolean(item.isReferenceOnly),
    isTemplate: Boolean(item.isTemplate),
  });
}

function listChangedFields(
  local: FollowedCollegeItem,
  remote: FollowedCollegeItem,
): string[] {
  const fields: string[] = [];
  if ((local.appStatus ?? "") !== (remote.appStatus ?? "")) fields.push("申请状态");
  if ((local.tierTag ?? "") !== (remote.tierTag ?? "")) fields.push("梯队");
  if ((local.batchLabel ?? "") !== (remote.batchLabel ?? "")) fields.push("批次");
  if (
    (local.personalDeadline ?? "") !== (remote.personalDeadline ?? "") ||
    (local.personalDeadlineTime ?? "") !== (remote.personalDeadlineTime ?? "")
  ) {
    fields.push("报名截止");
  }
  if ((local.materialDeadlineDate ?? "") !== (remote.materialDeadlineDate ?? "")) {
    fields.push("材料截止");
  }
  if ((local.examDate ?? "") !== (remote.examDate ?? "")) fields.push("笔试日期");
  if (
    (local.interviewDate ?? "") !== (remote.interviewDate ?? "") ||
    (local.interviewTime ?? "") !== (remote.interviewTime ?? "")
  ) {
    fields.push("面试安排");
  }
  if ((local.note ?? "") !== (remote.note ?? "")) fields.push("私人备注");
  if ((local.importedNote ?? "") !== (remote.importedNote ?? "")) fields.push("导入备注");
  if ((local.portalNote ?? "") !== (remote.portalNote ?? "")) fields.push("系统提示");
  if (
    JSON.stringify(local.materials ?? {}) !== JSON.stringify(remote.materials ?? {}) ||
    JSON.stringify([...(local.skippedMaterials ?? [])].sort()) !==
      JSON.stringify([...(remote.skippedMaterials ?? [])].sort()) ||
    JSON.stringify(local.customMaterials ?? []) !==
      JSON.stringify(remote.customMaterials ?? [])
  ) {
    fields.push("材料清单");
  }
  return fields;
}

/**
 * 对比本机与云端清单，识别双端同时修改同一申请 ID 的真实字段冲突。
 * 绝不把同一 ID 的远端改动静默丢弃或静默覆盖。
 */
export function analyzeSyncConflict(
  localItems: readonly FollowedCollegeItem[],
  remoteItems: readonly FollowedCollegeItem[],
): SyncAnalysisResult {
  const localMap = new Map(localItems.map((i) => [i.id, i]));
  const remoteMap = new Map(remoteItems.map((i) => [i.id, i]));

  const onlyLocal: FollowedCollegeItem[] = [];
  const onlyRemote: FollowedCollegeItem[] = [];
  const identical: FollowedCollegeItem[] = [];
  const conflicts: SyncConflictItem[] = [];

  for (const l of localItems) {
    const r = remoteMap.get(l.id);
    if (!r) {
      onlyLocal.push(l);
      continue;
    }
    if (compareSignature(l) === compareSignature(r)) {
      identical.push(l);
    } else {
      conflicts.push({
        id: l.id,
        label: `${l.schoolName} · ${l.unitName}${l.batchLabel ? `（${l.batchLabel}）` : ""}`,
        local: l,
        remote: r,
        changedFields: listChangedFields(l, r),
      });
    }
  }

  for (const r of remoteItems) {
    if (!localMap.has(r.id)) onlyRemote.push(r);
  }

  return { onlyLocal, onlyRemote, identical, conflicts };
}

export type SyncMergeDecision = "local" | "remote";

/**
 * 按逐条用户确认结果合并本机与云端清单；未显式选择的冲突项默认保留本机，避免静默覆盖。
 */
export function applySyncMerge(
  analysis: SyncAnalysisResult,
  decisions: Record<string, SyncMergeDecision>,
): FollowedCollegeItem[] {
  const merged: FollowedCollegeItem[] = [
    ...analysis.onlyRemote,
    ...analysis.onlyLocal,
    ...analysis.identical,
  ];
  for (const cf of analysis.conflicts) {
    const choice = decisions[cf.id] ?? "local";
    merged.push(choice === "remote" ? cf.remote : cf.local);
  }
  return merged;
}
