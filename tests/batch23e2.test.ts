import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  invalidateProgramCachesAfterCommit,
  prepareAnnouncementSyncPayload,
} from "../lib/program-tx";

test("B23E2-1: all program mutation routes execute announcement sync inside a single atomic CTE", () => {
  const routes = [
    ["app", "api", "admin", "programs", "route.ts"],
    ["app", "api", "admin", "programs", "[id]", "route.ts"],
    ["app", "api", "admin", "programs", "[id]", "publish", "route.ts"],
    ["app", "api", "admin", "programs", "[id]", "restore", "route.ts"],
  ];
  for (const parts of routes) {
    const src = fs.readFileSync(path.join(process.cwd(), ...parts), "utf8");
    // 绝不允许在主 CTE 之外单独执行 DELETE/INSERT INTO program_announcement
    assert.equal(
      /await\s+sql`\s*DELETE\s+FROM\s+program_announcement/i.test(src),
      false,
      `${parts.join("/")} must NOT run DELETE program_announcement outside CTE`,
    );
    assert.equal(
      /await\s+sql`\s*INSERT\s+INTO\s+program_announcement/i.test(src),
      false,
      `${parts.join("/")} must NOT run INSERT program_announcement outside CTE`,
    );
    assert.match(src, /jsonb_to_recordset/, `${parts.join("/")} must use atomic jsonb_to_recordset`);
  }
});

test("B23E2-2: prepareAnnouncementSyncPayload deduplicates URLs cleanly", () => {
  const res = prepareAnnouncementSyncPayload([
    { articleUrl: "https://a.edu.cn/1", articleTitle: "主通知", relationKind: "primary" },
    { articleUrl: "https://a.edu.cn/1", articleTitle: "重复", relationKind: "supplement" },
    { articleUrl: "https://a.edu.cn/2", articleTitle: "延期", relationKind: "extension" },
    { articleUrl: "   ", relationKind: "supplement" },
  ]);
  assert.equal(res.rows.length, 2);
  assert.deepEqual(res.urls, ["https://a.edu.cn/1", "https://a.edu.cn/2"]);
});

test("B23E2-3: cache or ISR failure after commit NEVER throws or fakes DB rollback", async () => {
  const res = await invalidateProgramCachesAfterCommit(
    async () => {
      throw new Error("redis down");
    },
    () => {
      throw new Error("revalidate unavailable");
    },
  );
  assert.equal(res.cacheCleared, false);
  assert.match(res.cacheWarning ?? "", /数据库变更已成功提交/);
  assert.match(res.cacheWarning ?? "", /redis down/);
});
