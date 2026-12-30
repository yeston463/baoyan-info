import assert from "node:assert/strict";
import test from "node:test";
import { loadCollegeLookup } from "../lib/college-attribution";
import {
  buildFollowTargetsSummary,
  buildScopedUpdatesHref,
  classifyFollowScope,
} from "../lib/follow-scope";
import { queryUpdatesCollection, type UpdateRecordInput } from "../lib/updates-query";
import { sanitizeFollowedList } from "../lib/validation";

const TODAY = "2026-12-30";

test("B22D-1: classifyFollowScope separates school, college, and CAS research institutes cleanly", () => {
  const schoolScope = classifyFollowScope({
    id: "prog-062-2027-tm",
    institutionId: "062",
    unitType: "tuimian_column",
    unitName: "校本部（各院系分流）",
  });
  assert.equal(schoolScope.kind, "school");
  assert.deepEqual(schoolScope.targetTokens, ["062:*"]);

  const collegeScope = classifyFollowScope({
    id: "prog-prog-062-2027-cs",
    institutionId: "062",
    unitType: "college",
    unitName: "计算机科学与技术学院",
    collegeUnitId: "zju-cs-001",
  });
  assert.equal(collegeScope.kind, "college");
  assert.ok(collegeScope.targetTokens.includes("062:u:zju-cs-001"));
  assert.ok(collegeScope.targetTokens.includes("062:n:计算机科学与技术学院"));
  assert.equal(collegeScope.targetTokens.includes("062:*"), false);

  // 科研院所（国科大 113 下研究所）必须独立关注，绝不放大成 113:*
  const casScope = classifyFollowScope({
    id: "prog-113-2027-rcees",
    institutionId: "113",
    unitType: "college",
    unitName: "生态环境研究中心",
    collegeUnitId: "a8b547376bc3cb06cf0d87005d06df51",
  });
  assert.equal(casScope.kind, "institute");
  assert.ok(casScope.targetTokens.includes("113:u:a8b547376bc3cb06cf0d87005d06df51"));
  assert.equal(casScope.targetTokens.includes("113:*"), false);

  const summary = buildFollowTargetsSummary([
    { id: "s1", institutionId: "001", unitType: "graduate_school", unitName: "研究生院" },
    { id: "c1", institutionId: "062", unitType: "college", unitName: "计算机科学与技术学院", collegeUnitId: "zju-cs-001" },
    { id: "i1", institutionId: "113", unitType: "institute", unitName: "生态环境研究中心", collegeUnitId: "a8b547376bc3cb06cf0d87005d06df51" },
  ]);
  assert.equal(summary.schoolWideCount, 1);
  assert.equal(summary.collegeCount, 1);
  assert.equal(summary.instituteCount, 1);
  assert.equal(summary.preciseCount, 2);

  const href = buildScopedUpdatesHref({
    id: "prog-prog-113-2027-rcees",
    institutionId: "113",
    unitType: "institute",
    unitName: "生态环境研究中心",
    collegeUnitId: "a8b547376bc3cb06cf0d87005d06df51",
  });
  assert.ok(href.includes("scope=followed"));
  assert.ok(href.includes("inst=113"));
  assert.ok(href.includes("kind=institute"));
  assert.ok(href.includes("unitId=a8b547376bc3cb06cf0d87005d06df51"));
});

test("B22D-2: unrelated colleges never leak into precise follow, and unattributable notices stay school-level", () => {
  const lookup = loadCollegeLookup();
  const rows: UpdateRecordInput[] = [
    {
      id: "r1",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "http://www.math.zju.edu.cn/",
      title: "2027年数学科学学院招收推免生综合考核实施细则",
      articleUrl: "http://www.math.zju.edu.cn/2026/0910/c38123a3201126/page.htm",
      publishedAtRaw: "2026-09-10",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "r2",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yjsy.zju.edu.cn/",
      title: "浙江大学2027年接收外校推荐免试研究生工作安排的通知",
      articleUrl: "https://yjsy.zju.edu.cn/2026/0805/c1/page.htm",
      publishedAtRaw: "2026-08-05",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "r3",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yjsy.zju.edu.cn/",
      title: "关于各学院开展推免复试工作的补充说明",
      articleUrl: "https://yjsy.zju.edu.cn/2026/0901/c2/page.htm",
      publishedAtRaw: "2026-09-01",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "r4",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "http://www.cs.zju.edu.cn/",
      title: "计算机科学与技术学院2027年接收推免通知",
      articleUrl: "http://www.cs.zju.edu.cn/2026/0905/page.htm",
      publishedAtRaw: "2026-09-05",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
  ];

  // 仅关注浙大数学学院且关闭校级通用公告：不应出现计算机学院(r4)或校级(r2/r3)
  const mathOnly = queryUpdatesCollection(rows, {
    todayKey: TODAY,
    collegeLookup: lookup,
    followTargets: ["062:n:数学科学学院"],
    includeSchoolLevel: false,
  });
  assert.deepEqual(mathOnly.data.map((x) => x.id), ["r1"]);

  // 开启校级通用公告：返回 r1（college）以及独立的 r2/r3（school），绝不包含 r4（计算机学院）
  const withSchool = queryUpdatesCollection(rows, {
    todayKey: TODAY,
    collegeLookup: lookup,
    followTargets: ["062:n:数学科学学院"],
    includeSchoolLevel: true,
  });
  assert.deepEqual(withSchool.data.map((x) => x.id).sort(), ["r1", "r2", "r3"]);
  assert.equal(withSchool.data.find((x) => x.id === "r3")?.attributionLevel, "school");
  assert.equal(withSchool.data.find((x) => x.id === "r3")?.attributionMethod, "school_default");

  // sanitizeFollowedList 完整保留 collegeUnitId 且向后兼容无该字段的历史记录
  const sanitized = sanitizeFollowedList([
    {
      id: "prog-rcees",
      institutionId: "113",
      schoolName: "中国科学院大学",
      unitName: "生态环境研究中心",
      collegeUnitId: "a8b547376bc3cb06cf0d87005d06df51",
      url: "https://rcees.cas.cn/",
    },
    {
      id: "legacy-1",
      institutionId: "001",
      schoolName: "北京大学",
      unitName: "信息科学技术学院",
      url: "https://eecs.pku.edu.cn/",
    },
  ]);
  assert.equal(sanitized[0].collegeUnitId, "a8b547376bc3cb06cf0d87005d06df51");
  assert.equal(sanitized[1].collegeUnitId, undefined);
});
