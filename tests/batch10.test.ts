import assert from "node:assert/strict";
import test from "node:test";
import { buildTodayTasks, computeProgressSummary } from "../lib/tasks";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";

const baseItem = (overrides: Partial<FollowedCollegeItem>): FollowedCollegeItem => ({
  id: "062-cs",
  institutionId: "062",
  schoolName: "浙江大学",
  moe985: true,
  campusName: "校本部",
  unitName: "计算机学院",
  unitType: "college",
  isTuimianColumn: false,
  url: "https://yjsy.zju.edu.cn/zs",
  note: "",
  lastCheckedDate: null,
  savedAt: "2026-12-29T00:00:00Z",
  ...overrides,
});

test("B10-1: buildTodayTasks groups expired/today/upcoming7, skips ended apps, honors dismiss without mutating items", () => {
  const today = "2026-12-29";
  const items: FollowedCollegeItem[] = [
    baseItem({ id: "a", appStatus: "准备材料", personalDeadline: "2026-12-27" }),
    baseItem({ id: "b", appStatus: "准备材料", personalDeadline: "2026-12-29" }),
    baseItem({ id: "c", appStatus: "准备材料", interviewDate: "2027-01-03" }),
    baseItem({ id: "d", appStatus: "拟录取", personalDeadline: "2026-12-29" }), // 已结束必须排除
    baseItem({ id: "e", appStatus: "未通过", personalDeadline: "2026-12-28" }), // 已结束必须排除
  ];

  const grouped = buildTodayTasks(items, today);
  assert.ok(grouped.expired.some((t) => t.itemId === "a"));
  assert.ok(grouped.today.some((t) => t.itemId === "b" && t.kind === "deadline"));
  assert.ok(grouped.upcoming7.some((t) => t.itemId === "c" && t.kind === "interview"));
  assert.equal(grouped.today.some((t) => t.itemId === "d"), false);
  assert.equal(grouped.expired.some((t) => t.itemId === "e"), false);

  const dismissKey = grouped.today.find((t) => t.itemId === "b" && t.kind === "deadline")!.key;
  const afterDismiss = buildTodayTasks(items, today, { dismissedKeys: [dismissKey] });
  assert.equal(afterDismiss.today.some((t) => t.key === dismissKey), false);
  // 忽略绝不修改原项目申请状态
  assert.equal(items[1].appStatus, "准备材料");
});

test("B10-2: computeProgressSummary shows explicit denominators and '暂无数据' when denominator is zero", () => {
  const emptySummary = computeProgressSummary([baseItem({ id: "intent-only", appStatus: "待关注" })]);
  assert.equal(emptySummary.formalCount, 0);
  assert.equal(emptySummary.submissionRate.text, "暂无数据");
  assert.equal(emptySummary.materialRate.text, "暂无数据");

  const activeSummary = computeProgressSummary([
    baseItem({
      id: "s1",
      appStatus: "已投递",
      tierTag: "冲刺",
      materials: { transcript: true, rankProof: true, english: true, recommendLetters: true, stampSeal: true, submitted: true },
    }),
    baseItem({
      id: "s2",
      appStatus: "准备材料",
      tierTag: "稳妥",
      materials: { transcript: true },
    }),
  ]);
  assert.equal(activeSummary.submissionRate.numerator, 1);
  assert.equal(activeSummary.submissionRate.denominator, 2);
  assert.equal(activeSummary.submissionRate.text, "1/2（50%）");
  assert.equal(activeSummary.materialRate.numerator, 7);
  assert.equal(activeSummary.materialRate.denominator, 12);
});

test("B10-3: sanitizeFollowedList preserves 4 independent year dimensions and legacy compatibility", () => {
  const sanitized = sanitizeFollowedList([
    baseItem({
      id: "y1",
      announcementYear: "2026",
      activityYear: "2026",
      admissionYear: "2027",
      graduationCohort: "2027届",
    }),
    baseItem({ id: "legacy" }),
  ]);
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].announcementYear, "2026");
  assert.equal(sanitized[0].activityYear, "2026");
  assert.equal(sanitized[0].admissionYear, "2027");
  assert.equal(sanitized[0].graduationCohort, "2027届");
  assert.equal(sanitized[1].admissionYear, undefined);
});
