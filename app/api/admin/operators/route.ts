import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId } from "@/lib/admin-audit";
import {
  authorizeAdminRole,
  getConfiguredEnvOperators,
  isAdminConfigured,
  type AdminRole,
} from "@/lib/admin-auth";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_ROLES = new Set<AdminRole>(["viewer", "editor", "admin"]);

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }

  // 绝不返回 tokenSha256 或任何凭据摘要到前端
  const envOperators = getConfiguredEnvOperators().map((o) => ({
    id: o.id,
    name: o.name,
    role: o.role,
    source: "env_operator" as const,
    enabled: true,
  }));
  if (isAdminConfigured() && process.env.ADMIN_TOKEN?.trim()) {
    envOperators.unshift({
      id: "admin_token",
      name: "超级管理员（环境变量 ADMIN_TOKEN）",
      role: "admin",
      source: "env_operator",
      enabled: true,
    });
  }

  let dbOperators: Array<Record<string, unknown>> = [];
  let migrationRequired = false;
  const sql = getNeonSql();
  if (sql && isNeonConfigured()) {
    try {
      dbOperators = (await sql`
        SELECT id, name, role, enabled, created_by, last_seen_at, row_version, created_at
        FROM admin_operator
        ORDER BY created_at DESC
      `) as Array<Record<string, unknown>>;
    } catch (err) {
      if (isDbSchemaMissingError(err)) migrationRequired = true;
      else throw err;
    }
  }

  return NextResponse.json(
    { envOperators, dbOperators, migrationRequired },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  let body: { id?: unknown; name?: unknown; role?: unknown; token?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id.trim().slice(0, 64) : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 128) : "";
  const role = typeof body.role === "string" ? (body.role.trim() as AdminRole) : "viewer";
  const rawToken = typeof body.token === "string" ? body.token.trim() : "";
  if (!id || !name || !VALID_ROLES.has(role) || rawToken.length < 12) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请填写 ID、名称、合法角色与至少 12 位口令。" },
      { status: 400 },
    );
  }
  const hash = crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
  const auditId = newAuditId();
  try {
    await sql`
      WITH ins AS (
        INSERT INTO admin_operator
          (id, name, role, token_sha256, enabled, created_by, row_version, created_at, updated_at)
        VALUES
          (${id}, ${name}, ${role}, ${hash}, true, ${auth.principal.id}, 1, NOW(), NOW())
        RETURNING id, name, role, enabled
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, 'admin', ${auth.principal.id}, 'admin_operator.create',
          'admin_operator', i.id, NULL,
          ${JSON.stringify({ id, name, role, enabled: true })}::json,
          '后台新增具名操作者', NOW()
        FROM ins i
        RETURNING id
      )
      SELECT * FROM ins
    `;
    return NextResponse.json({ created: true, id, name, role, auditId }, { status: 201 });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}

export async function PATCH(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  let body: { id?: unknown; role?: unknown; enabled?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id.trim() : "";
  const role =
    typeof body.role === "string" && VALID_ROLES.has(body.role as AdminRole)
      ? (body.role as AdminRole)
      : null;
  const enabled = typeof body.enabled === "boolean" ? body.enabled : null;
  if (!id || (role === null && enabled === null)) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }
  const auditId = newAuditId();
  try {
    const rows = (await sql`
      WITH updated AS (
        UPDATE admin_operator
        SET role = COALESCE(${role}, role),
            enabled = COALESCE(${enabled}, enabled),
            row_version = row_version + 1,
            updated_at = NOW()
        WHERE id = ${id}
        RETURNING id, name, role, enabled, row_version
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, 'admin', ${auth.principal.id}, 'admin_operator.update',
          'admin_operator', u.id, NULL,
          ${JSON.stringify({ role, enabled })}::json,
          '后台调整操作者权限', NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;
    if (rows.length === 0) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return NextResponse.json({ data: rows[0], auditId });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
