import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminRequestAuthorized } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { checkRateLimit } from "@/lib/redis";
import {
  ALLOWED_FEEDBACK_KINDS,
  type FeedbackKind,
  isValidHttpUrl,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "当前未连接数据库，暂无法提交纠错。" },
      { status: 503 },
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:fb:${ip}`, 10, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "提交过于频繁，请 10 分钟后再试。" },
      { status: 429 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "请求格式无效。" },
      { status: 400 },
    );
  }

  const institutionId =
    typeof body.institutionId === "string" ? body.institutionId.trim() : "";
  const kind =
    typeof body.kind === "string" &&
    ALLOWED_FEEDBACK_KINDS.includes(body.kind as FeedbackKind)
      ? (body.kind as FeedbackKind)
      : null;
  const unitId =
    typeof body.unitId === "string" ? body.unitId.trim().slice(0, 64) || null : null;
  const unitName =
    typeof body.unitName === "string" ? body.unitName.trim().slice(0, 160) || null : null;
  const suggestedUrlRaw =
    typeof body.suggestedUrl === "string" ? body.suggestedUrl.trim() : "";
  const wechatName =
    typeof body.wechatName === "string"
      ? body.wechatName.trim().slice(0, 128) || null
      : null;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 600) : "";

  if (!/^\d{3}$/.test(institutionId) || !kind) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请选择有效的高校与反馈类型。" },
      { status: 400 },
    );
  }

  let suggestedUrl: string | null = null;
  if (suggestedUrlRaw) {
    if (!isValidHttpUrl(suggestedUrlRaw)) {
      return NextResponse.json(
        { error: "INVALID_URL", message: "链接必须以 http:// 或 https:// 开头。" },
        { status: 400 },
      );
    }
    suggestedUrl = suggestedUrlRaw;
  }

  if (
    ["better_url", "tuimian_column", "portal_system"].includes(kind) &&
    !suggestedUrl
  ) {
    return NextResponse.json(
      { error: "MISSING_URL", message: "补充入口时请填写官方链接。" },
      { status: 400 },
    );
  }

  if (kind === "wechat_mp" && !wechatName) {
    return NextResponse.json(
      { error: "MISSING_WECHAT", message: "请填写官方微信公众号名称。" },
      { status: 400 },
    );
  }

  if (kind === "other" && !note) {
    return NextResponse.json(
      { error: "MISSING_NOTE", message: "请填写具体说明。" },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });
  }

  const id = crypto.randomBytes(16).toString("hex");
  try {
    await sql`
      INSERT INTO link_feedback
        (id, institution_id, unit_id, unit_name, kind, suggested_url, wechat_name, note, status, created_at)
      VALUES
        (${id}, ${institutionId}, ${unitId}, ${unitName}, ${kind}, ${suggestedUrl}, ${wechatName}, ${note}, 'pending', NOW())
    `;
    return NextResponse.json(
      { id, status: "pending", message: "已收到反馈，核验后会更新全站目录。" },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: "SUBMIT_FAILED", message: "提交失败，请确认高校编号存在。" },
      { status: 400 },
    );
  }
}

export async function GET(request: NextRequest) {
  const auth = isAdminRequestAuthorized(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }
  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const rows = await sql`
    SELECT f.id, f.institution_id, i.canonical_name AS school_name,
           f.unit_id, f.unit_name, f.kind, f.suggested_url, f.wechat_name,
           f.note, f.status, f.created_at
    FROM link_feedback f
    LEFT JOIN institution i ON i.id = f.institution_id
    ORDER BY f.created_at DESC
    LIMIT 100
  `;
  return NextResponse.json({ data: rows });
}
