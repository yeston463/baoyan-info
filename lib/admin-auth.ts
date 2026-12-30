import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export const ADMIN_COOKIE_NAME = "baoyan_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 8 * 3600;

export type AdminRole = "viewer" | "editor" | "admin";

export type AdminPrincipal = {
  id: string;
  name: string;
  role: AdminRole;
  source: "env_admin_token" | "env_operator" | "db_operator";
};

type ConfiguredOperatorEntry = {
  id: string;
  name: string;
  role: AdminRole;
  tokenSha256: string;
};

const ROLE_RANK: Record<AdminRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
};

const VALID_ROLES = new Set<AdminRole>(["viewer", "editor", "admin"]);

function sha256Buf(raw: string): Buffer {
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a.toLowerCase(), "hex"), Buffer.from(b.toLowerCase(), "hex"));
}

export function getAdminToken(): string {
  return (process.env.ADMIN_TOKEN ?? "").trim();
}

/**
 * 解析服务端环境变量 ADMIN_OPERATORS_JSON（仅保存 tokenSha256，不存明文口令）。
 * 格式：[{ "id": "ed1", "name": "编辑A", "role": "editor", "tokenSha256": "<64-hex>" }]
 */
export function getConfiguredEnvOperators(
  rawJson = process.env.ADMIN_OPERATORS_JSON ?? "",
): ConfiguredOperatorEntry[] {
  const clean = rawJson.trim();
  if (!clean) return [];
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: ConfiguredOperatorEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === "string" ? obj.id.trim().slice(0, 64) : "";
      const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 128) : id;
      const role = typeof obj.role === "string" ? (obj.role.trim() as AdminRole) : "viewer";
      const tokenSha256 =
        typeof obj.tokenSha256 === "string" ? obj.tokenSha256.trim().toLowerCase() : "";
      if (!id || seen.has(id) || !VALID_ROLES.has(role) || !/^[a-f0-9]{64}$/.test(tokenSha256)) {
        continue;
      }
      seen.add(id);
      out.push({ id, name: name || id, role, tokenSha256 });
    }
    return out;
  } catch {
    return [];
  }
}

export function getAdminSigningSecret(): string {
  const explicit = (process.env.ADMIN_SESSION_SECRET ?? "").trim();
  if (explicit) return explicit;
  const adminToken = getAdminToken();
  if (adminToken) return adminToken;
  const opsRaw = (process.env.ADMIN_OPERATORS_JSON ?? "").trim();
  if (opsRaw) {
    return sha256Hex(`baoyan-ops-signing:${opsRaw}`);
  }
  return "";
}

export function isAdminConfigured(): boolean {
  return getAdminToken().length > 0 || getConfiguredEnvOperators().length > 0;
}

export function hasAdminRole(actual: AdminRole, required: AdminRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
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

export function verifyOperatorToken(
  candidate: string,
  options?: { adminToken?: string; operatorsJson?: string },
): AdminPrincipal | null {
  const clean = candidate.trim();
  if (!clean) return null;

  const adminToken = options?.adminToken ?? getAdminToken();
  if (adminToken && verifyAdminToken(clean, adminToken)) {
    return {
      id: "admin_token",
      name: "超级管理员",
      role: "admin",
      source: "env_admin_token",
    };
  }

  const candidateHash = sha256Hex(clean);
  const operators = getConfiguredEnvOperators(options?.operatorsJson);
  let matched: AdminPrincipal | null = null;
  for (const op of operators) {
    if (safeHexEqual(candidateHash, op.tokenSha256) && !matched) {
      matched = {
        id: op.id,
        name: op.name,
        role: op.role,
        source: "env_operator",
      };
    }
  }
  return matched;
}

export function createAdminSessionCookieValue(
  secret: string,
  ttlSeconds = ADMIN_SESSION_TTL_SECONDS,
  nowMs = Date.now(),
  principal?: Pick<AdminPrincipal, "id" | "name" | "role" | "source">,
): string {
  const expMs = nowMs + ttlSeconds * 1000;
  if (principal) {
    const payload = Buffer.from(
      JSON.stringify({
        id: principal.id,
        name: principal.name,
        role: principal.role,
        source: principal.source,
        expMs,
      }),
      "utf8",
    ).toString("base64url");
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`baoyan-admin-session-v2:${payload}`)
      .digest("hex");
    return `v2.${payload}.${sig}`;
  }

  const sig = crypto
    .createHmac("sha256", secret)
    .update(`baoyan-admin-session-v1:${expMs}`)
    .digest("hex");
  return `${expMs}.${sig}`;
}

export function parseAdminSessionCookieValue(
  cookieValue: string | undefined,
  secret: string,
  nowMs = Date.now(),
): AdminPrincipal | null {
  if (!cookieValue || !secret) return null;

  if (cookieValue.startsWith("v2.")) {
    const parts = cookieValue.split(".");
    if (parts.length !== 3) return null;
    const payload = parts[1];
    const providedSig = parts[2];
    if (!payload || !/^[a-f0-9]{64}$/.test(providedSig)) return null;
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`baoyan-admin-session-v2:${payload}`)
      .digest("hex");
    if (
      !crypto.timingSafeEqual(
        Buffer.from(providedSig, "hex"),
        Buffer.from(expectedSig, "hex"),
      )
    ) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      ) as Record<string, unknown>;
      const expMs = Number(parsed.expMs);
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      const name = typeof parsed.name === "string" ? parsed.name.trim() : id;
      const role = typeof parsed.role === "string" ? (parsed.role as AdminRole) : null;
      const source =
        parsed.source === "env_operator" || parsed.source === "db_operator"
          ? parsed.source
          : "env_admin_token";
      if (
        !id ||
        !role ||
        !VALID_ROLES.has(role) ||
        !Number.isFinite(expMs) ||
        expMs <= nowMs
      ) {
        return null;
      }
      return { id, name: name || id, role, source };
    } catch {
      return null;
    }
  }

  // 向后兼容 v1 单管理员 Cookie
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  const expStr = cookieValue.slice(0, dot);
  const providedSig = cookieValue.slice(dot + 1);
  if (!/^\d+$/.test(expStr) || !/^[a-f0-9]{64}$/.test(providedSig)) {
    return null;
  }
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return null;
  }
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`baoyan-admin-session-v1:${expMs}`)
    .digest("hex");
  const ok = crypto.timingSafeEqual(
    Buffer.from(providedSig, "hex"),
    Buffer.from(expectedSig, "hex"),
  );
  if (!ok) return null;
  return {
    id: "admin_token",
    name: "超级管理员",
    role: "admin",
    source: "env_admin_token",
  };
}

export function verifyAdminSessionCookieValue(
  cookieValue: string | undefined,
  secret: string,
  nowMs = Date.now(),
): boolean {
  return parseAdminSessionCookieValue(cookieValue, secret, nowMs) !== null;
}

export type AdminAuthCheckResult =
  | { ok: true; via: "cookie" | "header"; principal: AdminPrincipal }
  | { ok: false; status: 401 | 403; code: string; message: string };

/**
 * 服务端管理员鉴权与 RBAC（viewer / editor / admin）：
 * 1) 仅读取服务端环境变量（绝不读取 NEXT_PUBLIC_* 或 URL query）
 * 2) 支持 HttpOnly 签名 Cookie（v2/v1）或 x-admin-token / Authorization Bearer 请求头
 * 3) 未配置 ADMIN_TOKEN 且未配置 ADMIN_OPERATORS_JSON 时默认 fail-closed 返回 403
 */
export function resolveAdminPrincipal(
  request: NextRequest,
): AdminAuthCheckResult {
  if (!isAdminConfigured()) {
    return {
      ok: false,
      status: 403,
      code: "ADMIN_UNCONFIGURED",
      message: "服务端尚未配置 ADMIN_TOKEN 或 ADMIN_OPERATORS_JSON，管理接口已默认锁定。",
    };
  }

  const secret = getAdminSigningSecret();
  const cookieVal = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (secret && cookieVal) {
    const principal = parseAdminSessionCookieValue(cookieVal, secret);
    if (principal) {
      return { ok: true, via: "cookie", principal };
    }
  }

  const headerToken = request.headers.get("x-admin-token")?.trim();
  if (headerToken) {
    const principal = verifyOperatorToken(headerToken);
    if (principal) return { ok: true, via: "header", principal };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice("Bearer ".length).trim();
    if (bearer) {
      const principal = verifyOperatorToken(bearer);
      if (principal) return { ok: true, via: "header", principal };
    }
  }

  return {
    ok: false,
    status: 401,
    code: "ADMIN_AUTH_REQUIRED",
    message: "需要管理员身份验证。",
  };
}

export function authorizeAdminRole(
  request: NextRequest,
  requiredRole: AdminRole,
): AdminAuthCheckResult {
  const auth = resolveAdminPrincipal(request);
  if (!auth.ok) return auth;
  if (!hasAdminRole(auth.principal.role, requiredRole)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN_ROLE",
      message: `当前角色（${auth.principal.role}）无权执行此操作，需要 ${requiredRole} 及以上权限。`,
    };
  }
  return auth;
}

export function isAdminRequestAuthorized(
  request: NextRequest,
): AdminAuthCheckResult {
  return authorizeAdminRole(request, "admin");
}