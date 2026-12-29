import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { checkRateLimit } from "@/lib/redis";
import { sanitizeFollowedList } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateSyncCode(): string {
  const bytes = crypto.randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `BY-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function hashSyncCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export async function POST(request: NextRequest) {
  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "当前未连接数据库，无法开启云同步。" },
      { status: 503 },
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:sync:create:${ip}`, 10, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "创建同步码过于频繁，请稍后再试。" },
      { status: 429 },
    );
  }

  let body: { items?: unknown } = {};
  try {
    body = (await request.json()) as { items?: unknown };
  } catch {
    body = {};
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
  if (!sql) {
    return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });
  }

  const code = generateSyncCode();
  const hash = hashSyncCode(code);

  const rows = (await sql`
    INSERT INTO follow_sync_space (sync_code_hash, payload_json, version, created_at, updated_at)
    VALUES (${hash}, ${serialized}::json, 1, NOW(), NOW())
    RETURNING version, updated_at
  `) as Array<{ version: number; updated_at: string }>;

  return NextResponse.json(
    {
      code,
      version: rows[0]?.version ?? 1,
      updatedAt: rows[0]?.updated_at ?? new Date().toISOString(),
      itemCount: items.length,
    },
    { status: 201 },
  );
}
