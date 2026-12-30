import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildTodayTasks } from "../lib/tasks";
import { normalizeGluedAnnouncementTitle } from "../lib/updates-date";
import { queryUpdatesCollection, type UpdateRecordInput } from "../lib/updates-query";
import type { FollowedCollegeItem } from "../lib/validation";

const TODAY = "2026-12-30";

test("B22E-1: glued Tsinghua DDYYYY.MM titles restore exact dates, keep 2027年, and preserve rawTitle", () => {
  const n1 = normalizeGluedAnnouncementTitle(
    "182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
  );
  assert.equal(n1.extractedDateKey, "2026-09-18");
  assert.equal(n1.title, "2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求");

  const n2 = normalizeGluedAnnouncementTitle("102026.09 清华大学2027年推荐免试调剂信息");
  assert.equal(n2.extractedDateKey, "2026-09-10");
  assert.equal(n2.title, "清华大学2027年推荐免试调剂信息");

  const rows: UpdateRecordInput[] = [
    {
      id: "cf34",
      institutionId: "003",
      schoolName: "清华大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
      title: "102026.09 清华大学2027年推荐免试调剂信息",
      articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3258.htm",
      publishedAtRaw: null,
      firstSeenAt: "2026-12-29T05:22:40Z",
    },
    {
      id: "c9c4",
      institutionId: "003",
      schoolName: "清华大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
      title: "182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
      articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3264.htm",
      publishedAtRaw: null,
      firstSeenAt: "2026-12-29T05:22:40Z",
    },
  ];
  const res = queryUpdatesCollection(rows, { todayKey: TODAY, sort: "official" });
  assert.deepEqual(res.data.map((r) => r.publishedDateKey), ["2026-09-18", "2026-09-10"]);
  assert.equal(res.data[0].noticeYear, "2026");
  assert.equal(res.counts.unknownDate, 0);
  assert.equal(res.data[0].rawTitle?.startsWith("182026.09 "), true);
  assert.equal(res.data[0].title.includes("2027年"), true);
});

test("B22E-2: reference-only items produce zero tasks, zero expired alerts, and zero update reminders", () => {
  const refItem: FollowedCollegeItem = {
    id: "ref-003",
    institutionId: "003",
    schoolName: "清华大学",
    moe985: true,
    moe211: true,
    campusName: "校本部",
    unitName: "校本部",
    unitType: "tuimian_column",
    isTuimianColumn: true,
    isReferenceOnly: true,
    personalDeadline: "2026-12-25",
    appStatus: "待关注",
    url: "https://yz.tsinghua.edu.cn/",
    note: "",
    lastCheckedDate: null,
    savedAt: "2026-12-20T00:00:00Z",
  };
  const buckets = buildTodayTasks([refItem], TODAY, {
    followedUpdates: [
      {
        id: "u1",
        institutionId: "003",
        schoolName: "清华大学",
        title: "2027年接收推免通知",
        articleUrl: "https://yz.tsinghua.edu.cn/info/1011/3264.htm",
        publishedDateKey: "2026-09-18",
      },
    ],
  });
  assert.equal(buckets.expired.length, 0);
  assert.equal(buckets.today.length, 0);
  assert.equal(buckets.upcoming7.length, 0);
});

test("B22E-3: /updates resolves school names instead of raw IDs & /saved streamlines cards", () => {
  const updSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "UpdatesFeedClient.tsx"),
    "utf8",
  );
  assert.ok(updSrc.includes("updates-toggle-actions-row"));
  assert.ok(updSrc.includes("schoolNameMap[drillFilter.inst]"));

  const savedSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "SavedCollegesWorkspace.tsx"),
    "utf8",
  );
  assert.ok(savedSrc.includes("查看官方原文 ↗"));
  assert.ok(savedSrc.includes("saved-more-filters"));
  assert.ok(savedSrc.includes("saved-card-more-wrap"));
  assert.equal(savedSrc.includes(">{item.url} ↗<"), false);
});
