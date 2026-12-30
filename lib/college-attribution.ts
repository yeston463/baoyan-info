import fs from "node:fs";
import path from "node:path";

export type AttributionLevel = "college" | "school" | "institute" | "unknown";
export type AttributionMethod =
  | "manual_override"
  | "url_host"
  | "title_exact"
  | "school_default"
  | "unknown_explicit";

export type CollegeLookupEntry = {
  h: Record<string, [string, string]>; // host -> [unitId, unitName]
  n: Array<[string, string]>; // sorted longest-first: [unitId, unitName]
};

export type CollegeLookupMap = Record<string, CollegeLookupEntry>;

export type CollegeAttributionResult = {
  collegeUnitId: string | null;
  collegeName: string | null;
  attributionLevel: AttributionLevel;
  attributionMethod: AttributionMethod;
};

let cachedLookup: CollegeLookupMap | null = null;

export function loadCollegeLookup(
  dataDir = path.join(process.cwd(), "public", "data"),
): CollegeLookupMap {
  if (cachedLookup) return cachedLookup;
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "college-hosts.json"), "utf8"),
    ) as { data?: CollegeLookupMap };
    cachedLookup = raw.data ?? {};
  } catch {
    cachedLookup = {};
  }
  return cachedLookup;
}

function normalizeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * 可靠的公告 → 学院归属识别（宁缺毋滥）：
 * 1. url_host：articleUrl 或 sourceUrl 域名唯一指向该校某二级学院独立站点（排除校级/研招域名）。
 * 2. title_exact：标题包含该校唯一匹配的二级学院全称（长度 >= 4，最长优先；多学院并列命中时不猜测）。
 * 3. school_default：无法可靠判断时保持学校级公告，不臆断学院。
 */
export function attributeUpdateToCollege(
  record: { institutionId: string; articleUrl: string; sourceUrl: string; title: string },
  lookup: CollegeLookupMap,
): CollegeAttributionResult {
  const schoolEntry = lookup[record.institutionId];
  if (!schoolEntry) {
    return {
      collegeUnitId: null,
      collegeName: null,
      attributionLevel: "school",
      attributionMethod: "school_default",
    };
  }

  // 1. 独立子域名精确归属（优先 articleUrl，其次 sourceUrl）
  for (const rawUrl of [record.articleUrl, record.sourceUrl]) {
    const host = normalizeHost(rawUrl);
    if (!host) continue;
    const hit = schoolEntry.h[host];
    if (hit) {
      return {
        collegeUnitId: hit[0],
        collegeName: hit[1],
        attributionLevel: "college",
        attributionMethod: "url_host",
      };
    }
  }

  // 2. 标题中精确包含唯一学院全称（排除"各学院"等通配通知）
  const title = record.title.trim();
  if (title && !/各学院|各院系|各培养单位|全校/.test(title)) {
    const hits: Array<[string, string]> = [];
    for (const entry of schoolEntry.n) {
      const [, unitName] = entry;
      if (unitName.length >= 4 && title.includes(unitName)) {
        // 如果已被更长命中包含，则跳过子串重复
        if (hits.some((h) => h[1].includes(unitName))) continue;
        hits.push(entry);
      }
    }
    if (hits.length === 1) {
      return {
        collegeUnitId: hits[0][0],
        collegeName: hits[0][1],
        attributionLevel: "college",
        attributionMethod: "title_exact",
      };
    }
  }

  return {
    collegeUnitId: null,
    collegeName: null,
    attributionLevel: "school",
    attributionMethod: "school_default",
  };
}
