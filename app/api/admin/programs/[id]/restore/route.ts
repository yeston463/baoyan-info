import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import type { LinkedAnnouncementInput } from "@/lib/admin-programs";
import {
  isDbSchemaMissingError,
  parseExpectedVersion,
  versionConflictResponse,
} from "@/lib/admin-tx";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { bumpCacheGeneration } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 恢复历史版本：始终追加生成全新的 version_number，绝不改写旧版本。
 */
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
  let body: {
    targetVersionId?: unknown;
    expectedRowVersion?: unknown;
    publishImmediately?: unknown;
    reason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const targetVersionId =
    typeof body.targetVersionId === "string" ? body.targetVersionId.trim() : "";
  const expectedRowVersion = parseExpectedVersion(body.expectedRowVersion);
  const publishImmediately = body.publishImmediately === true;
  const reason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 400)
      : "恢复历史版本生成新版本";
  if (!targetVersionId || !expectedRowVersion) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请提供 targetVersionId 与 expectedRowVersion。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const pRows = (await sql`
      SELECT id, status, row_version, published_revision
      FROM curated_program WHERE id = ${id} LIMIT 1
    `) as Array<Record<string, unknown>>;
    if (pRows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const p = pRows[0];
    if (Number(p.row_version ?? 1) !== expectedRowVersion) {
      return versionConflictResponse(p, "并发恢复冲突。");
    }

    const verRows = (await sql`
      SELECT id, version_number, payload_json, linked_announcements_json
      FROM curated_program_version
      WHERE id = ${targetVersionId} AND program_id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;
    if (verRows.length === 0) {
      return NextResponse.json({ error: "VERSION_NOT_FOUND" }, { status: 404 });
    }
    const target = verRows[0];
    const maxRows = (await sql`
      SELECT COALESCE(MAX(version_number), 0)::int AS max_v
      FROM curated_program_version WHERE program_id = ${id}
    `) as Array<Record<string, unknown>>;
    const nextNum = Number(maxRows[0]?.max_v ?? 0) + 1;
    const newVerId = crypto.randomBytes(16).toString("hex");
    const nextStatus = publishImmediately ? "published" : "draft";
    const auditId = newAuditId();
    const links = Array.isArray(target.linked_announcements_json)
      ? (target.linked_announcements_json as LinkedAnnouncementInput[])
      : [];

    const txRows = (await sql`
      WITH updated AS (
        UPDATE curated_program
        SET status = ${nextStatus},
            draft_version_id = ${newVerId},
            draft_revision = ${nextNum},
            published_version_id = CASE WHEN ${publishImmediately} THEN ${newVerId} ELSE published_version_id END,
            published_revision = CASE WHEN ${publishImmediately} THEN ${nextNum} ELSE published_revision END,
            published_at = CASE WHEN ${publishImmediately} THEN NOW() ELSE published_at END,
            unpublished_at = CASE WHEN ${publishImmediately} THEN NULL ELSE unpublished_at END,
            is_manually_managed = true,
            row_version = row_version + 1,
            updated_by = ${auth.principal.id},
            updated_at = NOW()
        WHERE id = ${id} AND row_version = ${expectedRowVersion}
        RETURNING id, status, row_version, draft_version_id, published_version_id
      ),
      ins_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, restored_from_version_id, actor_id, reason, created_at)
        SELECT
          ${newVerId}, u.id, ${nextNum}, 'restore',
          ${JSON.stringify(target.payload_json ?? {})}::json,
          ${JSON.stringify(links)}::json,
          ${JSON.stringify([{ field: "restoredFromVersion", before: p.published_revision, after: target.version_number }])}::json,
          ${targetVersionId}, ${auth.principal.id}, ${reason}, NOW()
        FROM updated u
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.restore',
          'curated_program', u.id,
          ${JSON.stringify({ rowVersion: expectedRowVersion, status: p.status })}::json,
          ${JSON.stringify({ rowVersion: expectedRowVersion + 1, status: nextStatus, newVersionId: newVerId, newVersionNumber: nextNum, restoredFromVersionId: targetVersionId })}::json,
          ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return versionConflictResponse(null, "并发恢复冲突。");
    }

    const scopes: Array<"draft" | "published"> = publishImmediately
      ? ["draft", "published"]
      : ["draft"];
    for (const sc of scopes) {
      await sql`DELETE FROM program_announcement WHERE program_id = ${id} AND scope = ${sc}`;
      const seen = new Set<string>();
      for (const ln of links) {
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
             ${ln.relationKind || "primary"}, ${sc}, ${auth.principal.id}, NOW())
          ON CONFLICT (program_id, article_url, scope) DO NOTHING
        `;
      }
    }

    let cacheCleared = true;
    if (publishImmediately) {
      cacheCleared = await bumpCacheGeneration("programs");
      revalidatePath("/programs");
      revalidatePath(`/programs/${id}`);
      revalidatePath("/sitemap.xml");
    }

    return NextResponse.json({
      data: txRows[0],
      newVersionId: newVerId,
      newVersionNumber: nextNum,
      restoredFromVersionNumber: Number(target.version_number),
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
