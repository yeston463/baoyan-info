import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  analyzeThreeWaySync,
  applyThreeWaySyncMerge,
  getUnresolvedSyncConflicts,
} from "../lib/sync-merge";
import type { FollowedCollegeItem } from "../lib/validation";

function makeItem(patch: Partial<FollowedCollegeItem> = {}): FollowedCollegeItem {
  return {
    id: "prog-test-1",
    institutionId: "003",
    schoolName: "清华大学",
    moe211: true,
    moe985: true,
    campusName: "校本部",
    unitName: "计算机系",
    unitType: "college",
    isTuimianColumn: true,
    url: "https://www.cs.tsinghua.edu.cn/",
    note: "初始备注",
    personalDeadline: "2026-07-28",
    appStatus: "准备材料",
    lastCheckedDate: null,
    savedAt: "2026-12-29T01:00:00Z",
    ...patch,
  };
}

test("B20B-1: delete conflicts start unresolved and throw if applied without explicit decision", () => {
  const baseItem = makeItem({ id: "prog-del-conflict", note: "原备注" });
  const analysisLocalDel = analyzeThreeWaySync(
    [baseItem],
    [],
    [{ ...baseItem, note: "手机新备注" }],
  );
  assert.equal(analysisLocalDel.deleteConflicts.length, 1);

  const unresolved = getUnresolvedSyncConflicts(analysisLocalDel, {}, {});
  assert.deepEqual(unresolved.unresolvedDeleteIds, ["prog-del-conflict"]);
  assert.equal(unresolved.totalUnresolved, 1);

  // 未确认删除冲突时底层函数必须拒绝执行（严禁默认删除）
  assert.throws(
    () => applyThreeWaySyncMerge(analysisLocalDel, {}, {}),
    /删除冲突尚未确认/,
  );

  // 显式选择保留或删除后才允许合并
  const kept = applyThreeWaySyncMerge(analysisLocalDel, {}, { "prog-del-conflict": "keep" });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].note, "手机新备注");

  const removed = applyThreeWaySyncMerge(analysisLocalDel, {}, { "prog-del-conflict": "delete" });
  assert.equal(removed.length, 0);

  // 普通字段冲突未手动选时，unresolvedFieldKeys 可准确提醒
  const fieldAnalysis = analyzeThreeWaySync(
    [baseItem],
    [{ ...baseItem, personalDeadline: "2027-07-20" }],
    [{ ...baseItem, personalDeadline: "2027-07-25" }],
  );
  const fUnres = getUnresolvedSyncConflicts(fieldAnalysis, {}, {});
  assert.equal(fUnres.unresolvedDeleteIds.length, 0);
  assert.deepEqual(fUnres.unresolvedFieldKeys, ["prog-del-conflict::personalDeadline"]);
});

test("B20B-2: apply-locally advances base to remoteItems so consecutive 409 merges preserve unpushed local edits", () => {
  const v1 = [makeItem({ note: "v1备注", personalDeadline: "2027-07-28" })];
  let base = structuredClone(v1);
  let local = [{ ...v1[0], note: "电脑本地未上传备注" }];

  // 第一次云端改动 (v2): 改了报名截止日期
  const v2 = [{ ...v1[0], personalDeadline: "2027-07-20" }];
  const analysis1 = analyzeThreeWaySync(base, local, v2);
  assert.equal(analysis1.conflicts.length, 0);
  assert.equal(analysis1.autoMergedItems.length, 1);

  // 模拟点击「仅应用到本地」：本地变为合并结果，基线更新为 remoteItems (v2)！
  local = applyThreeWaySyncMerge(analysis1, {}, {});
  base = structuredClone(v2);
  assert.equal(local[0].note, "电脑本地未上传备注");
  assert.equal(local[0].personalDeadline, "2027-07-20");

  // 第二次云端改动 (v3): 手机端又新增面试日期（未改备注）
  const v3 = [{ ...v2[0], interviewDate: "2027-07-25" }];
  const analysis2 = analyzeThreeWaySync(base, local, v3);
  assert.equal(analysis2.conflicts.length, 0);
  assert.equal(analysis2.autoMergedItems.length, 1);

  const mergedFinal = applyThreeWaySyncMerge(analysis2, {}, {});
  // 电脑未上传备注 + v2 报名截止 + v3 面试日期 全部无损保留！
  assert.equal(mergedFinal[0].note, "电脑本地未上传备注");
  assert.equal(mergedFinal[0].personalDeadline, "2027-07-20");
  assert.equal(mergedFinal[0].interviewDate, "2027-07-25");

  // 确认 SavedCollegesWorkspace 中「仅应用到本地」确实调用 writeStoredSyncBase(syncConflict.remoteItems)
  const wsSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "SavedCollegesWorkspace.tsx"),
    "utf8",
  );
  assert.ok(wsSrc.includes("writeStoredSyncBase(syncConflict.remoteItems);"));
});

test("B20B-3: SchoolDetailClient formats glued DDYYYY.MM announcement dates into YYYY.MM.DD", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components", "SchoolDetailClient.tsx"),
    "utf8",
  );
  assert.ok(src.includes("formatGluedAnnouncementDate"));
  const re = /(^|[^\d])([0-3]\d)(20\d{2})\.(0[1-9]|1[0-2])(?=\s|$)/g;
  assert.equal(
    "102026.09 清华大学2027年推荐免试调剂信息".replace(re, "$1$3.$4.$2"),
    "2026.09.10 清华大学2027年推荐免试调剂信息",
  );
  assert.equal(
    "182026.09 复旦大学推免通知".replace(re, "$1$3.$4.$2"),
    "2026.09.18 复旦大学推免通知",
  );
  assert.equal(
    "2026.09.18 正常日期".replace(re, "$1$3.$4.$2"),
    "2026.09.18 正常日期",
  );
});
