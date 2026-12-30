import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { CuratedProgram } from "../lib/curated-programs";
import {
  buildPublicProgramsSnapshot,
  compareProgramsShadow,
  resolvePublicProgramsSafe,
} from "../lib/programs-snapshot";
import {
  bumpCacheGeneration,
  cacheGetJson,
  cacheSetJson,
  getCacheGeneration,
} from "../lib/redis";

function makeProg(id: string, title = "测试项目", applyEndDate: string | null = null): CuratedProgram {
  return {
    id,
    institutionId: "003",
    schoolName: "清华大学",
    collegeName: "研究生院",
    level: "school",
    title,
    programType: "推免接收",
    tags: ["985", "双一流"],
    majors: ["全校"],
    admissionYear: "2027",
    activityYear: "2026",
    cohort: "2027届",
    applyWindowText: applyEndDate ? `截止 ${applyEndDate}` : "未明确",
    applyEndDate,
    englishRequirement: "未明确",
    rankingRequirement: "未明确",
    assessmentMode: "未明确",
    materials: [],
    officialUrl: "https://yz.tsinghua.edu.cn/",
    announcementUrl: `https://yz.tsinghua.edu.cn/info/${id}.htm`,
    announcementTitle: title,
    publishedAt: "2026-09-01",
    portalUrl: null,
    verifiedAt: "2026-12-30",
    sourceNote: "Batch 23E-5 test",
  };
}

test("B23E5-1: parity, DB addition (#103), published edit, and draft isolation under static/shadow/db", () => {
  const p1 = makeProg("prog-001", "项目A");
  const p2 = makeProg("prog-002", "项目B");
  const p103 = makeProg("prog-103", "新增正式项目103");
  const draft = makeProg("prog-draft-secret", "机密草稿");

  const snap = buildPublicProgramsSnapshot({
    rows: [
      { id: p1.id, status: "published", payload: p1 },
      { id: p2.id, status: "published", payload: p2 },
      { id: draft.id, status: "draft", payload: draft },
    ],
    batchId: "b23e5",
    snapshotVersion: "v1",
    generatedAt: "2026-12-30T12:00:00.000Z",
  });
  const rawSnap = JSON.stringify(snap);
  assert.equal(snap.count, 2);
  assert.equal(rawSnap.includes("prog-draft-secret"), false, "草稿绝不得写入公开快照");

  // 1) 完全一致
  const parity = compareProgramsShadow([p1, p2], [p1, p2]);
  assert.equal(parity.matched, true);

  // 2) 数据库新增 #103
  const added = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: true,
    dbPublished: [p1, p2, p103],
    rawSnapshotText: rawSnap,
  });
  assert.equal(added.source, "db");
  assert.equal(added.programs.length, 3);
  const shadowAdded = resolvePublicProgramsSafe({
    mode: "shadow",
    dbAvailable: true,
    dbPublished: [p1, p2, p103],
    rawSnapshotText: rawSnap,
  });
  assert.equal(shadowAdded.source, "snapshot");
  assert.equal(shadowAdded.programs.length, 2, "shadow 模式不得直接向学生返回 #103");
  assert.deepEqual(shadowAdded.shadowDiff?.onlyInDb, ["prog-103"]);

  // 3) 正式项目内容修改
  const p1Edited = makeProg("prog-001", "项目A（已延期）", "2026-10-15");
  const shadowEdit = compareProgramsShadow([p1, p2], [p1Edited, p2]);
  assert.equal(shadowEdit.matched, false);
  assert.equal(shadowEdit.fieldMismatches[0]?.id, "prog-001");
  assert.ok(shadowEdit.fieldMismatches[0]?.fields.includes("title"));
  assert.ok(shadowEdit.fieldMismatches[0]?.fields.includes("applyEndDate"));
});

test("B23E5-2: unpublish + DB outage, stale snapshot, corrupt snapshot, and DB reconnect", () => {
  const p1 = makeProg("prog-001", "保留项目");
  const p2 = makeProg("prog-002", "将下架项目");
  const freshSnap = buildPublicProgramsSnapshot({
    rows: [
      { id: p1.id, status: "published", payload: p1 },
      { id: p2.id, status: "published", payload: p2 },
    ],
    batchId: "b23e5",
    snapshotVersion: "v1",
    generatedAt: "2026-12-30T12:00:00.000Z",
  });
  const rawFresh = JSON.stringify(freshSnap);
  const nowMs = Date.parse("2026-12-30T13:00:00.000Z");

  // 下架 p2 后断库：即使回退快照也不得复活 p2
  const outageFallback = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: false,
    knownUnpublishedIds: ["prog-002"],
    rawSnapshotText: rawFresh,
    maxSnapshotAgeMs: 24 * 3600 * 1000,
    nowMs,
  });
  assert.equal(outageFallback.source, "snapshot");
  assert.deepEqual(
    outageFallback.programs.map((p) => p.id),
    ["prog-001"],
  );

  // 快照过期（超过 maxSnapshotAgeMs）+ 断库：保守暂停展示
  const stale = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: false,
    knownUnpublishedIds: ["prog-002"],
    rawSnapshotText: rawFresh,
    maxSnapshotAgeMs: 30 * 60 * 1000, // 30min < 60min
    nowMs,
  });
  assert.equal(stale.source, "paused_stale");
  assert.equal(stale.programs.length, 0);

  // 快照损坏（SHA-256 被篡改）
  const tampered = rawFresh.replace("保留项目", "被篡改内容");
  const corrupt = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: false,
    rawSnapshotText: tampered,
  });
  assert.equal(corrupt.source, "paused_corrupt");
  assert.equal(corrupt.programs.length, 0);

  // 数据库恢复连接后立即恢复权威 DB 读取
  const reconnected = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: true,
    dbPublished: [p1],
    dbUnpublishedIds: ["prog-002"],
    knownUnpublishedIds: ["prog-002"],
    rawSnapshotText: tampered,
    maxSnapshotAgeMs: 1,
    nowMs,
  });
  assert.equal(reconnected.source, "db");
  assert.deepEqual(
    reconnected.programs.map((p) => p.id),
    ["prog-001"],
  );
});

test("B23E5-3: Redis unavailable fails open without crashing or throwing", async () => {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:1";
    process.env.UPSTASH_REDIS_REST_TOKEN = "dummy-unreachable-token";

    const gen = await getCacheGeneration("programs");
    assert.equal(gen, 0);
    const hit = await cacheGetJson("prog:pub:v1:g0");
    assert.equal(hit, null);
    await cacheSetJson("prog:pub:v1:g0", { ok: true }, 60);
    const bumped = await bumpCacheGeneration("programs");
    assert.equal(bumped, false, "Redis 不可用时 bump 应返回 false 而非抛错");
  } finally {
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
  }
});

test("B23E5-4: PWA service worker & sitemap/detail routes guard against stale resurrection", () => {
  const sw = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
  assert.match(sw, /CACHE_NAME\s*=\s*"baoyan-info-v3"/);
  assert.match(sw, /curated-programs\.json/);
  assert.match(sw, /caches\.delete\(k\)/, "activate 应清理旧版缓存");
  assert.match(sw, /if\s*\(isNav\s*\|\|\s*isFreshCriticalJson\)/, "快照与导航走 network-first");

  const sitemap = fs.readFileSync(path.join(process.cwd(), "app", "sitemap.ts"), "utf8");
  assert.match(sitemap, /getPublicPrograms\(\)/);
  assert.match(sitemap, /connection\(\)/);

  const detail = fs.readFileSync(
    path.join(process.cwd(), "app", "programs", "[id]", "page.tsx"),
    "utf8",
  );
  assert.match(detail, /export const dynamic = "force-dynamic"/);
  assert.match(detail, /found\.status === "unpublished"/);
  assert.equal(/export\s+(async\s+)?function\s+generateStaticParams\b/.test(detail), false);
});
