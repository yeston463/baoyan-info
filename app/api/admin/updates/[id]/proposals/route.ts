import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  isDbSchemaMissingError,
  parseExpectedVersion,
  versionConflictResponse,
} from "@/lib/admin-tx";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { bumpCacheGeneration } from "@/lib/redis";
import { parseOfficialDateKey } from "@/lib/updates-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ATTR = new Set(["school", "college", "institute", "unknown"]);

/**
 * editor 及以上提交公告校正提案（不影响公开数据，需 admin 审核通过后原子生效）。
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
  if (!id || id.length > 64) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  let body: {
    baseRowVersion?: unknown;
    proposedTitle?: unknown;
    proposedPublishedDate?: unknown;
    proposedAttributionLevel?: unknown;
    proposedUnitId?: unknown;
    proposedUnitName?: unknown;
    proposedIsHidden?: unknown;
    reason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!reason) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请填写校正提案理由。" },
      { status: 400 },
    );
  }
  const baseRowVersion = parseExpectedVersion(body.baseRowVersion) ?? 1;
  const proposedTitle =
    typeof body.proposedTitle === "string"
      ? body.proposedTitle.trim().slice(0, 512) || null
      : null;
  const rawDate =
    typeof body.proposedPublishedDate === "string"
      ? body.proposedPublishedDate.trim()
      : "";
  const proposedDate = rawDate ? parseOfficialDateKey(rawDate) : null;
  if (rawDate && !proposedDate) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "建议日期格式须为 YYYY-MM-DD。" },
      { status: 400 },
    );
  }
  const proposedAttr =
    typeof body.proposedAttributionLevel === "string" && body.proposedAttributionLevel.trim()
      ? body.proposedAttributionLevel.trim()
      : null;
  if (proposedAttr && !ALLOWED_ATTR.has(proposedAttr)) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }
  const proposedUnitId =
    proposedAttr === "school" || proposedAttr === "unknown"
      ? null
      : typeof body.proposedUnitId === "string"
        ? body.proposedUnitId.trim().slice(0, 80) || null
        : null;
  const proposedUnitName =
    proposedAttr === "school" || proposedAttr === "unknown"
      ? null
      : typeof body.proposedUnitName === "string"
        ? body.proposedUnitName.trim().slice(0, 160) || null
        : null;
  const proposedIsHidden =
    typeof body.proposedIsHidden === "boolean" ? body.proposedIsHidden : null;

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const proposalId = crypto.randomBytes(16).toString("hex");
  const auditId = newAuditId();
  const afterJson = JSON.stringify(
    sanitizeAuditPayload({
      feedUpdateId: id,
      proposedTitle,
      proposedDate,
      proposedAttr,
      proposedUnitId,
      proposedUnitName,
      proposedIsHidden,
      baseRowVersion,
    }),
  );

  try {
    const rows = (await sql`
      WITH target AS (
        SELECT id FROM source_feed_update WHERE id = ${id} LIMIT 1
      ),
      inserted AS (
        INSERT INTO source_feed_proposal
          (id, feed_update_id, proposed_title, proposed_published_date,
           proposed_attribution_level, proposed_unit_id, proposed_unit_name,
           proposed_is_hidden, reason, base_row_version, status, proposed_by, created_at)
        SELECT
          ${proposalId}, t.id, ${proposedTitle}, ${proposedDate},
          ${proposedAttr}, ${proposedUnitId}, ${proposedUnitName},
          ${proposedIsHidden}, ${reason}, ${baseRowVersion}, 'pending', ${auth.principal.id}, NOW()
        FROM target t
        RETURNING id, feed_update_id, status, base_row_version, created_at
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'feed_proposal.submit',
          'source_feed_proposal', ins.id, NULL, ${afterJson}::json, ${reason}, NOW()
        FROM inserted ins
        RETURNING id
      )
      SELECT * FROM inserted
    `) as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ data: rows[0], auditId }, { status: 201 });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json(
        { error: "MIGRATION_REQUIRED", message: "数据库尚未执行 d1batch23a 迁移。" },
        { status: 503 },
      );
    }
    throw err;
  }
}

/**
 * admin 审核通过/驳回公告校正提案（原子事务：提案状态 + 公告更新 + audit_log）。
 */
export async function PATCH(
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
  const { id: feedId } = await context.params;
  let body: { proposalId?: unknown; action?: unknown; reviewNote?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const proposalId =
    typeof body.proposalId === "string" ? body.proposalId.trim() : "";
  const action = body.action === "approve" || body.action === "reject" ? body.action : null;
  const reviewNote =
    typeof body.reviewNote === "string" ? body.reviewNote.trim().slice(0, 400) : "";
  if (!proposalId || !action) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const pRows = (await sql`
      SELECT p.*, u.row_version AS current_row_version, u.title AS current_title
      FROM source_feed_proposal p
      JOIN source_feed_update u ON u.id = p.feed_update_id
      WHERE p.id = ${proposalId} AND p.feed_update_id = ${feedId}
      LIMIT 1
    `) as Array<Record<string, unknown>>;
    if (pRows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const prop = pRows[0];
    if (String(prop.status) !== "pending") {
      return NextResponse.json(
        { error: "ALREADY_PROCESSED", message: "该提案已处理。" },
        { status: 409 },
      );
    }

    const auditId = newAuditId();
    if (action === "reject") {
      const txRows = (await sql`
        WITH claimed AS (
          UPDATE source_feed_proposal
          SET status = 'rejected', reviewed_by = ${auth.principal.id},
              review_note = ${reviewNote || null}, reviewed_at = NOW()
          WHERE id = ${proposalId} AND status = 'pending'
          RETURNING id, status
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'feed_proposal.reject',
            'source_feed_proposal', c.id, '{"status":"pending"}'::json, '{"status":"rejected"}'::json,
            ${reviewNote || '驳回提案'}, NOW()
          FROM claimed c
          RETURNING id
        )
        SELECT * FROM claimed
      `) as Array<Record<string, unknown>>;
      if (txRows.length === 0) {
        return NextResponse.json({ error: "ALREADY_PROCESSED" }, { status: 409 });
      }
      return NextResponse.json({ status: "rejected", auditId });
    }

    const baseVer = Number(prop.base_row_version ?? 1);
    if (Number(prop.current_row_version ?? 1) !== baseVer) {
      return versionConflictResponse(
        {
          id: feedId,
          row_version: prop.current_row_version,
          title: prop.current_title,
        },
        "公告版本已发生变化，请重新核对后再审核该提案。",
      );
    }

    const txRows = (await sql`
      WITH updated_feed AS (
        UPDATE source_feed_update
        SET title = COALESCE(${prop.proposed_title ? String(prop.proposed_title) : null}, title),
            corrected_title = COALESCE(${prop.proposed_title ? String(prop.proposed_title) : null}, corrected_title),
            corrected_published_date = COALESCE(${prop.proposed_published_date ? String(prop.proposed_published_date) : null}, corrected_published_date),
            published_date = COALESCE(${prop.proposed_published_date ? String(prop.proposed_published_date) : null}, published_date),
            published_at_raw = COALESCE(${prop.proposed_published_date ? String(prop.proposed_published_date) : null}, published_at_raw),
            attribution_level = COALESCE(${prop.proposed_attribution_level ? String(prop.proposed_attribution_level) : null}, attribution_level),
            attribution_unit_id = CASE
              WHEN ${prop.proposed_attribution_level ? String(prop.proposed_attribution_level) : null} IN ('school','unknown') THEN NULL
              WHEN ${prop.proposed_attribution_level ? String(prop.proposed_attribution_level) : null} IS NOT NULL THEN ${prop.proposed_unit_id ? String(prop.proposed_unit_id) : null}
              ELSE attribution_unit_id
            END,
            attribution_unit_name = CASE
              WHEN ${prop.proposed_attribution_level ? String(prop.proposed_attribution_level) : null} IN ('school','unknown') THEN NULL
              WHEN ${prop.proposed_attribution_level ? String(prop.proposed_attribution_level) : null} IS NOT NULL THEN ${prop.proposed_unit_name ? String(prop.proposed_unit_name) : null}
              ELSE attribution_unit_name
            END,
            is_hidden = COALESCE(${typeof prop.proposed_is_hidden === "boolean" ? prop.proposed_is_hidden : null}, is_hidden),
            manual_verified_at = NOW(),
            manual_verified_by = ${auth.principal.id},
            row_version = row_version + 1,
            updated_at = NOW()
        WHERE id = ${feedId} AND row_version = ${baseVer}
        RETURNING id, row_version, title, published_date, is_hidden
      ),
      claimed AS (
        UPDATE source_feed_proposal
        SET status = 'approved', reviewed_by = ${auth.principal.id},
            review_note = ${reviewNote || null}, reviewed_at = NOW()
        WHERE id = ${proposalId} AND status = 'pending'
          AND EXISTS (SELECT 1 FROM updated_feed)
        RETURNING id, status
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'feed_proposal.approve',
          'source_feed_update', uf.id,
          ${JSON.stringify({ proposalId, baseVer })}::json,
          ${JSON.stringify({ proposalId, newVersion: baseVer + 1 })}::json,
          ${reviewNote || String(prop.reason ?? "审核通过提案")}, NOW()
        FROM updated_feed uf
        JOIN claimed c ON TRUE
        RETURNING id
      )
      SELECT uf.id, uf.row_version, uf.title, uf.published_date, uf.is_hidden
      FROM updated_feed uf
      JOIN claimed c ON TRUE
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return versionConflictResponse(null, "提案已被处理或公告版本已变化。");
    }

    const cacheCleared = await bumpCacheGeneration("updates");
    return NextResponse.json({ status: "approved", data: txRows[0], auditId, cacheCleared });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json(
        { error: "MIGRATION_REQUIRED", message: "数据库尚未执行 d1batch23a 迁移。" },
        { status: 503 },
      );
    }
    throw err;
  }
}
