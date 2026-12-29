import type { CuratedProgram, MaterialRequirementLevel, ProgramMaterialItem } from "./curated-programs";
import type { MaterialKey } from "./validation";

export const REQUIREMENT_LEVEL_META: Record<
  MaterialRequirementLevel,
  { label: string; badgeClass: string }
> = {
  required: { label: "必交", badgeClass: "tag-accent" },
  optional: { label: "选交", badgeClass: "" },
  conditional: { label: "条件适用", badgeClass: "tag-status-ref" },
  verify: { label: "待核对", badgeClass: "tag-status-warn" },
};

const PROSE_ONLY_RE =
  /^(以.+为准|详见.+|具体.+见.+|按.+要求为准|参见.+)$/;

/**
 * 判断一条材料字符串是否为纯粹的“查看原文/附件”说明文字（不能作为可勾选材料计入分母）。
 */
export function isMaterialProseOnly(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (PROSE_ONLY_RE.test(s)) return true;
  if (/(以官方.+附件.+为准|以.+要求为准|详见官网|详见原文)/.test(s) && !/(成绩单|推荐信|身份证|学生证|简历|自述|陈述|证明|申请表|承诺书|推荐书|报告|论文|证书|计划)/.test(s)) {
    return true;
  }
  return false;
}

/**
 * 推导材料属于必交 / 选交 / 条件适用 / 待核对，绝不将条件或说明项标成无条件必交。
 */
export function classifyMaterialRequirement(raw: string): {
  requirement: MaterialRequirementLevel;
  condition: string | null;
} {
  const s = raw.trim();
  if (/可选|如有|可附/.test(s)) {
    return { requirement: "optional", condition: "有则提供" };
  }
  if (/直博.*需|直博另需|直博通常|部分研究所需|跨专业|校内生免|复试\/录取阶段|可后补|发招办邮箱|协助联系导师/.test(s)) {
    const condMatch = s.match(/（([^）]+)）|\(([^)]+)\)/);
    return {
      requirement: "conditional",
      condition: condMatch ? (condMatch[1] || condMatch[2]) : "满足特定条件时提交",
    };
  }
  if (/其他.+材料|学院细则规定|规定其他|要求材料|在线材料/.test(s)) {
    return { requirement: "verify", condition: "请核对学院原文细则" };
  }
  return { requirement: "required", condition: null };
}

/**
 * 映射到内置 6 项通用材料（仅高置信精确映射，保留原标签供用户查看份数/职称/签章/适用条件）。
 */
export function mapMaterialToBuiltinKey(label: string): MaterialKey | null {
  const s = label.trim();
  if (/成绩单/.test(s) && !/外语|四|六级|英语/.test(s)) return "transcript";
  if (/排名证明/.test(s)) return "rankProof";
  if (/外语|英语|四.?六级|CET/i.test(s) && !/简历/.test(s)) return "english";
  if (/推荐信|推荐书|推荐意见/.test(s)) return "recommendLetters";
  if (/政审|思政品德考核|盖章/.test(s) && !/成绩单|排名|申请表/.test(s)) return "stampSeal";
  if (/邮寄|系统提交/.test(s)) return "submitted";
  return null;
}

/**
 * 提取结构化可勾选材料与纯说明文字（兼容新 materialItems 与旧 materials 字段）。
 */
export function resolveProgramMaterials(
  program: Pick<CuratedProgram, "materials" | "materialItems" | "materialNotice">,
): {
  items: ProgramMaterialItem[];
  notice: string | null;
} {
  if (Array.isArray(program.materialItems)) {
    const notices: string[] = [];
    if (program.materialNotice) notices.push(program.materialNotice);
    const cleanItems: ProgramMaterialItem[] = [];
    for (const mi of program.materialItems) {
      if (isMaterialProseOnly(mi.label)) {
        notices.push(mi.label);
      } else {
        cleanItems.push(mi);
      }
    }
    return {
      items: cleanItems,
      notice: notices.length > 0 ? notices.join("；") : null,
    };
  }

  const items: ProgramMaterialItem[] = [];
  const notices: string[] = [];
  if (program.materialNotice) notices.push(program.materialNotice);

  for (const raw of program.materials ?? []) {
    const clean = raw.trim();
    if (!clean) continue;
    if (isMaterialProseOnly(clean)) {
      notices.push(clean);
      continue;
    }
    const { requirement, condition } = classifyMaterialRequirement(clean);
    items.push({
      label: clean,
      requirement,
      condition,
      originalText: clean,
    });
  }

  return {
    items,
    notice: notices.length > 0 ? notices.join("；") : null,
  };
}
