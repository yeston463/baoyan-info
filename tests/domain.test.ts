import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMonthGrid,
  computeBatchOfficialStatus,
  computeFutureReminderSchedule,
  DEMO_NOW,
  formatDeadlineHint,
  formatDeadlineShort,
  getCalendarDateKeyForBatch,
  toBeijingDateKey,
} from "../lib/domain";
import { BASELINE_STATS, filterInstitutions, institutions } from "../lib/institutions";
import { filterNotices, getNotice } from "./fixtures/notices";

test("A01: MOE 112/39 baseline counts, unique ids, and 985 subset", () => {
  assert.equal(institutions.length, 112);
  assert.equal(BASELINE_STATS.total211, 112);
  assert.equal(BASELINE_STATS.total985, 39);
  assert.equal(BASELINE_STATS.only211, 73);
  const ids = new Set(institutions.map((i) => i.id));
  assert.equal(ids.size, 112);
  assert.equal(
    institutions.every((i) => i.moe211 && i.coverageStatus === "待核实" && i.verifiedSourceCount === 0),
    true,
  );
});

test("A02: Multi-campus institutions and rename aliases are searchable", () => {
  const geo = filterInstitutions({ keyword: "中国地质大学" });
  assert.equal(geo.length, 1);
  assert.equal(geo[0].campusNotes?.length, 2);

  const ncepu = filterInstitutions({ keyword: "华电 保定" });
  assert.equal(ncepu.length, 1);
  assert.equal(ncepu[0].id, "023");

  const navy = filterInstitutions({ keyword: "海军军医大学" });
  assert.equal(navy.length, 1);
  assert.equal(navy[0].id, "050");

  const nudt = filterInstitutions({ keyword: "国防科技大学" });
  assert.equal(nudt.length, 1);
  assert.equal(nudt[0].id, "083");
});

test("B01: Tier 211 includes 985, 仅211非985 excludes 985, and multi-keyword AND works", () => {
  const tier211 = filterNotices({ tier: "211" }, DEMO_NOW);
  assert.equal(tier211.some((n) => n.tier === "985"), true);
  assert.equal(tier211.some((n) => n.tier === "211"), true);
  assert.equal(tier211.some((n) => n.tier === "双一流"), false);

  const only211 = filterNotices({ tier: "仅211非985" }, DEMO_NOW);
  assert.equal(only211.every((n) => n.tier === "211"), true);

  const codeHit = filterNotices({ keyword: "081200 云岫" }, DEMO_NOW);
  assert.equal(codeHit.length, 1);
  assert.equal(codeHit[0].id, "yunxiu-cs-summer-2027");
});

test("B02: Announcement year and admission year are filtered independently", () => {
  const byAnnYear = filterNotices({ announcementYear: "2026", includeEnded: true }, DEMO_NOW);
  assert.equal(byAnnYear.length, 1);
  assert.equal(byAnnYear[0].id, "moshan-math-2026-for-2027");

  const byAdm2027 = filterNotices({ admissionYear: "2027", includeEnded: true }, DEMO_NOW);
  assert.equal(byAdm2027.length, 1);
  assert.equal(byAdm2027[0].id, "moshan-math-2026-for-2027");

  const byAdm2026 = filterNotices({ admissionYear: "2026", includeEnded: true }, DEMO_NOW);
  assert.equal(byAdm2026.length, 0);
});

test("C03: Datetime cutoff switches at exact minute in Beijing time", () => {
  const notice = getNotice("yunxiu-cs-summer-2027")!;
  const batch1 = notice.batches[0]; // 2027-06-08T17:00:00+08:00
  assert.equal(
    computeBatchOfficialStatus(batch1, new Date("2027-06-08T16:59:59+08:00")),
    "报名中",
  );
  assert.equal(
    computeBatchOfficialStatus(batch1, new Date("2027-06-08T17:00:00+08:00")),
    "已截止",
  );
});

test("C04: Date-only deadline stays valid on the day and closes next day 00:00 Beijing time", () => {
  const notice = getNotice("songting-data-summer-2027")!;
  const batch = notice.batches[0]; // 2027-06-10 date-only, startExplicit=false
  assert.equal(
    computeBatchOfficialStatus(batch, new Date("2027-06-10T23:59:59+08:00")),
    "开始时间未说明",
  );
  assert.equal(
    formatDeadlineShort(batch, new Date("2027-06-10T10:00:00+08:00")),
    "今日截止",
  );
  assert.equal(
    formatDeadlineHint(batch, new Date("2027-06-10T10:00:00+08:00")),
    "今日截止，时刻未注明",
  );
  assert.equal(
    computeBatchOfficialStatus(batch, new Date("2027-06-11T00:00:00+08:00")),
    "已截止",
  );
});

test("C04/S4: Rolling-only vs rolling_until calendar placement", () => {
  const rollingOnly = getNotice("xiyuan-cs-pre-2027")!.batches[0];
  assert.equal(computeBatchOfficialStatus(rollingOnly, DEMO_NOW), "招满即止");
  assert.equal(getCalendarDateKeyForBatch(rollingOnly), null);

  const rollingUntil = getNotice("nanshan-optics-summer-2027")!.batches[0];
  assert.equal(computeBatchOfficialStatus(rollingUntil, DEMO_NOW), "招满即止");
  assert.equal(getCalendarDateKeyForBatch(rollingUntil), "2027-06-20");
});

test("D01-D05: Reminder schedule skips past points, non-preparing progress, paused, and cancelled", () => {
  const yunxiu = getNotice("yunxiu-cs-summer-2027")!;
  const b1 = yunxiu.batches[0]; // 06-08 17:00
  const b2 = yunxiu.batches[1]; // postponed to 06-11 17:00
  const pref = { emailEnabled: false, daysBefore: [3, 1], timezone: "Asia/Shanghai" as const };

  // At 06-07 10:00, both 3d (06-05 09:00) and 1d (06-07 09:00) already passed for b1
  const b1Points = computeFutureReminderSchedule(b1, "准备中", true, pref, DEMO_NOW);
  assert.equal(b1Points.length, 0);

  // For postponed b2 (06-11 17:00), both 06-08 09:00 and 06-10 09:00 are in the future
  const b2Points = computeFutureReminderSchedule(b2, "准备中", true, pref, DEMO_NOW);
  assert.deepEqual(
    b2Points.map((p) => p.dateKey),
    ["2027-06-08", "2027-06-10"],
  );

  // Once marked 已提交, upcoming deadline reminders stop
  const submittedPoints = computeFutureReminderSchedule(b2, "已提交", true, pref, DEMO_NOW);
  assert.equal(submittedPoints.length, 0);

  // Paused review and cancelled batches never schedule reminders
  const paused = getNotice("qinghe-software-formal-2027")!.batches[0];
  const cancelled = getNotice("jiangnan-demo-cancelled-2027")!.batches[0];
  assert.equal(computeFutureReminderSchedule(paused, "准备中", true, pref, DEMO_NOW).length, 0);
  assert.equal(computeFutureReminderSchedule(cancelled, "准备中", true, pref, DEMO_NOW).length, 0);
});

test("Beijing date conversion and Monday-first month grid alignment", () => {
  // 2027-06-07T16:30:00Z == 2027-06-08 00:30 Beijing time
  assert.equal(toBeijingDateKey("2027-06-07T16:30:00Z"), "2027-06-08");
  const june2027 = buildMonthGrid(2027, 6);
  // 2027-06-01 is Tuesday -> index 1
  assert.equal(june2027[0].day, null);
  assert.equal(june2027[1].dateKey, "2027-06-01");
  assert.equal(june2027.length % 7, 0);
});
