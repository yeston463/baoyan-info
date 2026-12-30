import assert from "node:assert/strict";
import test from "node:test";
import { loadCuratedProgramById, loadCuratedPrograms } from "../lib/curated-programs";
import { computeCatalogIntegrityStats, computeProgramStatus } from "../lib/program-status";

test("B22A-1: USTC prog-064-2027-tm points to official article/2850 (not PhD column/184)", () => {
  const found = loadCuratedProgramById("prog-064-2027-tm");
  assert.ok(found);
  assert.equal(found.program.announcementUrl, "https://yz.ustc.edu.cn/article/2850");
  assert.equal(found.program.announcementUrl?.includes("column/184"), false);
  assert.equal(found.program.announcementTitle, "中国科学技术大学2027年推免生接收办法");
  assert.equal(found.program.publishedAt, "2026-09-03");
  assert.equal(found.program.contentVerification, "verified_content");
  assert.equal(found.program.materialItems?.length, 6);
});

test("B22A-2: PDF-verified deadlines and honest exclusions across audited programs", () => {
  const fudanMath = loadCuratedProgramById("prog-041-2027-math");
  assert.equal(fudanMath?.program.applyEndDate, "2026-09-27");
  assert.equal(fudanMath?.program.applyEndTime, "12:00");
  assert.equal(fudanMath?.program.contentVerification, "verified_content");

  const zjuMath = loadCuratedProgramById("prog-062-2027-math");
  assert.equal(zjuMath?.program.applyEndDate, null);
  assert.equal(zjuMath?.program.publishedAt, "2026-09-10");
  assert.ok(zjuMath?.program.englishRequirement.includes("CET-6≥460"));
  assert.equal(computeProgramStatus(zjuMath!.program, "2026-12-30").key, "reference");

  const ciram = loadCuratedProgramById("prog-041-2027-ciram");
  assert.equal(ciram?.program.applyStartDate, "2026-09-21");
  assert.equal(ciram?.program.applyStartTime, "18:00");
  assert.equal(ciram?.program.applyEndDate, "2026-09-23");
  assert.equal(ciram?.program.applyEndTime, "09:00");

  const celiang = loadCuratedProgramById("prog-042-2027-celiang");
  assert.equal(celiang?.program.applyEndDate, "2026-08-20");
  assert.equal(celiang?.program.applyEndTime, "12:00");

  // 扫描版 PDF 与验证码保护附件保持 link_readable，不捏造正文
  for (const id of ["prog-051-2027-se", "prog-051-2027-ise", "prog-091-2027-dqxy"]) {
    const item = loadCuratedProgramById(id);
    assert.equal(item?.program.contentVerification, "link_readable", `${id} must stay link_readable`);
    assert.equal(item?.program.materialItems?.length ?? 0, 0, `${id} must not fabricate material items`);
  }

  const { programs } = loadCuratedPrograms();
  const stats = computeCatalogIntegrityStats(programs);
  assert.equal(stats.total, 102);
  assert.equal(stats.verifiedContent, 99);
  assert.equal(stats.pendingLink, 0);
  assert.equal(stats.readableContent - stats.verifiedContent, 3);
});
