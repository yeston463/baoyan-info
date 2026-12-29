import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export const ADMIN_COOKIE_NAME = "baoyan_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 8 * 3600;

function sha256Buf(raw: string): Buffer {
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function getAdminToken(): string {
  return (process.env.ADMIN_TOKEN ?? "").trim();
}

export function isAdminConfigured(): boolean {
  return getAdminToken().length > 0;
}

/**
 * 使用 SHA-256 + timingSafeEqual 做恒定时间比对，避免长度与字节级时序侧信道泄露。
 */
export function verifyAdminToken(candidate: string, expected = getAdminToken()): boolean {
  const cleanCandidate = candidate.trim();
  const cleanExpected = expected.trim();
  if (!cleanExpected || !cleanCandidate) return false;
  return crypto.timingSafeEqual(sha256Buf(cleanCandidate), sha256Buf(cleanExpected));
}

export function createAdminSessionCookieValue(
  secret: string,
  ttlSeconds = ADMIN_SESSION_TTL_SECONDS,
  nowMs = Date.now(),
): string {
  const expMs = nowMs + ttlSeconds * 1000;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`baoyan-admin-session-v1:${expMs}`)
    .digest("hex");
  return `${expMs}.${sig}`;
}

export function verifyAdminSessionCookieValue(
  cookieValue: string | undefined,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!cookieValue || !secret) return false;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return false;
  const expStr = cookieValue.slice(0, dot);
  const providedSig = cookieValue.slice(dot + 1);
  if (!/^\d+$/.test(expStr) || !/^[a-f0-9]{64}$/.test(providedSig)) {
    return false;
  }
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return false;
  }
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`baoyan-admin-session-v1:${expMs}`)
    .digest("hex");
  return crypto.timingSafeEqual(
    Buffer.from(providedSig, "hex"),
    Buffer.from(expectedSig, "hex"),
  );
}

export type AdminAuthCheckResult =
  | { ok: true; via: "cookie" | "header" }
  | { ok: false; status: 401 | 403; code: string; message: string };

/**
 * 服务端管理员鉴权：
 * 1) 仅读取服务端环境变量 ADMIN_TOKEN（绝不读取 NEXT_PUBLIC_* 或 URL query）
 * 2) 支持 HttpOnly 签名 Cookie 或 x-admin-token / Authorization Bearer 请求头
 * 3) 未配置 ADMIN_TOKEN 时默认 fail-closed 返回 403
 */
export function isAdminRequestAuthorized(
  request: NextRequest,
): AdminAuthCheckResult {
  const secret = getAdminToken();
  if (!secret) {
    return {
      ok: false,
      status: 403,
      code: "ADMIN_UNCONFIGURED",
      message: "服务端尚未配置 ADMIN_TOKEN，管理接口已默认锁定。",
    };
  }

  const cookieVal = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (verifyAdminSessionCookieValue(cookieVal, secret)) {
    return { ok: true, via: "cookie" };
  }

  const headerToken = request.headers.get("x-admin-token")?.trim();
  if (headerToken && verifyAdminToken(headerToken, secret)) {
    return { ok: true, via: "header" };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice("Bearer ".length).trim();
    if (bearer && verifyAdminToken(bearer, secret)) {
      return { ok: true, via: "header" };
    }
  }

  return {
    ok: false,
    status: 401,
    code: "ADMIN_AUTH_REQUIRED",
    message: "需要管理员身份验证。",
  };
}
