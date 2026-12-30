import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  buildProgramPublishDiff,
  validateProgramDraft,
  type LinkedAnnouncementInput,
} from "@/lib/admin-programs";
import {
  isDbSchemaMissingError,
  parseExpectedVersion,
  versionConflictResponse,
} from "@/lib/admin-tx";
import type { CuratedProgram } from "@/lib/curated-programs";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { prepareAnnouncementSyncPayload } from "@/lib/program-tx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
  const { id } = await context.params;
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.*,
             dv.payload_json AS draft_payload,
             dv.linked_announcements_json AS draft_links_json,
             pv.payload_json AS published_payload,
             pv.linked_announcements_json AS published_links_json
      FROM curated_program p
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      LEFT JOIN curated_program_version pv ON pv.id = p.published_version_id
      WHERE p.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const r = rows[0];
    const versions = (await sql`
      SELECT id, version_number, action, diff_summary_json, restored_from_version_id,
             actor_id, reason, created_at, payload_json, linked_announcements_json
      FROM curated_program_version
      WHERE program_id = ${id}
      ORDER BY version_number DESC
      LIMIT 50
    `) as Array<Record<string, unknown>>;

    const links = (await sql`
      SELECT id, feed_update_id, article_url, article_title, published_date,
             relation_kind, scope, created_by, created_at
      FROM program_announcement
      WHERE program_id = ${id}
      ORDER BY scope, relation_kind, created_at DESC
    `) as Array<Record<string, unknown>>;

    const draftPayload = (r.draft_payload ?? r.published_payload ?? {}) as Record<string, unknown>;
    const publishedPayload = r.published_payload
      ? (r.published_payload as Record<string, unknown>)
      : null;
    const draftLinks = Array.isArray(r.draft_links_json)
      ? (r.draft_links_json as LinkedAnnouncementInput[])
      : [];
    const pubLinks = Array.isArray(r.published_links_json)
      ? (r.published_links_json as LinkedAnnouncementInput[])
      : [];

    return NextResponse.json(
      {
        program: {
          id: String(r.id),
          institutionId: String(r.institution_id),
          collegeUnitId: r.college_unit_id ? String(r.college_unit_id) : null,
          parentProgramId: r.parent_program_id ? String(r.parent_program_id) : null,
          status: String(r.status),
          draftVersionId: r.draft_version_id ? String(r.draft_version_id) : null,
          publishedVersionId: r.published_version_id ? String(r.published_version_id) : null,
          draftRevision: Number(r.draft_revision ?? 1),
          publishedRevision: Number(r.published_revision ?? 0),
          rowVersion: Number(r.row_version ?? 1),
          isManuallyManaged: Boolean(r.is_manually_managed),
          publishedAt: r.published_at ? String(r.published_at) : null,
          unpublishedAt: r.unpublished_at ? String(r.unpublished_at) : null,
          updatedAt: r.updated_at ? String(r.updated_at) : null,
          updatedBy: r.updated_by ? String(r.updated_by) : null,
        },
        draftPayload,
        publishedPayload,
        draftLinks,
        publishedLinks: pubLinks,
        pendingDiff: buildProgramPublishDiff(publishedPayload, draftPayload, pubLinks, draftLinks),
        versions,
        links,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}

/**
 * 保存项目草稿或送审（单条原子 CTE 事务，editor+）：
 * 严格只更新 draft_version_id 与 scope='draft'，绝不改变已发布版本。
 */
export async function PATCH(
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
  let body: {
    expectedRowVersion?: unknown;
    payload?: CuratedProgram;
    links?: LinkedAnnouncementInput[];
    submitForReview?: unknown;
    reason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const expectedRowVersion = parseExpectedVersion(body.expectedRowVersion);
  if (!expectedRowVersion) {
    return NextResponse.json(
      { error: "MISSING_VERSION", message: "请提供有效的 expectedRowVersion。" },
      { status: 400 },
    );
  }
  const payload = body.payload;
  if (!payload) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "缺少项目字段数据。" }, { status: 400 });
  }
  const links = Array.isArray(body.links) ? body.links : [];
  const issues = validateProgramDraft(payload, links);
  const errors = issues.filter((i) => i.severity === "error");
  if (errors.length > 0) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: errors[0].message, issues },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const existing = (await sql`
      SELECT p.id, p.status, p.row_version, dv.payload_json AS prev_payload
      FROM curated_program p
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      WHERE p.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (existing.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const prev = existing[0];
    if (Number(prev.row_version ?? 1) !== expectedRowVersion) {
      return versionConflictResponse(prev);
    }

    const maxVerRows = (await sql`
      SELECT COALESCE(MAX(version_number), 0)::int AS max_v
      FROM curated_program_version WHERE program_id = ${id}
    `) as Array<Record<string, unknown>>;
    const nextNum = Number(maxVerRows[0]?.max_v ?? 0) + 1;
    const newVerId = crypto.randomBytes(16).toString("hex");
    const submitForReview = body.submitForReview === true;
    const nextStatus =
      submitForReview && String(prev.status) !== "published"
        ? "pending_review"
        : String(prev.status);
    const action = submitForReview ? "submit_review" : "edit_draft";
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 400)
        : submitForReview
          ? "提交草稿审核"
          : "保存草稿修改";

    const diff = buildProgramPublishDiff(
      (prev.prev_payload as Record<string, unknown>) ?? null,
      payload as unknown as Record<string, unknown>,
    );
    const auditId = newAuditId();
    const draftSync = prepareAnnouncementSyncPayload(links);

    const txRows = (await sql`
      WITH updated AS (
        UPDATE curated_program
        SET college_unit_id = ${payload.collegeUnitId ?? null},
            parent_program_id = ${payload.schoolReferenceId ?? null},
            status = ${nextStatus},
            draft_version_id = ${newVerId},
            draft_revision = ${nextNum},
            is_manually_managed = true,
            row_version = row_version + 1,
            updated_by = ${auth.principal.id},
            updated_at = NOW()
        WHERE id = ${id} AND row_version = ${expectedRowVersion}
        RETURNING id, status, row_version, draft_version_id, draft_revision
      ),
      ins_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${newVerId}, u.id, ${nextNum}, ${action},
          ${JSON.stringify({ ...payload, id })}::json,
          ${JSON.stringify(links)}::json,
          ${JSON.stringify(diff)}::json,
          ${auth.principal.id}, ${reason}, NOW()
        FROM updated u
        RETURNING id
      ),
      del_draft AS (
        DELETE FROM program_announcement
        WHERE program_id = ${id}
          AND scope = 'draft'
          AND NOT (article_url = ANY(${draftSync.urls}::text[]))
          AND EXISTS (SELECT 1 FROM updated)
        RETURNING id
      ),
      ins_draft AS (
        INSERT INTO program_announcement
          (id, program_id, feed_update_id, article_url, article_title, published_date,
           relation_kind, scope, created_by, created_at)
        SELECT
          l.id, u.id, l.feed_update_id, l.article_url, l.article_title, l.published_date,
          l.relation_kind, 'draft', ${auth.principal.id}, NOW()
        FROM updated u
        CROSS JOIN jsonb_to_recordset(${draftSync.rowsJson}::jsonb) AS l(
          id text, feed_update_id text, article_url text, article_title text,
          published_date text, relation_kind text
        )
        ON CONFLICT (program_id, article_url, scope) DO UPDATE SET
          feed_update_id = EXCLUDED.feed_update_id,
          article_title = EXCLUDED.article_title,
          published_date = EXCLUDED.published_date,
          relation_kind = EXCLUDED.relation_kind,
          created_by = EXCLUDED.created_by,
          created_at = NOW()
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, ${`curated_program.${action}`},
          'curated_program', u.id,
          ${JSON.stringify({ rowVersion: expectedRowVersion, status: prev.status })}::json,
          ${JSON.stringify(sanitizeAuditPayload({ rowVersion: expectedRowVersion + 1, versionId: newVerId, status: nextStatus }))}::json,
          ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return versionConflictResponse(null);
    }

    return NextResponse.json({
      committed: true,
      data: txRows[0],
      versionId: newVerId,
      versionNumber: nextNum,
      warnings: issues.filter((i) => i.severity === "warning"),
      auditId,
    });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
