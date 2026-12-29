import assert from "node:assert/strict";
import test from "node:test";
import {
  CONFIGURED_MONITOR_SCHOOL_COUNT,
  queryUpdatesCollection,
  type UpdateRecordInput,
} from "../lib/updates-query";

test("B12-1: server-side updates pagination & search handle 600 rows with zero 200-cap truncation", () => {
  const rows: UpdateRecordInput[] = [];
  for (let i = 0; i < 600; i += 1) {
    const isNeedle = i === 550;
    const isCamp = i % 3 === 0;
    const isYear2025 = i >= 300;
    rows.push({
      id: `u-${i}`,
      institutionId: isNeedle ? "062" : i % 2 === 0 ? "001" : "003",
      schoolName: isNeedle ? "浙江大学" : i % 2 === 0 ? "北京大学" : "清华大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://example.edu.cn/list",
      title: isNeedle
        ? "罕见量子计算专项夏令营通知"
        : isCamp
          ? `2026年优秀大学生夏令营公告 #${i}`
          : `2026年接收推荐免试研究生通知 #${i}`,
      articleUrl: `https://example.edu.cn/a/${i}`,
      publishedAtRaw: isYear2025 ? "2025-05-10" : "2026-09-10",
      firstSeenAt: "2026-12-29T05:00:00Z",
    });
  }

  // 第 1 页默认 30 条，totalInDb 必须为 600
  const page1 = queryUpdatesCollection(rows, { todayKey: "2026-12-29", page: 1, limit: 30 });
  assert.equal(page1.totalInDb, 600);
  assert.equal(page1.total, 600);
  assert.equal(page1.data.length, 30);
  assert.equal(page1.totalPages, 20);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.configuredTargetCount, CONFIGURED_MONITOR_SCHOOL_COUNT);
  assert.equal(page1.configuredTargetCount, 100);
  assert.deepEqual(page1.availableYears, ["2026", "2025"]);

  // 搜索第 550 条（远超旧版 200 条前端上限）必须精准命中
  const hit = queryUpdatesCollection(rows, {
    todayKey: "2026-12-29",
    q: "量子计算",
    page: 1,
    limit: 30,
  });
  assert.equal(hit.totalInDb, 600);
  assert.equal(hit.total, 1);
  assert.equal(hit.data[0].id, "u-550");

  // 组合筛选：institutionIds + type=camp + year=2025
  const combo = queryUpdatesCollection(rows, {
    todayKey: "2026-12-29",
    institutionIds: ["062"],
    type: "camp",
    year: "2025",
    page: 1,
    limit: 30,
  });
  assert.equal(combo.total, 1);
  assert.equal(combo.data[0].institutionId, "062");
  assert.equal(combo.hasMore, false);

  // 第 20 页返回最后 30 条，hasMore=false
  const page20 = queryUpdatesCollection(rows, { todayKey: "2026-12-29", page: 20, limit: 30 });
  assert.equal(page20.data.length, 30);
  assert.equal(page20.hasMore, false);
});
