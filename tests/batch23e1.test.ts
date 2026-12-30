import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  getProgramsReadMode,
  getPublicProgramById,
  getPublicPrograms,
  resetRepositoryCachesForTest,
} from "../lib/program-repository";
import { buildPublicProgramsSnapshot } from "../lib/programs-snapshot";
import type { CuratedProgram } from "../lib/curated-programs";

function makeProg(id: string): CuratedProgram {
  return {
    id,
    institutionId: "003",
    schoolName: "清华大学",
    collegeName: "计算机系",
    level: "college",
    title: `项目 ${id}`,
    programType: "预推免",
    tags: ["985"],
    majors: [],
    admissionYear: "2027",
    activityYear: "2026",
    cohort: "2027届",
    applyWindowText: "未明确",
    applyEndDate: null,
    englishRequirement: "未明确",
    rankingRequirement: "未明确",
    assessmentMode: "未明确",
    materials: [],
    officialUrl: "https://yz.tsinghua.edu.cn/",
    announcementUrl: "https://yz.tsinghua.edu.cn/info/1",
    announcementTitle: "通知",
    publishedAt: "2026-09-01",
    portalUrl: null,
    verifiedAt: "2026-12-30",
    sourceNote: "核验",
  };
}

test("B23E1-1: all public entrypoints wire unified program-repository", () => {
  const files = [
    ["app", "programs", "page.tsx"],
    ["app", "programs", "[id]", "page.tsx"],
    ["app", "saved", "page.tsx"],
    ["app", "sitemap.ts"],
    ["app", "api", "programs", "route.ts"],
  ];
  for (const parts of files) {
    const src = fs.readFileSync(path.join(process.cwd(), ...parts), "utf8");
    assert.match(src, /lib\/program-repository/, `${parts.join("/")} must use program-repository`);
  }
  assert.equal(getProgramsReadMode(undefined), "static");
  assert.equal(getProgramsReadMode("shadow"), "shadow");
  assert.equal(getProgramsReadMode("DB"), "db");
  assert.equal(getProgramsReadMode("invalid"), "static");
});

test("B23E1-2: static/shadow/db modes respect unpublishedIds & never return drafts on outage", async () => {
  resetRepositoryCachesForTest();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baoyan-repo-"));
  const snap = buildPublicProgramsSnapshot({
    batchId: "b1",
    snapshotVersion: "v1",
    rows: [
      { id: "p-live", status: "published", payload: makeProg("p-live") },
      { id: "p-draft", status: "draft", payload: makeProg("p-draft") },
      { id: "p-gone", status: "unpublished", payload: makeProg("p-gone") },
    ],
  });
  fs.writeFileSync(path.join(dir, "curated-programs.json"), JSON.stringify(snap), "utf8");

  const st = await getPublicPrograms({ mode: "static", dataDir: dir, skipCache: true });
  assert.equal(st.source, "snapshot");
  assert.deepEqual(
    st.programs.map((p) => p.id),
    ["p-live"],
  );
  const foundGone = await getPublicProgramById("p-gone", { mode: "static", dataDir: dir, skipCache: true });
  assert.equal(foundGone.status, "unpublished");
  const foundDraft = await getPublicProgramById("p-draft", { mode: "static", dataDir: dir, skipCache: true });
  assert.equal(foundDraft.status, "not_found");

  // strict DB 模式断库时暂停返回，不冒充有效公开列表
  const prevDb = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    const strict = await getPublicPrograms({
      mode: "db",
      dataDir: dir,
      skipCache: true,
      requireFreshApprovalOnDbOutage: true,
    });
    assert.equal(strict.source, "paused_outage");
    assert.equal(strict.programs.length, 0);

    // shadow 模式仍返回静态快照，但产出审计报告标记 dbAvailable=false
    const sh = await getPublicPrograms({ mode: "shadow", dataDir: dir, skipCache: true });
    assert.equal(sh.source, "snapshot");
    assert.deepEqual(
      sh.programs.map((p) => p.id),
      ["p-live"],
    );
    assert.equal(sh.shadowReport?.dbAvailable, false);
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    fs.rmSync(dir, { recursive: true, force: true });
    resetRepositoryCachesForTest();
  }
});
