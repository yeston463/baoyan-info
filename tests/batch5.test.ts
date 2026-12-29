import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  matchAndRankDirectoryRows,
  normalizeSearchText,
  parseDirectoryQuery,
  type SearchableDirectoryRow,
  type SearchableSchool,
} from "../lib/directory-search";
import {
  classifyUpdateDates,
  isWithinBeijingLast7Days,
  parseOfficialDateKey,
  sortUpdates,
} from "../lib/updates-date";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";
import { computeWorkbenchCounts, getKanbanStage, isInProgressStatus } from "../lib/workbench";

function loadCompactDataset(): { schools: SearchableSchool[]; rows: SearchableDirectoryRow[] } {
  const dataDir = path.join(process.cwd(), "public", "data");
  const cov = JSON.parse(fs.readFileSync(path.join(dataDir, "coverage-index.json"), "utf8")) as {
    data: Array<{
      id: string;
      canonicalName: string;
      currentDisplayName?: string;
      aliases?: string[];
    }>;
  };
  const comp = JSON.parse(
    fs.readFileSync(path.join(dataDir, "directory-compact.json"), "utf8"),
  ) as {
    unitTypes: string[];
    schools: Array<[string, string, string[], number, string, string, number]>;
    rows: Array<[string, number, string, string, number, number, string | null, number]>;
  };

  const rows: SearchableDirectoryRow[] = comp.rows.map((r) => {
    const sc = comp.schools[r[1]];
    const flags = sc ? sc[3] : 0;
    return {
      unitId: r[0],
      institutionId: sc ? sc[0] : "",
      schoolName: sc ? sc[1] : "",
      aliases: sc ? sc[2] : [],
      moe211: (flags & 1) !== 0,
      moe985: (flags & 2) !== 0,
      doubleFirstClass: (flags & 4) !== 0,
      added2025: (flags & 8) !== 0,
      needsMultiCampusCheck: (flags & 16) !== 0,
      tuimianReceiverOnly: (flags & 32) !== 0,
      isSearchIndexOnly: sc ? sc[6] === 1 : false,
      province: sc ? sc[4] : "",
      city: sc ? sc[5] : "",
      campusName: r[2],
      unitName: r[3],
      unitType: comp.unitTypes[r[4]] ?? "college",
      isTuimianColumn: r[5] === 1,
      url: r[6],
      isRootOnly: r[7] === 1,
    };
  });

  return { schools: cov.data, rows };
}

test("B5-1: Contiguous, spaced, reversed, full-width, and acronym queries hit ZJU/THU/UCAS first", () => {
  const { schools, rows } = loadCompactDataset();

  for (const q of ["浙大计算机", "浙大 计算机", "计算机 浙大", "ZJU 计算机", "ｚｊｕ　计算机"]) {
    const parsed = parseDirectoryQuery(q, schools);
    const hits = matchAndRankDirectoryRows(rows, parsed);
    assert.ok(hits.length >= 1, `Expected hits for "${q}"`);
    assert.equal(hits[0].institutionId, "062", `First hit for "${q}" must be 062`);
    assert.equal(
      hits[0].unitName,
      "计算机科学与技术学院",
      `First hit unit for "${q}" must be 计算机科学与技术学院`,
    );
  }

  const thu = matchAndRankDirectoryRows(rows, parseDirectoryQuery("清华计算机", schools));
  assert.ok(thu.length >= 1);
  assert.equal(thu[0].institutionId, "003");
  assert.equal(thu[0].unitName, "计算机科学与技术系");

  const ict = matchAndRankDirectoryRows(rows, parseDirectoryQuery("国科大计算所", schools));
  assert.ok(ict.length >= 1);
  assert.equal(ict[0].institutionId, "113");
  assert.equal(ict[0].unitName, "计算技术研究所");

  // Ambiguous alias ("南大" -> 051 南京大学, 068 南昌大学)
  const amb = parseDirectoryQuery("南大计算机", schools);
  assert.ok(amb.ambiguousMatches.length >= 1);
  assert.equal(amb.ambiguousMatches[0].term, "南大");
  assert.ok(amb.ambiguousMatches[0].instIds.includes("051"));
  assert.ok(amb.ambiguousMatches[0].instIds.includes("068"));

  // Non-matching query returns empty
  const none = matchAndRankDirectoryRows(rows, parseDirectoryQuery("不存在的火星学院xyz", schools));
  assert.equal(none.length, 0);
  assert.equal(normalizeSearchText("　ＺＪＵ　 计算机 "), "zju 计算机");
});

test("B5-2: Official date parsing and natural-day Beijing window separate old vs today updates", () => {
  const todayKey = "2026-12-29";
  assert.equal(parseOfficialDateKey("2026/09/14"), "2026-09-14");
  assert.equal(parseOfficialDateKey("2026-10-19"), "2026-10-19");
  assert.equal(parseOfficialDateKey("2026年12月29日"), "2026-12-29");
  assert.equal(parseOfficialDateKey("09-14"), null);
  assert.equal(parseOfficialDateKey("2026-09"), null);
  assert.equal(parseOfficialDateKey("2026-02-30"), null);
  assert.equal(parseOfficialDateKey("09/10/2026"), null);

  // Old article (2026/09/14) discovered today (2026-12-29) MUST NOT count as publishedToday or published7d
  const oldFlag = classifyUpdateDates(
    { publishedAtRaw: "2026/09/14", firstSeenAt: "2026-12-29T05:22:40.000Z" },
    todayKey,
  );
  assert.equal(oldFlag.isCollectedToday, true);
  assert.equal(oldFlag.isPublishedToday, false);
  assert.equal(oldFlag.isPublished7d, false);
  assert.equal(oldFlag.isHistorical, true);

  // Cross-year Beijing midnight test: 2026-12-28T16:30:00Z == 2026-12-29 00:30 Beijing
  const midnightFlag = classifyUpdateDates(
    { publishedAtRaw: "2026-12-29", firstSeenAt: "2026-12-28T16:30:00.000Z" },
    todayKey,
  );
  assert.equal(midnightFlag.isPublishedToday, true);
  assert.equal(midnightFlag.isCollectedToday, true);

  // 7-day inclusive window: today (diff=0) and today-6 (diff=6) in; today-7 (diff=7) out
  assert.equal(isWithinBeijingLast7Days("2026-12-23", "2026-12-29"), true);
  assert.equal(isWithinBeijingLast7Days("2026-12-22", "2026-12-29"), false);

  // Sorting: official date DESC with slash/dash normalized, null last
  const sorted = sortUpdates(
    [
      { id: "a", publishedDateKey: null, firstSeenAt: "2026-12-29T08:00:00Z" },
      { id: "b", publishedDateKey: "2026-09-14", firstSeenAt: "2026-12-29T05:00:00Z" },
      { id: "c", publishedDateKey: "2026-10-19", firstSeenAt: "2026-12-29T05:00:00Z" },
    ],
    "official",
  );
  assert.deepEqual(
    sorted.map((x) => x.id),
    ["c", "b", "a"],
  );
});

test("B5-3: Intent status does not count as in-progress and legacy fields stay compatible", () => {
  const followedOnly: FollowedCollegeItem = {
    id: "zju-cs",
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
    appStatus: "待关注",
    lastCheckedDate: null,
    savedAt: "2026-12-29T00:00:00.000Z",
  };
  const unsetStatus: FollowedCollegeItem = {
    ...followedOnly,
    id: "legacy-unset",
    appStatus: "",
  };
  const activeApp: FollowedCollegeItem = {
    ...followedOnly,
    id: "active-1",
    appStatus: "准备材料",
  };

  assert.equal(getKanbanStage(""), "intent");
  assert.equal(isInProgressStatus("待关注"), false);
  assert.equal(isInProgressStatus(""), false);
  assert.equal(isInProgressStatus("准备材料"), true);

  const counts1 = computeWorkbenchCounts([followedOnly], "2026-12-29");
  assert.equal(counts1.total, 1);
  assert.equal(counts1.intent, 1);
  assert.equal(counts1.formal, 0);
  assert.equal(counts1.inProgress, 0);

  const counts3 = computeWorkbenchCounts([followedOnly, unsetStatus, activeApp], "2026-12-29");
  assert.equal(counts3.intent, 2);
  assert.equal(counts3.formal, 1);
  assert.equal(counts3.inProgress, 1);

  // Sanitizer preserves optional sourceKey, personalDeadlineTime, and relatedLinks
  const sanitized = sanitizeFollowedList([
    {
      ...followedOnly,
      sourceKey: "update:088:https://yjsc.gxu.edu.cn/info/1001.htm",
      personalDeadlineTime: "17:00",
      relatedLinks: [
        {
          title: "补充通知",
          url: "https://yjsc.gxu.edu.cn/info/1002.htm",
          addedAt: "2026-12-29T00:00:00.000Z",
        },
      ],
    },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].personalDeadlineTime, "17:00");
  assert.equal(sanitized[0].sourceKey, "update:088:https://yjsc.gxu.edu.cn/info/1001.htm");
  assert.equal((sanitized[0].relatedLinks as unknown[]).length, 1);
});
