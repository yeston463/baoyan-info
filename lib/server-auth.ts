import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { getNeonSql } from "./neon";

export type OperatorAuthResult =
  | { ok: true; userId: string; role: "operator" | "admin" }
  | { ok: false; status: 401 | 403 | 500; code: string; message: string };

function extractSessionToken(request: NextRequest): string | null {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice("Bearer ".length).trim();
    if (token) return token;
  }
  const cookieName = process.env.SESSION_COOKIE_NAME?.trim() || "baoyan_session";
  const cookieToken = request.cookies.get(cookieName)?.value?.trim();
  return cookieToken || null;
}

/**
 * 与 backend/app/auth.py 保持完全一致的会话令牌 HMAC 校验规则：
 * token_hash = HMAC-SHA256(SESSION_SECRET, "session:<token>")
 */
export async function requireNeonOperator(
  request: NextRequest,
): Promise<OperatorAuthResult> {
  const sql = getNeonSql();
  const secret = process.env.SESSION_SECRET?.trim();
  if (!sql || !secret) {
    return {
      ok: false,
      status: 500,
      code: "SERVER_MISCONFIGURED",
      message: "服务端未配置 DATABASE_URL 或 SESSION_SECRET。",
    };
  }

  const token = extractSessionToken(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: "AUTH_REQUIRED",
      message: "请先登录后再执行此操作。",
    };
  }

  const tokenHash = createHmac("sha256", secret)
    .update(`session:${token}`)
    .digest("hex");

  const rows = (await sql`
    SELECT s.expires_at, s.revoked_at, u.id AS user_id, u.role, u.deleted_at
    FROM user_session s
    JOIN user_account u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash}
    LIMIT 1
  `) as Array<{
    expires_at: string | Date;
    revoked_at: string | Date | null;
    user_id: string;
    role: string;
    deleted_at: string | Date | null;
  }>;

  const row = rows[0];
  if (!row || row.revoked_at !== null || row.deleted_at !== null) {
    return {
      ok: false,
      status: 401,
      code: "SESSION_INVALID",
      message: "登录状态已失效，请重新登录。",
    };
  }

  const expiresAt = new Date(row.expires_at).getTime();
  if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
    return {
      ok: false,
      status: 401,
      code: "SESSION_EXPIRED",
      message: "登录状态已过期，请重新登录。",
    };
  }

  if (row.role !== "operator" && row.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "仅内容运营或管理员可访问此接口。",
    };
  }

  return { ok: true, userId: row.user_id, role: row.role };
}
