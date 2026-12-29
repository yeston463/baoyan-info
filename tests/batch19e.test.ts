import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadCuratedPrograms } from "../lib/curated-programs";
import {
  analyzeSyncConflict,
  analyzeThreeWaySync,
  applyThreeWaySyncMerge,
  buildImportedOfficialSnapshot,
  detectCatalogDiffDetails,
  listChangedFields,
  SYNC_BUSINESS_FIELDS,
  toCatalogSnapshots,
} from "../lib/sync-merge";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";
import { getEffectiveMaterials } from "../lib/workbench";

const DATA_DIR = path.join(process.cwd(), "public", "data");

function makeBaseItem(patch: Partial<FollowedCollegeItem> = {}): FollowedCollegeItem {
  return {
    id: "prog-prog-003-2027-tm",
    institutionId: "003",
    schoolName: "清华大学",
    moe211: true,
    moe985: true,
    doubleFirstClass: true,
    campusName: "校本部",
    unitName: "校级总办法",
    unitType: "tuimian_column",
    isTuimianColumn: true,
    url: "https://yz.tsinghua.edu.cn/info/1024/3234.htm",
    note: "原始备注",
    announcementYear: "2026",
    activityYear: "2026",
    admissionYear: "2027",
    graduationCohort: "2027届",
    personalDeadline: "2026-07-28",
    personalDeadlineTime: "15:00",
    appStatus: "准备材料",
    lastCheckedDate: null,
    savedAt: "2026-12-29T01:00:00Z",
    updatedAt: "2026-12-29T01:00:00Z",
    ...patch,
  };
}

test("B19E-1: unified sync fields catch all 5 previously missed fields (activityYear/announcementYear/url/relatedLinks/admissionYear)", () => {
  const base = makeBaseItem();
  const cases: Array<{ name: string; patch: Partial<FollowedCollegeItem>; expectLabel: string }> = [
    { name: "activityYear", patch: { activityYear: "2027" }, expectLabel: "活动年份" },
    { name: "announcementYear", patch: { announcementYear: "2027" }, expectLabel: "公告年份" },
    { name: "url", patch: { url: "https://yz.tsinghua.edu.cn/new.htm" }, expectLabel: "官方链接" },
    {
      name: "relatedLinks",
      patch: {
        relatedLinks: [
          {
            title: "延期补充通知",
            url: "https://yz.tsinghua.edu.cn/ext.htm",
            addedAt: "2026-12-30T00:00:00Z",
          },
        ],
      },
      expectLabel: "关联公告",
    },
    { name: "admissionYear", patch: { admissionYear: "2028" }, expectLabel: "入学年份" },
  ];

  for (const c of cases) {
    const edited = { ...base, ...c.patch };
    const diffLabels = listChangedFields(base, edited);
    assert.ok(
      diffLabels.includes(c.expectLabel),
      `${c.name} should appear in listChangedFields, got: ${diffLabels.join(",")}`,
    );
    const analysis = analyzeSyncConflict([base], [edited]);
    assert.equal(analysis.identical.length, 0, `${c.name} must NOT be identical`);
    assert.equal(analysis.conflicts.length, 1, `${c.name} must surface as conflict`);
    assert.ok(analysis.conflicts[0].changedFields.includes(c.expectLabel));
  }

  // 确认导师私密字段永远不在同步字段表中
  const registeredKeys = new Set<string>(SYNC_BUSINESS_FIELDS.map((f) => f.key));
  assert.equal(registeredKeys.has("mentorContacts"), false);
  assert.equal(registeredKeys.has("savedAt"), false);
  assert.equal(registeredKeys.has("updatedAt"), false);
});

test("B19E-2: 3-way merge auto-merges disjoint PC/phone edits, preserves deletions, merges collections by ID, and asks on same-field conflict", () => {
  const baseItem = makeBaseItem({
    customMaterials: [
      { id: "m-1", label: "身份证", done: false, source: "manual" },
    ],
  });
  const deletedOnPhone = makeBaseItem({ id: "prog-del-1", unitName: "已删学院" });
  const deletedOnPcEditedOnPhone = makeBaseItem({
    id: "prog-del-2",
    unitName: "冲突删除学院",
    note: "原备注",
  });

  const base = [baseItem, deletedOnPhone, deletedOnPcEditedOnPhone];

  // 电脑改备注 + 新增材料 m-pc + 删除 prog-del-2
  const pcItem = {
    ...baseItem,
    note: "电脑修改的新备注",
    customMaterials: [
      ...baseItem.customMaterials!,
      { id: "m-pc", label: "电脑新增材料", done: false, source: "manual" as const },
    ],
  };
  const local = [pcItem, deletedOnPhone];

  // 手机改报名截止日期 + 新增材料 m-mob + 删除 prog-del-1 + 改 prog-del-2 备注
  const phoneItem = {
    ...baseItem,
    personalDeadline: "2027-07-20",
    customMaterials: [
      ...baseItem.customMaterials!,
      { id: "m-mob", label: "手机新增材料", done: false, source: "manual" as const },
    ],
  };
  const remote = [
    phoneItem,
    { ...deletedOnPcEditedOnPhone, note: "手机补充了新日期" },
  ];

  const analysis = analyzeThreeWaySync(base, local, remote);
  assert.equal(analysis.hasBaseline, true);
  // 不同字段修改：PC 备注 + 手机截止日期 + 双方新增材料 全部自动无损合并！
  assert.equal(analysis.conflicts.length, 0);
  assert.equal(analysis.autoMergedItems.length, 1);
  // 手机端删除未改动的 prog-del-1 → 不会被自动复活！
  assert.equal(analysis.deletedRemotely.length, 1);
  assert.equal(analysis.deletedRemotely[0].id, "prog-del-1");
  // PC 删除但手机改过的 prog-del-2 → 必须报删除冲突
  assert.equal(analysis.deleteConflicts.length, 1);
  assert.equal(analysis.deleteConflicts[0].id, "prog-del-2");

  const merged = applyThreeWaySyncMerge(analysis, {}, { "prog-del-2": "keep" });
  assert.equal(merged.find((i) => i.id === "prog-del-1"), undefined);
  assert.ok(merged.find((i) => i.id === "prog-del-2"));
  const result = merged.find((i) => i.id === baseItem.id)!;
  assert.equal(result.note, "电脑修改的新备注");
  assert.equal(result.personalDeadline, "2027-07-20");
  assert.equal(result.customMaterials?.length, 3);

  // 同字段双端冲突必须让用户逐字段确认
  const sameFieldAnalysis = analyzeThreeWaySync(
    [baseItem],
    [{ ...baseItem, personalDeadline: "2027-07-21" }],
    [{ ...baseItem, personalDeadline: "2027-07-25" }],
  );
  assert.equal(sameFieldAnalysis.conflicts.length, 1);
  assert.equal(sameFieldAnalysis.conflicts[0].fieldConflicts.length, 1);
  assert.equal(sameFieldAnalysis.conflicts[0].fieldConflicts[0].key, "personalDeadline");
  // 未决定默认保留本机，不静默覆盖
  const keptLocal = applyThreeWaySyncMerge(sameFieldAnalysis, {});
  assert.equal(keptLocal[0].personalDeadline, "2027-07-21");
  const pickedRemote = applyThreeWaySyncMerge(sameFieldAnalysis, {
    [`${baseItem.id}::personalDeadline`]: "remote",
  });
  assert.equal(pickedRemote[0].personalDeadline, "2027-07-25");
});

test("B19E-3: material model distinguishes official required / conditional / optional / verify / general template & never marks 0/0 complete", () => {
  // 1) 仅有说明文字的新导入项目（复旦数学 / 清华计/电）：不计 0/6，不标完成
  const proseOnly = makeBaseItem({
    id: "prog-prog-041-2027-math",
    sourceProgramId: "prog-041-2027-math",
    materialMode: "explicit_official",
    generalTemplateEnabled: false,
    customMaterials: [],
  });
  const pm = getEffectiveMaterials(proseOnly);
  assert.equal(pm.total, 0);
  assert.equal(pm.isComplete, false);
  assert.equal(pm.displayText, "官方材料要求暂未明确");
  assert.equal(pm.shortText, "暂未明确");

  // 2) 五类材料混合：官方必交默认计入；条件性未标 applicable 不计入，标记后计入；选交/待核对不混入必交
  const mixed = makeBaseItem({
    id: "prog-mixed",
    sourceProgramId: "prog-003-2027-tm",
    materialMode: "explicit_official",
    generalTemplateEnabled: false,
    materials: { transcript: true, english: true }, // 通用已准备 2/5，项目未提交
    appStatus: "准备材料",
    customMaterials: [
      { id: "r1", label: "身份证", done: true, requirement: "required", source: "imported" },
      { id: "r2", label: "本人自述", done: false, requirement: "required", source: "imported" },
      { id: "c1", label: "专家推荐信2封（校内生免）", done: false, requirement: "conditional", source: "imported" },
      { id: "o1", label: "获奖证书（如有）", done: false, requirement: "optional", source: "imported" },
      { id: "v1", label: "其他院系细则材料", done: false, requirement: "verify", source: "imported" },
      { id: "u1", label: "个人简历（自建）", done: true, source: "manual" },
    ],
  });
  const m1 = getEffectiveMaterials(mixed);
  assert.equal(m1.officialRequired.total, 2);
  assert.equal(m1.officialRequired.done, 1);
  assert.equal(m1.conditional.total, 1);
  assert.equal(m1.conditional.applicable, 0);
  assert.equal(m1.userCustom.total, 1);
  assert.equal(m1.total, 3); // r1 + r2 + u1
  assert.equal(m1.done, 2);
  assert.equal(m1.generalPrepared.done, 2);
  assert.equal(m1.generalPrepared.total, 5);
  assert.equal(m1.isSubmitted, false); // 通用材料准备不等于已提交！

  // 用户标记条件性材料「我适用」后分母变为 4
  const condApplicable = {
    ...mixed,
    customMaterials: mixed.customMaterials!.map((cm) =>
      cm.id === "c1" ? { ...cm, applicable: true } : cm,
    ),
  };
  assert.equal(getEffectiveMaterials(condApplicable).total, 4);

  // 用户主动采用通用材料模板后纳入 6 项通用项
  const withTpl = { ...mixed, generalTemplateEnabled: true, materialMode: "general_template" as const };
  assert.equal(getEffectiveMaterials(withTpl).total, 9); // 6 通用 + 2 必交 + 1 自建
});

test("B19E-4: enhanced detectCatalogDiffDetails compares all 9 snapshot dimensions without mutating user item", () => {
  const { programs } = loadCuratedPrograms(DATA_DIR);
  const ict = programs.find((p) => p.id === "prog-113-2027-ict")!;
  const catalog = toCatalogSnapshots(programs);

  // 构造旧导入快照（故意修改多项，验证精确对比与不静默改写）
  const oldSnap = {
    ...buildImportedOfficialSnapshot(ict, null),
    verifiedAt: "2026-09-01",
    applyEndDate: "2026-09-01",
    applyEndTime: "17:00",
    portalUrl: "https://old.portal.example/login",
    announcementUrl: "https://old.notice.example/1.htm",
    englishRequirement: "旧英语要求",
    rankingRequirement: "旧排名要求",
    requiredMaterials: ["旧材料A"],
  };

  const userItem = makeBaseItem({
    id: `prog-${ict.id}`,
    institutionId: "113",
    schoolName: "中国科学院大学",
    sourceProgramId: ict.id,
    sourceVerifiedAt: "2026-09-01",
    sourceAnnouncementUrl: "https://old.notice.example/1.htm",
    personalDeadline: "2026-09-01",
    note: "不可被改写",
    importedSnapshot: oldSnap,
  });

  const sanitized = sanitizeFollowedList([userItem]) as unknown as FollowedCollegeItem[];
  assert.ok(sanitized[0].importedSnapshot?.requiredMaterials);

  const diffs = detectCatalogDiffDetails(sanitized[0], catalog);
  const fields = new Set(diffs.map((d) => d.field));
  assert.ok(fields.has("applyEnd"));
  assert.ok(fields.has("portalUrl"));
  assert.ok(fields.has("announcementUrl"));
  assert.ok(fields.has("requiredMaterials"));
  assert.ok(fields.has("englishRequirement"));
  assert.ok(fields.has("rankingRequirement"));
  // 用户原始记录保持未变
  assert.equal(sanitized[0].personalDeadline, "2026-09-01");
  assert.equal(sanitized[0].note, "不可被改写");
});

test("B19E-5: CSS keeps 360px bottom sheet specificity, z-index above mobile nav, 3x2 tracker grid, sticky modal actions & hero title sizing", () => {
  const css = fs.readFileSync(path.join(process.cwd(), "app", "globals.css"), "utf8");
  assert.ok(css.includes(".modal-backdrop.modal-center.import-modal-backdrop"));
  assert.ok(css.includes(".tracker-grid-6"));
  assert.ok(css.includes("position: sticky;"));
  assert.ok(css.includes(".program-detail-page .school-detail-hero-text h1"));
  const navMatch = css.match(/\.mobile-bottom-nav\s*\{[^}]*z-index:\s*(\d+)/);
  const modalMatch = css.match(/\.modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/);
  const toastMatch = css.match(/\.toast-banner\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(navMatch && modalMatch && toastMatch);
  assert.ok(Number(modalMatch[1]) > Number(navMatch[1]));
  assert.ok(Number(toastMatch[1]) > Number(modalMatch[1]));
  assert.ok(css.includes(".tracker-grid-time"));
  assert.match(css, /\.tracker-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.material-section\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test("B19E-6: isolated two-session sync simulation handles 409, auto-merge, and mid-merge 409 retry without data loss", () => {
  // 模拟隔离云端版本锁存储（绝不接触生产 Neon）
  let serverVersion = 0;
  let serverItems: FollowedCollegeItem[] = [];
  const serverPut = (items: FollowedCollegeItem[], expectedVersion: number) => {
    if (expectedVersion !== serverVersion) {
      return { status: 409 as const, remoteVersion: serverVersion, remoteItems: structuredClone(serverItems) };
    }
    serverVersion += 1;
    serverItems = structuredClone(items);
    return { status: 200 as const, version: serverVersion };
  };

  const initial = [makeBaseItem({ note: "初始备注", personalDeadline: "2026-07-28" })];
  // Session A 创建同步空间 (v1)
  serverVersion = 1;
  serverItems = structuredClone(initial);
  let sessionABase = structuredClone(initial);
  let sessionALocal = structuredClone(initial);
  let sessionAVersion = 1;

  // Session B 拉取 (v1)
  let sessionBLocal = structuredClone(serverItems);
  let sessionBVersion = 1;

  // 电脑(A)修改备注，手机(B)修改报名截止日期
  sessionALocal = [{ ...sessionALocal[0], note: "电脑备注已更新" }];
  sessionBLocal = [{ ...sessionBLocal[0], personalDeadline: "2027-07-15" }];

  // B 先上传成功 -> v2
  const bPut1 = serverPut(sessionBLocal, sessionBVersion);
  assert.equal(bPut1.status, 200);
  sessionBVersion = bPut1.version;

  // A 尝试上传 -> 409
  const aPut1 = serverPut(sessionALocal, sessionAVersion);
  assert.equal(aPut1.status, 409);

  // 合并提交期间 B 又改了面试日期并推送 -> v3（模拟并发第三次写入）
  sessionBLocal = [{ ...sessionBLocal[0], interviewDate: "2027-07-22" }];
  const bPut2 = serverPut(sessionBLocal, sessionBVersion);
  assert.equal(bPut2.status, 200);
  assert.equal(bPut2.version, 3);

  // A 按 v2 合并并带 expectedVersion=2 提交 -> 再次 409，重新拿回 v3
  const merge1 = applyThreeWaySyncMerge(
    analyzeThreeWaySync(sessionABase, sessionALocal, aPut1.remoteItems),
    {},
  );
  const aPut2 = serverPut(merge1, aPut1.remoteVersion);
  assert.equal(aPut2.status, 409);
  assert.equal(aPut2.remoteVersion, 3);

  // A 基于最新 v3 重新三方合并并提交 expectedVersion=3 -> 200 (v4)
  const merge2 = applyThreeWaySyncMerge(
    analyzeThreeWaySync(sessionABase, sessionALocal, aPut2.remoteItems),
    {},
  );
  const aPut3 = serverPut(merge2, aPut2.remoteVersion);
  assert.equal(aPut3.status, 200);
  assert.equal(aPut3.version, 4);
  sessionABase = structuredClone(merge2);
  sessionAVersion = aPut3.version;
  assert.equal(sessionAVersion, 4);

  // 最终云端记录同时保留了 A 的备注 + B 的报名截止 + B 的面试日期！
  assert.equal(serverItems[0].note, "电脑备注已更新");
  assert.equal(serverItems[0].personalDeadline, "2027-07-15");
  assert.equal(serverItems[0].interviewDate, "2027-07-22");
  assert.equal(sessionABase[0].note, "电脑备注已更新");
});
