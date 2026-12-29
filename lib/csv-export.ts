import type { FollowedCollegeItem } from "./validation";
import { getEffectiveMaterials } from "./workbench";

const FORMULA_PREFIX_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * 防止 Excel / WPS CSV 公式注入（DDE / HYPERLINK 等），并按 RFC 4180 转义引号与换行。
 */
export function escapeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateApplicationsCsv(items: FollowedCollegeItem[]): string {
  const headers = [
    "院校编号",
    "院校名称",
    "学院/单位",
    "校区",
    "批次",
    "梯队",
    "申请状态",
    "报名截止(自填)",
    "材料截止(自填)",
    "笔试日期(自填)",
    "面试日期(自填)",
    "面试时段",
    "材料进度",
    "缺失材料",
    "最近巡检日期",
    "报名系统/备注",
    "导入备注",
    "私人备注",
    "来源项目ID",
    "来源批次",
    "官方链接",
  ];

  const rows = [headers.map(escapeCsvCell).join(",")];
  for (const item of items) {
    const mat = getEffectiveMaterials(item);
    const cells = [
      item.institutionId,
      item.schoolName,
      item.unitName,
      item.campusName,
      item.batchLabel ?? "",
      item.tierTag ?? "",
      item.appStatus ?? "",
      item.personalDeadline ?? "",
      item.materialDeadlineDate ?? "",
      item.examDate ?? "",
      item.interviewDate ?? "",
      item.interviewTime ?? "",
      `${mat.done}/${mat.total}`,
      mat.missingLabels.join("、"),
      item.lastCheckedDate ?? "",
      item.portalNote ?? "",
      item.importedNote ?? "",
      item.note ?? "",
      item.sourceProgramId ?? "",
      item.sourceBatchLabel ?? "",
      item.url,
    ];
    rows.push(cells.map(escapeCsvCell).join(","));
  }

  // 带 UTF-8 BOM，确保中文 Windows Excel 直接打开不乱码
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
