import assert from "node:assert/strict";
import test from "node:test";
import { loadCuratedProgramById, loadCuratedPrograms } from "../lib/curated-programs";
import { resolveProgramMaterials } from "../lib/program-materials";
import {
  computeCatalogIntegrityStats,
  computeProgramStatus,
  formatDeadlineDisplay,
} from "../lib/program-status";

test("B19A-1: exact same-day 15:00 Beijing cutoff switches between 14:59 and 15:01; date-only never invents 23:59", () => {
  const timed = {
    applyStartDate: "2026-07-01",
    applyStartTime: "10:00",
    applyEndDate: "2026-07-28",
    applyEndTime: "15:00",
    applyWindowText: "2026-07-01 10:00 至 2026-07-28 15:00",
  };
  const before = computeProgramStatus(timed, new Date("2026-07-28T14:59:00+08:00"));
  assert.equal(before.key, "closing_soon");
  assert.equal(before.hint, "今日 15:00 截止");

  const after = computeProgramStatus(timed, new Date("2026-07-28T15:01:00+08:00"));
  assert.equal(after.key, "closed");
  assert.equal(after.isHistorical, true);

  // 仅截止日期、无开放日期 -> 不得虚标正在报名
  const endOnly = {
    applyStartDate: null,
    applyEndDate: "2026-09-10",
    applyEndTime: null,
    applyWindowText: "2026-09-10 截止",
  };
  assert.equal(computeProgramStatus(endOnly, "2026-09-05").key, "reference");
  assert.equal(formatDeadlineDisplay(endOnly), "2026-09-10");
  assert.equal(formatDeadlineDisplay(endOnly).includes("23:59"), false);
});

test("B19A-2: prose-only materials on THU CS, THU EE, Fudan Math produce zero checkable items", () => {
  for (const id of ["prog-003-2027-cs", "prog-003-2027-ee", "prog-041-2027-math"]) {
    const found = loadCuratedProgramById(id);
    assert.ok(found, `missing ${id}`);
    const resolved = resolveProgramMaterials(found.program);
    assert.equal(resolved.items.length, 0, `${id} must not expose prose as checkable items`);
    assert.ok((resolved.notice ?? "").includes("以"), `${id} must carry a prose verification notice`);
  }
});

test("B19A-3: RCEES links verified unitId and 4 distinct interview batches with null top-level applyEndDate", () => {
  const rcees = loadCuratedProgramById("prog-113-2027-rcees");
  assert.ok(rcees);
  assert.equal(rcees.program.collegeUnitId, "a8b547376bc3cb06cf0d87005d06df51");
  assert.equal(rcees.program.applyEndDate, null);
  assert.equal(rcees.program.batches?.length, 4);
  assert.equal(rcees.program.batches?.[0]?.materialDeadlineDate, null);
  assert.equal(rcees.program.batches?.[1]?.materialDeadlineDate, "2026-08-24");
  assert.equal(rcees.program.batches?.[3]?.interviewDate, "2026-09-18");
});

test("B19A-4: HIT 2027 official notice is verified_content & catalog integrity stats partition honestly", () => {
  const { programs } = loadCuratedPrograms();
  const hit = programs.find((p) => p.id === "prog-037-2027-tm");
  assert.ok(hit);
  assert.equal(hit.sourceStatus, "verified");
  assert.equal(hit.contentVerification, "verified_content");
  assert.equal(hit.announcementUrl, "https://yzb.hit.edu.cn/2026/0717/c22276a397589/page.htm");
  assert.equal(computeProgramStatus(hit, "2026-12-29").key, "reference");

  const stats = computeCatalogIntegrityStats(programs);
  assert.equal(stats.total, programs.length);
  assert.equal(stats.withLink + stats.pendingLink, stats.total);
  assert.equal(stats.pendingLink, 0);
  assert.equal(stats.withLink, 102);
  assert.ok(stats.verifiedContent >= 87);
  assert.ok(stats.readableContent >= stats.verifiedContent);
});
