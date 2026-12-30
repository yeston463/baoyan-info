import assert from "node:assert/strict";
import test from "node:test";
import {
  buildQualityExportCsv,
  detectAllQualityIssues,
  reconcileQualityIssues,
} from "../lib/admin-quality";

test("B23C-1: detects all 10 anomaly codes and separates restricted vs failed crawls", () => {
  const detected = detectAllQualityIssues({
    nowIso: "2026-12-30T08:00:00Z",
    updates: [
      {
        id: "u1",
        institutionId: "003",
        title: "182026.09 2027年推免通知",
        articleUrl: "https://a.edu.cn/1",
        publishedDate: "2022-09-01", // year_conflict vs 2027
        attributionLevel: "unknown", // unknown_attribution
      },
      {
        id: "u2",
        institutionId: "003",
        title: "182026.09 2027年推免通知", // duplicate_announcement
        articleUrl: "https://a.edu.cn/2",
        publishedDate: "2026-09-18",
        attributionLevel: "school",
      },
    ],
    programs: [
      {
        id: "p1",
        institutionId: "003",
        title: "异常测试项目",
        admissionYear: "2027",
        publishedAt: "2026-09-01",
        applyStartDate: "2026-09-20",
        applyEndDate: "2026-09-10", // end_before_start
        announcementUrl: null, // missing_source
        verifiedAt: "2026-01-01", // stale_verification
        contentVerification: "link_readable", // attachment_pending_verify
        sourceNote: "PDF 下载带验证码，未绕过",
      },
      {
        id: "p2",
        institutionId: "064",
        title: "栏目页测试",
        announcementUrl: "https://yz.ustc.edu.cn/column/184", // suspected_column_page
        verifiedAt: "2026-12-20",
        contentVerification: "verified_content",
      },
    ],
    channels: [],
    failedSources: [
      { sourceId: "s1", institutionId: "004", url: "https://x.edu.cn", errorCode: "timeout" }, // crawl_failed
      { sourceId: "s2", institutionId: "005", url: "https://y.edu.cn", errorCode: "HTTP_403_WAF" }, // attachment_pending_verify (NOT crawl_failed)
    ],
  });

  const codes = new Set(detected.map((d) => d.ruleCode));
  assert.equal(codes.has("glued_date"), true);
  assert.equal(codes.has("year_conflict"), true);
  assert.equal(codes.has("end_before_start"), true);
  assert.equal(codes.has("duplicate_announcement"), true);
  assert.equal(codes.has("missing_source"), true);
  assert.equal(codes.has("suspected_column_page"), true);
  assert.equal(codes.has("unknown_attribution"), true);
  assert.equal(codes.has("attachment_pending_verify"), true);
  assert.equal(codes.has("stale_verification"), true);
  assert.equal(codes.has("crawl_failed"), true);

  const s2Issue = detected.find((d) => d.entityId === "s2");
  assert.equal(s2Issue?.ruleCode, "attachment_pending_verify");
  assert.match(s2Issue?.evidence ?? "", /不等于链接失效/);
});

test("B23C-2: reconciliation deduplicates, closes fixed issues, and reopens recurrences", () => {
  const sample = detectAllQualityIssues({
    nowIso: "2026-12-30T08:00:00Z",
    updates: [],
    programs: [
      {
        id: "p1",
        institutionId: "003",
        title: "缺源",
        announcementUrl: null,
        contentVerification: "verified_content",
      },
    ],
    channels: [],
  });
  const r1 = reconcileQualityIssues([], sample, "2026-12-30T08:00:00Z");
  assert.equal(r1.createdCount, 1);

  // 连续运行不重复建单
  const r2 = reconcileQualityIssues(r1.merged, sample, "2026-12-30T09:00:00Z");
  assert.equal(r2.createdCount, 0);
  assert.equal(r2.merged.length, 1);

  // 修复后自动关闭
  const r3 = reconcileQualityIssues(r2.merged, [], "2026-12-30T10:00:00Z");
  assert.equal(r3.resolvedCount, 1);
  assert.equal(r3.merged[0].status, "resolved");

  // 再次出现时自动重新打开
  const r4 = reconcileQualityIssues(r3.merged, sample, "2026-12-30T11:00:00Z");
  assert.equal(r4.reopenedCount, 1);
  assert.equal(r4.merged[0].status, "open");
  assert.equal(r4.merged[0].reopenedCount, 1);
});

test("B23C-3: quality CSV export carries UTF-8 BOM and formula-injection protection", () => {
  const csv = buildQualityExportCsv([
    {
      dedupeKey: "k1",
      entityType: "feed_update",
      entityId: "u1",
      ruleCode: "glued_date",
      severity: "p0",
      title: "=CMD|' /C calc'!A0",
      evidence: "+SUM(1,2)",
      suggestion: "人工修复",
      assignee: null,
      status: "open",
      reopenedCount: 0,
      detectedAt: "2026-12-30T08:00:00Z",
      lastSeenAt: "2026-12-30T08:00:00Z",
    },
  ]);
  assert.equal(csv.startsWith("\uFEFF"), true);
  assert.match(csv, /'=CMD/);
  assert.match(csv, /'\+SUM/);
});
