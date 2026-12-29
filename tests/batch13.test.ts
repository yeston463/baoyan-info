import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildStaticCoverageSummary } from "../lib/coverage-summary";

test("B13-1: official-channels.json surpasses Stage-1 milestone (>=60 schools, >=50 portals) with valid unique entries", () => {
  const { summary } = buildStaticCoverageSummary();
  assert.ok(summary.schoolsWithChannel >= 70, `expected >=70, got ${summary.schoolsWithChannel}`);
  assert.ok(summary.schoolsWithPortal >= 50, `expected >=50 portals, got ${summary.schoolsWithPortal}`);
  assert.ok(summary.schoolsWithWechat >= 40, `expected >=40 wechats, got ${summary.schoolsWithWechat}`);

  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public", "data", "official-channels.json"), "utf8"),
  ) as {
    data: Record<
      string,
      Array<{ id: string; channelKind: string; label: string; value: string; sourceNote: string }>
    >;
  };

  const seen = new Set<string>();
  for (const [iid, list] of Object.entries(raw.data)) {
    assert.match(iid, /^\d{3}$/);
    for (const c of list) {
      const key = `${iid}|${c.channelKind}|${c.value}`;
      assert.equal(seen.has(key), false, `duplicate channel: ${key}`);
      seen.add(key);
      if (c.channelKind === "portal_system" || c.channelKind === "tuimian_column") {
        assert.match(c.value, /^https?:\/\//);
      }
      assert.ok(c.sourceNote.length > 0, `missing sourceNote on ${key}`);
    }
  }
});
