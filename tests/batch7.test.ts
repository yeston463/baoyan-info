import assert from "node:assert/strict";
import test from "node:test";
import { generateIcsCalendar } from "../lib/ics-export";
import type { FollowedCollegeItem } from "../lib/validation";
import { buildCalendarEvents, detectInterviewConflicts } from "../lib/workbench";

function makeItem(patch: Partial<FollowedCollegeItem> = {}): FollowedCollegeItem {
  return {
    id: "app-1",
    institutionId: "062",
    schoolName: "浙江大学",
    moe211: true,
    moe985: true,
    campusName: "校本部",
    unitName: "计算机科学与技术学院",
    unitType: "college",
    isTuimianColumn: false,
    url: "https://www.cs.zju.edu.cn/",
    note: "",
    appStatus: "准备材料",
    lastCheckedDate: null,
    savedAt: "2026-12-29T00:00:00.000Z",
    ...patch,
  };
}

test("B7-1: Cross-year 2026-12-29 -> 12-31 deadline + 2027-01-02 interview appear in 7-day & ICS", () => {
  const today = "2026-12-29";
  const items = [
    makeItem({
      personalDeadline: "2026-12-31",
      interviewDate: "2027-01-02",
    }),
  ];
  const evs = buildCalendarEvents(items, today, { hideEnded: true });
  const next7 = evs.filter((e) => e.daysLeft !== null && e.daysLeft >= 0 && e.daysLeft <= 7);
  assert.equal(next7.length, 2);

  const { content, eventCount } = generateIcsCalendar(items, today, {
    hideEnded: true,
    reminderDaysBefore: [1, 3],
    now: new Date("2026-12-29T00:00:00Z"),
  });
  assert.equal(eventCount, 2);
  // Unknown time stays VALUE=DATE (no fabricated 00:00 or 23:59 inside VEVENT)
  assert.ok(content.includes("DTSTART;VALUE=DATE:20261231"));
  assert.ok(content.includes("DTEND;VALUE=DATE:20270101"));
  assert.ok(content.includes("DTSTART;VALUE=DATE:20270102"));
  const vevents = content.split("BEGIN:VEVENT").slice(1).join("\n");
  assert.ok(!vevents.includes("20261231T235900"));
  assert.ok(!vevents.includes("20261231T000000"));
  assert.ok(!vevents.includes("20270102T000000"));
});

test("B7-2: Timed 17:00 deadline exports exact Asia/Shanghai instant without fabricating 23:59", () => {
  const items = [
    makeItem({
      id: "timed-dl",
      personalDeadline: "2026-12-31",
      personalDeadlineTime: "17:00",
    }),
  ];
  const { content } = generateIcsCalendar(items, "2026-12-29");
  assert.ok(content.includes("DTSTART;TZID=Asia/Shanghai:20261231T170000"));
  assert.ok(content.includes("DTEND;TZID=Asia/Shanghai:20261231T170000"));
});

test("B7-3: Adjacent interview slots do NOT conflict; overlapping = exact; unknown time = possible", () => {
  // Adjacent: 09:00-10:00 and 10:00-11:00 -> NO conflict!
  const adj = detectInterviewConflicts([
    makeItem({ id: "a", interviewDate: "2027-01-05", interviewTime: "09:00-10:00" }),
    makeItem({ id: "b", unitName: "软件学院", interviewDate: "2027-01-05", interviewTime: "10:00-11:00" }),
  ]);
  assert.equal(adj.size, 0);

  // Overlapping: 09:00-11:00 and 10:00-12:00 -> exact
  const ov = detectInterviewConflicts([
    makeItem({ id: "a", interviewDate: "2027-01-05", interviewTime: "09:00-11:00" }),
    makeItem({ id: "b", unitName: "软件学院", interviewDate: "2027-01-05", interviewTime: "10:00-12:00" }),
  ]);
  assert.equal(ov.get("a")?.level, "exact");
  assert.equal(ov.get("b")?.level, "exact");

  // Same-day unknown time -> possible (NOT exact)
  const poss = detectInterviewConflicts([
    makeItem({ id: "a", interviewDate: "2027-01-05", interviewTime: "09:00-11:00" }),
    makeItem({ id: "b", unitName: "软件学院", interviewDate: "2027-01-05" }),
  ]);
  assert.equal(poss.get("a")?.level, "possible");
  assert.equal(poss.get("b")?.level, "possible");
});
