import fs from "node:fs";
import path from "node:path";
import type { SearchableSchool } from "./directory-search";

let cachedSchools: SearchableSchool[] | null = null;

/**
 * 服务端读取并缓存全量 431 所推免院校搜索索引（仅含编号、校名、更名与别名），
 * 供 /programs、/saved 与 /api/updates 共享同一份别名词典，避免多份副本漂移。
 */
export function loadSearchableSchools(
  dataDir = path.join(process.cwd(), "public", "data"),
): SearchableSchool[] {
  const isDefaultDir = dataDir === path.join(process.cwd(), "public", "data");
  if (isDefaultDir && cachedSchools) return cachedSchools;
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "coverage-index.json"), "utf8"),
    ) as {
      data?: Array<{
        id: string;
        canonicalName: string;
        currentDisplayName?: string;
        aliases?: string[];
      }>;
    };
    const list: SearchableSchool[] = (raw.data ?? []).map((row) => ({
      id: String(row.id),
      canonicalName: String(row.canonicalName),
      currentDisplayName: row.currentDisplayName ? String(row.currentDisplayName) : undefined,
      aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : [],
    }));
    if (isDefaultDir) cachedSchools = list;
    return list;
  } catch {
    return [];
  }
}
