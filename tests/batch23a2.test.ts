import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { detectUpdateAnomalies, queryAdminUpdates, type AdminUpdateRow } from "../lib/admin-updates";
import { queryUpdatesCollection, type UpdateRecordInput } from "../lib/updates-query";

function makePublicRow(overrides: Partial<UpdateRecordInput> = {}): UpdateRecordInput {
  return {
    id: "u-1",
    institutionId: "003",
    schoolName: "清华大学",
    moe211: true,
    moe985: true,
    doubleFirstClass: true,
    sourceUrl: "https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
    title: "清华大学2027年推荐免试调剂信息",
    articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3258.htm",
    publishedAtRaw: "2026-09-10",
    firstSeenAt: "2026-12-20T02:00:00Z",
    ...overrides,
  };
}

test("B23A2-1: hidden updates are completely excluded from public list, counts, years & schools", () => {
  const rows: UpdateRecordInput[] = [
    makePublicRow({ id: "vis-1", institutionId: "003", schoolName: "清华大学" }),
    makePublicRow({
      id: "hid-1",
      institutionId: "042",
      schoolName: "武汉大学",
      title: "关于选拔研究生院副主任的公告",
      articleUrl: "https://wuhan.edu.cn/hidden-1",
      publishedAtRaw: "2026-12-30",
      firstSeenAt: "2026-12-30T08:00:00Z",
      isHidden: true,
    }),
  ];

  const res = queryUpdatesCollection(rows, { todayKey: "2026-12-30", limit: 30 });
  assert.equal(res.totalInDb, 1);
  assert.equal(res.total, 1);
  assert.equal(res.counts.all, 1);
  assert.equal(res.counts.publishedToday, 0);
  assert.equal(res.monitoredSchoolsInDb, 1);
  assert.equal(res.data[0].id, "vis-1");
  assert.equal(res.latestSeenAt, "2026-12-20T02:00:00Z");
});

test("B23A2-2: date precedence (manual > structured > fallback) and explicit snake_case fields", () => {
  const rows: UpdateRecordInput[] = [
    makePublicRow({
      id: "thu-3264",
      rawTitle: "182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
      title: "182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
      articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3264.htm",
      publishedAtRaw: null,
      publishedDate: "2026-09-11",
      correctedPublishedDate: "2026-09-18",
      correctedTitle: "2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
      manualVerifiedAt: "2026-12-30T05:00:00Z",
      lastCheckedAt: "2026-12-30T06:00:00Z",
    }),
    makePublicRow({
      id: "thu-3258",
      rawTitle: "102026.09 清华大学2027年推荐免试调剂信息",
      title: "102026.09 清华大学2027年推荐免试调剂信息",
      articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3258.htm",
      publishedAtRaw: null,
      publishedDate: null,
    }),
    makePublicRow({
      id: "unk-attr",
      title: "未知归属测试通知",
      articleUrl: "https://yz.tsinghua.edu.cn/info/1011/9999.htm",
      publishedAtRaw: null,
      attributionLevel: "unknown",
    }),
  ];

  const res = queryUpdatesCollection(rows, { todayKey: "2026-12-30", limit: 30 });
  const r3264 = res.data.find((x) => x.id === "thu-3264")!;
  const r3258 = res.data.find((x) => x.id === "thu-3258")!;
  const rUnk = res.data.find((x) => x.id === "unk-attr")!;

  assert.equal(r3264.published_date, "2026-09-18");
  assert.equal(r3264.manual_verified_at, "2026-12-30T05:00:00Z");
  assert.equal(r3264.last_checked_at, "2026-12-30T06:00:00Z");
  assert.match(r3264.title, /2027年/);

  assert.equal(r3258.published_date, "2026-09-10");
  assert.equal(r3258.manual_verified_at, null);
  assert.equal(r3258.title, "清华大学2027年推荐免试调剂信息");

  // 归属未知不得自动变为校级
  assert.equal(rUnk.attributionLevel, "unknown");
  assert.equal(rUnk.attributionMethod, "unknown_explicit");

  // 学院精准关注不得接收 unknown 归属公告
  const precise = queryUpdatesCollection(rows, {
    todayKey: "2026-12-30",
    followTargets: ["003:u:cs"],
    includeSchoolLevel: true,
  });
  assert.equal(
    precise.data.some((x) => x.id === "unk-attr"),
    false,
  );
});

test("B23A2-3: admin updates cross-page search over >200 rows & anomaly detection", () => {
  const rows: AdminUpdateRow[] = Array.from({ length: 240 }, (_, i) => ({
    id: `adm-${i}`,
    institutionId: i === 235 ? "003" : "062",
    schoolName: i === 235 ? "清华大学" : "浙江大学",
    sourceUrl: "https://example.edu.cn/list",
    title:
      i === 235
        ? "182026.09 2027年推免直硕资格复审通知"
        : i === 10
          ? "·关于2027年夏令营报名的通知"
          : `第${i}条普通2027年推免通知`,
    rawTitle: i === 235 ? "182026.09 2027年推免直硕资格复审通知" : null,
    rawPublishedAtText: null,
    rawArticleUrl: null,
    articleUrl: `https://example.edu.cn/${i}`,
    correctedTitle: null,
    correctedPublishedDate: null,
    publishedAtRaw: i === 235 ? null : "2026-09-01",
    publishedDate: i === 235 ? null : "2026-09-01",
    attributionLevel: i === 235 ? "unknown" : "school",
    attributionUnitId: null,
    attributionUnitName: null,
    isHidden: i === 238,
    hiddenReason: i === 238 ? "无关公告" : null,
    hiddenAt: null,
    hiddenBy: null,
    manualVerifiedAt: null,
    manualVerifiedBy: null,
    linkedProgramId: null,
    rowVersion: 1,
    firstSeenAt: `2026-12-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    lastCheckedAt: null,
    updatedAt: null,
  }));

  assert.deepEqual(detectUpdateAnomalies(rows[235]), ["glued_date"]);
  assert.deepEqual(detectUpdateAnomalies(rows[10]), ["leading_bullet"]);

  const cross = queryAdminUpdates(rows, {
    q: "清华 复审",
    attribution: "unknown",
    anomaly: "glued_date",
    page: 1,
    limit: 25,
  });
  assert.equal(cross.total, 1);
  assert.equal(cross.data[0].id, "adm-235");
  assert.equal(cross.stats.total, 240);
  assert.equal(cross.stats.hidden, 1);

  const page2 = queryAdminUpdates(rows, { page: 2, limit: 25 });
  assert.equal(page2.data.length, 25);
  assert.equal(page2.totalPages, 10);

  // /saved 桌面搜索框宽度的 CSS 修复已生效
  const css = fs.readFileSync(path.join(process.cwd(), "app", "globals.css"), "utf8");
  assert.match(css, /\.saved-toolbar-v2 \.toolbar-search[\s\S]*width:\s*100%/);
});
