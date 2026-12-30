import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { CuratedProgram } from "../lib/curated-programs";
import {
  buildPublicProgramsSnapshot,
  compareProgramsShadow,
  parseAndVerifySnapshotJson,
  resolvePublicProgramsSafe,
  writeSnapshotAtomically,
} from "../lib/programs-snapshot";

function makeProg(id: string, title = "测试项目"): CuratedProgram {
  return {
    id,
    institutionId: "003",
    schoolName: "清华大学",
    collegeName: "计算机系",
    level: "college",
    title,
    programType: "预推免",
    tags: ["985"],
    majors: [],
    admissionYear: "2027",
    activityYear: "2026",
    cohort: "2027届",
    applyWindowText: "未明确",
    applyEndDate: null,
    englishRequirement: "未明确",
    rankingRequirement: "未明确",
    assessmentMode: "未明确",
    materials: [],
    officialUrl: "https://yz.tsinghua.edu.cn/",
    announcementUrl: "https://yz.tsinghua.edu.cn/info/1",
    announcementTitle: "通知",
    publishedAt: "2026-09-01",
    portalUrl: null,
    verifiedAt: "2026-12-30",
    sourceNote: "核验说明",
  };
}

test("B23D-1: snapshot includes only published items, records unpublishedIds & rejects drafts/secrets", () => {
  const snap = buildPublicProgramsSnapshot({
    batchId: "b1",
    snapshotVersion: "v1",
    rows: [
      { id: "p-pub", status: "published", payload: makeProg("p-pub", "公开项目") },
      { id: "p-draft", status: "draft", payload: makeProg("p-draft", "草稿项目") },
      { id: "p-unpub", status: "unpublished", payload: makeProg("p-unpub", "下架项目") },
    ],
  });
  assert.equal(snap.count, 1);
  assert.equal(snap.programs[0].id, "p-pub");
  assert.deepEqual(snap.unpublishedIds, ["p-unpub"]);
  assert.equal(snap.sha256.length, 64);

  // 含敏感字段时硬拒绝生成快照
  assert.throws(() =>
    buildPublicProgramsSnapshot({
      batchId: "b-bad",
      snapshotVersion: "v2",
      rows: [
        {
          id: "p-leak",
          status: "published",
          payload: { ...makeProg("p-leak"), adminToken: "secret" } as unknown as CuratedProgram,
        },
      ],
    }),
  );
});

test("B23D-2: DB outage, corrupt snapshot, and unpublish-then-outage NEVER resurrect removed items", () => {
  const snap = buildPublicProgramsSnapshot({
    batchId: "b1",
    snapshotVersion: "v1",
    rows: [
      { id: "p1", status: "published", payload: makeProg("p1", "V1") },
      { id: "p2", status: "published", payload: makeProg("p2", "V1") },
    ],
  });
  const snapText = JSON.stringify(snap);

  // 1. 正常 DB 模式下 p2 已下架
  const onlineRes = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: true,
    dbPublished: [makeProg("p1", "V2")],
    dbUnpublishedIds: ["p2"],
    rawSnapshotText: snapText,
  });
  assert.equal(onlineRes.source, "db");
  assert.deepEqual(
    onlineRes.programs.map((p) => p.id),
    ["p1"],
  );

  // 2. 下架后断库（携带已知撤回黑名单）-> 绝不复活 p2
  const outageWithKnown = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: false,
    knownUnpublishedIds: ["p2"],
    rawSnapshotText: snapText,
  });
  assert.deepEqual(
    outageWithKnown.programs.map((p) => p.id),
    ["p1"],
  );

  // 3. 严格模式下断库且无法确认最新公开状态 -> 暂停展示受影响项目
  const outageStrict = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: false,
    rawSnapshotText: snapText,
    requireFreshApprovalOnDbOutage: true,
  });
  assert.equal(outageStrict.source, "paused_outage");
  assert.equal(outageStrict.programs.length, 0);

  // 4. 损坏快照 / SHA-256 不匹配 -> 暂停展示，不输出篡改数据
  const corrupt = resolvePublicProgramsSafe({
    mode: "static",
    dbAvailable: false,
    rawSnapshotText: snapText.replace("V1", "TAMPERED"),
  });
  assert.equal(corrupt.source, "paused_corrupt");
  assert.equal(parseAndVerifySnapshotJson("{bad json").ok, false);

  // 5. 影子对比检出字段差异
  const diff = compareProgramsShadow([makeProg("p1", "旧标题")], [makeProg("p1", "新标题")]);
  assert.equal(diff.matched, false);
  assert.deepEqual(diff.fieldMismatches, [{ id: "p1", fields: ["title"] }]);
});

test("B23D-3: atomic snapshot write keeps previous valid file intact on failure", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baoyan-snap-"));
  const target = path.join(dir, "curated-programs.json");
  const snap1 = buildPublicProgramsSnapshot({
    batchId: "b1",
    snapshotVersion: "v1",
    rows: [{ id: "p1", status: "published", payload: makeProg("p1", "第一版") }],
  });
  writeSnapshotAtomically(target, snap1);

  const snap2 = buildPublicProgramsSnapshot({
    batchId: "b2",
    snapshotVersion: "v2",
    rows: [{ id: "p1", status: "published", payload: makeProg("p1", "第二版") }],
  });
  assert.throws(() =>
    writeSnapshotAtomically(target, snap2, { injectFailureBeforeRename: true }),
  );
  const stillValid = parseAndVerifySnapshotJson(fs.readFileSync(target, "utf8"));
  assert.equal(stillValid.ok, true);
  if (stillValid.ok) {
    assert.equal(stillValid.snapshot.programs[0].title, "第一版");
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
