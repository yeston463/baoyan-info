import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { checkRateLimit } from "@/lib/redis";
import {
  normalizeSyncCode,
  sanitizeFollowedList,
  SYNC_CODE_REGEX,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function hashSyncCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function generateSyncCode(): string {
  const bytes = crypto.randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `BY-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "当前未连接数据库。" },
      { status: 503 },
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:sync:get:${ip}`, 25, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "拉取过于频繁，请 10 分钟后再试。" },
      { status: 429 },
    );
  }

  const { code: rawCode } = await context.params;
  const code = normalizeSyncCode(rawCode);
  if (!SYNC_CODE_REGEX.test(code)) {
    return NextResponse.json(
      { error: "INVALID_CODE", message: "同步码格式应为 BY-XXXX-XXXX。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const hash = hashSyncCode(code);
  const rows = (await sql`
    SELECT payload_json, version, updated_at
    FROM follow_sync_space
    WHERE sync_code_hash = ${hash}
    LIMIT 1
  `) as Array<{ payload_json: unknown; version: number; updated_at: string }>;

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "未找到该同步码对应的云端清单。" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    items: Array.isArray(rows[0].payload_json) ? rows[0].payload_json : [],
    version: Number(rows[0].version ?? 1),
    updatedAt: rows[0].updated_at,
  });
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "当前未连接数据库。" },
      { status: 503 },
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:sync:put:${ip}`, 30, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "同步写入过于频繁，请稍后再试。" },
      { status: 429 },
    );
  }

  const { code: rawCode } = await context.params;
  const code = normalizeSyncCode(rawCode);
  if (!SYNC_CODE_REGEX.test(code)) {
    return NextResponse.json(
      { error: "INVALID_CODE", message: "同步码格式应为 BY-XXXX-XXXX。" },
      { status: 400 },
    );
  }

  let body: { items?: unknown; expectedVersion?: unknown; force?: unknown };
  try {
    body = (await request.json()) as {
      items?: unknown;
      expectedVersion?: unknown;
      force?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "请求格式无效。" },
      { status: 400 },
    );
  }

  const items = sanitizeFollowedList(body.items ?? []);
  const serialized = JSON.stringify(items);
  if (serialized.length > 262_144) {
    return NextResponse.json(
      { error: "PAYLOAD_TOO_LARGE", message: "关注清单超过 256 KB 上限。" },
      { status: 413 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const hash = hashSyncCode(code);
  const expectedVersion =
    typeof body.expectedVersion === "number" && Number.isInteger(body.expectedVersion)
      ? body.expectedVersion
      : null;
  const force = Boolean(body.force);

  // 乐观锁：如传入 expectedVersion 且未强制覆盖，先检测云端是否已被另一端修改
  if (expectedVersion !== null && !force) {
    const existing = (await sql`
      SELECT payload_json, version, updated_at
      FROM follow_sync_space
      WHERE sync_code_hash = ${hash}
      LIMIT 1
    `) as Array<{ payload_json: unknown; version: number; updated_at: string }>;
    if (existing.length === 0) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "未找到该同步码对应的云端清单。" },
        { status: 404 },
      );
    }
    const remoteVersion = Number(existing[0].version ?? 1);
    if (remoteVersion !== expectedVersion) {
      return NextResponse.json(
        {
          error: "VERSION_CONFLICT",
          message: `云端已有更新版本（v${remoteVersion}，当前本地基准 v${expectedVersion}），请先拉取合并或选择强制覆盖。`,
          remoteVersion,
          remoteUpdatedAt: existing[0].updated_at,
          remoteItems: Array.isArray(existing[0].payload_json)
            ? existing[0].payload_json
            : [],
        },
        { status: 409 },
      );
    }
  }

  const rows = (await sql`
    UPDATE follow_sync_space
    SET payload_json = ${serialized}::json,
        version = version + 1,
        updated_at = NOW()
    WHERE sync_code_hash = ${hash}
    RETURNING version, updated_at
  `) as Array<{ version: number; updated_at: string }>;

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "未找到该同步码对应的云端清单。" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    version: Number(rows[0].version ?? 1),
    updatedAt: rows[0].updated_at,
    itemCount: items.length,
  });
}

/**
 * POST /api/sync/[code] — 轮换同步码并吊销旧码（原数据无缝迁移至新码）
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:sync:rotate:${ip}`, 8, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "操作过于频繁，请稍后再试。" },
      { status: 429 },
    );
  }

  const { code: rawCode } = await context.params;
  const oldCode = normalizeSyncCode(rawCode);
  if (!SYNC_CODE_REGEX.test(oldCode)) {
    return NextResponse.json({ error: "INVALID_CODE" }, { status: 400 });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const oldHash = hashSyncCode(oldCode);
  const newCode = generateSyncCode();
  const newHash = hashSyncCode(newCode);

  const rows = (await sql`
    UPDATE follow_sync_space
    SET sync_code_hash = ${newHash},
        version = version + 1,
        updated_at = NOW()
    WHERE sync_code_hash = ${oldHash}
    RETURNING version, updated_at
  `) as Array<{ version: number; updated_at: string }>;

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "未找到原同步码。" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    code: newCode,
    version: Number(rows[0].version ?? 1),
    updatedAt: rows[0].updated_at,
  });
}

/**
 * DELETE /api/sync/[code] — 彻底删除云端同步数据（不可恢复）
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:sync:del:${ip}`, 10, 600);
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const { code: rawCode } = await context.params;
  const code = normalizeSyncCode(rawCode);
  if (!SYNC_CODE_REGEX.test(code)) {
    return NextResponse.json({ error: "INVALID_CODE" }, { status: 400 });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const hash = hashSyncCode(code);
  const rows = (await sql`
    DELETE FROM follow_sync_space
    WHERE sync_code_hash = ${hash}
    RETURNING sync_code_hash
  `) as Array<{ sync_code_hash: string }>;

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "云端已无该同步码记录。" },
      { status: 404 },
    );
  }

  return NextResponse.json({ deleted: true });
}
