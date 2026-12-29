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

function hashSyncCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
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
  const rl = await checkRateLimit(`rl:sync:get:${ip}`, 40, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "拉取过于频繁，请稍后再试。" },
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

  let body: { items?: unknown };
  try {
    body = (await request.json()) as { items?: unknown };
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
