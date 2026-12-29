import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminRequestAuthorized } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheDeleteKey } from "@/lib/redis";
import { isValidHttpUrl } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ReviewAction = "approve" | "approve_edited" | "reject";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = isAdminRequestAuthorized(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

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
  if (action !== "approve" && action !== "approve_edited" && action !== "reject") {
    return NextResponse.json(
      { error: "INVALID_ACTION", message: "操作类型必须为 approve / approve_edited / reject。" },
      { status: 400 },
    );
  }

  const reviewReason =
    typeof body.reviewReason === "string"
      ? body.reviewReason.trim().slice(0, 400)
      : "";

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  // 1. 先读取原反馈并校验字段，再执行原子状态迁移（防止重复审核）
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
  if (String(fb.status) !== "pending") {
    return NextResponse.json(
      {
        error: "ALREADY_PROCESSED",
        message: `该记录已处理（当前状态：${String(fb.status)}），已防止重复写入。`,
      },
      { status: 409 },
    );
  }

  const institutionId = String(fb.institution_id);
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
      : "经管理员核验通过";

  if (action !== "reject") {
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
    if (
      (kind === "portal_system" || kind === "tuimian_column") &&
      !finalUrl
    ) {
      return NextResponse.json(
        { error: "MISSING_URL", message: "通过系统/专栏入口时必须提供有效官方链接。" },
        { status: 400 },
      );
    }
  }

  // 2. 原子状态跃迁：仅允许 pending -> approved / rejected，并发双点只会成功一次
  const nextStatus = action === "reject" ? "rejected" : "approved";
  const claimed = (await sql`
    UPDATE link_feedback
    SET status = ${nextStatus}
    WHERE id = ${id} AND status = 'pending'
    RETURNING id, status
  `) as Array<{ id: string; status: string }>;

  if (claimed.length === 0) {
    return NextResponse.json(
      {
        error: "ALREADY_PROCESSED",
        message: "该记录已被其他操作处理，已防止重复写入。",
      },
      { status: 409 },
    );
  }

  // 3. 记录变更前快照，必要时写入 official_channel_meta，并写不可覆盖审计日志
  const beforeChannels = (await sql`
    SELECT id, channel_kind, label, value, source_note
    FROM official_channel_meta
    WHERE institution_id = ${institutionId}
    ORDER BY channel_kind, label
  `) as Array<Record<string, unknown>>;

  let appliedChannel: Record<string, unknown> | null = null;

  if (action !== "reject") {
    if (kind === "wechat_mp" && finalWechat) {
      const chId = crypto.randomBytes(16).toString("hex");
      const label = editedLabel || "官方研招公众号";
      const upserted = (await sql`
        INSERT INTO official_channel_meta
          (id, institution_id, channel_kind, label, value, source_note, updated_at)
        VALUES
          (${chId}, ${institutionId}, 'wechat_mp', ${label}, ${finalWechat}, ${sourceNote}, NOW())
        ON CONFLICT (institution_id, channel_kind, value)
        DO UPDATE SET
          label = EXCLUDED.label,
          source_note = EXCLUDED.source_note,
          updated_at = NOW()
        RETURNING id, channel_kind, label, value, source_note
      `) as Array<Record<string, unknown>>;
      appliedChannel = upserted[0] ?? null;
      await Promise.all([
        cacheDeleteKey(`ch:v1:${institutionId}`),
        cacheDeleteKey("ch:summary:v1"),
      ]);
    } else if (
      (kind === "portal_system" ||
        kind === "tuimian_column" ||
        kind === "better_url" ||
        kind === "broken_link") &&
      finalUrl
    ) {
      const channelKind =
        kind === "tuimian_column" ? "tuimian_column" : "portal_system";
      const label =
        editedLabel ||
        (kind === "tuimian_column"
          ? `${fb.unit_name ? `${String(fb.unit_name)} ` : ""}推免专栏`
          : kind === "portal_system"
            ? "预推免 / 夏令营报名系统"
            : `${fb.unit_name ? `${String(fb.unit_name)} ` : ""}核验官方入口`);
      const chId = crypto.randomBytes(16).toString("hex");
      const upserted = (await sql`
        INSERT INTO official_channel_meta
          (id, institution_id, channel_kind, label, value, source_note, updated_at)
        VALUES
          (${chId}, ${institutionId}, ${channelKind}, ${label}, ${finalUrl}, ${sourceNote}, NOW())
        ON CONFLICT (institution_id, channel_kind, value)
        DO UPDATE SET
          label = EXCLUDED.label,
          source_note = EXCLUDED.source_note,
          updated_at = NOW()
        RETURNING id, channel_kind, label, value, source_note
      `) as Array<Record<string, unknown>>;
      appliedChannel = upserted[0] ?? null;
      await Promise.all([
        cacheDeleteKey(`ch:v1:${institutionId}`),
        cacheDeleteKey("ch:summary:v1"),
      ]);
    }
  }

  const auditId = crypto.randomBytes(16).toString("hex");
  const beforeJson = JSON.stringify({
    feedbackStatus: "pending",
    kind,
    suggestedUrl: fb.suggested_url ?? null,
    wechatName: fb.wechat_name ?? null,
    existingChannelCount: beforeChannels.length,
  });
  const afterJson = JSON.stringify({
    feedbackStatus: nextStatus,
    action,
    appliedChannel,
    finalUrl,
    finalWechat,
  });

  await sql`
    INSERT INTO audit_log
      (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
    VALUES
      (${auditId}, 'admin', 'admin_token', ${`link_feedback.${action}`}, 'link_feedback', ${id},
       ${beforeJson}::json, ${afterJson}::json, ${reviewReason || sourceNote}, NOW())
  `;

  return NextResponse.json({
    id,
    status: nextStatus,
    appliedChannel,
    auditId,
  });
}
