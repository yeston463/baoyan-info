import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CuratedProgram } from "./curated-programs";

export type ProgramsReadMode = "static" | "shadow" | "db";

export type PublicProgramsSnapshot = {
  schemaVersion: 2;
  snapshotVersion: string;
  generatedAt: string;
  batchId: string;
  pilotScope: string;
  updatedAt: string;
  count: number;
  sha256: string;
  /** 明确下架/撤回的项目 ID 黑名单：任何静态回退均不得复活这些项目 */
  unpublishedIds: string[];
  programs: CuratedProgram[];
};

const FORBIDDEN_SNAPSHOT_KEY_RE =
  /(token|secret|password|cookie|sync_?code|email_ciphertext|private_?key|draft)/i;

export function computeProgramsDigest(programs: ReadonlyArray<CuratedProgram>): string {
  const canonical = JSON.stringify(
    [...programs].sort((a, b) => a.id.localeCompare(b.id)),
  );
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

function assertNoForbiddenKeys(obj: unknown, pathLabel = "root"): void {
  if (obj === null || obj === undefined || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoForbiddenKeys(item, `${pathLabel}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_SNAPSHOT_KEY_RE.test(k)) {
      throw new Error(`快照安全校验失败：检测到禁止字段 ${pathLabel}.${k}`);
    }
    assertNoForbiddenKeys(v, `${pathLabel}.${k}`);
  }
}

/**
 * 构建只读公开快照（仅允许 status='published'，绝不包含草稿、凭据或私人数据）。
 */
export function buildPublicProgramsSnapshot(input: {
  rows: Array<{ id: string; status: string; payload: CuratedProgram }>;
  batchId: string;
  snapshotVersion: string;
  pilotScope?: string;
  generatedAt?: string;
}): PublicProgramsSnapshot {
  const published: CuratedProgram[] = [];
  const unpublishedIds = new Set<string>();
  const seenIds = new Set<string>();

  for (const r of input.rows) {
    if (r.status === "unpublished" || r.status === "archived") {
      unpublishedIds.add(r.id);
      continue;
    }
    if (r.status !== "published") {
      // draft / pending_review 严禁进入公开快照
      continue;
    }
    if (seenIds.has(r.id)) {
      throw new Error(`快照校验失败：发现重复项目 ID ${r.id}`);
    }
    seenIds.add(r.id);
    assertNoForbiddenKeys(r.payload, r.id);
    published.push(r.payload);
  }

  published.sort((a, b) => a.institutionId.localeCompare(b.institutionId) || a.id.localeCompare(b.id));
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const sha256 = computeProgramsDigest(published);

  return {
    schemaVersion: 2,
    snapshotVersion: input.snapshotVersion,
    generatedAt,
    batchId: input.batchId,
    pilotScope: input.pilotScope ?? "已发布结构化招生项目单向只读快照",
    updatedAt: generatedAt.slice(0, 10),
    count: published.length,
    sha256,
    unpublishedIds: Array.from(unpublishedIds).sort(),
    programs: published,
  };
}

/**
 * 安全解析快照 JSON（校验结构与 SHA-256，防止损坏快照静默上线）。
 */
export function parseAndVerifySnapshotJson(rawText: string): {
  ok: true;
  snapshot: Partial<PublicProgramsSnapshot> & { programs: CuratedProgram[]; unpublishedIds: string[] };
} | { ok: false; reason: string } {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || !Array.isArray(parsed.programs)) {
      return { ok: false, reason: "missing_programs_array" };
    }
    const programs = parsed.programs as CuratedProgram[];
    const unpublishedIds = Array.isArray(parsed.unpublishedIds)
      ? parsed.unpublishedIds.map(String)
      : [];
    if (typeof parsed.sha256 === "string" && parsed.sha256.length === 64) {
      const actual = computeProgramsDigest(programs);
      if (actual !== parsed.sha256) {
        return { ok: false, reason: "sha256_mismatch" };
      }
    }
    return {
      ok: true,
      snapshot: {
        ...(parsed as Partial<PublicProgramsSnapshot>),
        programs,
        unpublishedIds,
      },
    };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

/**
 * 原子写入快照文件：先写同目录 .tmp，校验可读与 SHA-256，再 rename 替换；失败保留上一份有效快照。
 */
export function writeSnapshotAtomically(
  targetPath: string,
  snapshot: PublicProgramsSnapshot,
  opts?: { injectFailureBeforeRename?: boolean },
): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = JSON.stringify(snapshot, null, 2);

  try {
    const check = parseAndVerifySnapshotJson(serialized);
    if (!check.ok) {
      throw new Error(`快照序列化校验失败：${check.reason}`);
    }
    fs.writeFileSync(tmpPath, serialized, "utf8");
    if (opts?.injectFailureBeforeRename) {
      throw new Error("simulated atomic replace failure");
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

/**
 * 影子对比：逐 ID 与字段哈希比较静态基线与数据库已发布版本。
 */
export function compareProgramsShadow(
  staticPrograms: ReadonlyArray<CuratedProgram>,
  dbPrograms: ReadonlyArray<CuratedProgram>,
) {
  const sMap = new Map(staticPrograms.map((p) => [p.id, p]));
  const dMap = new Map(dbPrograms.map((p) => [p.id, p]));
  const onlyInStatic: string[] = [];
  const onlyInDb: string[] = [];
  const fieldMismatches: Array<{ id: string; fields: string[] }> = [];

  for (const [id, sp] of sMap.entries()) {
    const dp = dMap.get(id);
    if (!dp) {
      onlyInStatic.push(id);
      continue;
    }
    const keys = new Set([...Object.keys(sp), ...Object.keys(dp)]);
    const diffFields: string[] = [];
    for (const k of keys) {
      if (JSON.stringify((sp as Record<string, unknown>)[k] ?? null) !== JSON.stringify((dp as Record<string, unknown>)[k] ?? null)) {
        diffFields.push(k);
      }
    }
    if (diffFields.length > 0) fieldMismatches.push({ id, fields: diffFields.sort() });
  }
  for (const id of dMap.keys()) {
    if (!sMap.has(id)) onlyInDb.push(id);
  }

  return {
    staticCount: staticPrograms.length,
    dbCount: dbPrograms.length,
    matched: onlyInStatic.length === 0 && onlyInDb.length === 0 && fieldMismatches.length === 0,
    onlyInStatic: onlyInStatic.sort(),
    onlyInDb: onlyInDb.sort(),
    fieldMismatches,
  };
}

/**
 * 公开读取策略（核心安全保证：断库 / 旧快照 / 损坏快照绝不复活已下架项目！）：
 * - mode='static'：读快照并剔除 unpublishedIds。
 * - mode='db'：DB 可用时以 DB 已发布为准，且强制剔除 DB unpublishedIds。
 * - 若 DB 离线且曾启用 db 权威模式（knownUnpublishedIds 或快照缺失/损坏）：
 *   1) 快照有效且未损坏 -> 仅返回未在 knownUnpublishedIds 与 snapshot.unpublishedIds 中的项；
 *   2) 若 `requireFreshApprovalOnDbOutage` 为真且 DB 不可达，无法确认旧内容仍获准公开 -> 暂停返回受影响项！
 */
export function resolvePublicProgramsSafe(input: {
  mode: ProgramsReadMode;
  dbAvailable: boolean;
  dbPublished?: CuratedProgram[];
  dbUnpublishedIds?: string[];
  knownUnpublishedIds?: string[];
  rawSnapshotText?: string | null;
  requireFreshApprovalOnDbOutage?: boolean;
  maxSnapshotAgeMs?: number;
  nowMs?: number;
}): {
  programs: CuratedProgram[];
  unpublishedIds: string[];
  source: "db" | "snapshot" | "paused_outage" | "paused_corrupt" | "paused_stale";
  shadowDiff?: ReturnType<typeof compareProgramsShadow>;
} {
  const blocked = new Set<string>([
    ...(input.knownUnpublishedIds ?? []),
    ...(input.dbUnpublishedIds ?? []),
  ]);

  if (input.mode === "db" && input.dbAvailable && input.dbPublished) {
    return {
      programs: input.dbPublished.filter((p) => !blocked.has(p.id)),
      unpublishedIds: Array.from(blocked).sort(),
      source: "db",
    };
  }

  if (input.mode === "db" && !input.dbAvailable && input.requireFreshApprovalOnDbOutage) {
    // 断库且无法确认旧快照中的项目是否已下架 -> 宁可暂停展示，绝不复活已撤回内容
    return {
      programs: [],
      unpublishedIds: Array.from(blocked).sort(),
      source: "paused_outage",
    };
  }

  if (!input.rawSnapshotText) {
    return {
      programs: [],
      unpublishedIds: Array.from(blocked).sort(),
      source: "paused_corrupt",
    };
  }

  const parsed = parseAndVerifySnapshotJson(input.rawSnapshotText);
  if (!parsed.ok) {
    return {
      programs: [],
      unpublishedIds: Array.from(blocked).sort(),
      source: "paused_corrupt",
    };
  }

  // 当显式要求校验快照新鲜度（如断库回退窗口）时，过期或缺失时间戳的快照采取保守暂停策略
  if (
    input.mode === "db" &&
    !input.dbAvailable &&
    typeof input.maxSnapshotAgeMs === "number" &&
    input.maxSnapshotAgeMs > 0
  ) {
    const genRaw = parsed.snapshot.generatedAt;
    const genMs = typeof genRaw === "string" ? Date.parse(genRaw) : Number.NaN;
    const now = input.nowMs ?? Date.now();
    if (!Number.isFinite(genMs) || now - genMs > input.maxSnapshotAgeMs) {
      return {
        programs: [],
        unpublishedIds: Array.from(blocked).sort(),
        source: "paused_stale",
      };
    }
  }

  for (const id of parsed.snapshot.unpublishedIds) blocked.add(id);
  const safePrograms = parsed.snapshot.programs.filter((p) => !blocked.has(p.id));

  const shadowDiff =
    input.mode === "shadow" && input.dbAvailable && input.dbPublished
      ? compareProgramsShadow(safePrograms, input.dbPublished)
      : undefined;

  return {
    programs: safePrograms,
    unpublishedIds: Array.from(blocked).sort(),
    source: "snapshot",
    shadowDiff,
  };
}
