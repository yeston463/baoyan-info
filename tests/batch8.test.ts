import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildStaticCoverageSummary } from "../lib/coverage-summary";
import { isLikelyHomepageUrl } from "../lib/coverage-summary-client";

test("B8-1: isLikelyHomepageUrl distinguishes school homepage from admissions portal", () => {
  assert.equal(isLikelyHomepageUrl("https://www.pku.edu.cn/", "pku.edu.cn"), true);
  assert.equal(isLikelyHomepageUrl("https://pku.edu.cn/index.html", "pku.edu.cn"), true);
  assert.equal(isLikelyHomepageUrl("https://admission.pku.edu.cn/", "pku.edu.cn"), false);
  assert.equal(isLikelyHomepageUrl("https://yjsy.zju.edu.cn/tm/", "zju.edu.cn"), false);
  assert.equal(isLikelyHomepageUrl("https://www.zju.edu.cn/?tab=yz", "zju.edu.cn"), false);
  assert.equal(isLikelyHomepageUrl(undefined, "zju.edu.cn"), false);
});

test("B8-2: buildStaticCoverageSummary deduplicates schools and never infers doubleFirstClass from moe211", () => {
  const { summary, stats } = buildStaticCoverageSummary();
  assert.equal(summary.totalSchools, 431);
  assert.ok(summary.schoolsWithChannel > 0);
  assert.ok(summary.schoolsWithPortal <= summary.schoolsWithChannel);
  assert.ok(summary.schoolsWithWechat <= summary.schoolsWithChannel);
  assert.ok(summary.totalChannels >= summary.schoolsWithChannel);
  assert.equal(stats?.total211, 112);

  // 逐校比对：static summary pendingTopSchools 中的 doubleFirstClass 必须等于源数据真实字段
  const covRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public", "data", "coverage-index.json"), "utf8"),
  ) as { data: Array<{ id: string; doubleFirstClass?: boolean; moe211?: boolean }> };
  const byId = new Map(covRaw.data.map((i) => [i.id, i]));
  for (const s of summary.pendingTopSchools) {
    const src = byId.get(s.id);
    assert.ok(src, `missing school ${s.id}`);
    assert.equal(s.doubleFirstClass, Boolean(src.doubleFirstClass));
  }
});
