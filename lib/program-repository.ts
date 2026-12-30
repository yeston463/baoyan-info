import fs from "node:fs";
import path from "node:path";
import type { CuratedProgram } from "./curated-programs";
import { getNeonSql, isNeonConfigured } from "./neon";
import {
  compareProgramsShadow,
  parseAndVerifySnapshotJson,
  resolvePublicProgramsSafe,
  type ProgramsReadMode,
} from "./programs-snapshot";
import { cacheGetJson, cacheSetJson, getCacheGeneration } from "./redis";

export type ShadowAuditReport = {
  checkedAt: string;
  mode: ProgramsReadMode;
  dbAvailable: boolean;
  staticCount: number;
  dbPublishedCount: number;
  dbUnpublishedCount: number;
  matched: boolean;
  onlyInStatic: string[];
  onlyInDb: string[];
  fieldMismatches: Array<{ id: string; fields: string[] }>;
  linkMismatches: Array<{ id: string; staticCount: number; dbCount: number }>;
  error?: string;
};

export type PublicProgramsResult = {
  mode: ProgramsReadMode;
  source: "db" | "snapshot" | "paused_outage" | "paused_corrupt" | "paused_stale";
  programs: CuratedProgram[];
  unpublishedIds: string[];
  pilotScope: string;
  updatedAt: string;
  shadowReport?: ShadowAuditReport;
};

export type PublicProgramLookupResult =
  | {
      status: "found";
      program: CuratedProgram;
      siblings: CuratedProgram[];
      source: PublicProgramsResult["source"];
      mode: ProgramsReadMode;
    }
  | {
      status: "unpublished";
      source: PublicProgramsResult["source"];
      mode: ProgramsReadMode;
    }
  | {
      status: "not_found";
      source: PublicProgramsResult["source"];
      mode: ProgramsReadMode;
    };

let lastShadowReport: ShadowAuditReport | null = null;
const knownUnpublishedCache = new Set<string>();

export function getProgramsReadMode(raw = process.env.PROGRAMS_READ_MODE): ProgramsReadMode {
  const clean = (raw ?? "static").trim().toLowerCase();
  if (clean === "db" || clean === "shadow") return clean;
  return "static";
}

export function getLastShadowReport(): ShadowAuditReport | null {
  return lastShadowReport;
}

export function resetRepositoryCachesForTest(): void {
  lastShadowReport = null;
  knownUnpublishedCache.clear();
}

function loadGeoMap(dataDir: string): Map<string, { province: string; city: string }> {
  const map = new Map<string, { province: string; city: string }>();
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "coverage-index.json"), "utf8"),
    ) as { data?: Array<{ id: string; province?: string; city?: string }> };
    for (const row of raw.data ?? []) {
      map.set(row.id, {
        province: String(row.province ?? ""),
        city: String(row.city ?? ""),
      });
    }
  } catch {
    // ignore missing coverage index
  }
  return map;
}

function hydrateProgramGeo(
  p: CuratedProgram,
  geoMap: Map<string, { province: string; city: string }>,
): CuratedProgram {
  const geo = geoMap.get(p.institutionId);
  return {
    ...p,
    province: p.province ?? geo?.province ?? "",
    city: p.city ?? geo?.city ?? "",
    timezone: p.timezone ?? "Asia/Shanghai",
    sourceStatus: p.sourceStatus ?? "verified",
  };
}

function readStaticSnapshotText(dataDir: string): string | null {
  try {
    return fs.readFileSync(path.join(dataDir, "curated-programs.json"), "utf8");
  } catch {
    return null;
  }
}

export async function fetchPublishedProgramsFromDb(): Promise<{
  ok: true;
  published: CuratedProgram[];
  unpublishedIds: string[];
  publishedLinkCounts: Map<string, number>;
} | { ok: false; error: string }> {
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return { ok: false, error: "DB_UNCONFIGURED" };
  }

  try {
    // 严格只读取 status='published' 的 published_version_id，绝不读取草稿！
    const rows = (await sql`
      SELECT p.id, p.status, p.published_at,
             pv.payload_json AS published_payload,
             COALESCE(
               (SELECT COUNT(*)::int FROM program_announcement pa
                WHERE pa.program_id = p.id AND pa.scope = 'published'),
               0
             ) AS pub_link_count
      FROM curated_program p
      LEFT JOIN curated_program_version pv ON pv.id = p.published_version_id
      WHERE p.status IN ('published', 'unpublished', 'archived')
      ORDER BY p.institution_id ASC, p.id ASC
    `) as Array<Record<string, unknown>>;

    const dataDir = path.join(process.cwd(), "public", "data");
    const geoMap = loadGeoMap(dataDir);
    const published: CuratedProgram[] = [];
    const unpublishedIds: string[] = [];
    const publishedLinkCounts = new Map<string, number>();

    for (const r of rows) {
      const id = String(r.id);
      const status = String(r.status);
      if (status === "unpublished" || status === "archived") {
        unpublishedIds.push(id);
        knownUnpublishedCache.add(id);
        continue;
      }
      if (status === "published" && r.published_payload) {
        const pl = hydrateProgramGeo(r.published_payload as CuratedProgram, geoMap);
        published.push(pl);
        publishedLinkCounts.set(id, Number(r.pub_link_count ?? 0));
        knownUnpublishedCache.delete(id);
      }
    }

    return { ok: true, published, unpublishedIds, publishedLinkCounts };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "DB_QUERY_FAILED",
    };
  }
}

export async function getPublicPrograms(options?: {
  mode?: ProgramsReadMode;
  dataDir?: string;
  skipCache?: boolean;
  requireFreshApprovalOnDbOutage?: boolean;
}): Promise<PublicProgramsResult> {
  const mode = options?.mode ?? getProgramsReadMode();
  const dataDir = options?.dataDir ?? path.join(process.cwd(), "public", "data");
  const rawSnapshotText = readStaticSnapshotText(dataDir);
  const geoMap = loadGeoMap(dataDir);

  let pilotScope = "已发布结构化招生项目目录";
  let updatedAt = "";
  if (rawSnapshotText) {
    const metaParsed = parseAndVerifySnapshotJson(rawSnapshotText);
    if (metaParsed.ok) {
      pilotScope = metaParsed.snapshot.pilotScope ?? pilotScope;
      updatedAt = metaParsed.snapshot.updatedAt ?? updatedAt;
      for (const id of metaParsed.snapshot.unpublishedIds) {
        knownUnpublishedCache.add(id);
      }
    }
  }

  // static 模式：纯静态只读快照（过滤 unpublishedIds，不访问数据库）
  if (mode === "static") {
    const safe = resolvePublicProgramsSafe({
      mode: "static",
      dbAvailable: false,
      knownUnpublishedIds: Array.from(knownUnpublishedCache),
      rawSnapshotText,
    });
    return {
      mode,
      source: safe.source,
      programs: safe.programs.map((p) => hydrateProgramGeo(p, geoMap)),
      unpublishedIds: safe.unpublishedIds,
      pilotScope,
      updatedAt,
    };
  }

  // db 模式优先尝试 Redis 代际缓存（Redis 不可用时自动 fail-open 查 DB）
  const gen = mode === "db" && !options?.skipCache ? await getCacheGeneration("programs") : 0;
  const cacheKey = `prog:pub:v1:g${gen}`;
  if (mode === "db" && !options?.skipCache) {
    const cached = await cacheGetJson<PublicProgramsResult>(cacheKey);
    if (cached && Array.isArray(cached.programs) && Array.isArray(cached.unpublishedIds)) {
      for (const id of cached.unpublishedIds) knownUnpublishedCache.add(id);
      return cached;
    }
  }

  const dbRes = await fetchPublishedProgramsFromDb();

  if (mode === "shadow") {
    const safe = resolvePublicProgramsSafe({
      mode: "shadow",
      dbAvailable: dbRes.ok,
      dbPublished: dbRes.ok ? dbRes.published : undefined,
      dbUnpublishedIds: dbRes.ok ? dbRes.unpublishedIds : undefined,
      knownUnpublishedIds: Array.from(knownUnpublishedCache),
      rawSnapshotText,
    });
    const hydratedStatic = safe.programs.map((p) => hydrateProgramGeo(p, geoMap));
    const linkMismatches: Array<{ id: string; staticCount: number; dbCount: number }> = [];
    if (dbRes.ok) {
      for (const sp of hydratedStatic) {
        const staticCount =
          (sp.announcementUrl ? 1 : 0) +
          (sp.relatedLinks ?? []).filter(
            (rel) => rel?.url && rel.url !== sp.announcementUrl,
          ).length;
        const dbCount = dbRes.publishedLinkCounts.get(sp.id);
        if (dbCount !== undefined && dbCount !== staticCount) {
          linkMismatches.push({ id: sp.id, staticCount, dbCount });
        }
      }
    }
    const diff = dbRes.ok
      ? compareProgramsShadow(hydratedStatic, dbRes.published)
      : {
          staticCount: hydratedStatic.length,
          dbCount: 0,
          matched: false,
          onlyInStatic: [],
          onlyInDb: [],
          fieldMismatches: [],
        };
    const report: ShadowAuditReport = {
      checkedAt: new Date().toISOString(),
      mode,
      dbAvailable: dbRes.ok,
      staticCount: hydratedStatic.length,
      dbPublishedCount: dbRes.ok ? dbRes.published.length : 0,
      dbUnpublishedCount: dbRes.ok ? dbRes.unpublishedIds.length : 0,
      matched: dbRes.ok && diff.matched && linkMismatches.length === 0,
      onlyInStatic: diff.onlyInStatic,
      onlyInDb: diff.onlyInDb,
      fieldMismatches: diff.fieldMismatches,
      linkMismatches,
      error: dbRes.ok ? undefined : dbRes.error,
    };
    lastShadowReport = report;
    // shadow 模式严格返回静态 JSON，不将草稿或 DB 未切换内容返回学生端
    return {
      mode,
      source: safe.source,
      programs: hydratedStatic,
      unpublishedIds: safe.unpublishedIds,
      pilotScope,
      updatedAt,
      shadowReport: report,
    };
  }

  // mode === 'db'
  const requireFresh =
    options?.requireFreshApprovalOnDbOutage ??
    process.env.PROGRAMS_STRICT_DB === "1";
  const rawMaxAgeHours = Number.parseFloat(
    process.env.PROGRAMS_MAX_SNAPSHOT_AGE_HOURS ?? "",
  );
  const maxSnapshotAgeMs =
    Number.isFinite(rawMaxAgeHours) && rawMaxAgeHours > 0
      ? rawMaxAgeHours * 3600 * 1000
      : undefined;

  const safe = resolvePublicProgramsSafe({
    mode: "db",
    dbAvailable: dbRes.ok,
    dbPublished: dbRes.ok ? dbRes.published : undefined,
    dbUnpublishedIds: dbRes.ok ? dbRes.unpublishedIds : undefined,
    knownUnpublishedIds: Array.from(knownUnpublishedCache),
    rawSnapshotText,
    requireFreshApprovalOnDbOutage: requireFresh,
    maxSnapshotAgeMs,
  });

  const result: PublicProgramsResult = {
    mode,
    source: safe.source,
    programs: safe.programs.map((p) => hydrateProgramGeo(p, geoMap)),
    unpublishedIds: safe.unpublishedIds,
    pilotScope,
    updatedAt: dbRes.ok ? new Date().toISOString().slice(0, 10) : updatedAt,
  };

  if (dbRes.ok && !options?.skipCache) {
    await cacheSetJson(cacheKey, result, 120);
  }
  return result;
}

export async function getPublicProgramById(
  id: string,
  options?: {
    mode?: ProgramsReadMode;
    dataDir?: string;
    skipCache?: boolean;
  },
): Promise<PublicProgramLookupResult> {
  const pub = await getPublicPrograms(options);
  if (pub.unpublishedIds.includes(id)) {
    return { status: "unpublished", source: pub.source, mode: pub.mode };
  }
  const program = pub.programs.find((p) => p.id === id);
  if (!program) {
    return { status: "not_found", source: pub.source, mode: pub.mode };
  }
  const siblings = pub.programs.filter(
    (p) => p.institutionId === program.institutionId && p.id !== program.id,
  );
  return {
    status: "found",
    program,
    siblings,
    source: pub.source,
    mode: pub.mode,
  };
}
