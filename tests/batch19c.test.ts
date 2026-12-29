import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadCuratedPrograms } from "../lib/curated-programs";
import { generateApplicationsCsv } from "../lib/csv-export";
import { generateIcsCalendar } from "../lib/ics-export";
import {
  analyzeSyncConflict,
  applySyncMerge,
  detectCatalogDiff,
  toCatalogSnapshots,
} from "../lib/sync-merge";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";

const DATA_DIR = path.join(process.cwd(), "public", "data");

test("B19C-1: two-device sync conflict detects field diffs and never silently drops edits", () => {
  const localItem: FollowedCollegeItem = {
    id: "prog-prog-003-2027-tm",
    institutionId: "003",
    schoolName: "清华大学",
    moe985: true,
    campusName: "校级总办法",
    unitName: "校级总办法",
    unitType: "tuimian_column",
    isTuimianColumn: true,
    sourceKey: "program:prog-003-2027-tm",
    sourceProgramId: "prog-003-2027-tm",
    url: "https://yz.tsinghua.edu.cn/info/1024/3234.htm",
    note: "本机私人备注：已联系招生办",
    importedNote: "导入备注A",
    personalDeadline: "2027-07-28",
    appStatus: "准备材料",
    customMaterials: Array.from({ length: 22 }, (_, i) => ({
      id: `m-${i}`,
      label: `材料-${i}`,
      done: i === 0,
      source: i < 19 ? ("manual" as const) : ("imported" as const),
    })),
    lastCheckedDate: null,
    savedAt: "2026-12-29T01:00:00Z",
  };

  const remoteItem: FollowedCollegeItem = {
    ...localItem,
    note: "手机端私人备注：新增导师信息",
    personalDeadline: "2027-07-25",
    appStatus: "已投递",
  };

  const onlyRemote: FollowedCollegeItem = {
    ...localItem,
    id: "prog-prog-003-2027-cs",
    unitName: "计算机科学与技术系",
    note: "手机新增",
  };

  const analysis = analyzeSyncConflict([localItem], [remoteItem, onlyRemote]);
  assert.equal(analysis.onlyRemote.length, 1);
  assert.equal(analysis.conflicts.length, 1);
  assert.ok(analysis.conflicts[0].changedFields.includes("私人备注"));
  assert.ok(analysis.conflicts[0].changedFields.includes("报名截止"));
  assert.ok(analysis.conflicts[0].changedFields.includes("申请状态"));

  // 默认未确认时保留本机，不静默覆盖
  const defaultMerged = applySyncMerge(analysis, {});
  const kept = defaultMerged.find((i) => i.id === localItem.id)!;
  assert.equal(kept.note, "本机私人备注：已联系招生办");
  assert.equal(kept.customMaterials?.length, 22);
  assert.equal(defaultMerged.length, 2);

  // 用户明确选云端后才采用远端
  const remoteMerged = applySyncMerge(analysis, { [localItem.id]: "remote" });
  assert.equal(remoteMerged.find((i) => i.id === localItem.id)!.appStatus, "已投递");
});

test("B19C-2: legacy JSON backup restore & new JSON round-trip preserve all fields without silent loss", () => {
  const legacyV1 = {
    id: "001:legacy-col",
    institutionId: "001",
    schoolName: "北京大学",
    moe985: true,
    campusName: "校本部",
    unitName: "信息科学技术学院",
    unitType: "college",
    isTuimianColumn: false,
    url: "https://eecs.pku.edu.cn/",
    note: "旧版备份备注",
    lastCheckedDate: "2026-06-01",
    savedAt: "2026-06-01T08:00:00Z",
  };

  const modern: FollowedCollegeItem = {
    id: "prog-prog-113-2027-rcees::b-3",
    institutionId: "113",
    schoolName: "中国科学院大学",
    moe985: false,
    doubleFirstClass: true,
    campusName: "生态环境研究中心",
    unitName: "生态环境研究中心",
    unitType: "college",
    isTuimianColumn: true,
    sourceKey: "program:prog-113-2027-rcees",
    sourceProgramId: "prog-113-2027-rcees",
    sourceProgramTitle: "2027年推免面试公告",
    sourceAnnouncementUrl: "https://rcees.cas.cn/tzg/zs/202608/t20260807_8259633.html",
    sourceBatchId: "rcees-b3",
    sourceBatchLabel: "第三批面试",
    sourceVerifiedAt: "2026-12-29",
    importedAt: "2026-12-29T10:00:00Z",
    importedNote: "来源：第三批官方公告",
    fieldSources: { materialDeadlineDate: "imported", interviewDate: "imported" },
    url: "https://rcees.cas.cn/tzg/zs/202608/t20260807_8259633.html",
    note: "我的私人备注",
    materialDeadlineDate: "2027-09-10",
    interviewDate: "2027-09-11",
    customMaterials: Array.from({ length: 24 }, (_, idx) => ({
      id: `imp-${idx}`,
      label: `长名称材料_${idx}_两份签章扫描件并附原件备查`,
      done: idx < 2,
      requirement: "conditional" as const,
      source: "imported" as const,
    })),
    lastCheckedDate: null,
    savedAt: "2026-12-29T10:00:00Z",
  };

  const restored = sanitizeFollowedList([legacyV1, modern]) as unknown as FollowedCollegeItem[];
  assert.equal(restored.length, 2);
  assert.equal(restored[0].note, "旧版备份备注");
  assert.equal(restored[0].lastCheckedDate, "2026-06-01");
  assert.equal(restored[1].sourceBatchLabel, "第三批面试");
  assert.equal(restored[1].materialDeadlineDate, "2027-09-10");
  assert.equal(restored[1].importedNote, "来源：第三批官方公告");
  assert.equal(restored[1].note, "我的私人备注");
  assert.equal(restored[1].customMaterials?.length, 24);
  assert.equal(restored[1].fieldSources?.materialDeadlineDate, "imported");

  // CSV 与 ICS 导出包含材料截止且不泄漏导师记录
  const csv = generateApplicationsCsv([restored[1]]);
  assert.ok(csv.includes("材料截止(自填)"));
  assert.ok(csv.includes("2027-09-10"));
  assert.ok(csv.includes("第三批面试"));
  assert.ok(!csv.includes("mentorContacts"));

  const ics = generateIcsCalendar([restored[1]], "2027-09-01");
  assert.equal(ics.eventCount, 2);
  assert.ok(ics.content.includes("材料截止（自填）"));
  assert.ok(ics.content.includes("DTSTART;VALUE=DATE:20270910"));
  assert.ok(!ics.content.includes("2359"));
});

test("B19C-3: detectCatalogDiff reports updates honestly without mutating user item", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const snapshots = toCatalogSnapshots(programs);
  const userItem: FollowedCollegeItem = {
    id: "prog-prog-003-2027-tm",
    institutionId: "003",
    schoolName: "清华大学",
    moe985: true,
    campusName: "校级总办法",
    unitName: "校级总办法",
    unitType: "tuimian_column",
    isTuimianColumn: true,
    sourceProgramId: "prog-003-2027-tm",
    sourceVerifiedAt: "2026-10-01",
    sourceAnnouncementUrl: "https://yz.tsinghua.edu.cn/old.htm",
    personalDeadline: "2026-07-20",
    fieldSources: { personalDeadline: "imported" },
    url: "https://yz.tsinghua.edu.cn/",
    note: "不可被改写",
    lastCheckedDate: null,
    savedAt: "2026-10-01T00:00:00Z",
  };
  const diffs = detectCatalogDiff(userItem, snapshots);
  assert.ok(diffs.length >= 2);
  assert.equal(userItem.personalDeadline, "2026-07-20");
  assert.equal(userItem.note, "不可被改写");
});
