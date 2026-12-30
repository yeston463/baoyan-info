import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { buildDraftPayloadFromUpdate } from "@/lib/admin-programs";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { toBeijingDateKey } from "@/lib/domain";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 从一条官网公告创建项目草稿：
 * - 若已存在关联项目且未传 forceNew=true，先返回 existingMatches 让运营决定「补充关联」还是「明确新建」
 * - 支持传入 idempotencyKey 防止双击重复创建
 * - 未知字段严格留空 / “未明确”，绝不猜测截止日期
 */
export async function POST(request: NextRequest) {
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

  let body: {
    feedUpdateId?: unknown;
    forceNew?: unknown;
    attachToProgramId?: unknown;
    relationKind?: unknown;
    idempotencyKey?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const feedUpdateId =
    typeof body.feedUpdateId === "string" ? body.feedUpdateId.trim() : "";
  if (!feedUpdateId) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请提供公告 feedUpdateId。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const feedRows = (await sql`
      SELECT u.*, i.canonical_name, i.current_display_name, i.province, i.city,
             i.moe_985, i.moe_211, i.double_first_class
      FROM source_feed_update u
      LEFT JOIN institution i ON i.id = u.institution_id
      WHERE u.id = ${feedUpdateId}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (feedRows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND", message: "未找到该公告记录。" }, { status: 404 });
    }
    const f = feedRows[0];
    const articleUrl = String(f.article_url);
    const title = String(f.corrected_title ?? f.title);
    const publishedDate = f.corrected_published_date
      ? String(f.corrected_published_date)
      : f.published_date
        ? String(f.published_date)
        : null;

    // 补充关联到已有项目
    const attachId =
      typeof body.attachToProgramId === "string" ? body.attachToProgramId.trim() : "";
    if (attachId) {
      const relKind =
        typeof body.relationKind === "string" &&
        ["primary", "extension", "supplement", "roster", "assessment", "admission_result"].includes(
          body.relationKind,
        )
          ? body.relationKind
          : "supplement";
      const lnId = crypto.randomBytes(16).toString("hex");
      const auditId = newAuditId();
      await sql`
        WITH ins AS (
          INSERT INTO program_announcement
            (id, program_id, feed_update_id, article_url, article_title, published_date,
             relation_kind, scope, created_by, created_at)
          VALUES
            (${lnId}, ${attachId}, ${feedUpdateId}, ${articleUrl}, ${title}, ${publishedDate},
             ${relKind}, 'draft', ${auth.principal.id}, NOW())
          ON CONFLICT (program_id, article_url, scope) DO NOTHING
          RETURNING id
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'program_announcement.attach',
            'curated_program', ${attachId}, NULL,
            ${JSON.stringify(sanitizeAuditPayload({ feedUpdateId, articleUrl, relationKind: relKind }))}::json,
            '将官网公告补充关联到已有项目草稿', NOW()
          FROM ins
          RETURNING id
        )
        SELECT id FROM ins
      `;
      return NextResponse.json({
        attached: true,
        programId: attachId,
        relationKind: relKind,
      });
    }

    // 检查是否已有项目关联了该公告
    const existingMatches = (await sql`
      SELECT DISTINCT p.id, p.status, p.row_version,
             dv.payload_json->>'title' AS title,
             pa.relation_kind
      FROM program_announcement pa
      JOIN curated_program p ON p.id = pa.program_id
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      WHERE pa.feed_update_id = ${feedUpdateId} OR pa.article_url = ${articleUrl}
    `) as Array<Record<string, unknown>>;

    if (existingMatches.length > 0 && body.forceNew !== true) {
      return NextResponse.json({
        needsDecision: true,
        existingMatches: existingMatches.map((m) => ({
          id: String(m.id),
          status: String(m.status),
          title: String(m.title ?? m.id),
          relationKind: String(m.relation_kind ?? "primary"),
        })),
      });
    }

    const tags: string[] = [];
    if (f.moe_985) tags.push("985");
    if (f.moe_211) tags.push("211");
    if (f.double_first_class) tags.push("双一流");

    const { program, links } = buildDraftPayloadFromUpdate({
      id: feedUpdateId,
      institutionId: String(f.institution_id),
      schoolName: String(f.current_display_name ?? f.canonical_name ?? f.institution_id),
      collegeUnitId: f.attribution_unit_id ? String(f.attribution_unit_id) : null,
      collegeName: f.attribution_unit_name ? String(f.attribution_unit_name) : null,
      attributionLevel: (f.attribution_level as "school" | "college" | "institute" | "unknown" | null) ?? null,
      title,
      articleUrl,
      sourceUrl: String(f.source_url),
      publishedDate,
      tags,
      province: f.province ? String(f.province) : "",
      city: f.city ? String(f.city) : "",
      todayDateKey: toBeijingDateKey(new Date()),
    });

    // 双击防重：若提供 idempotencyKey，生成确定性项目 ID 并用 ON CONFLICT DO NOTHING
    const idem = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    if (idem) {
      const det = crypto.createHash("sha256").update(`draft:${feedUpdateId}:${idem}`).digest("hex").slice(0, 8);
      program.id = `prog-${program.institutionId}-draft-${det}`;
    }

    const verId = crypto.randomBytes(16).toString("hex");
    const lnId = crypto.randomBytes(16).toString("hex");
    const auditId = newAuditId();

    const created = (await sql`
      WITH ins_prog AS (
        INSERT INTO curated_program
          (id, institution_id, college_unit_id, parent_program_id, status,
           draft_version_id, published_version_id, draft_revision, published_revision,
           is_manually_managed, row_version, updated_by, created_at, updated_at)
        VALUES
          (${program.id}, ${program.institutionId}, ${program.collegeUnitId ?? null}, NULL,
           'draft', ${verId}, NULL, 1, 0, true, 1, ${auth.principal.id}, NOW(), NOW())
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      ),
      ins_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${verId}, p.id, 1, 'create_draft', ${JSON.stringify(program)}::json,
          ${JSON.stringify(links)}::json, NULL, ${auth.principal.id}, '由官网公告一键创建草稿', NOW()
        FROM ins_prog p
        RETURNING id
      ),
      ins_link AS (
        INSERT INTO program_announcement
          (id, program_id, feed_update_id, article_url, article_title, published_date,
           relation_kind, scope, created_by, created_at)
        SELECT
          ${lnId}, p.id, ${feedUpdateId}, ${articleUrl}, ${title}, ${publishedDate},
          'primary', 'draft', ${auth.principal.id}, NOW()
        FROM ins_prog p
        ON CONFLICT (program_id, article_url, scope) DO NOTHING
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.create_from_update',
          'curated_program', p.id,
          ${JSON.stringify({ feedUpdateId })}::json,
          ${JSON.stringify({ programId: program.id, status: "draft" })}::json,
          '由官网公告一键创建草稿', NOW()
        FROM ins_prog p
        RETURNING id
      )
      SELECT id FROM ins_prog
    `) as Array<Record<string, unknown>>;

    if (created.length === 0) {
      return NextResponse.json({
        created: false,
        deduplicated: true,
        programId: program.id,
      });
    }

    return NextResponse.json(
      { created: true, programId: program.id, program, links, auditId },
      { status: 201 },
    );
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json(
        { error: "MIGRATION_REQUIRED", message: "数据库尚未执行 d2batch23b 迁移。" },
        { status: 503 },
      );
    }
    throw err;
  }
}
