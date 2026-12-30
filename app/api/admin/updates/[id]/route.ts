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
  if (!id || id.length > 64) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  let itemRows: Array<Record<string, unknown>> = [];
  let schemaTier: "23a" | "legacy" = "23a";
  try {
    itemRows = (await sql`
      SELECT u.*, COALESCE(i.current_display_name, i.canonical_name, u.institution_id) AS school_name
      FROM source_feed_update u
      LEFT JOIN institution i ON i.id = u.institution_id
      WHERE u.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;
  } catch (err) {
    if (!isDbSchemaMissingError(err)) throw err;
    schemaTier = "legacy";
    itemRows = (await sql`
      SELECT u.id, u.institution_id, u.source_url, u.title, u.article_url,
             u.published_at_raw, u.first_seen_at,
             COALESCE(i.current_display_name, i.canonical_name, u.institution_id) AS school_name
      FROM source_feed_update u
      LEFT JOIN institution i ON i.id = u.institution_id
      WHERE u.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;
  }
  if (itemRows.length === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  let proposals: Array<Record<string, unknown>> = [];
  let history: Array<Record<string, unknown>> = [];
  if (schemaTier === "23a") {
    try {
      proposals = (await sql`
        SELECT id, proposed_title, proposed_published_date, proposed_attribution_level,
               proposed_unit_id, proposed_unit_name, proposed_is_hidden, reason,
               base_row_version, status, proposed_by, reviewed_by, review_note,
               created_at, reviewed_at
        FROM source_feed_proposal
        WHERE feed_update_id = ${id}
        ORDER BY created_at DESC
        LIMIT 30
      `) as Array<Record<string, unknown>>;
    } catch {
      proposals = [];
    }
  }
  try {
    history = (await sql`
      SELECT id, actor_type, actor_id, action, before_json, after_json, reason, created_at
      FROM audit_log
      WHERE entity_type = 'source_feed_update' AND entity_id = ${id}
      ORDER BY created_at DESC
      LIMIT 40
    `) as Array<Record<string, unknown>>;
  } catch {
    history = [];
  }

  return NextResponse.json(
    {
      schemaTier,
      item: itemRows[0],
      proposals,
      history,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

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
  const { id } = await context.params;
  if (!id || id.length > 64) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  let body: {
    expectedVersion?: unknown;
    correctedTitle?: unknown;
    correctedPublishedDate?: unknown;
    attributionLevel?: unknown;
    attributionUnitId?: unknown;
    attributionUnitName?: unknown;
    isHidden?: unknown;
    hiddenReason?: unknown;
    markVerified?: unknown;
    reason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const expectedVersion = parseExpectedVersion(body.expectedVersion);
  if (!expectedVersion) {
    return NextResponse.json(
      { error: "MISSING_VERSION", message: "请提供有效的 expectedVersion（正整数）。" },
      { status: 400 },
    );
  }

  const hasTitle = body.correctedTitle !== undefined;
  const correctedTitle =
    typeof body.correctedTitle === "string"
      ? body.correctedTitle.trim().slice(0, 512)
      : null;
  if (hasTitle && body.correctedTitle !== null && !correctedTitle) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "校正标题不能为空。" },
      { status: 400 },
    );
  }

  const hasDate = body.correctedPublishedDate !== undefined;
  const rawDateInput =
    typeof body.correctedPublishedDate === "string"
      ? body.correctedPublishedDate.trim()
      : "";
  const correctedDate = rawDateInput ? parseOfficialDateKey(rawDateInput) : null;
  if (hasDate && rawDateInput && !correctedDate) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "校正日期必须为有效 YYYY-MM-DD 格式。" },
      { status: 400 },
    );
  }

  const hasAttr = body.attributionLevel !== undefined;
  const attrLevel =
    typeof body.attributionLevel === "string" ? body.attributionLevel.trim() : null;
  if (hasAttr && attrLevel !== null && !ALLOWED_ATTR.has(attrLevel)) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "归属层级仅支持 school / college / institute / unknown。" },
      { status: 400 },
    );
  }
  const attrUnitId =
    attrLevel === "school" || attrLevel === "unknown"
      ? null
      : typeof body.attributionUnitId === "string"
        ? body.attributionUnitId.trim().slice(0, 80) || null
        : null;
  const attrUnitName =
    attrLevel === "school" || attrLevel === "unknown"
      ? null
      : typeof body.attributionUnitName === "string"
        ? body.attributionUnitName.trim().slice(0, 160) || null
        : null;

  const hasHidden = typeof body.isHidden === "boolean";
  const nextHidden = hasHidden ? Boolean(body.isHidden) : null;
  const hiddenReason =
    typeof body.hiddenReason === "string"
      ? body.hiddenReason.trim().slice(0, 400) || null
      : null;
  const markVerified = body.markVerified === true;
  const reason =
    typeof body.reason === "string"
      ? body.reason.trim().slice(0, 400) || "后台人工校正"
      : "后台人工校正";

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const existingRows = (await sql`
      SELECT id, institution_id, title, raw_title, raw_published_at_text,
             corrected_title, corrected_published_date, published_date, published_at_raw,
             attribution_level, attribution_unit_id, attribution_unit_name,
             is_hidden, hidden_reason, manual_verified_at, manual_verified_by,
             linked_program_id, row_version
      FROM source_feed_update
      WHERE id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (existingRows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const prev = existingRows[0];
    if (Number(prev.row_version ?? 1) !== expectedVersion) {
      return versionConflictResponse(prev);
    }

    const finalCorrectedTitle = hasTitle
      ? correctedTitle
      : prev.corrected_title
        ? String(prev.corrected_title)
        : null;
    const finalTitle = finalCorrectedTitle || String(prev.title);
    const finalCorrectedDate = hasDate
      ? correctedDate
      : prev.corrected_published_date
        ? String(prev.corrected_published_date)
        : null;
    const finalPublishedDate = finalCorrectedDate ?? (prev.published_date ? String(prev.published_date) : null);
    const finalPublishedRaw = finalCorrectedDate ?? (prev.published_at_raw ? String(prev.published_at_raw) : null);
    const finalAttr = hasAttr
      ? attrLevel
      : prev.attribution_level
        ? String(prev.attribution_level)
        : null;
    const finalUnitId = hasAttr
      ? attrUnitId
      : prev.attribution_unit_id
        ? String(prev.attribution_unit_id)
        : null;
    const finalUnitName = hasAttr
      ? attrUnitName
      : prev.attribution_unit_name
        ? String(prev.attribution_unit_name)
        : null;
    const finalHidden = hasHidden ? Boolean(nextHidden) : Boolean(prev.is_hidden);
    const finalHiddenReason = hasHidden
      ? nextHidden
        ? hiddenReason || reason
        : null
      : prev.hidden_reason
        ? String(prev.hidden_reason)
        : null;

    const action = hasHidden
      ? nextHidden
        ? "feed_update.hide"
        : "feed_update.restore"
      : "feed_update.correct";

    const auditId = newAuditId();
    const beforeJson = JSON.stringify(sanitizeAuditPayload(prev));
    const afterObj = sanitizeAuditPayload({
      id,
      title: finalTitle,
      corrected_title: finalCorrectedTitle,
      corrected_published_date: finalCorrectedDate,
      published_date: finalPublishedDate,
      attribution_level: finalAttr,
      attribution_unit_id: finalUnitId,
      attribution_unit_name: finalUnitName,
      is_hidden: finalHidden,
      hidden_reason: finalHiddenReason,
      manual_verified: markVerified || Boolean(prev.manual_verified_at),
      row_version: expectedVersion + 1,
    });
    const afterJson = JSON.stringify(afterObj);

    const txRows = (await sql`
      WITH updated AS (
        UPDATE source_feed_update
        SET title = ${finalTitle},
            corrected_title = ${finalCorrectedTitle},
            corrected_published_date = ${finalCorrectedDate},
            published_date = ${finalPublishedDate},
            published_at_raw = ${finalPublishedRaw},
            attribution_level = ${finalAttr},
            attribution_unit_id = ${finalUnitId},
            attribution_unit_name = ${finalUnitName},
            is_hidden = ${finalHidden},
            hidden_reason = ${finalHiddenReason},
            hidden_at = CASE
              WHEN ${hasHidden} AND ${Boolean(nextHidden)} THEN NOW()
              WHEN ${hasHidden} AND NOT ${Boolean(nextHidden)} THEN NULL
              ELSE hidden_at
            END,
            hidden_by = CASE
              WHEN ${hasHidden} AND ${Boolean(nextHidden)} THEN ${auth.principal.id}
              WHEN ${hasHidden} AND NOT ${Boolean(nextHidden)} THEN NULL
              ELSE hidden_by
            END,
            manual_verified_at = CASE WHEN ${markVerified} THEN NOW() ELSE manual_verified_at END,
            manual_verified_by = CASE WHEN ${markVerified} THEN ${auth.principal.id} ELSE manual_verified_by END,
            row_version = row_version + 1,
            updated_at = NOW()
        WHERE id = ${id} AND row_version = ${expectedVersion}
        RETURNING id, institution_id, title, raw_title, corrected_title, corrected_published_date,
                  published_date, published_at_raw, attribution_level, attribution_unit_id,
                  attribution_unit_name, is_hidden, hidden_reason, manual_verified_at,
                  manual_verified_by, linked_program_id, row_version, updated_at
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, ${action},
          'source_feed_update', u.id, ${beforeJson}::json, ${afterJson}::json, ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      const latestRows = (await sql`
        SELECT id, title, corrected_title, corrected_published_date, published_date,
               attribution_level, is_hidden, row_version, updated_at
        FROM source_feed_update
        WHERE id = ${id}
        LIMIT 1
      `) as Array<Record<string, unknown>>;
      return versionConflictResponse(latestRows[0] ?? null);
    }

    const cacheBumped = await bumpCacheGeneration("updates");
    return NextResponse.json(
      { data: txRows[0], auditId, cacheCleared: cacheBumped },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json(
        {
          error: "MIGRATION_REQUIRED",
          message: "数据库尚未执行 d1batch23a 迁移，暂不支持公告人工校正与软隐藏。",
        },
        { status: 503 },
      );
    }
    throw err;
  }
}
