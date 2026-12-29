import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { findApplicationsByProgramId, matchApplicationBySource } from "../lib/application-match";
import { loadCuratedPrograms } from "../lib/curated-programs";
import { generateIcsCalendar } from "../lib/ics-export";
import { applyImportSelection, buildImportPreview } from "../lib/program-import";
import { buildTodayTasks } from "../lib/tasks";
import {
  CUSTOM_MATERIALS_MAX,
  detectFollowedItemLimitIssues,
  type FollowedCollegeItem,
  sanitizeFollowedList,
} from "../lib/validation";
import { buildCalendarEvents, getEffectiveMaterials } from "../lib/workbench";

const FIXED_TODAY = "2026-12-29";
const FIXED_NOW = new Date("2026-12-29T10:00:00+08:00");
const DATA_DIR = path.join(process.cwd(), "public", "data");

test("B19B-1: historical reference & template produce zero expired tasks, ICS events, or fake next-year dates", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const thuSchool = programs.find((p) => p.id === "prog-003-2027-tm")!;

  const refPlan = buildImportPreview(thuSchool, {
    mode: "reference",
    nowOrDateKey: FIXED_NOW,
  });
  assert.equal(refPlan.isHistorical, true);
  assert.equal(refPlan.dates.every((d) => !d.defaultSelected), true);
  assert.equal(refPlan.materials.every((m) => !m.defaultSelected), true);

  const refApplied = applyImportSelection(thuSchool, refPlan, {
    mode: "reference",
    selectedDateFields: [],
    selectedMaterialKeys: [],
    includeImportedNote: true,
    nowOrDateKey: FIXED_NOW,
  });
  assert.equal(refApplied.nextItem.isReferenceOnly, true);
  assert.equal(refApplied.nextItem.personalDeadline, undefined);

  const tplPlan = buildImportPreview(thuSchool, {
    mode: "template",
    nowOrDateKey: FIXED_NOW,
    targetAdmissionYear: "2028",
    targetCohort: "2028届",
  });
  assert.equal(tplPlan.templateSourceYear, "2027");
  assert.equal(tplPlan.dates.every((d) => !d.defaultSelected), true);

  const tplApplied = applyImportSelection(thuSchool, tplPlan, {
    mode: "template",
    selectedDateFields: [],
    selectedMaterialKeys: tplPlan.materials.filter((m) => m.defaultSelected).map((m) => m.key),
    includeImportedNote: true,
    targetAdmissionYear: "2028",
    targetCohort: "2028届",
    nowOrDateKey: FIXED_NOW,
  });
  assert.equal(tplApplied.nextItem.isTemplate, true);
  assert.equal(tplApplied.nextItem.templateSourceYear, "2027");
  assert.equal(tplApplied.nextItem.admissionYear, "2028");
  assert.equal(tplApplied.nextItem.personalDeadline, undefined);

  const items = [refApplied.nextItem, tplApplied.nextItem];
  const events = buildCalendarEvents(items, FIXED_TODAY);
  assert.equal(events.length, 0);
  const ics = generateIcsCalendar(items, FIXED_TODAY, { now: FIXED_NOW });
  assert.equal(ics.eventCount, 0);
  const tasks = buildTodayTasks(items, FIXED_TODAY);
  assert.equal(tasks.expired.length, 0);
  assert.equal(tasks.today.length, 0);
  assert.equal(tasks.upcoming7.length, 0);
});

test("B19B-2: THU school, CS, EE stay 3 distinct items; prose notices excluded from material denominator; Fudan Math has zero items", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const thuSchool = programs.find((p) => p.id === "prog-003-2027-tm")!;
  const thuCs = programs.find((p) => p.id === "prog-003-2027-cs")!;
  const thuEe = programs.find((p) => p.id === "prog-003-2027-ee")!;
  const fudanMath = programs.find((p) => p.id === "prog-041-2027-math")!;

  const list: FollowedCollegeItem[] = [];
  for (const p of [thuSchool, thuCs, thuEe]) {
    const plan = buildImportPreview(p, { mode: "reference", nowOrDateKey: FIXED_NOW });
    const applied = applyImportSelection(p, plan, {
      mode: "reference",
      selectedDateFields: [],
      selectedMaterialKeys: plan.materials.filter((m) => m.defaultSelected).map((m) => m.key),
      includeImportedNote: true,
      nowOrDateKey: FIXED_NOW,
    });
    const dup = matchApplicationBySource(list, {
      entryId: applied.nextItem.id,
      institutionId: p.institutionId,
      url: applied.nextItem.url,
      sourceKey: applied.nextItem.sourceKey,
    });
    assert.equal(dup, undefined);
    list.push(applied.nextItem);
  }
  assert.equal(list.length, 3);
  assert.equal(list[1].customMaterials?.length ?? 0, 0);
  assert.equal(list[2].customMaterials?.length ?? 0, 0);
  // Batch 19E：结构化项目仅有说明文字时绝不默认显示 0/6，诚实标明「官方材料要求暂未明确」且 isComplete=false
  const csMat = getEffectiveMaterials(list[1]);
  const eeMat = getEffectiveMaterials(list[2]);
  assert.equal(csMat.total, 0);
  assert.equal(csMat.isComplete, false);
  assert.equal(csMat.displayText, "官方材料要求暂未明确");
  assert.equal(eeMat.total, 0);
  assert.equal(eeMat.isComplete, false);
  assert.equal(eeMat.displayText, "官方材料要求暂未明确");

  // 重复点击同一项目命中精确原记录（幂等）
  const csAgain = matchApplicationBySource(list, {
    entryId: `prog-${thuCs.id}`,
    institutionId: thuCs.institutionId,
    url: thuCs.announcementUrl ?? thuCs.officialUrl,
    sourceKey: `program:${thuCs.id}`,
  });
  assert.equal(csAgain?.id, `prog-${thuCs.id}`);

  const fudanPlan = buildImportPreview(fudanMath, { mode: "reference", nowOrDateKey: FIXED_NOW });
  assert.equal(fudanPlan.materials.length, 0);
  assert.ok(fudanPlan.materialNotice && fudanPlan.materialNotice.includes("原文"));
});

test("B19B-3: RCEES 4-batch import enforces batch selection and isolates known/unknown dates", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const rcees = programs.find((p) => p.id === "prog-113-2027-rcees")!;

  const noBatchPlan = buildImportPreview(rcees, {
    mode: "apply",
    nowOrDateKey: FIXED_NOW,
  });
  assert.equal(noBatchPlan.requiresBatchSelection, true);
  assert.equal(noBatchPlan.dates.length, 0);

  // 第一批：材料截止未明确，仅面试日期已知
  const b1Plan = buildImportPreview(rcees, {
    mode: "apply",
    nowOrDateKey: FIXED_NOW,
    selectedBatchId: "rcees-b1",
  });
  assert.equal(b1Plan.requiresBatchSelection, false);
  const b1Mat = b1Plan.dates.find((d) => d.field === "materialDeadlineDate")!;
  const b1Int = b1Plan.dates.find((d) => d.field === "interviewDate")!;
  assert.equal(b1Mat.incomingDate, null);
  assert.equal(b1Int.incomingDate, "2026-07-09");

  // 第三批：仅导入第三批已知时间，绝不混入第四批或虚构报名截止
  const b3Plan = buildImportPreview(rcees, {
    mode: "apply",
    nowOrDateKey: FIXED_NOW,
    selectedBatchId: "rcees-b3",
  });
  const b3Applied = applyImportSelection(rcees, b3Plan, {
    mode: "apply",
    selectedBatchId: "rcees-b3",
    selectedDateFields: ["materialDeadlineDate", "interviewDate"],
    selectedMaterialKeys: [],
    includeImportedNote: true,
    nowOrDateKey: FIXED_NOW,
  });
  assert.equal(b3Applied.nextItem.personalDeadline, undefined);
  assert.equal(b3Applied.nextItem.materialDeadlineDate, "2026-09-10");
  assert.equal(b3Applied.nextItem.interviewDate, "2026-09-11");
  assert.equal(b3Applied.nextItem.sourceBatchId, "rcees-b3");
  assert.equal(b3Applied.nextItem.sourceBatchLabel, "第三批面试");

  // material_deadline 独立进入日历和 ICS 且不补 23:59
  const events = buildCalendarEvents([b3Applied.nextItem], "2026-09-01");
  assert.equal(events.some((e) => e.kind === "material_deadline" && e.date === "2026-09-10" && e.allDay), true);
  assert.equal(events.some((e) => e.kind === "interview" && e.date === "2026-09-11"), true);
});

test("B19B-4: 19 existing custom materials + 3 imported = 22 lossless, preserving self-filled fields, skipped items & private note", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const ict = programs.find((p) => p.id === "prog-113-2027-ict")!;
  const baseCustom = Array.from({ length: 19 }, (_, i) => ({
    id: `custom-existing-${i + 1}`,
    label: `既有材料项 #${i + 1}`,
    done: i < 5,
    skipped: i === 18,
    source: "manual" as const,
  }));

  const existing: FollowedCollegeItem = {
    id: `prog-${ict.id}`,
    institutionId: "113",
    schoolName: "中国科学院大学",
    moe985: false,
    doubleFirstClass: true,
    campusName: "计算技术研究所",
    unitName: "计算技术研究所",
    unitType: "college",
    isTuimianColumn: true,
    sourceKey: `program:${ict.id}`,
    sourceProgramId: ict.id,
    url: ict.announcementUrl ?? ict.officialUrl,
    note: "私人备注：已发邮件给张老师确认组会时间",
    personalDeadline: "2027-08-30",
    personalDeadlineTime: "16:30",
    appStatus: "准备材料",
    skippedMaterials: ["stampSeal"],
    materials: { transcript: true },
    customMaterials: baseCustom,
    lastCheckedDate: null,
    savedAt: "2026-12-20T00:00:00Z",
  };

  const plan = buildImportPreview(ict, {
    mode: "supplement",
    nowOrDateKey: FIXED_NOW,
    existingItem: existing,
  });

  // 既有自填日期默认保留且标为 conflict，不覆盖
  const dlPreview = plan.dates.find((d) => d.field === "personalDeadline")!;
  assert.equal(dlPreview.diffKind, "conflict");
  assert.equal(dlPreview.defaultSelected, false);

  const pickThree = plan.materials.filter((m) => m.willAddAsCustom).slice(0, 3);
  assert.equal(pickThree.length, 3);

  const applied = applyImportSelection(
    ict,
    plan,
    {
      mode: "supplement",
      selectedDateFields: [],
      selectedMaterialKeys: pickThree.map((m) => m.key),
      includeImportedNote: true,
      nowOrDateKey: FIXED_NOW,
    },
    existing,
  );

  assert.equal(applied.nextItem.customMaterials?.length, 22);
  assert.equal(applied.nextItem.personalDeadline, "2027-08-30");
  assert.equal(applied.nextItem.personalDeadlineTime, "16:30");
  assert.equal(applied.nextItem.note, "私人备注：已发邮件给张老师确认组会时间");
  assert.ok(applied.nextItem.importedNote && applied.nextItem.importedNote.length > 0);
  assert.deepEqual(applied.nextItem.skippedMaterials, ["stampSeal"]);
  assert.equal(applied.nextItem.materials?.transcript, true);

  // 通过 sanitizeFollowedList（云同步 & JSON 导入同一校验器）后仍保持 22 项无静默截断
  const sanitized = sanitizeFollowedList([applied.nextItem]) as unknown as FollowedCollegeItem[];
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].customMaterials?.length, 22);
  assert.equal(sanitized[0].note, "私人备注：已发邮件给张老师确认组会时间");
  assert.ok(sanitized[0].importedNote?.includes("计算技术研究所"));

  // 重复执行同样导入（幂等）不重复追加材料或备注
  const secondPlan = buildImportPreview(ict, {
    mode: "supplement",
    nowOrDateKey: FIXED_NOW,
    existingItem: sanitized[0],
  });
  const secondApplied = applyImportSelection(
    ict,
    secondPlan,
    {
      mode: "supplement",
      selectedDateFields: [],
      selectedMaterialKeys: secondPlan.materials.map((m) => m.key),
      includeImportedNote: true,
      nowOrDateKey: FIXED_NOW,
    },
    sanitized[0],
  );
  // 已导入的 3 项 exact_custom 不会再被重复添加
  const dupLabels = secondApplied.nextItem.customMaterials!.filter((cm) => cm.label === pickThree[0].label);
  assert.equal(dupLabels.length, 1);
  assert.equal(secondApplied.nextItem.note, "私人备注：已发邮件给张老师确认组会时间");

  // 超上限检测会在保存前报警，严禁静默截断
  const overLimit = Array.from({ length: CUSTOM_MATERIALS_MAX + 1 }, (_, i) => ({
    label: `m${i}`,
  }));
  assert.ok(detectFollowedItemLimitIssues({ customMaterials: overLimit }).length > 0);

  // 多实例查找
  const clones: FollowedCollegeItem[] = [
    sanitized[0],
    { ...sanitized[0], id: `prog-${ict.id}::b-abc`, batchLabel: "第二批" },
  ];
  assert.equal(findApplicationsByProgramId(clones, ict.id).length, 2);
});
