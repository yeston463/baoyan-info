import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("B22C-1: /programs renames labels, hides integrity behind disclosure, adds mobile drawer & More menu", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components", "ProgramsClient.tsx"),
    "utf8",
  );
  assert.ok(src.includes("院校类别"), "missing renamed label 院校类别");
  assert.ok(src.includes("项目范围"), "missing renamed label 项目范围");
  assert.ok(src.includes("入学年份"), "missing renamed label 入学年份");
  assert.equal(src.includes("层次：全部"), false, "old label 层次 should be replaced");
  assert.equal(src.includes("层级：全部"), false, "old label 层级 should be replaced");
  assert.equal(src.includes(">年份：全部<"), false, "old label 年份：全部 should be replaced");
  assert.ok(src.includes(">入学年份：全部<"));
  assert.ok(src.includes("<details className=\"programs-integrity-details\">"));
  assert.ok(src.includes("programs-filter-drawer"));
  assert.ok(src.includes("programs-quick-types"));
  assert.ok(src.includes("program-more-menu"));
});

test("B22C-2: mobile detail bottom bar avoids overlapping mobile bottom nav and soft keyboard", () => {
  const detailSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "ProgramDetailClient.tsx"),
    "utf8",
  );
  assert.ok(detailSrc.includes("program-detail-mobile-bar"));
  assert.ok(detailSrc.includes("visualViewport"));

  const css = fs.readFileSync(
    path.join(process.cwd(), "app", "globals.css"),
    "utf8",
  );
  assert.ok(css.includes("bottom: calc(57px + env(safe-area-inset-bottom, 0px));"));
  assert.ok(css.includes("z-index: 130;"));
});
