import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadCuratedPrograms } from "../lib/curated-programs";
import { computeCatalogIntegrityStats } from "../lib/program-status";

const DATA_DIR = path.join(process.cwd(), "public", "data");

test("B19D-1: /programs lead copy does not duplicate pilotScope wording & integrity stats partition cleanly", () => {
  const { programs, pilotScope } = loadCuratedPrograms(DATA_DIR);
  const stats = computeCatalogIntegrityStats(programs);
  assert.equal(stats.total, 33);
  assert.equal(stats.withLink + stats.pendingLink, stats.total);
  assert.equal(stats.withLink, 32);
  assert.equal(stats.pendingLink, 1);
  assert.equal(stats.verifiedContent, 23);
  assert.ok(pilotScope.includes("未明确"));

  const programsClientSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "ProgramsClient.tsx"),
    "utf8",
  );
  assert.ok(!programsClientSrc.includes("未在总通知明确的字段统一标「未明确」"));
  assert.ok(programsClientSrc.includes("原文待补"));
  assert.ok(programsClientSrc.includes("内容已核验"));
});

test("B19D-2: detail hero meta wraps cleanly without glued leading separators & distinguishes verification levels", () => {
  const detailSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "ProgramDetailClient.tsx"),
    "utf8",
  );
  assert.ok(detailSrc.includes("program-hero-meta"));
  assert.ok(!detailSrc.includes(" · 核验 {program.verifiedAt}"));
  assert.ok(detailSrc.includes("不以 HTTP 200 代替内容核验"));
  assert.ok(detailSrc.includes("原文待补"));

  const feedbackSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "FeedbackModal.tsx"),
    "utf8",
  );
  assert.ok(feedbackSrc.includes("prevActive.focus()"));
});
