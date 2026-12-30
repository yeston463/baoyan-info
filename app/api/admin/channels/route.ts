import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheDeleteKey } from "@/lib/redis";
import { isValidHttpUrl } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_KINDS = new Set(["portal_system", "wechat_mp", "tuimian_column"]);

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const rows = (
    q
      ? await sql`
          SELECT c.id, c.institution_id, i.canonical_name AS school_name,
                 c.channel_kind, c.label, c.value, c.source_note, c.updated_at
          FROM official_channel_meta c
          LEFT JOIN institution i ON i.id = c.institution_id
          WHERE c.institution_id ILIKE ${`%${q}%`}
             OR i.canonical_name ILIKE ${`%${q}%`}
             OR c.label ILIKE ${`%${q}%`}
             OR c.value ILIKE ${`%${q}%`}
          ORDER BY c.updated_at DESC
          LIMIT 200
        `
      : await sql`
          SELECT c.id, c.institution_id, i.canonical_name AS school_name,
                 c.channel_kind, c.label, c.value, c.source_note, c.updated_at
          FROM official_channel_meta c
          LEFT JOIN institution i ON i.id = c.institution_id
          ORDER BY c.updated_at DESC
          LIMIT 200
        `
  ) as Array<Record<string, unknown>>;

  return NextResponse.json(
    {
      data: rows.map((r) => ({
        id: String(r.id),
        institutionId: String(r.institution_id),
        schoolName: String(r.school_name ?? r.institution_id),
        channelKind: String(r.channel_kind),
        label: String(r.label),
        value: String(r.value),
        sourceNote: r.source_note ? String(r.source_note) : null,
        updatedAt: String(r.updated_at),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }

  let body: {
    institutionId?: unknown;
    channelKind?: unknown;
    label?: unknown;
    value?: unknown;
    sourceNote?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const institutionId =
    typeof body.institutionId === "string" ? body.institutionId.trim() : "";
  const channelKind =
    typeof body.channelKind === "string" ? body.channelKind.trim() : "";
  const label =
    typeof body.label === "string" ? body.label.trim().slice(0, 128) : "";
  const value =
    typeof body.value === "string" ? body.value.trim().slice(0, 512) : "";
  const sourceNote =
    typeof body.sourceNote === "string"
      ? body.sourceNote.trim().slice(0, 300) || null
      : null;

  if (!/^\d{3}$/.test(institutionId) || !ALLOWED_KINDS.has(channelKind)) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请提供有效三位院校编号与渠道类型。" },
      { status: 400 },
    );
  }
  if (!label || !value) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请填写渠道名称与链接/公众号名。" },
      { status: 400 },
    );
  }
  if (channelKind !== "wechat_mp" && !isValidHttpUrl(value)) {
    return NextResponse.json(
      { error: "INVALID_URL", message: "报名系统与专栏链接必须以 http:// 或 https:// 开头。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const id = crypto.randomBytes(16).toString("hex");
  const auditId = newAuditId();
  const reason = sourceNote || "后台手动维护";
  const afterJson = JSON.stringify(
    sanitizeAuditPayload({ institutionId, channelKind, label, value, sourceNote }),
  );

  // 单条原子 CTE：渠道写入与 audit_log 处于同一 PostgreSQL 事务中
  const rows = (await sql`
    WITH upserted AS (
      INSERT INTO official_channel_meta
        (id, institution_id, channel_kind, label, value, source_note, updated_at)
      VALUES
        (${id}, ${institutionId}, ${channelKind}, ${label}, ${value}, ${sourceNote}, NOW())
      ON CONFLICT (institution_id, channel_kind, value)
      DO UPDATE SET
        label = EXCLUDED.label,
        source_note = EXCLUDED.source_note,
        updated_at = NOW()
      RETURNING id, institution_id, channel_kind, label, value, source_note, updated_at
    ),
    audit AS (
      INSERT INTO audit_log
        (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
      SELECT
        ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'official_channel.upsert',
        'official_channel_meta', u.id, NULL, ${afterJson}::json, ${reason}, NOW()
      FROM upserted u
      RETURNING id
    )
    SELECT u.id, u.institution_id, u.channel_kind, u.label, u.value, u.source_note, u.updated_at
    FROM upserted u
  `) as Array<Record<string, unknown>>;

  const saved = rows[0];
  const cacheResults = await Promise.all([
    cacheDeleteKey(`ch:v1:${institutionId}`),
    cacheDeleteKey("ch:summary:v2"),
    cacheDeleteKey("ch:summary:v1"),
  ]);
  const cacheCleared = cacheResults.every(Boolean);

  return NextResponse.json({ data: saved, auditId, cacheCleared }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const id = (request.nextUrl.searchParams.get("id") ?? "").trim();
  if (!id || id.length > 64) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const auditId = newAuditId();
  // 单条原子 CTE：删除与 audit_log 同事务
  const deleted = (await sql`
    WITH removed AS (
      DELETE FROM official_channel_meta
      WHERE id = ${id}
      RETURNING id, institution_id, channel_kind, label, value, source_note
    ),
    audit AS (
      INSERT INTO audit_log
        (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
      SELECT
        ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'official_channel.delete',
        'official_channel_meta', r.id,
        json_build_object(
          'id', r.id,
          'institutionId', r.institution_id,
          'channelKind', r.channel_kind,
          'label', r.label,
          'value', r.value,
          'sourceNote', r.source_note
        ),
        NULL, '后台手动移除官方渠道', NOW()
      FROM removed r
      RETURNING id
    )
    SELECT id, institution_id, channel_kind, label, value, source_note
    FROM removed
  `) as Array<Record<string, unknown>>;

  if (deleted.length === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const row = deleted[0];
  const cacheResults = await Promise.all([
    cacheDeleteKey(`ch:v1:${String(row.institution_id)}`),
    cacheDeleteKey("ch:summary:v2"),
    cacheDeleteKey("ch:summary:v1"),
  ]);
  const cacheCleared = cacheResults.every(Boolean);

  return NextResponse.json({ deleted: true, auditId, cacheCleared });
}