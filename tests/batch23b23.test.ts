import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildDraftPayloadFromUpdate,
  buildProgramPublishDiff,
  cloneProgramAsNewDraft,
  validateProgramDraft,
} from "../lib/admin-programs";

test("B23B2-1: draft from update prefills reliable fields and never fabricates deadlines", () => {
  const { program, links } = buildDraftPayloadFromUpdate({
    id: "feed-1",
    institutionId: "003",
    schoolName: "清华大学",
    collegeUnitId: "cs",
    collegeName: "计算机科学与技术系",
    attributionLevel: "college",
    title: "清华大学计算机系2027年优秀大学生夏令营通知",
    articleUrl: "https://cs.tsinghua.edu.cn/info/1001",
    sourceUrl: "https://cs.tsinghua.edu.cn/list",
    publishedDate: "2026-06-01",
    tags: ["985", "211", "双一流"],
    todayDateKey: "2026-12-30",
  });

  assert.equal(program.institutionId, "003");
  assert.equal(program.level, "college");
  assert.equal(program.collegeUnitId, "cs");
  assert.equal(program.admissionYear, "2027");
  assert.equal(program.activityYear, "2026");
  assert.equal(program.applyStartDate, null);
  assert.equal(program.applyEndDate, null);
  assert.equal(program.applyWindowText, "未明确");
  assert.equal(program.englishRequirement, "未明确");
  assert.equal(program.contentVerification, "link_readable");
  assert.equal(links.length, 1);
  assert.equal(links[0].relationKind, "primary");
});

test("B23B2-2: clone clears old dates, verification conclusions, and assigns new ID", () => {
  const cloned = cloneProgramAsNewDraft({
    id: "prog-003-2027-tm",
    institutionId: "003",
    schoolName: "清华大学",
    collegeName: "校本部",
    level: "school",
    title: "清华大学2027年接收推免",
    programType: "预推免/推免",
    tags: ["985"],
    majors: ["全校"],
    admissionYear: "2027",
    activityYear: "2026",
    cohort: "2027届",
    applyStartDate: "2026-07-01",
    applyEndDate: "2026-07-28",
    applyWindowText: "2026-07-01 至 2026-07-28",
    englishRequirement: "未明确",
    rankingRequirement: "未明确",
    assessmentMode: "材料审核",
    materials: [],
    officialUrl: "https://yz.tsinghua.edu.cn/",
    announcementUrl: "https://yz.tsinghua.edu.cn/info/1024/3234.htm",
    announcementTitle: "通知",
    publishedAt: "2026-07-01",
    portalUrl: "https://yzbm.tsinghua.edu.cn/",
    verifiedAt: "2026-12-30",
    sourceStatus: "verified",
    contentVerification: "verified_content",
    sourceNote: "已核验",
  });

  assert.notEqual(cloned.id, "prog-003-2027-tm");
  assert.equal(cloned.applyStartDate, null);
  assert.equal(cloned.applyEndDate, null);
  assert.equal(cloned.applyWindowText, "未明确");
  assert.equal(cloned.contentVerification, "link_readable");
  assert.equal(cloned.sourceStatus, "needs_verify");
  assert.equal(cloned.verifiedAt, "");
});

test("B23B2-3: validation blocks reversed dates & invalid URLs, warns without forcing fabrication", () => {
  const errs = validateProgramDraft({
    id: "p1",
    institutionId: "003",
    title: "测试项目",
    applyStartDate: "2026-09-20",
    applyEndDate: "2026-09-10",
    announcementUrl: "javascript:alert(1)",
    contentVerification: "link_readable",
  });
  assert.equal(
    errs.some((e) => e.code === "DATE_ORDER_INVALID" && e.severity === "error"),
    true,
  );
  assert.equal(
    errs.some((e) => e.code === "INVALID_URL" && e.severity === "error"),
    true,
  );
  assert.equal(
    errs.some((e) => e.code === "CONTENT_NOT_VERIFIED" && e.severity === "warning"),
    true,
  );

  // 允许真实未明确的截止日期通过硬校验（仅发 warning）
  const honest = validateProgramDraft({
    id: "p2",
    institutionId: "003",
    title: "诚实未明确项目",
    applyEndDate: null,
    announcementUrl: "https://yz.tsinghua.edu.cn/a.htm",
    contentVerification: "verified_content",
  });
  assert.equal(honest.filter((e) => e.severity === "error").length, 0);

  const diffs = buildProgramPublishDiff(
    { title: "V1", applyEndDate: "2026-09-10" },
    { title: "V2", applyEndDate: "2026-09-20" },
    [{ articleUrl: "https://a", relationKind: "primary" }],
    [
      { articleUrl: "https://a", relationKind: "primary" },
      { articleUrl: "https://b", relationKind: "extension" },
    ],
  );
  assert.equal(diffs.length, 3);

  const previewSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "admin", "programs", "[id]", "preview", "route.ts"),
    "utf8",
  );
  assert.match(previewSrc, /authorizeAdminRole\(request, "viewer"\)/);
  assert.match(previewSrc, /no-store, private/);
});
