import assert from "node:assert/strict";
import test from "node:test";
import { buildProgramSourceKey, loadCuratedPrograms } from "../lib/curated-programs";

test("B14-1: curated-programs.json holds >=30 real verified programs with announcement URLs and honest unknowns", () => {
  const { programs, updatedAt, pilotScope } = loadCuratedPrograms();
  assert.ok(programs.length >= 30, `expected >=30 programs, got ${programs.length}`);
  assert.ok(updatedAt.length >= 10);
  assert.ok(pilotScope.includes("试点"));

  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  let directNoticeCount = 0;

  for (const p of programs) {
    assert.equal(seenIds.has(p.id), false, `duplicate id ${p.id}`);
    seenIds.add(p.id);
    const key = buildProgramSourceKey(p.id);
    assert.equal(seenKeys.has(key), false, `duplicate source key ${key}`);
    seenKeys.add(key);

    assert.match(p.institutionId, /^\d{3}$/);
    assert.ok(p.level === "school" || p.level === "college");
    assert.match(p.officialUrl, /^https?:\/\/.+\.(edu|ac|cas)\.cn/);
    if (p.announcementUrl) {
      assert.match(
        p.announcementUrl,
        /^https?:\/\/.+\.(edu|ac|cas)\.cn/,
        `invalid announcementUrl on ${p.id}`,
      );
      assert.equal(
        p.announcementUrl.includes("vertexaisearch"),
        false,
        `redirect proxy URL not allowed on ${p.id}`,
      );
      directNoticeCount += 1;
    }
    assert.ok((p.announcementTitle ?? "").length > 0, `missing announcementTitle on ${p.id}`);
    if (p.publishedAt) {
      assert.match(p.publishedAt, /^\d{4}-\d{2}-\d{2}$/, `invalid publishedAt on ${p.id}`);
    }
    if (p.portalUrl) {
      assert.match(p.portalUrl, /^https?:\/\/.+\.(edu|ac|cas)\.cn/);
    }
    assert.ok(p.applyWindowText.length > 0);
    assert.ok(p.englishRequirement.length > 0);
    assert.ok(p.rankingRequirement.length > 0);
    assert.ok(p.assessmentMode.length > 0);
    assert.ok(p.materials.length >= 1);
    assert.match(p.verifiedAt, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.ok(directNoticeCount >= 30, `expected >=30 direct announcement URLs, got ${directNoticeCount}`);
});
