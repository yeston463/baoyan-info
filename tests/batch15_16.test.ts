import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildProgramSourceKey,
  matchApplicationBySource,
} from "../lib/application-match";
import {
  attributeUpdateToCollege,
  type CollegeLookupMap,
} from "../lib/college-attribution";
import { buildStaticCoverageSummary } from "../lib/coverage-summary";
import { queryUpdatesCollection, type UpdateRecordInput } from "../lib/updates-query";
import type { FollowedCollegeItem } from "../lib/validation";

test("B15-1: structured program dedup never collides on shared school officialUrl", () => {
  const sharedUrl = "https://yjsy.zju.edu.cn/zs";
  const schoolFollow: FollowedCollegeItem = {
    id: "zju-school",
    institutionId: "062",
    schoolName: "浙江大学",
    moe985: true,
    campusName: "校本部",
    unitName: "研究生院",
    unitType: "graduate_school",
    isTuimianColumn: false,
    url: sharedUrl,
    note: "",
    lastCheckedDate: null,
    savedAt: "2026-12-29T00:00:00.000Z",
  };
  const progCs: FollowedCollegeItem = {
    ...schoolFollow,
    id: "prog-zju-cs",
    unitName: "计算机学院",
    unitType: "college",
    sourceKey: buildProgramSourceKey("zju-cs-2027-camp"),
    url: sharedUrl,
  };
  const progSe: FollowedCollegeItem = {
    ...schoolFollow,
    id: "prog-zju-se",
    unitName: "软件学院",
    unitType: "college",
    sourceKey: buildProgramSourceKey("zju-se-2027-ytm"),
    url: sharedUrl,
  };
  const items = [schoolFollow, progCs, progSe];

  // 新项目（同校同官网URL、不同 sourceKey）必须识别为未加入，绝不错误去重
  assert.equal(
    matchApplicationBySource(items, {
      entryId: "prog-zju-ai",
      institutionId: "062",
      url: sharedUrl,
      sourceKey: buildProgramSourceKey("zju-ai-2027-phd"),
    }),
    undefined,
  );

  // 同一个项目必须幂等命中自身，绝不误命中校级关注或其他项目
  assert.equal(
    matchApplicationBySource(items, {
      entryId: "prog-zju-se",
      institutionId: "062",
      url: sharedUrl,
      sourceKey: buildProgramSourceKey("zju-se-2027-ytm"),
    })?.id,
    "prog-zju-se",
  );

  // 历史无 sourceKey 记录仍兼容按 (institutionId, url) 匹配非 program 条目
  assert.equal(
    matchApplicationBySource(items, {
      institutionId: "062",
      url: `${sharedUrl}/`,
    })?.id,
    "zju-school",
  );
});

test("B15-2: all 106 official channels have full HTTP sourceUrl and traceability metadata", () => {
  const { summary } = buildStaticCoverageSummary();
  assert.equal(summary.totalChannels >= 106, true);

  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public", "data", "official-channels.json"), "utf8"),
  ) as {
    data: Record<
      string,
      Array<{
        id: string;
        channelKind: string;
        sourceUrl?: string;
        verifiedAt?: string;
        verificationMethod?: string;
        availability?: string;
        wechatId?: string | null;
      }>
    >;
  };

  let withWechatId = 0;
  for (const [iid, list] of Object.entries(raw.data)) {
    for (const ch of list) {
      assert.match(ch.sourceUrl ?? "", /^https?:\/\/.+\.(edu|ac|com)\.cn/, `missing sourceUrl on ${iid}/${ch.id}`);
      assert.match(ch.verifiedAt ?? "", /^\d{4}-\d{2}-\d{2}$/, `missing verifiedAt on ${iid}/${ch.id}`);
      assert.ok((ch.verificationMethod ?? "").length > 0, `missing verificationMethod on ${iid}/${ch.id}`);
      assert.ok(
        ["ok", "restricted", "invalid", "pending_recheck"].includes(ch.availability ?? ""),
        `invalid availability on ${iid}/${ch.id}: ${ch.availability}`,
      );
      if (ch.channelKind === "wechat_mp" && ch.wechatId) withWechatId += 1;
    }
  }
  assert.ok(withWechatId >= 20, `expected >=20 confirmed wechatId, got ${withWechatId}`);
});

test("B16-1: college attribution via url_host/title_exact & precise followTargets filtering", () => {
  const lookup: CollegeLookupMap = {
    "062": {
      h: { "cs.zju.edu.cn": ["u-cs", "计算机科学与技术学院"] },
      n: [
        ["u-cs", "计算机科学与技术学院"],
        ["u-med", "基础医学院"],
      ],
    },
  };

  const rows: UpdateRecordInput[] = [
    {
      id: "1",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://cs.zju.edu.cn/zs/",
      title: "2027年暑期学术夏令营通知",
      articleUrl: "https://cs.zju.edu.cn/2026/0601/page.htm",
      publishedAtRaw: "2026-06-01",
      firstSeenAt: "2026-12-29T00:00:00Z",
    },
    {
      id: "2",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yjsy.zju.edu.cn/zs",
      title: "浙江大学基础医学院2027年接收推免生细则",
      articleUrl: "https://yjsy.zju.edu.cn/info/2.htm",
      publishedAtRaw: "2026-09-02",
      firstSeenAt: "2026-12-29T00:00:00Z",
    },
    {
      id: "3",
      institutionId: "062",
      schoolName: "浙江大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yjsy.zju.edu.cn/zs",
      title: "浙江大学关于各学院2027年接收推免生工作的通知",
      articleUrl: "https://yjsy.zju.edu.cn/info/3.htm",
      publishedAtRaw: "2026-08-10",
      firstSeenAt: "2026-12-29T00:00:00Z",
    },
  ];

  assert.equal(attributeUpdateToCollege(rows[0], lookup).attributionMethod, "url_host");
  assert.equal(attributeUpdateToCollege(rows[1], lookup).attributionMethod, "title_exact");
  assert.equal(attributeUpdateToCollege(rows[2], lookup).attributionMethod, "school_default");

  // 关注计算机学院 + 含整校通知 -> 命中 1（计算机）和 3（校级），屏蔽 2（医学院）
  const withSchool = queryUpdatesCollection(rows, {
    todayKey: "2026-12-29",
    collegeLookup: lookup,
    followTargets: ["062:u:u-cs"],
    includeSchoolLevel: true,
  });
  assert.deepEqual(withSchool.data.map((d) => d.id).sort(), ["1", "3"]);
  assert.equal(withSchool.collegeAttributedCount, 2);

  // 关闭“含整校通知” -> 仅命中 1（计算机）
  const onlyCollege = queryUpdatesCollection(rows, {
    todayKey: "2026-12-29",
    collegeLookup: lookup,
    followTargets: ["062:n:计算机科学与技术学院"],
    includeSchoolLevel: false,
  });
  assert.deepEqual(onlyCollege.data.map((d) => d.id), ["1"]);

  // 关注整校 -> 命中全部 3 条
  const wholeSchool = queryUpdatesCollection(rows, {
    todayKey: "2026-12-29",
    collegeLookup: lookup,
    followTargets: ["062:*"],
    includeSchoolLevel: false,
  });
  assert.equal(wholeSchool.total, 3);
});
