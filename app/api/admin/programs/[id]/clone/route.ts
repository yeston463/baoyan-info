import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { cloneProgramAsNewDraft } from "@/lib/admin-programs";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import type { CuratedProgram } from "@/lib/curated-programs";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 复制项目为全新草稿：生成新 ID，清空旧发布状态、过期日期和核验结论。
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = authorizeAdminRole(request, "editor");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const { id } = await context.params;
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.id, p.institution_id, dv.payload_json AS payload
      FROM curated_program p
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      WHERE p.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const base = rows[0].payload as CuratedProgram;
    const cloned = cloneProgramAsNewDraft(base);
    const verId = crypto.randomBytes(16).toString("hex");
    const auditId = newAuditId();

    await sql`
      WITH ins_p AS (
        INSERT INTO curated_program
          (id, institution_id, college_unit_id, parent_program_id, status,
           draft_version_id, published_version_id, draft_revision, published_revision,
           is_manually_managed, row_version, updated_by, created_at, updated_at)
        VALUES
          (${cloned.id}, ${cloned.institutionId}, ${cloned.collegeUnitId ?? null},
           ${cloned.schoolReferenceId ?? null}, 'draft', ${verId}, NULL, 1, 0,
           true, 1, ${auth.principal.id}, NOW(), NOW())
        RETURNING id
      ),
      ins_v AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${verId}, p.id, 1, 'create_draft', ${JSON.stringify(cloned)}::json,
          '[]'::json, NULL, ${auth.principal.id}, ${`复制自 ${id}`}, NOW()
        FROM ins_p p
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.clone',
          'curated_program', p.id,
          ${JSON.stringify({ sourceId: id })}::json,
          ${JSON.stringify({ clonedId: cloned.id, status: "draft" })}::json,
          ${`复制自 ${id} 并清空历史日期与核验结论`}, NOW()
        FROM ins_p p
        RETURNING id
      )
      SELECT id FROM ins_p
    `;

    return NextResponse.json({ id: cloned.id, program: cloned, auditId }, { status: 201 });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
