import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  isDbSchemaMissingError,
  parseExpectedVersion,
  versionConflictResponse,
} from "@/lib/admin-tx";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { invalidateProgramCachesAfterCommit } from "@/lib/program-tx";
import { bumpCacheGeneration } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
  const { id } = await context.params;
  let body: { expectedRowVersion?: unknown; reason?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const expectedRowVersion = parseExpectedVersion(body.expectedRowVersion);
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 400) : "";
  if (!expectedRowVersion || !reason) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "下架需提供 expectedRowVersion 与下架理由。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.id, p.status, p.row_version,
             COALESCE(pv.payload_json, dv.payload_json) AS snap_payload,
             COALESCE(pv.linked_announcements_json, dv.linked_announcements_json, '[]'::json) AS snap_links
      FROM curated_program p
      LEFT JOIN curated_program_version pv ON pv.id = p.published_version_id
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      WHERE p.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const r = rows[0];
    if (Number(r.row_version ?? 1) !== expectedRowVersion) {
      return versionConflictResponse(r, "并发下架冲突。");
    }

    const maxRows = (await sql`
      SELECT COALESCE(MAX(version_number), 0)::int AS max_v
      FROM curated_program_version WHERE program_id = ${id}
    `) as Array<Record<string, unknown>>;
    const nextNum = Number(maxRows[0]?.max_v ?? 0) + 1;
    const newVerId = crypto.randomBytes(16).toString("hex");
    const auditId = newAuditId();

    const txRows = (await sql`
      WITH updated AS (
        UPDATE curated_program
        SET status = 'unpublished',
            is_manually_managed = true,
            row_version = row_version + 1,
            updated_by = ${auth.principal.id},
            unpublished_at = NOW(),
            updated_at = NOW()
        WHERE id = ${id} AND row_version = ${expectedRowVersion}
        RETURNING id, status, row_version
      ),
      ins_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${newVerId}, u.id, ${nextNum}, 'unpublish',
          ${JSON.stringify(r.snap_payload ?? {})}::json,
          ${JSON.stringify(r.snap_links ?? [])}::json,
          ${JSON.stringify([{ field: "status", before: r.status, after: "unpublished" }])}::json,
          ${auth.principal.id}, ${reason}, NOW()
        FROM updated u
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.unpublish',
          'curated_program', u.id,
          ${JSON.stringify({ status: r.status, rowVersion: expectedRowVersion })}::json,
          ${JSON.stringify({ status: "unpublished", rowVersion: expectedRowVersion + 1 })}::json,
          ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return versionConflictResponse(null, "并发下架冲突。");
    }

    const cacheRes = await invalidateProgramCachesAfterCommit(
      () => bumpCacheGeneration("programs"),
      () => {
        revalidatePath("/programs");
        revalidatePath(`/programs/${id}`);
        revalidatePath("/sitemap.xml");
      },
    );

    return NextResponse.json({
      committed: true,
      data: txRows[0],
      versionId: newVerId,
      versionNumber: nextNum,
      auditId,
      ...cacheRes,
    });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
