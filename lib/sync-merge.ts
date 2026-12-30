import type { CuratedProgram } from "./curated-programs";
import { resolveProgramMaterials } from "./program-materials";
import type {
  CustomMaterialItem,
  FollowedCollegeItem,
  ImportedBatchSnapshot,
  ImportedOfficialSnapshot,
  RelatedAnnouncementRef,
} from "./validation";

export type ProgramCatalogSnapshot = {
  id: string;
  title: string;
  verifiedAt: string;
  announcementUrl: string | null;
  portalUrl: string | null;
  applyEndDate: string | null;
  applyEndTime: string | null;
  applyWindowText: string;
  admissionYear: string;
  batches: ImportedBatchSnapshot[];
  englishRequirement: string;
  rankingRequirement: string;
  requiredMaterials: string[];
};

export function toCatalogSnapshots(
  programs: readonly CuratedProgram[],
): Record<string, ProgramCatalogSnapshot> {
  const out: Record<string, ProgramCatalogSnapshot> = {};
  for (const p of programs) {
    const resolved = resolveProgramMaterials(p);
    out[p.id] = {
      id: p.id,
      title: p.announcementTitle || p.title,
      verifiedAt: p.verifiedAt,
      announcementUrl: p.announcementUrl ?? null,
      portalUrl: p.portalUrl ?? null,
      applyEndDate: p.applyEndDate ?? null,
      applyEndTime: p.applyEndTime ?? null,
      applyWindowText: p.applyWindowText,
      admissionYear: p.admissionYear,
      batches: (p.batches ?? []).map((b) => ({
        id: b.id,
        label: b.label,
        applyEndDate: b.applyEndDate ?? null,
        applyEndTime: b.applyEndTime ?? null,
        materialDeadlineDate: b.materialDeadlineDate ?? null,
        interviewDate: b.interviewDate ?? null,
      })),
      englishRequirement: p.englishRequirement,
      rankingRequirement: p.rankingRequirement,
      requiredMaterials: resolved.items
        .filter((mi) => mi.requirement === "required")
        .map((mi) => mi.label),
    };
  }
  return out;
}

export function buildImportedOfficialSnapshot(
  program: CuratedProgram,
  selectedBatch?: {
    id: string;
    label: string;
    applyEndDate: string | null;
    applyEndTime?: string | null;
    materialDeadlineDate?: string | null;
    interviewDate: string | null;
  } | null,
): ImportedOfficialSnapshot {
  const resolved = resolveProgramMaterials(program);
  return {
    verifiedAt: program.verifiedAt,
    announcementUrl: program.announcementUrl ?? null,
    portalUrl: program.portalUrl ?? null,
    applyEndDate: selectedBatch ? (selectedBatch.applyEndDate ?? null) : (program.applyEndDate ?? null),
    applyEndTime: selectedBatch
      ? (selectedBatch.applyEndTime ?? null)
      : (program.applyEndTime ?? null),
    applyWindowText: program.applyWindowText,
    materialDeadlineDate: selectedBatch?.materialDeadlineDate ?? null,
    interviewDate: selectedBatch?.interviewDate ?? null,
    batches: (program.batches ?? []).map((b) => ({
      id: b.id,
      label: b.label,
      applyEndDate: b.applyEndDate ?? null,
      applyEndTime: b.applyEndTime ?? null,
      materialDeadlineDate: b.materialDeadlineDate ?? null,
      interviewDate: b.interviewDate ?? null,
    })),
    englishRequirement: program.englishRequirement,
    rankingRequirement: program.rankingRequirement,
    requiredMaterials: resolved.items
      .filter((mi) => mi.requirement === "required")
      .map((mi) => mi.label),
  };
}

export type CatalogDiffFieldKey =
  | "applyEnd"
  | "materialDeadlineDate"
  | "interviewDate"
  | "batches"
  | "portalUrl"
  | "announcementUrl"
  | "requiredMaterials"
  | "englishRequirement"
  | "rankingRequirement";

export type CatalogFieldDiff = {
  field: CatalogDiffFieldKey;
  label: string;
  before: string;
  after: string;
  /** 若用户主动勾选确认，可安全写入本机记录的更新补丁（绝不静默覆盖） */
  itemPatch?: Partial<
    Pick<
      FollowedCollegeItem,
      | "personalDeadline"
      | "personalDeadlineTime"
      | "materialDeadlineDate"
      | "interviewDate"
      | "sourceAnnouncementUrl"
      | "sourceVerifiedAt"
      | "portalNote"
    >
  >;
  addRequiredMaterials?: string[];
  snapshotPatch: Partial<ImportedOfficialSnapshot>;
};

function fmtDeadline(date?: string | null, time?: string | null): string {
  if (!date) return "未明确";
  return time ? `${date} ${time}` : date;
}

function fmtBatches(batches?: ImportedBatchSnapshot[]): string {
  if (!batches || batches.length === 0) return "无分批次";
  return batches
    .map(
      (b) =>
        `${b.label}(材料:${b.materialDeadlineDate ?? "未明"}/面试:${b.interviewDate ?? "未明"})`,
    )
    .join("；");
}

function normStrList(arr?: readonly string[]): string[] {
  return [...(arr ?? [])].map((s) => s.trim()).filter(Boolean).sort();
}

/**
 * 对比用户上次导入时的官方字段快照与最新项目库快照。
 * - 只返回真正发生变化的字段，并附更新前后具体值。
 * - 绝不静默修改用户自填数据；应用必须经用户逐项勾选确认。
 */
export function detectCatalogDiffDetails(
  item: FollowedCollegeItem,
  catalogMap?: Record<string, ProgramCatalogSnapshot>,
): CatalogFieldDiff[] {
  if (!item.sourceProgramId || !catalogMap) return [];
  const latest = catalogMap[item.sourceProgramId];
  if (!latest) return [];

  const snap: ImportedOfficialSnapshot = item.importedSnapshot ?? {
    verifiedAt: item.sourceVerifiedAt,
    announcementUrl: item.sourceAnnouncementUrl ?? null,
    applyEndDate:
      item.fieldSources?.personalDeadline === "imported"
        ? (item.personalDeadline ?? null)
        : undefined,
    applyEndTime:
      item.fieldSources?.personalDeadline === "imported"
        ? (item.personalDeadlineTime ?? null)
        : undefined,
    materialDeadlineDate:
      item.fieldSources?.materialDeadlineDate === "imported"
        ? (item.materialDeadlineDate ?? null)
        : undefined,
    interviewDate:
      item.fieldSources?.interviewDate === "imported"
        ? (item.interviewDate ?? null)
        : undefined,
  };

  const selectedLatestBatch = item.sourceBatchId
    ? latest.batches.find((b) => b.id === item.sourceBatchId)
    : undefined;

  const diffs: CatalogFieldDiff[] = [];

  // 1. 报名截止日期与时刻
  if (snap.applyEndDate !== undefined || snap.applyEndTime !== undefined) {
    const nextEndDate = selectedLatestBatch
      ? selectedLatestBatch.applyEndDate
      : latest.applyEndDate;
    const nextEndTime = selectedLatestBatch
      ? (selectedLatestBatch.applyEndTime ?? null)
      : latest.applyEndTime;
    const beforeStr = fmtDeadline(snap.applyEndDate, snap.applyEndTime);
    const afterStr = fmtDeadline(nextEndDate, nextEndTime);
    if (beforeStr !== afterStr) {
      const validTime =
        nextEndTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(nextEndTime)
          ? nextEndTime
          : undefined;
      diffs.push({
        field: "applyEnd",
        label: "报名截止日期/时刻",
        before: beforeStr,
        after: afterStr,
        itemPatch: nextEndDate
          ? {
              personalDeadline: nextEndDate,
              personalDeadlineTime: validTime,
              sourceVerifiedAt: latest.verifiedAt,
            }
          : { sourceVerifiedAt: latest.verifiedAt },
        snapshotPatch: {
          applyEndDate: nextEndDate,
          applyEndTime: nextEndTime,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 2. 材料截止日期
  if (selectedLatestBatch && snap.materialDeadlineDate !== undefined) {
    const beforeMat = snap.materialDeadlineDate ?? "未明确";
    const afterMat = selectedLatestBatch.materialDeadlineDate ?? "未明确";
    if (beforeMat !== afterMat) {
      diffs.push({
        field: "materialDeadlineDate",
        label: `材料截止（${selectedLatestBatch.label}）`,
        before: beforeMat,
        after: afterMat,
        itemPatch: selectedLatestBatch.materialDeadlineDate
          ? {
              materialDeadlineDate: selectedLatestBatch.materialDeadlineDate,
              sourceVerifiedAt: latest.verifiedAt,
            }
          : { sourceVerifiedAt: latest.verifiedAt },
        snapshotPatch: {
          materialDeadlineDate: selectedLatestBatch.materialDeadlineDate ?? null,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 3. 面试日期
  if (selectedLatestBatch && snap.interviewDate !== undefined) {
    const beforeInt = snap.interviewDate ?? "未明确";
    const afterInt = selectedLatestBatch.interviewDate ?? "未明确";
    if (beforeInt !== afterInt) {
      diffs.push({
        field: "interviewDate",
        label: `面试日期（${selectedLatestBatch.label}）`,
        before: beforeInt,
        after: afterInt,
        itemPatch: selectedLatestBatch.interviewDate
          ? {
              interviewDate: selectedLatestBatch.interviewDate,
              sourceVerifiedAt: latest.verifiedAt,
            }
          : { sourceVerifiedAt: latest.verifiedAt },
        snapshotPatch: {
          interviewDate: selectedLatestBatch.interviewDate ?? null,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 4. 批次安排
  if (snap.batches !== undefined) {
    const beforeBatches = fmtBatches(snap.batches);
    const afterBatches = fmtBatches(latest.batches);
    if (beforeBatches !== afterBatches) {
      diffs.push({
        field: "batches",
        label: "分批次安排",
        before: beforeBatches,
        after: afterBatches,
        snapshotPatch: {
          batches: latest.batches,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 5. 报名系统 URL
  if (snap.portalUrl !== undefined && (snap.portalUrl ?? null) !== latest.portalUrl) {
    diffs.push({
      field: "portalUrl",
      label: "报名系统链接",
      before: snap.portalUrl || "未收录",
      after: latest.portalUrl || "未收录",
      snapshotPatch: { portalUrl: latest.portalUrl, verifiedAt: latest.verifiedAt },
    });
  }

  // 6. 官方原文 URL
  if ((snap.announcementUrl ?? null) !== latest.announcementUrl) {
    if (latest.announcementUrl || snap.announcementUrl) {
      diffs.push({
        field: "announcementUrl",
        label: "官方原文链接",
        before: snap.announcementUrl || "原文待补",
        after: latest.announcementUrl || "原文待补",
        itemPatch: latest.announcementUrl
          ? {
              sourceAnnouncementUrl: latest.announcementUrl,
              sourceVerifiedAt: latest.verifiedAt,
            }
          : undefined,
        snapshotPatch: {
          announcementUrl: latest.announcementUrl,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 7. 必交材料
  if (snap.requiredMaterials !== undefined) {
    const beforeMats = normStrList(snap.requiredMaterials);
    const afterMats = normStrList(latest.requiredMaterials);
    if (JSON.stringify(beforeMats) !== JSON.stringify(afterMats)) {
      const beforeSet = new Set(beforeMats);
      const added = latest.requiredMaterials.filter((m) => !beforeSet.has(m.trim()));
      diffs.push({
        field: "requiredMaterials",
        label: "官方必交材料",
        before: beforeMats.length > 0 ? beforeMats.join("、") : "无明确必交项",
        after: afterMats.length > 0 ? afterMats.join("、") : "无明确必交项",
        addRequiredMaterials: added,
        snapshotPatch: {
          requiredMaterials: latest.requiredMaterials,
          verifiedAt: latest.verifiedAt,
        },
      });
    }
  }

  // 8. 英语要求
  if (
    snap.englishRequirement !== undefined &&
    snap.englishRequirement !== latest.englishRequirement
  ) {
    diffs.push({
      field: "englishRequirement",
      label: "英语要求",
      before: snap.englishRequirement || "未明确",
      after: latest.englishRequirement || "未明确",
      snapshotPatch: {
        englishRequirement: latest.englishRequirement,
        verifiedAt: latest.verifiedAt,
      },
    });
  }

  // 9. 排名要求
  if (
    snap.rankingRequirement !== undefined &&
    snap.rankingRequirement !== latest.rankingRequirement
  ) {
    diffs.push({
      field: "rankingRequirement",
      label: "排名要求",
      before: snap.rankingRequirement || "未明确",
      after: latest.rankingRequirement || "未明确",
      snapshotPatch: {
        rankingRequirement: latest.rankingRequirement,
        verifiedAt: latest.verifiedAt,
      },
    });
  }

  return diffs;
}

/** 兼容旧调用：返回可读差异摘要列表（不静默改写） */
export function detectCatalogDiff(
  item: FollowedCollegeItem,
  catalogMap?: Record<string, ProgramCatalogSnapshot>,
): string[] {
  return detectCatalogDiffDetails(item, catalogMap).map(
    (d) => `${d.label}：${d.before} → ${d.after}`,
  );
}

// ============================================================================
// 统一业务字段注册表（单一来源：compare / diff / 3-way merge 共用，防遗漏）
// ============================================================================

export const SYNC_META_FIELDS = ["id", "savedAt", "updatedAt"] as const;

export type SyncFieldDescriptor<K extends keyof FollowedCollegeItem = keyof FollowedCollegeItem> = {
  key: K;
  label: string;
  kind: "scalar" | "object" | "string_set" | "custom_materials" | "related_links" | "json";
};

/**
 * 覆盖 FollowedCollegeItem 全部持久化业务字段（除 id/savedAt/updatedAt 外）。
 * 严禁包含私人导师记录；所有比较、差异展示与三方合并统一消费此表。
 */
export const SYNC_BUSINESS_FIELDS = [
  { key: "institutionId", label: "院校编号", kind: "scalar" },
  { key: "schoolName", label: "院校名称", kind: "scalar" },
  { key: "moe211", label: "211标记", kind: "scalar" },
  { key: "moe985", label: "985标记", kind: "scalar" },
  { key: "doubleFirstClass", label: "双一流标记", kind: "scalar" },
  { key: "added2025", label: "2025新增标记", kind: "scalar" },
  { key: "campusName", label: "校区", kind: "scalar" },
  { key: "unitName", label: "学院/单位", kind: "scalar" },
  { key: "unitType", label: "单位类型", kind: "scalar" },
  { key: "collegeUnitId", label: "院系目录ID", kind: "scalar" },
  { key: "isTuimianColumn", label: "推免专栏标记", kind: "scalar" },
  { key: "isCustom", label: "自定义记录标记", kind: "scalar" },
  { key: "batchLabel", label: "批次", kind: "scalar" },
  { key: "sourceKey", label: "来源标识", kind: "scalar" },
  { key: "sourceProgramId", label: "来源项目ID", kind: "scalar" },
  { key: "sourceProgramTitle", label: "来源项目名称", kind: "scalar" },
  { key: "sourceAnnouncementUrl", label: "官方原文链接", kind: "scalar" },
  { key: "sourceBatchId", label: "来源批次ID", kind: "scalar" },
  { key: "sourceBatchLabel", label: "来源批次", kind: "scalar" },
  { key: "sourceVerifiedAt", label: "来源核验日期", kind: "scalar" },
  { key: "importedAt", label: "导入时间", kind: "scalar" },
  { key: "importedFields", label: "已导入字段", kind: "string_set" },
  { key: "importedSnapshot", label: "官方导入快照", kind: "json" },
  { key: "importedNote", label: "导入备注", kind: "scalar" },
  { key: "isTemplate", label: "模板标记", kind: "scalar" },
  { key: "templateSourceYear", label: "模板源年份", kind: "scalar" },
  { key: "isReferenceOnly", label: "参考收藏标记", kind: "scalar" },
  { key: "materialMode", label: "材料统计模式", kind: "scalar" },
  { key: "generalTemplateEnabled", label: "通用材料模板开关", kind: "scalar" },
  { key: "fieldSources", label: "字段来源标记", kind: "object" },
  { key: "relatedLinks", label: "关联公告", kind: "related_links" },
  { key: "url", label: "官方链接", kind: "scalar" },
  { key: "note", label: "私人备注", kind: "scalar" },
  { key: "tierTag", label: "梯队", kind: "scalar" },
  { key: "appStatus", label: "申请状态", kind: "scalar" },
  { key: "personalDeadline", label: "报名截止", kind: "scalar" },
  { key: "personalDeadlineTime", label: "截止具体时刻", kind: "scalar" },
  { key: "materialDeadlineDate", label: "材料截止", kind: "scalar" },
  { key: "announcementYear", label: "公告年份", kind: "scalar" },
  { key: "activityYear", label: "活动年份", kind: "scalar" },
  { key: "admissionYear", label: "入学年份", kind: "scalar" },
  { key: "graduationCohort", label: "面向届别", kind: "scalar" },
  { key: "examDate", label: "笔试日期", kind: "scalar" },
  { key: "interviewDate", label: "面试日期", kind: "scalar" },
  { key: "interviewTime", label: "面试时段", kind: "scalar" },
  { key: "portalNote", label: "系统提示", kind: "scalar" },
  { key: "materials", label: "通用材料状态", kind: "object" },
  { key: "skippedMaterials", label: "免交通用材料", kind: "string_set" },
  { key: "customMaterials", label: "自定义/官方材料", kind: "custom_materials" },
  { key: "lastCheckedDate", label: "最近巡检日期", kind: "scalar" },
] as const satisfies ReadonlyArray<SyncFieldDescriptor>;

function stableJson(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableJson).join(",")}]`;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(",")}}`;
}

function normUrlKey(raw: string): string {
  return raw.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
}

function normalizeFieldForCompare(
  field: SyncFieldDescriptor,
  rawVal: unknown,
): string {
  if (rawVal === undefined || rawVal === null || rawVal === "") return "";
  switch (field.kind) {
    case "scalar":
      return typeof rawVal === "boolean" ? (rawVal ? "true" : "false") : String(rawVal);
    case "object": {
      if (typeof rawVal !== "object" || Array.isArray(rawVal)) return "";
      const obj = rawVal as Record<string, unknown>;
      const cleaned: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) {
        const v = obj[k];
        if (v !== undefined && v !== false && v !== null && v !== "") cleaned[k] = v;
      }
      return Object.keys(cleaned).length === 0 ? "" : stableJson(cleaned);
    }
    case "string_set": {
      if (!Array.isArray(rawVal)) return "";
      const sorted = Array.from(new Set(rawVal.map((x) => String(x).trim()).filter(Boolean))).sort();
      return sorted.length === 0 ? "" : JSON.stringify(sorted);
    }
    case "custom_materials": {
      if (!Array.isArray(rawVal) || rawVal.length === 0) return "";
      const norm = [...(rawVal as CustomMaterialItem[])]
        .map((cm) => ({
          id: cm.id,
          label: cm.label,
          done: Boolean(cm.done),
          skipped: Boolean(cm.skipped),
          applicable: cm.applicable,
          requirement: cm.requirement,
          condition: cm.condition,
          originalText: cm.originalText,
          source: cm.source,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
      return stableJson(norm);
    }
    case "related_links": {
      if (!Array.isArray(rawVal) || rawVal.length === 0) return "";
      const norm = [...(rawVal as RelatedAnnouncementRef[])]
        .map((rl) => ({
          key: normUrlKey(rl.url),
          title: rl.title.trim(),
          url: rl.url.trim(),
        }))
        .sort((a, b) => a.key.localeCompare(b.key));
      return stableJson(norm);
    }
    case "json":
      return stableJson(rawVal);
  }
}

function fieldValuesEqual(
  field: SyncFieldDescriptor,
  a: unknown,
  b: unknown,
): boolean {
  return normalizeFieldForCompare(field, a) === normalizeFieldForCompare(field, b);
}

function formatFieldValue(field: SyncFieldDescriptor, rawVal: unknown): string {
  if (rawVal === undefined || rawVal === null || rawVal === "") return "（空）";
  switch (field.kind) {
    case "scalar":
      return typeof rawVal === "boolean" ? (rawVal ? "是" : "否") : String(rawVal);
    case "string_set":
      return Array.isArray(rawVal) && rawVal.length > 0 ? rawVal.join("、") : "（空）";
    case "custom_materials":
      return Array.isArray(rawVal) ? `${rawVal.length} 项` : "0 项";
    case "related_links":
      return Array.isArray(rawVal) ? `${rawVal.length} 条` : "0 条";
    case "object":
    case "json":
      return normalizeFieldForCompare(field, rawVal) || "（空）";
  }
}

function mergeCustomMaterialsThreeWay(
  baseList: CustomMaterialItem[] | undefined,
  localList: CustomMaterialItem[] | undefined,
  remoteList: CustomMaterialItem[] | undefined,
): { merged: CustomMaterialItem[]; conflict: boolean } {
  const baseMap = new Map((baseList ?? []).map((cm) => [cm.id, cm]));
  const localMap = new Map((localList ?? []).map((cm) => [cm.id, cm]));
  const remoteMap = new Map((remoteList ?? []).map((cm) => [cm.id, cm]));
  const allIds = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...baseMap.keys(),
  ]);

  const cmSig = (cm?: CustomMaterialItem) =>
    cm
      ? stableJson({
          id: cm.id,
          label: cm.label,
          done: Boolean(cm.done),
          skipped: Boolean(cm.skipped),
          applicable: cm.applicable,
          requirement: cm.requirement,
          condition: cm.condition,
          originalText: cm.originalText,
          source: cm.source,
        })
      : "";

  const merged: CustomMaterialItem[] = [];
  let conflict = false;

  for (const id of allIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    const bs = cmSig(b);
    const ls = cmSig(l);
    const rs = cmSig(r);

    if (ls === rs) {
      if (l) merged.push(l);
      continue;
    }
    if (b) {
      if (ls === bs) {
        if (r) merged.push(r); // 仅云端修改或删除
        continue;
      }
      if (rs === bs) {
        if (l) merged.push(l); // 仅本机修改或删除
        continue;
      }
      // 双方均基于基线改动同一材料 ID
      conflict = true;
      if (l) merged.push(l);
      continue;
    }
    // 新增项（无基线）：一方存在即自动保留，双方都有且内容不同则标记冲突
    if (l && !r) merged.push(l);
    else if (r && !l) merged.push(r);
    else {
      conflict = true;
      if (l) merged.push(l);
    }
  }
  return { merged, conflict };
}

function mergeRelatedLinksThreeWay(
  baseList: RelatedAnnouncementRef[] | undefined,
  localList: RelatedAnnouncementRef[] | undefined,
  remoteList: RelatedAnnouncementRef[] | undefined,
): { merged: RelatedAnnouncementRef[]; conflict: boolean } {
  const byKey = (arr?: RelatedAnnouncementRef[]) =>
    new Map((arr ?? []).map((rl) => [normUrlKey(rl.url), rl]));
  const baseMap = byKey(baseList);
  const localMap = byKey(localList);
  const remoteMap = byKey(remoteList);
  const allKeys = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...baseMap.keys(),
  ]);

  const sig = (rl?: RelatedAnnouncementRef) =>
    rl ? `${normUrlKey(rl.url)}|${rl.title.trim()}` : "";

  const merged: RelatedAnnouncementRef[] = [];
  let conflict = false;
  for (const k of allKeys) {
    const b = baseMap.get(k);
    const l = localMap.get(k);
    const r = remoteMap.get(k);
    if (sig(l) === sig(r)) {
      if (l) merged.push(l);
      continue;
    }
    if (b) {
      if (sig(l) === sig(b)) {
        if (r) merged.push(r);
        continue;
      }
      if (sig(r) === sig(b)) {
        if (l) merged.push(l);
        continue;
      }
      conflict = true;
      if (l) merged.push(l);
      continue;
    }
    if (l && !r) merged.push(l);
    else if (r && !l) merged.push(r);
    else {
      conflict = true;
      if (l) merged.push(l);
    }
  }
  return { merged, conflict };
}

function compareSignature(item: FollowedCollegeItem): string {
  return JSON.stringify(
    SYNC_BUSINESS_FIELDS.map((f) => [f.key, normalizeFieldForCompare(f, item[f.key])]),
  );
}

export function listChangedFields(
  local: FollowedCollegeItem,
  remote: FollowedCollegeItem,
): string[] {
  const fields: string[] = [];
  for (const f of SYNC_BUSINESS_FIELDS) {
    if (!fieldValuesEqual(f, local[f.key], remote[f.key])) {
      fields.push(f.label);
    }
  }
  return fields;
}

export type FieldConflictDetail = {
  key: keyof FollowedCollegeItem;
  label: string;
  localDisplay: string;
  remoteDisplay: string;
  baseDisplay: string | null;
  localValue: unknown;
  remoteValue: unknown;
};

export type SyncConflictItem = {
  id: string;
  label: string;
  local: FollowedCollegeItem;
  remote: FollowedCollegeItem;
  base: FollowedCollegeItem | null;
  hasBaseline: boolean;
  /** 字段级三方合并已自动保留的结果（无需用户手动选） */
  autoMerged: FollowedCollegeItem;
  autoMergedFields: string[];
  /** 真正需要用户逐字段确认的冲突 */
  fieldConflicts: FieldConflictDetail[];
  changedFields: string[];
};

export type SyncDeleteConflict = {
  id: string;
  label: string;
  deletedSide: "local" | "remote";
  survivingItem: FollowedCollegeItem;
};

export type SyncAnalysisResult = {
  hasBaseline: boolean;
  onlyLocal: FollowedCollegeItem[];
  onlyRemote: FollowedCollegeItem[];
  deletedLocally: FollowedCollegeItem[];
  deletedRemotely: FollowedCollegeItem[];
  deleteConflicts: SyncDeleteConflict[];
  identical: FollowedCollegeItem[];
  autoMergedItems: SyncConflictItem[];
  conflicts: SyncConflictItem[];
};

/**
 * 基于统一业务字段表执行字段级三方合并分析：
 * - 有共同基线（baseItems）时：本机/云端改不同字段自动合并，改同一字段冲突才请用户确认；
 *   同时区分“删除”与“未修改”，避免已删除记录被自动复活。
 * - 无共同基线时：保守进入逐字段确认，严禁静默覆盖。
 */
export function analyzeThreeWaySync(
  baseItems: readonly FollowedCollegeItem[] | null,
  localItems: readonly FollowedCollegeItem[],
  remoteItems: readonly FollowedCollegeItem[],
): SyncAnalysisResult {
  const hasBaseline = Array.isArray(baseItems);
  const baseMap = new Map((baseItems ?? []).map((i) => [i.id, i]));
  const localMap = new Map(localItems.map((i) => [i.id, i]));
  const remoteMap = new Map(remoteItems.map((i) => [i.id, i]));

  const onlyLocal: FollowedCollegeItem[] = [];
  const onlyRemote: FollowedCollegeItem[] = [];
  const deletedLocally: FollowedCollegeItem[] = [];
  const deletedRemotely: FollowedCollegeItem[] = [];
  const deleteConflicts: SyncDeleteConflict[] = [];
  const identical: FollowedCollegeItem[] = [];
  const autoMergedItems: SyncConflictItem[] = [];
  const conflicts: SyncConflictItem[] = [];

  for (const l of localItems) {
    const r = remoteMap.get(l.id);
    const b = baseMap.get(l.id) ?? null;

    if (!r) {
      if (hasBaseline && b) {
        if (compareSignature(l) === compareSignature(b)) {
          deletedRemotely.push(l);
        } else {
          deleteConflicts.push({
            id: l.id,
            label: `${l.schoolName} · ${l.unitName}${l.batchLabel ? `（${l.batchLabel}）` : ""}`,
            deletedSide: "remote",
            survivingItem: l,
          });
        }
      } else {
        onlyLocal.push(l);
      }
      continue;
    }

    if (compareSignature(l) === compareSignature(r)) {
      identical.push(l);
      continue;
    }

    const autoMergedRecord: Record<string, unknown> = { ...l };
    const autoMergedFields: string[] = [];
    const fieldConflicts: FieldConflictDetail[] = [];
    const changedFields: string[] = [];

    for (const f of SYNC_BUSINESS_FIELDS) {
      const lv = l[f.key];
      const rv = r[f.key];
      const bv = b ? b[f.key] : undefined;

      if (fieldValuesEqual(f, lv, rv)) continue;
      changedFields.push(f.label);

      // 集合类型仅在存在共同基线 b 时执行自动三方合并（无基线时保守进入逐字段确认，防止已删项被复活）
      if (b && f.kind === "custom_materials") {
        const cmRes = mergeCustomMaterialsThreeWay(
          bv as CustomMaterialItem[] | undefined,
          lv as CustomMaterialItem[] | undefined,
          rv as CustomMaterialItem[] | undefined,
        );
        if (!cmRes.conflict) {
          autoMergedRecord[f.key] = cmRes.merged;
          autoMergedFields.push(f.label);
          continue;
        }
      } else if (b && f.kind === "related_links") {
        const rlRes = mergeRelatedLinksThreeWay(
          bv as RelatedAnnouncementRef[] | undefined,
          lv as RelatedAnnouncementRef[] | undefined,
          rv as RelatedAnnouncementRef[] | undefined,
        );
        if (!rlRes.conflict) {
          autoMergedRecord[f.key] = rlRes.merged;
          autoMergedFields.push(f.label);
          continue;
        }
      }

      if (b) {
        const localChanged = !fieldValuesEqual(f, bv, lv);
        const remoteChanged = !fieldValuesEqual(f, bv, rv);
        if (localChanged && !remoteChanged) {
          autoMergedRecord[f.key] = lv;
          autoMergedFields.push(`${f.label}(保留本机)`);
          continue;
        }
        if (!localChanged && remoteChanged) {
          autoMergedRecord[f.key] = rv;
          autoMergedFields.push(`${f.label}(采纳云端)`);
          continue;
        }
      }

      fieldConflicts.push({
        key: f.key,
        label: f.label,
        localDisplay: formatFieldValue(f, lv),
        remoteDisplay: formatFieldValue(f, rv),
        baseDisplay: b ? formatFieldValue(f, bv) : null,
        localValue: lv,
        remoteValue: rv,
      });
    }

    const entry: SyncConflictItem = {
      id: l.id,
      label: `${l.schoolName} · ${l.unitName}${l.batchLabel ? `（${l.batchLabel}）` : ""}`,
      local: l,
      remote: r,
      base: b,
      hasBaseline: Boolean(b),
      autoMerged: autoMergedRecord as FollowedCollegeItem,
      autoMergedFields,
      fieldConflicts,
      changedFields,
    };

    if (fieldConflicts.length === 0) {
      autoMergedItems.push(entry);
    } else {
      conflicts.push(entry);
    }
  }

  for (const r of remoteItems) {
    if (localMap.has(r.id)) continue;
    const b = baseMap.get(r.id) ?? null;
    if (hasBaseline && b) {
      if (compareSignature(r) === compareSignature(b)) {
        deletedLocally.push(r);
      } else {
        deleteConflicts.push({
          id: r.id,
          label: `${r.schoolName} · ${r.unitName}${r.batchLabel ? `（${r.batchLabel}）` : ""}`,
          deletedSide: "local",
          survivingItem: r,
        });
      }
    } else {
      onlyRemote.push(r);
    }
  }

  return {
    hasBaseline,
    onlyLocal,
    onlyRemote,
    deletedLocally,
    deletedRemotely,
    deleteConflicts,
    identical,
    autoMergedItems,
    conflicts,
  };
}

/** 兼容旧双端分析入口（无共同基线，保守逐字段确认） */
export function analyzeSyncConflict(
  localItems: readonly FollowedCollegeItem[],
  remoteItems: readonly FollowedCollegeItem[],
): SyncAnalysisResult {
  return analyzeThreeWaySync(null, localItems, remoteItems);
}

export type SyncMergeDecision = "local" | "remote";
export type SyncDeleteDecision = "keep" | "delete";

export function getUnresolvedSyncConflicts(
  analysis: SyncAnalysisResult,
  fieldDecisions: Record<string, SyncMergeDecision>,
  deleteDecisions: Record<string, SyncDeleteDecision>,
): {
  unresolvedDeleteIds: string[];
  unresolvedFieldKeys: string[];
  totalUnresolved: number;
} {
  const unresolvedDeleteIds = analysis.deleteConflicts
    .filter((dc) => deleteDecisions[dc.id] !== "keep" && deleteDecisions[dc.id] !== "delete")
    .map((dc) => dc.id);

  const unresolvedFieldKeys: string[] = [];
  for (const cf of analysis.conflicts) {
    const wholeFallback = fieldDecisions[cf.id];
    for (const fc of cf.fieldConflicts) {
      const k = `${cf.id}::${fc.key}`;
      if (!fieldDecisions[k] && !wholeFallback) {
        unresolvedFieldKeys.push(k);
      }
    }
  }

  return {
    unresolvedDeleteIds,
    unresolvedFieldKeys,
    totalUnresolved: unresolvedDeleteIds.length + unresolvedFieldKeys.length,
  };
}

/**
 * 执行逐字段 / 删除冲突合并：
 * - 删除冲突必须显式传入 "keep" 或 "delete"，缺失时直接抛错，严禁默认删除或静默丢弃。
 * - 普通字段冲突未显式决定时保守保留本机（UI 层另展示清晰“待处理”提示）。
 */
export function applyThreeWaySyncMerge(
  analysis: SyncAnalysisResult,
  fieldDecisions: Record<string, SyncMergeDecision>, // key: `${itemId}::${fieldKey}` 或 legacy `${itemId}`
  deleteDecisions: Record<string, SyncDeleteDecision> = {},
  nowIso: string = new Date().toISOString(),
): FollowedCollegeItem[] {
  for (const dc of analysis.deleteConflicts) {
    const pick = deleteDecisions[dc.id];
    if (pick !== "keep" && pick !== "delete") {
      throw new Error(`删除冲突尚未确认：${dc.label}`);
    }
  }

  const merged: FollowedCollegeItem[] = [
    ...analysis.onlyRemote,
    ...analysis.onlyLocal,
    ...analysis.identical,
    ...analysis.autoMergedItems.map((e) => ({ ...e.autoMerged, updatedAt: nowIso })),
  ];

  for (const dc of analysis.deleteConflicts) {
    const pick = deleteDecisions[dc.id];
    if (pick === "keep") merged.push({ ...dc.survivingItem, updatedAt: nowIso });
  }

  for (const cf of analysis.conflicts) {
    const nextRec: Record<string, unknown> = { ...cf.autoMerged };
    const wholeFallback = fieldDecisions[cf.id];
    for (const fc of cf.fieldConflicts) {
      const choice =
        fieldDecisions[`${cf.id}::${fc.key}`] ?? wholeFallback ?? "local";
      nextRec[fc.key] = choice === "remote" ? fc.remoteValue : fc.localValue;
    }
    nextRec.updatedAt = nowIso;
    merged.push(nextRec as FollowedCollegeItem);
  }

  return merged;
}

export function applySyncMerge(
  analysis: SyncAnalysisResult,
  decisions: Record<string, SyncMergeDecision>,
): FollowedCollegeItem[] {
  return applyThreeWaySyncMerge(analysis, decisions);
}
