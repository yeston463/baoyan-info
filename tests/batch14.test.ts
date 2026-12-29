import assert from "node:assert/strict";
import test from "node:test";
import { buildProgramSourceKey, loadCuratedPrograms } from "../lib/curated-programs";

test("B14-1: curated-programs.json holds >=12 real verified programs with honest unknowns and valid URLs", () => {
  const { programs, updatedAt, pilotScope } = loadCuratedPrograms();
  assert.ok(programs.length >= 12, `expected >=12 programs, got ${programs.length}`);
  assert.ok(updatedAt.length >= 10);
  assert.ok(pilotScope.includes("试点"));

  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  for (const p of programs) {
    assert.equal(seenIds.has(p.id), false, `duplicate id ${p.id}`);
    seenIds.add(p.id);
    const key = buildProgramSourceKey(p.id);
    assert.equal(seenKeys.has(key), false, `duplicate source key ${key}`);
    seenKeys.add(key);

    assert.match(p.institutionId, /^\d{3}$/);
    assert.match(p.officialUrl, /^https:\/\/.+\.(edu|ac)\.cn/);
    if (p.portalUrl) {
      assert.match(p.portalUrl, /^https?:\/\/.+\.(edu|ac)\.cn/);
    }
    assert.ok(p.applyWindowText.length > 0);
    assert.ok(p.englishRequirement.length > 0);
    assert.ok(p.rankingRequirement.length > 0);
    assert.ok(p.assessmentMode.length > 0);
    assert.ok(p.materials.length >= 1);
    assert.match(p.verifiedAt, /^\d{4}-\d{2}-\d{2}$/);
  }
});
