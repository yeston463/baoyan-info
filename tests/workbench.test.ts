import assert from "node:assert/strict";
import test from "node:test";
import { escapeCsvCell, generateApplicationsCsv } from "../lib/csv-export";
import { generateIcsCalendar } from "../lib/ics-export";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";
import {
  buildCalendarEvents,
  detectInterviewConflicts,
  getEffectiveMaterials,
  getKanbanStage,
  parseTimeRangeMinutes,
} from "../lib/workbench";

function makeItem(patch: Partial<FollowedCollegeItem> = {}): FollowedCollegeItem {
  return {
    id: "unit-001",
    institutionId: "001",
    schoolName: "北京大学",
    moe211: true,
    moe985: true,
    campusName: "校本部",
    unitName: "信息科学技术学院",
    unitType: "college",
    isTuimianColumn: false,
    url: "https://eecs.pku.edu.cn/",
    note: "",
    tierTag: "冲刺",
    appStatus: "准备材料",
    lastCheckedDate: null,
    savedAt: "2026-06-01T00:00:00.000Z",
    ...patch,
  };
}

test("W01: Kanban 5-stage aggregation preserves all 10 original statuses", () => {
  assert.equal(getKanbanStage(""), "intent");
  assert.equal(getKanbanStage("待关注"), "intent");
  assert.equal(getKanbanStage("准备材料"), "preparing");
  assert.equal(getKanbanStage("已投递"), "submitted");
  assert.equal(getKanbanStage("候补"), "submitted");
  assert.equal(getKanbanStage("入营"), "assessment");
  assert.equal(getKanbanStage("待面试"), "assessment");
  assert.equal(getKanbanStage("优营"), "closed");
  assert.equal(getKanbanStage("拟录取"), "closed");
  assert.equal(getKanbanStage("未通过"), "closed");
  assert.equal(getKanbanStage("已放弃"), "closed");
});

test("W02: Custom and skipped materials compute exact completion ratio", () => {
  const item = makeItem({
    materials: { transcript: true, english: true },
    skippedMaterials: ["stampSeal"],
    customMaterials: [
      { id: "c1", label: "个人简历", done: true },
      { id: "c2", label: "研究计划", done: false },
    ],
  });
  const m = getEffectiveMaterials(item);
  // 6 default - 1 skipped + 2 custom = 7 total; 2 default done + 1 custom done = 3 done
  assert.equal(m.total, 7);
  assert.equal(m.done, 3);
  assert.ok(m.missingLabels.includes("研究计划"));
  assert.ok(!m.missingLabels.includes("政审/盖章"));
});

test("W03: Interview conflicts distinguish disjoint, possible (unknown time), and exact overlap", () => {
  assert.deepEqual(parseTimeRangeMinutes("09:00-11:30"), { startMin: 540, endMin: 690 });
  assert.deepEqual(parseTimeRangeMinutes("14:00"), { startMin: 840, endMin: 900 });

  const a = makeItem({ id: "a", interviewDate: "2027-07-05", interviewTime: "09:00-11:00" });
  const b = makeItem({ id: "b", schoolName: "清华大学", interviewDate: "2027-07-05", interviewTime: "10:30-12:00" });
  const c = makeItem({ id: "c", schoolName: "复旦大学", interviewDate: "2027-07-05", interviewTime: "14:00-16:00" });
  const d = makeItem({ id: "d", schoolName: "上海交大", interviewDate: "2027-07-05" });

  const overlapMap = detectInterviewConflicts([a, b]);
  assert.equal(overlapMap.get("a")?.exactTimeOverlap, true);
  assert.equal(overlapMap.get("a")?.level, "exact");
  assert.equal(overlapMap.get("b")?.exactTimeOverlap, true);

  // Known disjoint slots do not trigger false conflict alerts
  const disjointMap = detectInterviewConflicts([a, c]);
  assert.equal(disjointMap.size, 0);

  // Same-day unknown time triggers "possible" conflict
  const possibleMap = detectInterviewConflicts([a, d]);
  assert.equal(possibleMap.get("a")?.level, "possible");
  assert.equal(possibleMap.get("a")?.peers.length, 1);
});

test("W04: ICS export handles Asia/Shanghai timed events, all-day exclusive DTEND, stable UID, and VALARM", () => {
  const items = [
    makeItem({
      id: "pku-cs",
      batchLabel: "夏令营",
      personalDeadline: "2027-06-30",
      interviewDate: "2027-07-08",
      interviewTime: "09:30-11:00",
      note: "带纸质材料; 提前半小时, 注意",
    }),
  ];
  const { content, eventCount } = generateIcsCalendar(items, "2027-06-20", {
    reminderDaysBefore: [1, 3],
    now: new Date("2027-06-20T01:00:00Z"),
  });
  assert.equal(eventCount, 2);
  assert.ok(content.includes("TZID:Asia/Shanghai"));
  // All-day event crosses month boundary 2027-06-30 -> 2027-07-01
  assert.ok(content.includes("DTSTART;VALUE=DATE:20270630"));
  assert.ok(content.includes("DTEND;VALUE=DATE:20270701"));
  // Timed interview event
  assert.ok(content.includes("DTSTART;TZID=Asia/Shanghai:20270708T093000"));
  assert.ok(content.includes("DTEND;TZID=Asia/Shanghai:20270708T110000"));
  assert.ok(content.includes("UID:baoyan-pku-cs-deadline@baoyan-info.vercel.app"));
  assert.ok(content.includes("TRIGGER:-P1D"));
  assert.ok(content.includes("TRIGGER:-P3D"));
  assert.ok(content.includes("带纸质材料\\; 提前半小时\\, 注意"));
  assert.ok(content.includes("\r\n"));
});

test("W05: CSV export includes UTF-8 BOM, RFC 4180 quoting, and formula-injection neutralization", () => {
  assert.equal(escapeCsvCell("=HYPERLINK(\"http://evil\")"), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell("+123"), "'+123");
  assert.equal(escapeCsvCell("  @SUM(A1)"), "'  @SUM(A1)");
  assert.equal(escapeCsvCell("正常备注,含逗号"), `"正常备注,含逗号"`);

  const csv = generateApplicationsCsv([
    makeItem({ note: "=cmd|' /C calc'!A0", personalDeadline: "2027-06-15" }),
  ]);
  assert.ok(csv.startsWith("\uFEFF院校编号,"));
  assert.ok(csv.includes("'=cmd|' /C calc'!A0"));
});

test("W06: Legacy saved items remain 100% compatible with sanitizer and calendar builder", () => {
  const legacyRaw = [
    {
      id: "legacy-1",
      institutionId: "003",
      schoolName: "清华大学",
      moe985: true,
      campusName: "校本部",
      unitName: "计算机科学与技术系",
      unitType: "department",
      isTuimianColumn: false,
      url: "https://www.cs.tsinghua.edu.cn/",
      note: "老版本数据",
      lastCheckedDate: "2026-12-28",
      savedAt: "2026-12-28T00:00:00.000Z",
    },
    {
      id: "bad-xss",
      institutionId: "003",
      schoolName: "坏数据",
      unitName: "坏单位",
      url: "javascript:alert(1)",
    },
  ];
  const cleaned = sanitizeFollowedList(legacyRaw);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, "legacy-1");
  const events = buildCalendarEvents(cleaned as unknown as FollowedCollegeItem[], "2026-12-29");
  assert.equal(events.length, 0);
});
