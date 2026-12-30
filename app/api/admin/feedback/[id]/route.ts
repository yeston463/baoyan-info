import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheDeleteKey } from "@/lib/redis";
import { isValidHttpUrl } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ReviewAction = "approve" | "approve_edited" | "reject" | "needs_verify";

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
  const actorId = auth.principal.id;
  const actorType = auth.principal.role;

  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "未配置 Neon DATABASE_URL。" },
      { status: 503 },
    );
  }

  const { id } = await context.params;
  if (!id || id.length > 64) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  let body: {
    action?: unknown;
    editedUrl?: unknown;
    editedWechat?: unknown;
    editedLabel?: unknown;
    sourceNote?: unknown;
    reviewReason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "请求格式无效。" },
      { status: 400 },
    );
  }

  const action = body.action as ReviewAction;
  if (
    action !== "approve" &&
    action !== "approve_edited" &&
    action !== "reject" &&
    action !== "needs_verify"
  ) {
    return NextResponse.json(
      {
        error: "INVALID_ACTION",
        message: "操作类型必须为 approve / approve_edited / reject / needs_verify。",
      },
      { status: 400 },
    );
  }

  const reviewReason =
    typeof body.reviewReason === "string"
      ? body.reviewReason.trim().slice(0, 400)
      : "";

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  // 1. 先读取原反馈并校验字段
  const existingRows = (await sql`
    SELECT id, institution_id, unit_id, unit_name, kind, suggested_url, wechat_name, note, status
    FROM link_feedback
    WHERE id = ${id}
    LIMIT 1
  `) as Array<Record<string, unknown>>;

  if (existingRows.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "未找到该纠错记录。" },
      { status: 404 },
    );
  }

  const fb = existingRows[0];
  const prevStatus = String(fb.status);
  const canProcess =
    action === "needs_verify"
      ? prevStatus === "pending"
      : prevStatus === "pending" || prevStatus === "needs_verify";

  if (!canProcess) {
    return NextResponse.json(
      {
        error: "ALREADY_PROCESSED",
        message: `该记录已处理（当前状态：${prevStatus}），已防止重复写入。`,
      },
      { status: 409 },
    );
  }

  const institutionId = String(fb.institution_id);
  const unitId = fb.unit_id ? String(fb.unit_id) : null;
  const kind = String(fb.kind);

  const finalUrl =
    action === "approve_edited" && typeof body.editedUrl === "string" && body.editedUrl.trim()
      ? body.editedUrl.trim()
      : fb.suggested_url
        ? String(fb.suggested_url).trim()
        : null;

  const finalWechat =
    action === "approve_edited" &&
    typeof body.editedWechat === "string" &&
    body.editedWechat.trim()
      ? body.editedWechat.trim().slice(0, 128)
      : fb.wechat_name
        ? String(fb.wechat_name).trim()
        : null;

  const editedLabel =
    typeof body.editedLabel === "string" && body.editedLabel.trim()
      ? body.editedLabel.trim().slice(0, 128)
      : null;

  const sourceNote =
    typeof body.sourceNote === "string" && body.sourceNote.trim()
      ? body.sourceNote.trim().slice(0, 300)
      : action === "needs_verify"
        ? "已标记待人工复核"
        : "经管理员核验通过";

  if (action === "approve" || action === "approve_edited") {
    if (finalUrl && !isValidHttpUrl(finalUrl)) {
      return NextResponse.json(
        { error: "INVALID_URL", message: "审核写入的链接必须以 http:// 或 https:// 开头。" },
        { status: 400 },
      );
    }
    if (kind === "wechat_mp" && !finalWechat) {
      return NextResponse.json(
        { error: "MISSING_WECHAT", message: "通过公众号补充时必须提供公众号名称。" },
        { status: 400 },
      );
    }
    if ((kind === "portal_system" || kind === "tuimian_column") && !finalUrl) {
      return NextResponse.json(
        { error: "MISSING_URL", message: "通过系统/专栏入口时必须提供有效官方链接。" },
        { status: 400 },
      );
    }
  }

  const beforeChannels = (await sql`
    SELECT id, channel_kind, label, value, source_note
    FROM official_channel_meta
    WHERE institution_id = ${institutionId}
    ORDER BY channel_kind, label
  `) as Array<Record<string, unknown>>;

  const isUnitUrlFix =
    (action === "approve" || action === "approve_edited") &&
    Boolean(unitId) &&
    (kind === "broken_link" || kind === "better_url") &&
    Boolean(finalUrl);

  // 若是院系级 broken_link/better_url，定位目标 official_source，绝不误写入校级 portal_system
  let targetSource: Record<string, unknown> | null = null;
  if (isUnitUrlFix && unitId) {
    const srcRows = (await sql`
      SELECT id, academic_unit_id, url, source_kind
      FROM official_source
      WHERE id = ${unitId} OR academic_unit_id = ${unitId}
      ORDER BY (id = ${unitId}) DESC, (source_kind = 'college_home') DESC
      LIMIT 1
    `) as Array<Record<string, unknown>>;
    targetSource = srcRows[0] ?? null;
  }

  const nextStatus =
    action === "reject"
      ? "rejected"
      : action === "needs_verify"
        ? "needs_verify"
        : "approved";

  const auditId = newAuditId();
  const allowedPrevStatuses =
    action === "needs_verify" ? ["pending"] : ["pending", "needs_verify"];

  const beforeJson = JSON.stringify(
    sanitizeAuditPayload({
      feedbackStatus: prevStatus,
      kind,
      unitId,
      suggestedUrl: fb.suggested_url ?? null,
      wechatName: fb.wechat_name ?? null,
      existingChannelCount: beforeChannels.length,
      targetSourceUrl: targetSource ? String(targetSource.url) : null,
    }),
  );

  // 2. 单条原子数据修改 CTE（全成功或全回滚，并发双点只会命中一次）
  let appliedTarget: "channel" | "official_source" | "audit_only" = "audit_only";
  let appliedChannel: Record<string, unknown> | null = null;
  let appliedSource: Record<string, unknown> | null = null;
  let cacheCleared = true;

  if (action === "approve" || action === "approve_edited") {
    if (isUnitUrlFix && targetSource && finalUrl) {
      const urlHash = crypto.createHash("sha256").update(finalUrl).digest("hex");
      const targetSourceId = String(targetSource.id);
      const afterJson = JSON.stringify({
        feedbackStatus: nextStatus,
        action,
        appliedTarget: "official_source",
        targetSourceId,
        previousUrl: String(targetSource.url),
        finalUrl,
      });

      const txRows = (await sql`
        WITH claimed AS (
          UPDATE link_feedback
          SET status = ${nextStatus}
          WHERE id = ${id} AND status = ANY(${allowedPrevStatuses})
          RETURNING id, status
        ),
        updated_src AS (
          UPDATE official_source
          SET url = ${finalUrl},
              url_hash = ${urlHash},
              scope_note = COALESCE(${sourceNote}, scope_note)
          WHERE id = ${targetSourceId}
            AND EXISTS (SELECT 1 FROM claimed)
          RETURNING id, academic_unit_id, url, source_kind
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${actorType}, ${actorId}, ${`link_feedback.${action}`}, 'link_feedback', ${id},
            ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW()
          FROM claimed
          RETURNING id
        )
        SELECT c.id AS claimed_id,
               s.id AS src_id, s.academic_unit_id, s.url AS src_url, s.source_kind
        FROM claimed c
        LEFT JOIN updated_src s ON TRUE
      `) as Array<Record<string, unknown>>;

      if (txRows.length === 0) {
        return NextResponse.json(
          { error: "ALREADY_PROCESSED", message: "该记录已被其他操作处理，已防止重复写入。" },
          { status: 409 },
        );
      }

      appliedTarget = txRows[0].src_id ? "official_source" : "audit_only";
      if (txRows[0].src_id) {
        appliedSource = {
          id: String(txRows[0].src_id),
          academicUnitId: String(txRows[0].academic_unit_id),
          url: String(txRows[0].src_url),
          sourceKind: String(txRows[0].source_kind),
        };
      }
      const cacheRes = await Promise.all([
        cacheDeleteKey(`ch:v1:${institutionId}`),
        cacheDeleteKey("ch:summary:v2"),
        cacheDeleteKey("ch:summary:v1"),
      ]);
      cacheCleared = cacheRes.every(Boolean);
    } else if (kind === "wechat_mp" && finalWechat) {
      const chId = crypto.randomBytes(16).toString("hex");
      const label = editedLabel || "官方研招公众号";
      const afterJson = JSON.stringify({
        feedbackStatus: nextStatus,
        action,
        appliedTarget: "channel",
        channelKind: "wechat_mp",
        label,
        finalWechat,
      });

      const txRows = (await sql`
        WITH claimed AS (
          UPDATE link_feedback
          SET status = ${nextStatus}
          WHERE id = ${id} AND status = ANY(${allowedPrevStatuses})
          RETURNING id, status
        ),
        upserted AS (
          INSERT INTO official_channel_meta
            (id, institution_id, channel_kind, label, value, source_note, updated_at)
          SELECT ${chId}, ${institutionId}, 'wechat_mp', ${label}, ${finalWechat}, ${sourceNote}, NOW()
          FROM claimed
          ON CONFLICT (institution_id, channel_kind, value)
          DO UPDATE SET
            label = EXCLUDED.label,
            source_note = EXCLUDED.source_note,
            updated_at = NOW()
          RETURNING id, channel_kind, label, value, source_note
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${actorType}, ${actorId}, ${`link_feedback.${action}`}, 'link_feedback', ${id},
            ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW()
          FROM claimed
          RETURNING id
        )
        SELECT c.id AS claimed_id,
               u.id AS ch_id, u.channel_kind, u.label, u.value, u.source_note
        FROM claimed c
        LEFT JOIN upserted u ON TRUE
      `) as Array<Record<string, unknown>>;

      if (txRows.length === 0) {
        return NextResponse.json(
          { error: "ALREADY_PROCESSED", message: "该记录已被其他操作处理，已防止重复写入。" },
          { status: 409 },
        );
      }

      appliedTarget = "channel";
      if (txRows[0].ch_id) {
        appliedChannel = {
          id: String(txRows[0].ch_id),
          channel_kind: String(txRows[0].channel_kind),
          label: String(txRows[0].label),
          value: String(txRows[0].value),
          source_note: txRows[0].source_note ? String(txRows[0].source_note) : null,
        };
      }
      const cacheRes = await Promise.all([
        cacheDeleteKey(`ch:v1:${institutionId}`),
        cacheDeleteKey("ch:summary:v2"),
        cacheDeleteKey("ch:summary:v1"),
      ]);
      cacheCleared = cacheRes.every(Boolean);
    } else if (
      !isUnitUrlFix &&
      (kind === "portal_system" ||
        kind === "tuimian_column" ||
        kind === "better_url" ||
        kind === "broken_link") &&
      finalUrl
    ) {
      const channelKind = kind === "tuimian_column" ? "tuimian_column" : "portal_system";
      const label =
        editedLabel ||
        (kind === "tuimian_column"
          ? `${fb.unit_name ? `${String(fb.unit_name)} ` : ""}推免专栏`
          : kind === "portal_system"
            ? "预推免 / 夏令营报名系统"
            : `${fb.unit_name ? `${String(fb.unit_name)} ` : ""}核验官方入口`);
      const chId = crypto.randomBytes(16).toString("hex");
      const afterJson = JSON.stringify({
        feedbackStatus: nextStatus,
        action,
        appliedTarget: "channel",
        channelKind,
        label,
        finalUrl,
      });

      const txRows = (await sql`
        WITH claimed AS (
          UPDATE link_feedback
          SET status = ${nextStatus}
          WHERE id = ${id} AND status = ANY(${allowedPrevStatuses})
          RETURNING id, status
        ),
        upserted AS (
          INSERT INTO official_channel_meta
            (id, institution_id, channel_kind, label, value, source_note, updated_at)
          SELECT ${chId}, ${institutionId}, ${channelKind}, ${label}, ${finalUrl}, ${sourceNote}, NOW()
          FROM claimed
          ON CONFLICT (institution_id, channel_kind, value)
          DO UPDATE SET
            label = EXCLUDED.label,
            source_note = EXCLUDED.source_note,
            updated_at = NOW()
          RETURNING id, channel_kind, label, value, source_note
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${actorType}, ${actorId}, ${`link_feedback.${action}`}, 'link_feedback', ${id},
            ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW()
          FROM claimed
          RETURNING id
        )
        SELECT c.id AS claimed_id,
               u.id AS ch_id, u.channel_kind, u.label, u.value, u.source_note
        FROM claimed c
        LEFT JOIN upserted u ON TRUE
      `) as Array<Record<string, unknown>>;

      if (txRows.length === 0) {
        return NextResponse.json(
          { error: "ALREADY_PROCESSED", message: "该记录已被其他操作处理，已防止重复写入。" },
          { status: 409 },
        );
      }

      appliedTarget = "channel";
      if (txRows[0].ch_id) {
        appliedChannel = {
          id: String(txRows[0].ch_id),
          channel_kind: String(txRows[0].channel_kind),
          label: String(txRows[0].label),
          value: String(txRows[0].value),
          source_note: txRows[0].source_note ? String(txRows[0].source_note) : null,
        };
      }
      const cacheRes = await Promise.all([
        cacheDeleteKey(`ch:v1:${institutionId}`),
        cacheDeleteKey("ch:summary:v2"),
        cacheDeleteKey("ch:summary:v1"),
      ]);
      cacheCleared = cacheRes.every(Boolean);
    } else {
      // 仅更新状态与审计日志（例如院系级未匹配到 official_source，绝不误污染校级 portal_system）
      const afterJson = JSON.stringify({
        feedbackStatus: nextStatus,
        action,
        appliedTarget: "audit_only",
        note: isUnitUrlFix ? "未匹配到该院系 official_source，仅记录审核通过" : "无目标字段写入",
        finalUrl,
        finalWechat,
      });

      const txRows = (await sql`
        WITH claimed AS (
          UPDATE link_feedback
          SET status = ${nextStatus}
          WHERE id = ${id} AND status = ANY(${allowedPrevStatuses})
          RETURNING id, status
        ),
        audit AS (
          INSERT INTO audit_log
            (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
          SELECT
            ${auditId}, ${actorType}, ${actorId}, ${`link_feedback.${action}`}, 'link_feedback', ${id},
            ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW()
          FROM claimed
          RETURNING id
        )
        SELECT id FROM claimed
      `) as Array<Record<string, unknown>>;

      if (txRows.length === 0) {
        return NextResponse.json(
          { error: "ALREADY_PROCESSED", message: "该记录已被其他操作处理，已防止重复写入。" },
          { status: 409 },
        );
      }
    }
  } else {
    // reject 或 needs_verify：原子变更状态 + 写入审计日志
    const afterJson = JSON.stringify({
      feedbackStatus: nextStatus,
      action,
      appliedTarget: "audit_only",
      finalUrl,
      finalWechat,
    });

    const txRows = (await sql`
      WITH claimed AS (
        UPDATE link_feedback
        SET status = ${nextStatus}
        WHERE id = ${id} AND status = ANY(${allowedPrevStatuses})
        RETURNING id, status
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${actorType}, ${actorId}, ${`link_feedback.${action}`}, 'link_feedback', ${id},
          ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW()
        FROM claimed
        RETURNING id
      )
      SELECT id FROM claimed
    `) as Array<Record<string, unknown>>;

    if (txRows.length === 0) {
      return NextResponse.json(
        { error: "ALREADY_PROCESSED", message: "该记录已被其他操作处理，已防止重复写入。" },
        { status: 409 },
      );
    }
  }

  return NextResponse.json({
    id,
    status: nextStatus,
    appliedTarget,
    appliedChannel,
    appliedSource,
    auditId,
    cacheCleared,
  });
}
