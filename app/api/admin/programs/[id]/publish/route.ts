import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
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
      { error: "VALIDATION_ERROR", message: "发布需提供 expectedRowVersion 与发布理由。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.*,
             dv.payload_json AS draft_payload,
             dv.linked_announcements_json AS draft_links,
             pv.payload_json AS pub_payload,
             pv.linked_announcements_json AS pub_links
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
    if (Number(r.row_version ?? 1) !== expectedRowVersion) {
      return versionConflictResponse(r, "并发发布冲突，请刷新核对最新草稿。");
    }

    const draftPayload = r.draft_payload as CuratedProgram | null;
    if (!draftPayload) {
      return NextResponse.json({ error: "NO_DRAFT", message: "无可用草稿版本。" }, { status: 400 });
    }
    const draftLinks = Array.isArray(r.draft_links)
      ? (r.draft_links as LinkedAnnouncementInput[])
      : [];
    const issues = validateProgramDraft(draftPayload, draftLinks);
    const errors = issues.filter((i) => i.severity === "error");
    if (errors.length > 0) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: errors[0].message, issues },
        { status: 400 },
      );
    }

    const maxRows = (await sql`
      SELECT COALESCE(MAX(version_number), 0)::int AS max_v
      FROM curated_program_version WHERE program_id = ${id}
    `) as Array<Record<string, unknown>>;
    const nextNum = Number(maxRows[0]?.max_v ?? 0) + 1;
    const newVerId = crypto.randomBytes(16).toString("hex");
    const auditId = newAuditId();
    const diff = buildProgramPublishDiff(
      (r.pub_payload as Record<string, unknown>) ?? null,
      draftPayload as unknown as Record<string, unknown>,
      Array.isArray(r.pub_links) ? (r.pub_links as LinkedAnnouncementInput[]) : [],
      draftLinks,
    );

    const txRows = (await sql`
      WITH updated AS (
        UPDATE curated_program
        SET status = 'published',
            draft_version_id = ${newVerId},
            published_version_id = ${newVerId},
            draft_revision = ${nextNum},
            published_revision = ${nextNum},
            is_manually_managed = true,
            row_version = row_version + 1,
            updated_by = ${auth.principal.id},
            published_at = NOW(),
            unpublished_at = NULL,
            updated_at = NOW()
        WHERE id = ${id} AND row_version = ${expectedRowVersion}
        RETURNING id, status, row_version, published_version_id, published_revision
      ),
      ins_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${newVerId}, u.id, ${nextNum}, 'publish',
          ${JSON.stringify(draftPayload)}::json,
          ${JSON.stringify(draftLinks)}::json,
          ${JSON.stringify(diff)}::json,
          ${auth.principal.id}, ${reason}, NOW()
        FROM updated u
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.publish',
          'curated_program', u.id,
          ${JSON.stringify({ status: r.status, rowVersion: expectedRowVersion })}::json,
          ${JSON.stringify(sanitizeAuditPayload({ status: "published", versionId: newVerId, versionNumber: nextNum }))}::json,
          ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return versionConflictResponse(null, "并发发布冲突。");
    }

    await sql`DELETE FROM program_announcement WHERE program_id = ${id} AND scope = 'published'`;
    const seen = new Set<string>();
    for (const ln of draftLinks) {
      const url = ln.articleUrl?.trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      await sql`
        INSERT INTO program_announcement
          (id, program_id, feed_update_id, article_url, article_title, published_date,
           relation_kind, scope, created_by, created_at)
        VALUES
          (${crypto.randomBytes(16).toString("hex")}, ${id}, ${ln.feedUpdateId ?? null},
           ${url}, ${ln.articleTitle ?? null}, ${ln.publishedDate ?? null},
           ${ln.relationKind || "primary"}, 'published', ${auth.principal.id}, NOW())
        ON CONFLICT (program_id, article_url, scope) DO NOTHING
      `;
    }

    const cacheCleared = await bumpCacheGeneration("programs");
    revalidatePath("/programs");
    revalidatePath(`/programs/${id}`);
    revalidatePath("/sitemap.xml");

    return NextResponse.json({
      data: txRows[0],
      versionId: newVerId,
      versionNumber: nextNum,
      warnings: issues.filter((i) => i.severity === "warning"),
      auditId,
      cacheCleared,
    });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
