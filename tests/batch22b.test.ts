import assert from "node:assert/strict";
import test from "node:test";
import { loadCuratedPrograms } from "../lib/curated-programs";
import {
  matchesParsedDirectoryQuery,
  parseDirectoryQuery,
  resolveAmbiguousMatches,
} from "../lib/directory-search";
import { filterPrograms } from "../lib/program-status";
import { loadSearchableSchools } from "../lib/school-search-server";
import { queryUpdatesCollection, type UpdateRecordInput } from "../lib/updates-query";

const TODAY = "2026-12-30";

test("B22B-1: /programs unified search matches short/full names, glued Chinese, reversed, acronyms, and full-width identically", () => {
  const schools = loadSearchableSchools();
  const { programs } = loadCuratedPrograms();
  assert.ok(schools.length >= 431);

  const idsFor = (q: string) =>
    filterPrograms(programs, { keyword: q }, TODAY, schools)
      .map((p) => p.id)
      .sort();

  // 中科大 === 中国科学技术大学 === USTC === full-width lowercase
  const ustcFull = idsFor("中国科学技术大学");
  assert.ok(ustcFull.length >= 1);
  assert.deepEqual(idsFor("中科大"), ustcFull);
  assert.deepEqual(idsFor("USTC"), ustcFull);
  assert.deepEqual(idsFor("ｕｓｔｃ"), ustcFull);

  // 哈工大 === 哈尔滨工业大学 === HIT
  const hitFull = idsFor("哈尔滨工业大学");
  assert.ok(hitFull.length >= 2, `expected >=2 HIT programs, got ${hitFull.length}`);
  assert.deepEqual(idsFor("哈工大"), hitFull);
  assert.deepEqual(idsFor("  hit  "), hitFull);

  // 清华计算机 === 清华 计算机 === 计算机 清华 === 计算机清华 === ＴＨＵ　计算机
  const thuCsSpaced = idsFor("清华 计算机");
  assert.ok(thuCsSpaced.length >= 1);
  assert.deepEqual(idsFor("清华计算机"), thuCsSpaced);
  assert.deepEqual(idsFor("计算机 清华"), thuCsSpaced);
  assert.deepEqual(idsFor("计算机清华"), thuCsSpaced);
  assert.deepEqual(idsFor("ＴＨＵ　计算机"), thuCsSpaced);
});

test("B22B-2: /updates server query uses shared alias engine and returns disambiguation candidates", () => {
  const schools = loadSearchableSchools();
  const rows: UpdateRecordInput[] = [
    {
      id: "u1",
      institutionId: "064",
      schoolName: "中国科学技术大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://yz.ustc.edu.cn/",
      title: "2027年推免生接收办法",
      articleUrl: "https://yz.ustc.edu.cn/article/2850",
      publishedAtRaw: "2026-09-03",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "u2",
      institutionId: "003",
      schoolName: "清华大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://www.cs.tsinghua.edu.cn/",
      title: "计算机科学与技术系2027年硕士推免生考核办法",
      articleUrl: "https://www.cs.tsinghua.edu.cn/info/1048/7259.htm",
      publishedAtRaw: "2026-08-27",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "u3",
      institutionId: "051",
      schoolName: "南京大学",
      moe211: true,
      moe985: true,
      doubleFirstClass: true,
      sourceUrl: "https://cs.nju.edu.cn/",
      title: "计算机学院2027年接收推免细则",
      articleUrl: "https://cs.nju.edu.cn/dd/ea/c1702a843242/page.htm",
      publishedAtRaw: "2026-09-08",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
    {
      id: "u4",
      institutionId: "068",
      schoolName: "南昌大学",
      moe211: true,
      moe985: false,
      doubleFirstClass: true,
      sourceUrl: "https://yjsy.ncu.edu.cn/",
      title: "2027年接收推免生公告",
      articleUrl: "https://yjsy.ncu.edu.cn/info/1001/1.htm",
      publishedAtRaw: "2026-09-10",
      firstSeenAt: "2026-12-30T00:00:00Z",
    },
  ];

  const ustc = queryUpdatesCollection(rows, { todayKey: TODAY, searchSchools: schools, q: "中科大" });
  assert.deepEqual(ustc.data.map((x) => x.id), ["u1"]);

  const thuCs = queryUpdatesCollection(rows, { todayKey: TODAY, searchSchools: schools, q: "清华计算机" });
  assert.deepEqual(thuCs.data.map((x) => x.id), ["u2"]);

  const amb = queryUpdatesCollection(rows, { todayKey: TODAY, searchSchools: schools, q: "南大" });
  assert.deepEqual(amb.data.map((x) => x.id).sort(), ["u3", "u4"]);
  assert.equal(amb.ambiguousMatches.length, 1);
  assert.deepEqual(
    amb.ambiguousMatches[0].candidates.map((c) => c.id),
    ["051", "068"],
  );
});

test("B22B-3: matchesParsedDirectoryQuery powers /saved filtering and TJU disambiguation", () => {
  const schools = loadSearchableSchools();
  const parsed = parseDirectoryQuery("ＴＪＵ　建筑", schools);
  const resolved = resolveAmbiguousMatches(parsed, schools);
  assert.equal(resolved.length, 1);
  assert.deepEqual(
    resolved[0].candidates.map((c) => c.id),
    ["025", "042"],
  );
  assert.equal(
    matchesParsedDirectoryQuery(parsed, { institutionId: "042", haystack: "同济大学 建筑与城市规划学院" }),
    true,
  );
  assert.equal(
    matchesParsedDirectoryQuery(parsed, { institutionId: "025", haystack: "天津大学 建筑学院" }),
    true,
  );
  assert.equal(
    matchesParsedDirectoryQuery(parsed, { institutionId: "003", haystack: "清华大学 建筑学院" }),
    false,
  );
});
