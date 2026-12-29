import fs from "node:fs";
import path from "node:path";
import type { CoverageStats, Institution } from "./types";

export type ChannelMetaEntry = {
  id: string;
  channelKind: string;
  label: string;
  value: string;
  sourceNote: string | null;
  sourceUrl?: string | null;
  sourceTitle?: string | null;
  verifiedAt?: string | null;
  lastCheckedAt?: string | null;
  verificationMethod?: string | null;
  availability?: "ok" | "restricted" | "invalid" | "pending_recheck" | string | null;
  wechatId?: string | null;
};

export type ChannelSummaryPayload = {
  totalSchools: number;
  schoolsWithChannel: number;
  schoolsWithPortal: number;
  schoolsWithWechat: number;
  totalChannels: number;
  updatedAt: string | null;
  source: "static" | "database";
  pendingTopSchools: Array<{
    id: string;
    schoolName: string;
    province: string;
    moe985: boolean;
    moe211: boolean;
    doubleFirstClass: boolean;
    hasPortal: boolean;
    hasWechat: boolean;
  }>;
};

export function isLikelyHomepageUrl(url: string | undefined, rootDomain?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const p = parsed.pathname.replace(/\/+$/, "");
    const isRootPath = ["", "/index.html", "/index.htm", "/default.htm", "/index.jsp"].includes(p);
    if (!isRootPath || parsed.search) return false;
    if (!rootDomain) return true;
    const strip = (h: string) => h.trim().toLowerCase().replace(/^www\./, "");
    return strip(parsed.hostname) === strip(rootDomain);
  } catch {
    return false;
  }
}

/**
 * 与数据库采用完全同一套 431 所院校基线、真实 doubleFirstClass 标签与待补规则。
 * 绝不从 moe211 推断 doubleFirstClass。
 */
export function buildStaticCoverageSummary(
  dataDir = path.join(process.cwd(), "public", "data"),
): {
  summary: ChannelSummaryPayload;
  stats: CoverageStats | null;
  coverageUpdatedAt: string | null;
} {
  let allInstitutions: Institution[] = [];
  let stats: CoverageStats | null = null;
  let coverageUpdatedAt: string | null = null;

  try {
    const covRaw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "coverage-index.json"), "utf8"),
    ) as { generatedAt?: string; stats?: CoverageStats; data?: Institution[] };
    allInstitutions = covRaw.data ?? [];
    stats = covRaw.stats ?? null;
    coverageUpdatedAt = covRaw.generatedAt ?? null;
  } catch {
    allInstitutions = [];
  }

  let channelMap: Record<string, ChannelMetaEntry[]> = {};
  let channelUpdatedAt: string | null = null;
  try {
    const chRaw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "official-channels.json"), "utf8"),
    ) as { updatedAt?: string; data?: Record<string, ChannelMetaEntry[]> };
    channelMap = chRaw.data ?? {};
    channelUpdatedAt = chRaw.updatedAt ?? null;
  } catch {
    channelMap = {};
  }

  const portalSet = new Set<string>();
  const wechatSet = new Set<string>();
  const anyChannelSet = new Set<string>();
  let totalChannels = 0;

  for (const [iid, list] of Object.entries(channelMap)) {
    if (!Array.isArray(list) || list.length === 0) continue;
    anyChannelSet.add(iid);
    totalChannels += list.length;
    if (list.some((x) => x.channelKind === "portal_system")) portalSet.add(iid);
    if (list.some((x) => x.channelKind === "wechat_mp")) wechatSet.add(iid);
  }

  const pendingTopSchools = allInstitutions
    .filter((i) => !anyChannelSet.has(i.id))
    .sort((a, b) => {
      if (a.moe985 !== b.moe985) return a.moe985 ? -1 : 1;
      if (a.moe211 !== b.moe211) return a.moe211 ? -1 : 1;
      if (Boolean(a.doubleFirstClass) !== Boolean(b.doubleFirstClass)) {
        return a.doubleFirstClass ? -1 : 1;
      }
      return a.id.localeCompare(b.id);
    })
    .slice(0, 20)
    .map((i) => ({
      id: i.id,
      schoolName: i.currentDisplayName ?? i.canonicalName,
      province: i.province,
      moe985: Boolean(i.moe985),
      moe211: Boolean(i.moe211),
      doubleFirstClass: Boolean(i.doubleFirstClass),
      hasPortal: portalSet.has(i.id),
      hasWechat: wechatSet.has(i.id),
    }));

  return {
    stats,
    coverageUpdatedAt,
    summary: {
      totalSchools: allInstitutions.length || 431,
      schoolsWithChannel: anyChannelSet.size,
      schoolsWithPortal: portalSet.size,
      schoolsWithWechat: wechatSet.size,
      totalChannels,
      updatedAt: channelUpdatedAt ?? coverageUpdatedAt,
      source: "static",
      pendingTopSchools,
    },
  };
}
