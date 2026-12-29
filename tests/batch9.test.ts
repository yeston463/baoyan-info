import assert from "node:assert/strict";
import test from "node:test";
import { getDeadlineUrgency } from "../lib/workbench";

test("B9-1: getDeadlineUrgency uses Beijing natural days and never invents hours", () => {
  const today = "2026-12-29";
  const cases = [
    { item: { appStatus: "准备材料" as const, personalDeadline: "2026-12-27" }, tone: "expired", label: "已截止 2 天" },
    { item: { appStatus: "准备材料" as const, personalDeadline: "2026-12-29" }, tone: "today", label: "今日截止" },
    { item: { appStatus: "准备材料" as const, personalDeadline: "2026-12-30" }, tone: "soon", label: "明天截止" },
    { item: { appStatus: "准备材料" as const, personalDeadline: "2027-01-01" }, tone: "soon", label: "剩 3 天" },
    { item: { appStatus: "准备材料" as const, personalDeadline: "2027-01-04" }, tone: "week", label: "剩 6 天" },
    { item: { appStatus: "准备材料" as const, personalDeadline: "2027-01-20" }, tone: "normal", label: "剩 22 天" },
    { item: { appStatus: "准备材料" as const, personalDeadline: undefined }, tone: "unset", label: "未填截止日期" },
    { item: { appStatus: "已投递" as const, personalDeadline: "2026-12-29" }, tone: "submitted", label: "已提交" },
    { item: { appStatus: "拟录取" as const, personalDeadline: "2026-12-29" }, tone: "submitted", label: "拟录取" },
  ];

  for (const c of cases) {
    const res = getDeadlineUrgency(c.item, today);
    assert.equal(res.tone, c.tone, `tone mismatch for ${c.label}`);
    assert.equal(res.label, c.label, `label mismatch for ${c.label}`);
    assert.equal(res.label.includes("小时"), false, "must never invent hours");
  }
});
