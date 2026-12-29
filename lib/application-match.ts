import type { FollowedCollegeItem } from "./validation";

export function normalizeSourceUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    u.hash = "";
    const cleanedPath = u.pathname.replace(/\/+$/, "");
    u.pathname = cleanedPath || "/";
    return u.toString();
  } catch {
    return s.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

export function buildAnnouncementSourceKey(
  institutionId: string,
  articleUrl: string,
): string {
  return `update:${institutionId.trim()}:${normalizeSourceUrl(articleUrl)}`;
}

export function buildProgramSourceKey(programId: string): string {
  return `program:${programId.trim()}`;
}

export function isStructuredProgramKey(sourceKey?: string | null): boolean {
  return Boolean(sourceKey && sourceKey.startsWith("program:"));
}

/**
 * 稳定项目匹配与防错误去重：
 * 1. 若提供 entryId，优先按精确 ID 匹配。
 * 2. 若提供 sourceKey，优先按精确 sourceKey 匹配。
 * 3. 关键修复：结构化招生项目（sourceKey 以 "program:" 开头）严禁仅凭共用研招官网 URL
 *    与其他项目或校级关注记录合并；仅允许精确 ID 或精确 sourceKey 去重。
 * 4. 公告/历史记录才允许在缺少 sourceKey 的旧数据上按 (institutionId, normalizedUrl) 兼容去重，
 *    且排除 "::b-" 多批次克隆与 "program:" 结构化项目。
 */
export function matchApplicationBySource(
  items: readonly FollowedCollegeItem[],
  params: {
    entryId?: string;
    institutionId: string;
    url: string;
    sourceKey?: string;
  },
): FollowedCollegeItem | undefined {
  const { entryId, institutionId, url, sourceKey } = params;
  const normUrl = normalizeSourceUrl(url);
  const incomingIsProgram = isStructuredProgramKey(sourceKey);
  const effectiveKey =
    sourceKey || (normUrl ? buildAnnouncementSourceKey(institutionId, normUrl) : "");

  if (entryId) {
    const byId = items.find((i) => i.id === entryId);
    if (byId) return byId;
  }

  if (effectiveKey) {
    const byKey = items.find((i) => i.sourceKey && i.sourceKey === effectiveKey);
    if (byKey) return byKey;
  }

  if (incomingIsProgram || !normUrl) {
    return undefined;
  }

  return items.find((item) => {
    if (item.id.includes("::b-")) return false;
    if (isStructuredProgramKey(item.sourceKey)) return false;
    if (sourceKey && item.sourceKey && item.sourceKey !== sourceKey) return false;
    return item.institutionId === institutionId && normalizeSourceUrl(item.url) === normUrl;
  });
}
