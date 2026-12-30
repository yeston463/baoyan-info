import assert from "node:assert/strict";
import test from "node:test";
import { loadCuratedProgramById, loadCuratedPrograms } from "../lib/curated-programs";
import {
  computeProgramStatus,
  filterPrograms,
  sortPrograms,
  type ProgramFilterable,
} from "../lib/program-status";

test("B17-1: computeProgramStatus accurately derives all 7 honest statuses", () => {
  const today = "2026-12-29";
  assert.equal(
    computeProgramStatus(
      { applyStartDate: "2027-06-01", applyEndDate: "2027-06-20", applyWindowText: "x" },
      today,
    ).key,
    "upcoming",
  );
  assert.equal(
    computeProgramStatus(
      { applyStartDate: "2026-12-01", applyEndDate: "2027-01-15", applyWindowText: "x" },
      today,
    ).key,
    "open",
  );
  assert.equal(
    computeProgramStatus(
      { applyStartDate: "2026-12-01", applyEndDate: "2027-01-01", applyWindowText: "x" },
      today,
    ).key,
    "closing_soon",
  );
  assert.equal(
    computeProgramStatus(
      { applyStartDate: "2026-07-01", applyEndDate: "2026-07-28", applyWindowText: "x" },
      today,
    ).key,
    "closed",
  );
  assert.equal(
    computeProgramStatus(
      { applyStartDate: null, applyEndDate: null, applyWindowText: "多数院系集中于 7–9 月" },
      today,
    ).key,
    "reference",
  );
  assert.equal(
    computeProgramStatus(
      { applyStartDate: null, applyEndDate: null, applyWindowText: "未明确" },
      today,
    ).key,
    "unknown_time",
  );
  assert.equal(
    computeProgramStatus(
      {
        applyStartDate: "2026-12-01",
        applyEndDate: "2027-01-15",
        applyWindowText: "x",
        sourceStatus: "needs_verify",
      },
      today,
    ).key,
    "needs_verify",
  );
});

test("B17-2: filterPrograms and sortPrograms handle multi-facet filters and null dates", () => {
  const today = "2026-12-29";
  const sample: ProgramFilterable[] = [
    {
      id: "a",
      institutionId: "062",
      schoolName: "浙江大学",
      collegeName: "计算机学院",
      level: "college",
      title: "夏令营",
      programType: "夏令营",
      tags: ["985", "双一流"],
      majors: ["计算机"],
      admissionYear: "2028",
      province: "浙江",
      englishRequirement: "CET-6",
      sourceNote: "",
      applyEndDate: null,
      applyWindowText: "预计6月",
      publishedAt: "2026-05-10",
    },
    {
      id: "b",
      institutionId: "003",
      schoolName: "清华大学",
      collegeName: "校本部",
      level: "school",
      title: "接收推免",
      programType: "预推免/推免",
      tags: ["985"],
      majors: ["全校"],
      admissionYear: "2027",
      province: "北京",
      englishRequirement: "外语证明",
      sourceNote: "",
      applyEndDate: "2026-07-28",
      applyWindowText: "7月",
      publishedAt: "2026-07-01",
    },
    {
      id: "c",
      institutionId: "113",
      schoolName: "中国科学院大学",
      collegeName: "各院所",
      level: "school",
      title: "直博推免",
      programType: "直博",
      tags: ["科研院所"],
      majors: ["人工智能"],
      admissionYear: "2027",
      province: "北京",
      englishRequirement: "CET-6",
      sourceNote: "",
      applyEndDate: null,
      applyWindowText: "各所自定",
      publishedAt: null,
    },
  ];

  assert.deepEqual(
    filterPrograms(sample, { province: "北京", tier: "科研院所" }, today).map((x) => x.id),
    ["c"],
  );
  assert.deepEqual(
    filterPrograms(sample, { level: "college", admissionYear: "2028" }, today).map((x) => x.id),
    ["a"],
  );
  assert.deepEqual(
    filterPrograms(sample, { status: "closed" }, today).map((x) => x.id),
    ["b"],
  );
  assert.deepEqual(
    sortPrograms(sample, "published_desc", today).map((x) => x.id),
    ["b", "a", "c"],
  );
  assert.deepEqual(
    sortPrograms(sample, "school_id", today).map((x) => x.id),
    ["b", "a", "c"],
  );
});

test("B17-3: real curated catalog hydrates province/city, serves detail lookup, and never fabricates open status", () => {
  const { programs } = loadCuratedPrograms();
  assert.ok(programs.length >= 30);
  const byId = new Map(programs.map((p) => [p.id, p]));
  let collegeCount = 0;
  const seenAnnouncement = new Set<string>();

  const schoolIdsWithSchoolLevel = new Set(
    programs.filter((p) => p.level === "school").map((p) => p.institutionId),
  );

  for (const p of programs) {
    assert.ok((p.province ?? "").length > 0, `missing hydrated province on ${p.id}`);
    const st = computeProgramStatus(p, "2026-12-29");
    assert.notEqual(st.key, "open", `pilot 2027 program ${p.id} must not be marked open`);
    assert.notEqual(st.key, "closing_soon", `pilot 2027 program ${p.id} must not be marked closing_soon`);
    if (p.announcementUrl) {
      assert.equal(seenAnnouncement.has(p.announcementUrl), false, `duplicate announcementUrl ${p.announcementUrl}`);
      seenAnnouncement.add(p.announcementUrl);
    }
    if (p.level === "college") {
      collegeCount += 1;
      if (schoolIdsWithSchoolLevel.has(p.institutionId)) {
        assert.ok(p.schoolReferenceId, `college program ${p.id} must link to schoolReferenceId`);
      }
      if (p.schoolReferenceId) {
        assert.equal(byId.get(p.schoolReferenceId)?.level, "school", `invalid schoolReferenceId on ${p.id}`);
      }
    }
  }
  assert.ok(collegeCount >= 18, `expected >=18 college-level programs, got ${collegeCount}`);
  const thu = loadCuratedProgramById("prog-003-2027-tm");
  assert.equal(thu?.program.schoolName, "清华大学");
  assert.ok((thu?.siblings.length ?? 0) >= 2, "THU school program should link sibling CS/EE programs");
  assert.equal(loadCuratedProgramById("non-existent-id"), null);
});
